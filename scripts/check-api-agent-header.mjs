#!/usr/bin/env node
/**
 * Bench for the agent identification header: every Bearer request MUST carry
 * `X-Agent-Name`, naming the agent that makes the call, and the request journal
 * keeps that name. Several agents may share one key; without the header the
 * journal says WHICH KEY, never WHICH AGENT.
 *
 * Measured on a running instance (`SYNAPMAIL_TEST_URL`) with rows the bench
 * writes itself (a throwaway user, a key) and removes in its `finally`. The route
 * under test is `GET /api/accounts`: open to a key, and it never opens an IMAP
 * connection — nothing leaves the machine.
 *
 *   A. no header / empty header           -> 422 `agent_header_missing`, `field`, `docs`
 *   B. invalid value (101 chars, a tab,
 *      a non-ASCII byte)                   -> 422 `agent_header_invalid`, the value quoted
 *   C. a leading or trailing space — PURE arm, on the validation function only:
 *      the HTTP parser strips optional whitespace around a field value
 *      (RFC 7230 §3.2) before the application sees it, so no request can
 *      carry one. Measured with a raw socket against `node:http`: `X-Agent-Name:   bot`
 *      arrives as `bot`. The rule still refuses it, so a value read from
 *      anywhere else is held to the same format.
 *   D. valid value                          -> the call passes, the journal row
 *                                             carries `agent_name`; a refused call
 *                                             carries `denial_reason = 'agent'`
 *   E. a browser session without the header -> unchanged (the header is a
 *                                             Bearer rule, never a session rule)
 *   F. the `docs` link reaches a heading of docs/API.md: the anchor is recomputed
 *      here from the heading text (GitHub style), independently of the code
 *   G. every other bench that sends a key reads `AGENT_HEADER` from the constant
 *
 *   node --experimental-strip-types scripts/check-api-agent-header.mjs
 *   node --experimental-strip-types scripts/check-api-agent-header.mjs --negative
 *
 * NEGATIVE CONTROL (`--negative`): the refused calls are read as if the header
 * were still optional (status 200 expected for A and B). The bench MUST turn red
 * there, which shows the assertions measure the refusal and not the plumbing.
 */
import crypto from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import {
  AGENT_HEADER, AGENT_NAME_EXAMPLE, AGENT_NAME_MAX_LEN, AGENT_DOC_HEADING, API_DOC_PATH,
  agentHeaderProblem, agentDocsUrl,
} from '../lib/apiDocs.ts'

for (const file of ['../.env', '../.env.local']) {
  const path = new URL(file, import.meta.url)
  if (!existsSync(path)) continue
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}
const { SYNAPMAIL_TEST_URL: BASE, DATABASE_URL: DB_URL } = process.env
const NEGATIVE = process.argv.includes('--negative')
const harness = msg => { console.error(`HARNESS: ${msg}`); process.exit(2) }
for (const [k, v] of Object.entries({ SYNAPMAIL_TEST_URL: BASE, DATABASE_URL: DB_URL })) if (!v) harness(`${k} is not set`)

