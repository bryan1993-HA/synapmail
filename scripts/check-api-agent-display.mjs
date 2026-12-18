#!/usr/bin/env node
/**
 * Measures what the OWNER of a key reads in Settings → API keys, as RENDERED, about
 * the agent identification header:
 *
 *   - the Activity panel shows the agent name on the row of a call that carried a
 *     valid `X-Agent-Name`, and says, in the visitor's language, why a call without
 *     it (or with a bad one, quoting the value) was refused;
 *   - the "key revealed" frame carries one line saying that every call must name its
 *     agent through that header, in the visitor's language.
 *
 * The three locales are measured one after the other on the same rows, so a label
 * left in the source language shows up as a FAIL on the two others.
 *
 * Needs a running instance (`SYNAPMAIL_TEST_URL`), its database (`DATABASE_URL`) and
 * Chrome. The bench writes its own rows (a throwaway user, one key, a few journal
 * rows through `GET /api/accounts` — never an IMAP connection) and removes them in
 * its `finally`.
 *
 * Negative control — proves the bench sees the defects it exists for:
 *   node --experimental-strip-types scripts/check-api-agent-display.mjs --break=<case>
 *
 *   node --experimental-strip-types scripts/check-api-agent-display.mjs
 */
import crypto from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import puppeteer from 'puppeteer-core'
import { AGENT_HEADER, AGENT_NAME_EXAMPLE, AGENT_NAME_MAX_LEN } from '../lib/apiDocs.ts'
import { LOCALE_CODES, LOCALE_COOKIE } from '../lib/locales.ts'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const VIEWPORT = { width: 1440, height: 900 }
const PAGE_FILE = 'app/(app)/settings/api-keys/page.tsx'
const KEYS = { missing: 'denialAgentMissing', invalid: 'denialAgentInvalid', hint: 'agentHeaderHint' }
const SETTLE_MS = 15000

const BREAKAGES = {
  'agent-name-hidden': 'a row that lost its agent name goes unnoticed',
  'labels-in-one-language': 'a refusal label shown in English to a fr / zh visitor goes unnoticed',
  'hint-missing': 'the revealed-key frame losing its header line goes unnoticed',
}
const BREAK = process.argv.find(a => a.startsWith('--break='))?.slice('--break='.length) ?? null
if (BREAK && !BREAKAGES[BREAK]) {
  console.error(`HARNESS: --break=${BREAK} is not one of ${Object.keys(BREAKAGES).join(', ')}`)
  process.exit(1)
}

for (const file of ['../.env', '../.env.local']) {
  const path = new URL(file, import.meta.url)
  if (!existsSync(path)) continue
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}
const { SYNAPMAIL_TEST_URL: BASE, DATABASE_URL: DB_URL } = process.env
const harness = msg => { console.error(`HARNESS: ${msg}`); process.exit(2) }
for (const [k, v] of Object.entries({ SYNAPMAIL_TEST_URL: BASE, DATABASE_URL: DB_URL })) if (!v) harness(`${k} is not set`)
if (!existsSync(CHROME)) harness(`Chrome not found at ${CHROME}`)

