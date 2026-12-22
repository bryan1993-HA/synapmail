#!/usr/bin/env node
/**
 * Bench of lots R1 and R2 (lane `reply-threading`): the threading headers come out in ONE shape,
 * and a reply builds its own from them.
 *
 * `In-Reply-To` and `References` reach the product from three sources — mailparser (a string
 * or an ARRAY of `<id>`), the IMAP envelope (a raw string) and a raw header section (folded
 * over lines) — and leave it in the shape `POST /api/messages/send` accepts, so that a reader
 * copies them without transforming: `<id>` tokens one space apart, in header order, `null`
 * when the header is absent. Pure functions, no IMAP, no database:
 *
 *   A. `normalizeReferences` — string, array, folded, glued tokens, bare text, absent, empty.
 *   B. `normalizeInReplyTo` — one `<id>`, the FIRST when a broken header names several, null.
 *   C. `replyThreading` (R2) — what a reply to a read message sends: `inReplyTo` = the source's
 *      Message-ID, `references` = the source's chain then that Message-ID, each id once, order
 *      kept; a source without a Message-ID yields null (never the uid, never an invented id).
 *
 *   node --experimental-strip-types --no-warnings scripts/check-reply-headers.mjs
 *
 * Red before R1 (`lib/replyHeaders.ts` absent) and before R2 (`replyThreading` absent), green
 * after — the proofs are in PROGRESS.md.
 */
import './alias-resolver.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const failures = []
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n       got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
  if (!ok) failures.push(label)
}

const { normalizeReferences, normalizeInReplyTo, replyThreading } = await import(pathToFileURL(join(ROOT, 'lib/replyHeaders.ts')).href)

console.log('A. normalizeReferences')
check('a string of two ids keeps them in order, one space apart', normalizeReferences('<a@h> <b@h>'), '<a@h> <b@h>')
check('an array (mailparser) is joined the same way', normalizeReferences(['<a@h>', '<b@h>', '<c@h>']), '<a@h> <b@h> <c@h>')
check('a folded raw header (CRLF + whitespace) is unfolded', normalizeReferences('<a@h>\r\n <b@h>\r\n\t<c@h>'), '<a@h> <b@h> <c@h>')
check('several spaces or tabs between ids become one space', normalizeReferences('<a@h>   \t <b@h>'), '<a@h> <b@h>')
check('glued ids (no space) are split', normalizeReferences('<a@h><b@h>'), '<a@h> <b@h>')
check('a duplicate is KEPT: the header is reported as it is, the reply builder dedupes', normalizeReferences('<a@h> <b@h> <a@h>'), '<a@h> <b@h> <a@h>')
check('bare text without brackets is not an id: null, never an invented default', normalizeReferences('Your message of Monday'), null)
check('absent (undefined) is null', normalizeReferences(undefined), null)
check('absent (null) is null', normalizeReferences(null), null)
check('an empty string is null, never ""', normalizeReferences(''), null)
check('an empty array is null', normalizeReferences([]), null)

console.log('B. normalizeInReplyTo')
check('one id with brackets, as is', normalizeInReplyTo('<a@h>'), '<a@h>')
check('surrounding whitespace is dropped', normalizeInReplyTo('  <a@h>\r\n'), '<a@h>')
check('a header naming several parents gives the FIRST (what the thread id already used)', normalizeInReplyTo('<a@h> <b@h>'), '<a@h>')
check('absent is null', normalizeInReplyTo(undefined), null)
check('empty is null', normalizeInReplyTo(''), null)
check('bare text is null', normalizeInReplyTo('abc'), null)

console.log('C. replyThreading — the headers of a reply, from the message it answers')
const SRC = { uid: '167869', messageId: '<reply-1@h>', inReplyTo: '<root@h>', references: '<root@h>' }
check('source with references: inReplyTo = its Message-ID, references = chain + Message-ID',
  replyThreading(SRC), { inReplyTo: '<reply-1@h>', references: '<root@h> <reply-1@h>' })
check('source without references: references = the Message-ID alone',
  replyThreading({ ...SRC, references: null }), { inReplyTo: '<reply-1@h>', references: '<reply-1@h>' })
check('source whose chain already names its own id: no duplicate, the id ends the chain',
  replyThreading({ ...SRC, references: '<root@h> <reply-1@h> <x@h>' }), { inReplyTo: '<reply-1@h>', references: '<root@h> <x@h> <reply-1@h>' })
check('a duplicate inside the chain is written once, first position kept',
  replyThreading({ ...SRC, references: '<root@h> <x@h> <root@h>' }), { inReplyTo: '<reply-1@h>', references: '<root@h> <x@h> <reply-1@h>' })
check('a Message-ID without brackets is not an identifier: null',
  replyThreading({ ...SRC, messageId: 'reply-1@h', references: null }), null)
check('source without a Message-ID: null — the reply sends NO threading header, never the uid',
  replyThreading({ uid: '167869', references: '<root@h>' }), null)
check('source with an empty Message-ID: null', replyThreading({ ...SRC, messageId: '' }), null)
check('the result never names the uid', JSON.stringify(replyThreading(SRC)).includes(SRC.uid), false)

if (failures.length) { console.error(`\n${failures.length} failure(s)`); process.exit(1) }
console.log('\nOK — In-Reply-To and References come out in the shape the send route accepts, and a reply builds its own from them')
