// Fails when something that looks like a secret or like it belongs to a real person is about to be committed.
// It only knows what such things look like. The one thing it looks up is who is running it, so your own name, address and folders stay out too.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
/** Words and runs of characters that nobody gets from a real service. */
const MADE_UP = /example|fake|test|made|secret|correct|wrong|replaced|leftover|removed|hunter2|work|your|abcd|1234|1122|3210|0{4}|1{4}|2{4}|x{4}|\*{2}|\.{3}|…/i

const KEYS = [
  /\bsk-ant-[\w-]{20,}/g, /\bsk-(?:proj-)?\w{32,}/g, /\b[sr]k_live_\w{16,}/g, /\bGOCSPX-[\w-]{20,}/g, /\bgh[pousr]_\w{30,}/g, /\bgithub_pat_\w{30,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[\w-]{35}/g, /\bya29\.[\w-]{20,}/g, /\b1\/\/0[\w-]{30,}/g,
  /\bsbp_[0-9a-f]{40}/g, /\bsb_secret_\w{20,}/g, /\bxox[abprs]-[\w-]{20,}/g, /\b(?:AC|SK|MG|PN)[0-9a-f]{32}\b/g, /\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{20,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----\s+\S{20,}/g, /\bpostgres(?:ql)?:\/\/[^\s:/]+:[^\s@]{6,}@[\w.-]+/g,
]
const GOOGLE_APP = /\b\d{9,}-[a-z0-9]{8,}\.apps\.googleusercontent\.com|\bproject(?:Id|Number)?[=:]["' ]*\d{9,}/g
const EMAIL = /[\w.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi
/** Reserved for examples, or addresses of machines. Gmail gives nobody a name shorter than six letters. */
const NOBODY = /@(?:[\w.-]+\.)?(?:test|example|invalid|localhost|example\.(?:com|org|net))$|^(?:noreply|no-reply|mailer-daemon|git)@|^[a-z0-9]{1,5}@gmail\.com$|@(?:[\w-]+\.)*calendar\.google\.com$|\.(?:png|jpe?g|svg|[mc]?[jt]sx?|css|json|internal)$/i
const PHONE = /(?<![\w./=-])(?:\+\d[\d ().-]{8,17}\d|\(\d{3}\) ?\d{3}[ .-]\d{4}|\d{3}[-.]\d{3}[-.]\d{4})(?![\w/-])/g
/** Numbers kept free for films and examples: 555 in North America, 020 7946 0 and 07700 900 in Britain, 030 23125 in Germany. Then two that phone companies show for a hidden caller, the one the registry for business texting writes from, and the IRS. */
const NO_ONES_NUMBER = /^1?\d{3}555\d{4}$|^1?555\d{7}$|^44(?:2079460|7700900)\d{3}$|^493023125\d{3}$|^(\d)\1+$|^7378742833$|^86282452253$|^19152782000$|^8008294933$/
const HOME = /(?:\/Users|\/home)\/(?!you\b|me\b|name\b|user\b|Shared\b)[\w.-]+\/|[A-Z]:\\+Users\\+(?!you\b|name\b)[\w.-]+|\/private\/(?:tmp|var)\/[\w-]+|\/var\/folders\/\w+/g

/** Who runs this, as far as this computer knows. Nothing of it is written down anywhere. */
export function thisPerson() {
  if (process.env.CI) return []
  const git = key => { try { return execFileSync('git', ['config', key], { cwd: root, encoding: 'utf8' }).trim() } catch { return '' } }
  const common = /^(?:root|admin|user|guest|runner|developer|ubuntu)$/i
  return [os.userInfo().username, git('user.name'), git('user.email')].filter(v => v.length > 4 && !common.test(v))
}

/** Everything suspicious in one text, as { line, what, value }. */
export function problemsIn(text, people = []) {
  const found = [], seen = []
  const each = (pattern, what, ok = () => false) => {
    for (const { 0: value, index } of text.matchAll(pattern)) {
      // The end of a database address also looks like an email address. Once is enough.
      if (ok(value) || seen.some(([from, to]) => index >= from && index < to)) continue
      seen.push([index, index + value.length])
      found.push({ what, value, line: text.slice(0, index).split('\n').length })
    }
  }
  for (const key of KEYS) each(key, 'a key or password', v => MADE_UP.test(v))
  each(GOOGLE_APP, 'a Google project or client ID', v => MADE_UP.test(v))
  each(EMAIL, 'an email address that could be real', v => NOBODY.test(v))
  each(PHONE, 'a phone number that could be real', v => NO_ONES_NUMBER.test(v.replace(/\D/g, '')))
  each(HOME, 'a folder on somebody\'s computer')
  for (const who of people) each(new RegExp(`(?<![a-z0-9])${who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'gi'), 'your own name or address')
  return found
}

/** What git has or would add. A copy without git is read as it is. */
function files() {
  try { return execFileSync('git', ['ls-files', '-coz', '--exclude-standard'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean) }
  catch { return fs.readdirSync(root, { recursive: true }).map(String).filter(f => !/^(?:node_modules|dist|data)(?:$|[\\/])/.test(f)) }
}

if (process.argv[1] === import.meta.filename) {
  const people = thisPerson()
  let count = 0
  const say = (where, { what, value }) => { count++; console.error(`${where}  ${what}: ${value.length > 12 ? `${value.slice(0, 5)}...${value.slice(-3)}` : value}`) }
  for (const file of new Set(files())) {
    for (const p of problemsIn(file, people)) say(file, p)
    // Checksums of packages, and the licences of others with who wrote them (scripts/notices.mjs).
    if (['package-lock.json', 'THIRD-PARTY-NOTICES.txt'].includes(file)) continue
    let raw
    try { raw = fs.readFileSync(path.join(root, file)) } catch { continue }
    if (!raw.includes(0)) for (const p of problemsIn(raw.toString('utf8'), people)) say(`${file}:${p.line}`, p)
  }
  if (count) { console.error(`\n${count} to look at. Use made-up values: name@example.com, (415) 555-0123, a key with "example" in it.`); process.exit(1) }
  console.log('Nothing private found.')
}