let failures = 0
const check = (label, ok, detail = '') => {
  if (ok) { console.log(`  ok   ${label}`); return }
  console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`)
  failures++
}

// ---- P. the texts exist in every locale and the page reads them ----
const root = new URL('../', import.meta.url)
const locales = Object.fromEntries(LOCALE_CODES.map(code =>
  [code, JSON.parse(readFileSync(new URL(`locales/${code}.json`, root), 'utf8'))]))
const textOf = (code, key) => locales[code]?.settings?.apiKeys?.[key]
// A text absent from a locale yields a value no page can contain, so the rendered
// assertions FAIL instead of matching an empty string.
const fill = (code, key, values) => {
  const template = textOf(code, key)
  return typeof template === 'string' ? template.replace(/\{(\w+)\}/g, (_, name) => values[name]) : `\u0000${code}.${key}`
}
for (const code of LOCALE_CODES) {
  check(`P1 ${code}: the three texts exist and take the header as a placeholder`,
    Object.values(KEYS).every(k => typeof textOf(code, k) === 'string' && textOf(code, k).includes('{header}'))
      && textOf(code, KEYS.invalid).includes('{value}') && textOf(code, KEYS.hint).includes('{example}'))
}
const pageSrc = readFileSync(new URL(PAGE_FILE, root), 'utf8')
check('P2 the page reads the three texts and the journal agent name',
  Object.values(KEYS).every(k => pageSrc.includes(`'${k}'`)) && pageSrc.includes('log.agentName'))
check(`P3 the page never retypes ${AGENT_HEADER}: it reads the constant`,
  !pageSrc.includes(`'${AGENT_HEADER}'`) && !pageSrc.includes(`"${AGENT_HEADER}"`) && pageSrc.includes('AGENT_HEADER'))

// ---- R. rendered, per locale ----
const pool = new pg.Pool({ connectionString: DB_URL })
const created = { users: [], keys: [] }
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] })
try {
  const tag = crypto.randomBytes(4).toString('hex')
  const email = `bench-agent-display-${tag}@bench.invalid`
  const password = crypto.randomBytes(12).toString('hex')
  const user = await pool.query(
    `INSERT INTO users (email, name, password_hash, role, status)
     VALUES ($1, $2, $3, 'user', 'active') RETURNING id`,
    [email, `bench agent display ${tag}`, await bcrypt.hash(password, 4)]
  )
  const userId = user.rows[0].id
  created.users.push(userId)

  const page = await browser.newPage()
  await page.setViewport(VIEWPORT)
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' })
  const loggedIn = await page.evaluate(async ({ base, email, password }) => {
    const { csrfToken } = await (await fetch(`${base}/api/auth/csrf`)).json()
    const res = await fetch(`${base}/api/auth/callback/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrfToken, email, password, json: 'true' }),
    })
    return res.ok
  }, { base: BASE, email, password })
  if (!loggedIn) harness('credentials login failed for the throwaway user')

  // The key is created through the session route so it is revealable (encrypted copy).
  const createdKey = await page.evaluate(async ({ base, name }) => {
    const res = await fetch(`${base}/api/api-keys`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, scopes: ['accounts:read'], accountIds: [] }),
    })
    return { status: res.status, body: await res.json() }
  }, { base: BASE, name: `bench agent display ${tag}` })
  if (createdKey.status !== 201 && createdKey.status !== 200) harness(`key creation answered ${createdKey.status}: ${JSON.stringify(createdKey.body)}`)
  const keyId = createdKey.body.data.id
  const rawKey = createdKey.body.data.key
  created.keys.push(keyId)

  // Three journal rows: one without the header, one with a refused value, one valid.
  const agent = `bench-display-${tag}`
  const tooLong = 'a'.repeat(AGENT_NAME_MAX_LEN + 1)
  const call = async headers => (await fetch(`${BASE}/api/accounts`, { headers: { authorization: `Bearer ${rawKey}`, ...headers } })).status
  check('R0 the three calls answer as the barrier says (422, 422, 200)',
    await call({}) === 422 && await call({ [AGENT_HEADER]: tooLong }) === 422 && await call({ [AGENT_HEADER]: agent }) === 200)
  const rows = async () => (await pool.query(
    `SELECT agent_name, denial_reason, denial_detail, status FROM api_key_requests WHERE api_key_id = $1`, [keyId])).rows
  for (let waited = 0; waited < SETTLE_MS && (await rows()).filter(r => r.status != null).length < 3; waited += 100) {
    await new Promise(r => setTimeout(r, 100))
  }
  const journal = await rows()
  check('R1 the journal holds the three rows (valid name, missing, refused value)',
    journal.some(r => r.agent_name === agent) && journal.some(r => r.denial_reason === 'agent' && !r.denial_detail)
      && journal.some(r => r.denial_reason === 'agent' && r.denial_detail === tooLong), JSON.stringify(journal))

  for (const code of LOCALE_CODES) {
    const expectFrom = BREAK === 'labels-in-one-language' ? 'en' : code
    const expected = {
      missing: fill(expectFrom, KEYS.missing, { header: AGENT_HEADER }),
      invalid: fill(expectFrom, KEYS.invalid, { header: AGENT_HEADER, value: tooLong }),
      hint: fill(expectFrom, KEYS.hint, { header: AGENT_HEADER, example: AGENT_NAME_EXAMPLE }),
    }
    await page.setCookie({ name: LOCALE_COOKIE, value: code, url: BASE })
    await page.goto(`${BASE}/settings/api-keys`, { waitUntil: 'networkidle2' })
    await page.waitForSelector(`[data-api-key-activity="${keyId}"]`, { timeout: SETTLE_MS })
    await page.click(`[data-api-key-activity="${keyId}"]`)
    await page.waitForFunction(name => document.body.innerText.includes(name), { timeout: SETTLE_MS }, agent).catch(() => {})
    let text = await page.evaluate(() => document.body.innerText)
    if (BREAK === 'agent-name-hidden') text = text.split(agent).join('')
    check(`R2 ${code}: the activity row shows the agent name`, text.includes(agent))
    check(`R3 ${code}: a call without the header is explained in this language`, text.includes(expected.missing), expected.missing)
    check(`R4 ${code}: a refused value is explained in this language and quoted`, text.includes(expected.invalid), expected.invalid)

    await page.click(`[data-api-key-reveal="${keyId}"]`)
    await page.waitForSelector('input[type="password"]', { timeout: SETTLE_MS })
    await page.type('input[type="password"]', password)
    await page.keyboard.press('Enter')
    const hint = await page.waitForSelector('[data-agent-header-hint]', { timeout: SETTLE_MS })
      .then(el => el.evaluate(e => e.textContent)).catch(() => null)
    const seen = BREAK === 'hint-missing' ? null : hint
    check(`R5 ${code}: the revealed-key frame says every call must carry ${AGENT_HEADER}, in this language`,
      seen === expected.hint, `got ${JSON.stringify(seen)}\n       want ${JSON.stringify(expected.hint)}`)
  }
} finally {
  await browser.close()
  for (const id of created.keys) await pool.query('DELETE FROM api_keys WHERE id = $1', [id]).catch(() => {})
  for (const id of created.users) await pool.query('DELETE FROM users WHERE id = $1', [id]).catch(() => {})
  await pool.end()
}

if (BREAK) {
  if (failures) { console.log(`\nnegative control (${BREAK}): ${failures} assertion(s) fell, as expected`); process.exit(0) }
  console.error(`\nSILENT NEGATIVE CONTROL: --break=${BREAK} and the bench stays green — ${BREAKAGES[BREAK]}`)
  process.exit(1)
}
if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nagent header display: OK')
