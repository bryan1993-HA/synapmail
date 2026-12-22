#!/usr/bin/env node
/**
 * Bench of lot R2 (lane `reply-threading`): `lib/smtp.ts` hands `In-Reply-To` and `References`
 * to nodemailer exactly as the API received them.
 *
 * Decision 4 of GOAL.md: the client builds the chain (`lib/replyHeaders.ts` `replyThreading`),
 * the server sends what it is given — a `references` that does not name `inReplyTo` is NOT
 * repaired in silence, an absent header is absent, nothing is invented. The REAL `sendMail` runs;
 * only `nodemailer` is replaced, for `lib/smtp.ts` alone, by a `jsonTransport` (the fake transport
 * nodemailer ships: it serialises the message it would send instead of opening a connection). No
 * SMTP server is reached. The `raw` MIME `sendMail` returns for the Sent folder is checked too.
 *
 *   node --experimental-strip-types --no-warnings scripts/check-send-threading.mjs
 */
import './alias-resolver.mjs'
// lib/smtp.ts calls require() (nodemailer/lib/mail-composer): this hook shims it for Node's ESM loader.
import './lib/ts-resolve.mjs'
import { registerHooks } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import nodemailer from 'nodemailer'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
for (const file of ['../.env', '../.env.local']) {
  const path = new URL(file, import.meta.url)
  if (!existsSync(path)) continue
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
}
if (!process.env.ENCRYPTION_KEY) { console.error('HARNESS: ENCRYPTION_KEY is not set'); process.exit(2) }

const failures = []
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`)
  if (!ok) failures.push(label)
}

// ---- the fake transport: nodemailer's own jsonTransport, for lib/smtp.ts only
// (a `data:` module cannot resolve a bare specifier, so the real module is handed over here)
globalThis.__sendBench = { transports: [], sent: [], real: nodemailer }
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'nodemailer' || !context.parentURL?.endsWith('/lib/smtp.ts')) return next(specifier, context)
    const code = `const { real, transports, sent } = globalThis.__sendBench
export default { ...real, createTransport: opts => {
  transports.push(opts)
  const transport = real.createTransport({ jsonTransport: true })
  const deliver = transport.sendMail.bind(transport)
  transport.sendMail = async mail => { const info = await deliver(mail); sent.push(JSON.parse(info.message)); return info }
  return transport
} }`
    return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true }
  },
})

const { encrypt } = await import(pathToFileURL(join(ROOT, 'lib/encrypt.ts')).href)
const { sendMail } = await import(pathToFileURL(join(ROOT, 'lib/smtp.ts')).href)

const CONFIG = {
  smtpHost: 'smtp.bench.invalid', smtpPort: 587, smtpSecure: false,
  username: 'bench@bench.invalid', passwordEncrypted: encrypt('bench-password'),
}
const BASE = { from: 'bench@bench.invalid', to: ['peer@bench.invalid'], subject: 'Re: bench', html: '<p>reply</p>' }

const headerOf = (raw, name) => {
  const head = raw.toString().split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ')
  return head.split(/\r?\n/).find(l => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? null
}
const send = async options => {
  const { raw } = await sendMail(CONFIG, options)
  const { transports, sent } = globalThis.__sendBench
  return { transport: transports.at(-1), received: sent.at(-1), raw }
}

console.log('A. what nodemailer receives — the fields of the API body, untouched')
{
  const options = { ...BASE, inReplyTo: '<reply-1@h>', references: '<root@h> <reply-1@h>' }
  const { transport, received, raw } = await send(options)
  check('the transport is built from the account settings (host, port, user)',
    [transport.host, transport.port, transport.auth.user], [CONFIG.smtpHost, CONFIG.smtpPort, CONFIG.username])
  check('the transport receives inReplyTo as given', received.inReplyTo, options.inReplyTo)
  check('the transport receives references as given', received.references, options.references)
  check('raw MIME: In-Reply-To = the inReplyTo given', headerOf(raw, 'In-Reply-To'), '<reply-1@h>')
  check('raw MIME: References = the references given, one line, one space apart', headerOf(raw, 'References'), '<root@h> <reply-1@h>')
}
console.log('B. no silent repair — the server sends the chain the client built')
{
  const { received, raw } = await send({ ...BASE, inReplyTo: '<reply-1@h>', references: '<other@h>' })
  check('a references that does not name inReplyTo reaches the transport as given', received.references, '<other@h>')
  check('and goes out as given', headerOf(raw, 'References'), '<other@h>')
  check('and In-Reply-To is still the one given', headerOf(raw, 'In-Reply-To'), '<reply-1@h>')
}
console.log('C. nothing invented')
{
  const { received, raw } = await send(BASE)
  check('no inReplyTo given: the transport gets none', 'inReplyTo' in received, false)
  check('no inReplyTo given: no In-Reply-To header', headerOf(raw, 'In-Reply-To'), null)
  check('no references given: no References header', headerOf(raw, 'References'), null)
  check('the uid never appears as a threading header', /^(In-Reply-To|References):\s*\d+\s*$/im.test(raw.toString()), false)
}

if (failures.length) { console.error(`\n${failures.length} failure(s)`); process.exit(1) }
console.log('\nOK — lib/smtp.ts hands In-Reply-To and References to nodemailer exactly as received')