const failures = []
const check = (label, ok, detail = '') => {
  if (ok) { console.log(`  ok   ${label}`); return }
  console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`)
  failures.push(label)
}

const MISSING = 'agent_header_missing'
const INVALID = 'agent_header_invalid'

// ---- C. the rule itself, on values the transport cannot deliver ----
check('C1 the rule refuses a leading space', agentHeaderProblem(' bot') === INVALID)
check('C2 the rule refuses a trailing space', agentHeaderProblem('bot ') === INVALID)
check('C3 the rule accepts an inner space', agentHeaderProblem('invoice bot') === null)
check(`C4 the rule accepts exactly ${AGENT_NAME_MAX_LEN} characters`, agentHeaderProblem('a'.repeat(AGENT_NAME_MAX_LEN)) === null)
check(`C5 the rule refuses ${AGENT_NAME_MAX_LEN + 1} characters`, agentHeaderProblem('a'.repeat(AGENT_NAME_MAX_LEN + 1)) === INVALID)
check('C6 the rule reads an absent header as missing, not invalid', agentHeaderProblem(null) === MISSING && agentHeaderProblem('') === MISSING)
check('C7 the example the error cites is itself valid', agentHeaderProblem(AGENT_NAME_EXAMPLE) === null)

// ---- F. the docs link reaches a real heading ----
// GitHub-style anchor, recomputed here and not imported: the bench must not
// agree with the code by construction.
const slug = title => title.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ /g, '-')
const apiDoc = readFileSync(new URL('../docs/API.md', import.meta.url), 'utf8')
const heading = apiDoc.split('\n').find(l => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').trim() === AGENT_DOC_HEADING)
check(`F1 docs/API.md has a heading "${AGENT_DOC_HEADING}"`, !!heading)
const docsUrl = agentDocsUrl('https://example.test')
check('F2 the docs link is built on the given origin and the served document path',
  docsUrl.startsWith(`https://example.test${API_DOC_PATH}#`), docsUrl)
check('F3 the anchor of the docs link is the one of that heading',
  docsUrl.split('#')[1] === slug(AGENT_DOC_HEADING), `${docsUrl.split('#')[1]} vs ${slug(AGENT_DOC_HEADING)}`)
check(`F4 docs/API.md names the header ${AGENT_HEADER} under that heading`,
  (apiDoc.split(heading ?? '\u0000')[1] ?? '').split(/\n#{1,3} /)[0].includes(AGENT_HEADER))

const pool = new pg.Pool({ connectionString: DB_URL })
const created = { users: [], keys: [] }

const call = async (path, { key, cookie, agent } = {}) => {
  const headers = {}
  if (key) headers.authorization = `Bearer ${key}`
  if (cookie) headers.cookie = cookie
  if (agent !== undefined) headers[AGENT_HEADER] = agent
  const res = await fetch(`${BASE}${path}`, { headers, redirect: 'manual' })
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch { /* reported via text */ }
  return { status: res.status, body, text }
}

/**
 * The journal row written for this key by the LAST call, once completed. Both
 * halves of the row land after the response: the INSERT is fire-and-forget and
 * the UPDATE follows the handler. So the bench waits for a NEW row (more rows
 * than before the call) that carries its status, with a ceiling — past it, the
 * newest row is returned as is, so the assertion shows what is missing.
 */
const LOG_SETTLE_MS = 3000
const LOG_POLL_MS = 50
const logCount = async keyId => (await pool.query('SELECT COUNT(*)::int AS n FROM api_key_requests WHERE api_key_id = $1', [keyId])).rows[0].n
const lastLog = async (keyId, countBefore) => {
  const read = async () => (await pool.query(
    `SELECT status, agent_name, denial_reason, denial_detail FROM api_key_requests
      WHERE api_key_id = $1 ORDER BY created_at DESC LIMIT 1`, [keyId])).rows[0] ?? null
  let row = null
  for (let waited = 0; waited < LOG_SETTLE_MS; waited += LOG_POLL_MS) {
    if (await logCount(keyId) > countBefore) { row = await read(); if (row?.status != null) break }
    await new Promise(r => setTimeout(r, LOG_POLL_MS))
  }
  return row ?? read()
}

const expectRefusal = (label, res, code, value) => {
  const expectedStatus = NEGATIVE ? 200 : 422
  check(`${label}: HTTP ${expectedStatus} + code ${code}`,
    res.status === expectedStatus && (NEGATIVE || res.body?.code === code),
    `HTTP ${res.status} — ${res.text.slice(0, 300)}`)
  if (NEGATIVE) return
  check(`${label}: field names the header`, res.body?.field === AGENT_HEADER, `field = ${res.body?.field}`)
  check(`${label}: error names the header and gives the example`,
    typeof res.body?.error === 'string' && res.body.error.includes(AGENT_HEADER) && res.body.error.includes(AGENT_NAME_EXAMPLE),
    res.body?.error)
  check(`${label}: docs link points at the served document, with the heading anchor`,
    res.body?.docs === agentDocsUrl(new URL(BASE).origin) || (res.body?.docs ?? '').endsWith(agentDocsUrl('')),
    `docs = ${res.body?.docs}`)
  if (value !== undefined) {
    // Quoted as a JSON string: a tab or a stray byte must be VISIBLE in the message.
    check(`${label}: error quotes the received value`, res.body.error.includes(JSON.stringify(value)), res.body?.error)
  }
}

try {
  const tag = crypto.randomBytes(4).toString('hex')
  const email = `bench-agent-header-${tag}@bench.invalid`
  const password = crypto.randomBytes(12).toString('hex')
  const user = await pool.query(
    `INSERT INTO users (email, name, password_hash, role, status)
     VALUES ($1, $2, $3, 'user', 'active') RETURNING id`,
    [email, `bench agent header ${tag}`, await bcrypt.hash(password, 4)]
  )
  const userId = user.rows[0].id
  created.users.push(userId)

  const raw = `syn_${crypto.randomBytes(24).toString('hex')}`
  const key = await pool.query(
    `INSERT INTO api_keys (user_id, name, key_prefix, key_hash, scopes, scopes_migrated_at, accounts_migrated_at)
     VALUES ($1, $2, $3, $4, $5::text[], NOW(), NOW()) RETURNING id`,
    [userId, 'bench agent header', raw.slice(0, 12), crypto.createHash('sha256').update(raw).digest('hex'), ['accounts:read']]
  )
  const keyId = key.rows[0].id
  created.keys.push(keyId)

  // ---- A. absent, then empty ----
  let before = await logCount(keyId)
  const absent = await call('/api/accounts', { key: raw })
  expectRefusal('A1 no header', absent, MISSING)
  const logAbsent = await lastLog(keyId, before)
  check("A2 the journal row of the refused call carries denial_reason = 'agent' and no agent_name",
    NEGATIVE ? logAbsent?.denial_reason == null : logAbsent?.denial_reason === 'agent' && logAbsent?.agent_name === null,
    JSON.stringify(logAbsent))
  const empty = await call('/api/accounts', { key: raw, agent: '' })
  expectRefusal('A3 empty header', empty, MISSING)

  // ---- B. invalid values, each quoted back ----
  const tooLong = 'a'.repeat(AGENT_NAME_MAX_LEN + 1)
  expectRefusal(`B1 ${AGENT_NAME_MAX_LEN + 1} characters`, await call('/api/accounts', { key: raw, agent: tooLong }), INVALID, tooLong)
  const tabbed = 'invoice\tbot'
  expectRefusal('B2 a control character (tab)', await call('/api/accounts', { key: raw, agent: tabbed }), INVALID, tabbed)
  // U+00E9 is a valid header byte string: it reaches the server as one Latin-1 byte.
  const accented = 'facture-\u00e9t\u00e9'
  before = await logCount(keyId)
  const nonAscii = await call('/api/accounts', { key: raw, agent: accented })
  expectRefusal('B3 a non-ASCII character', nonAscii, INVALID)
  const logInvalid = await lastLog(keyId, before)
  check('B4 the journal keeps the refused value as denial_detail, never as agent_name',
    NEGATIVE ? logInvalid?.denial_reason == null : logInvalid?.denial_reason === 'agent' && logInvalid?.agent_name === null && !!logInvalid?.denial_detail,
    JSON.stringify(logInvalid))

  // ---- D. a valid name passes and is kept ----
  const agent = `bench-agent-${tag}`
  before = await logCount(keyId)
  const granted = await call('/api/accounts', { key: raw, agent })
  check('D1 with a valid header the call passes (200)', granted.status === 200, `HTTP ${granted.status} — ${granted.text.slice(0, 200)}`)
  const logGranted = await lastLog(keyId, before)
  check('D2 the journal row carries the agent name, untouched',
    logGranted?.agent_name === agent && logGranted?.denial_reason === null, JSON.stringify(logGranted))
  const maxName = 'b'.repeat(AGENT_NAME_MAX_LEN)
  before = await logCount(keyId)
  const atMax = await call('/api/accounts', { key: raw, agent: maxName })
  const logMax = await lastLog(keyId, before)
  check(`D3 a ${AGENT_NAME_MAX_LEN}-character name passes and is stored whole`,
    atMax.status === 200 && logMax?.agent_name === maxName, `HTTP ${atMax.status} — ${JSON.stringify(logMax)}`)

  // ---- E. a browser session is not concerned ----
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`)
  const csrfCookie = (csrfRes.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ')
  const { csrfToken } = await csrfRes.json()
  const loginRes = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: csrfCookie },
    body: new URLSearchParams({ csrfToken, email, password, json: 'true' }),
  })
  const cookie = [csrfCookie, ...(loginRes.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0])].join('; ')
  check('E0 the throwaway user can log in (the session arm measures something)', /session-token/.test(cookie), `HTTP ${loginRes.status}`)
  const session = await call('/api/accounts', { cookie })
  check('E1 a browser session without the header still gets 200', session.status === 200, `HTTP ${session.status}`)
  const sessionAgent = await call('/api/accounts', { cookie, agent: 'x'.repeat(AGENT_NAME_MAX_LEN + 1) })
  check('E2 a browser session with an invalid header is not judged on it (200)', sessionAgent.status === 200, `HTTP ${sessionAgent.status}`)

  // ---- G. every bench that sends a key sends the header, from the constant ----
  // Read from the source: a bench that spells `Bearer ${…}` without reading
  // AGENT_HEADER would now fail on every call, or worse, retype the name.
  const scriptsDir = new URL('./', import.meta.url)
  const senders = readdirSync(scriptsDir).filter(f => f.endsWith('.mjs') && f !== 'check-api-agent-header.mjs')
    .filter(f => /Bearer \$\{/.test(readFileSync(new URL(f, scriptsDir), 'utf8')))
  const silent = senders.filter(f => {
    const src = readFileSync(new URL(f, scriptsDir), 'utf8')
    return !src.includes('AGENT_HEADER') || /['"]X-Agent-Name['"]/.test(src)
  })
  check(`G1 the ${senders.length} benches that send a key read AGENT_HEADER and never retype it`,
    senders.length > 0 && silent.length === 0, silent.join(', '))
} finally {
  for (const id of created.keys) await pool.query('DELETE FROM api_keys WHERE id = $1', [id]).catch(() => {})
  for (const id of created.users) await pool.query('DELETE FROM users WHERE id = $1', [id]).catch(() => {})
  await pool.end()
}

if (NEGATIVE) {
  if (failures.length) { console.log(`\nnegative control: ${failures.length} assertion(s) fell, as expected`); process.exit(0) }
  console.error('\nSILENT NEGATIVE CONTROL: the header read as optional and the bench stays green — it measures nothing')
  process.exit(1)
}
if (failures.length) { console.error(`\n${failures.length} failure(s)`); process.exit(1) }
console.log('\nagent header: OK')
