import crypto from 'node:crypto'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkCode, checkPassword, codeOf, cookie, fingerprint, hashPassword, knownBrowser, linkWorks, network, newCodeApp, newKnown, newLink, newRecoveryCodes, newSession, newStep, newToken, provedLately, sessionWorks, startTry, stepWorks, takeLink, tryKeys, tryWorked, weakPassword,
  type Link, type Step, type Tries,
} from '../server/services/sign-in.ts'

const MINUTE = 60_000, DAY = 86_400_000, NOW = 1_770_000_000_000
const seeded = (seed: number) => { const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }; return (n: number) => Math.floor(next() * n) }
afterEach(() => { vi.restoreAllMocks() })

describe('password', () => {
  it('takes the right one only, and keeps nothing of it', async () => {
    const kept = await hashPassword('correct horse battery')
    expect(kept).toMatch(/^scrypt\$32768\$8\$3\$[\w-]{22}\$[\w-]{43}$/)
    for (const [typed, right] of [['correct horse battery', true], ['Correct horse battery', false], ['correct horse battery ', false], ['', false], [kept, false]] as const) expect(await checkPassword(typed, kept), typed).toBe(right)
    expect(await hashPassword('correct horse battery')).not.toBe(kept)
  }, 30_000)
  it('is the same from every keyboard', async () => {
    expect(await checkPassword('cafe\u0301 au lait 99', await hashPassword('caf\u00e9 au lait 99'))).toBe(true)
  }, 30_000)
  it('goes by the settings it was kept with', async () => {
    const salt = Buffer.alloc(16, 7), key = crypto.scryptSync('an older password', salt, 32, { N: 1024, r: 8, p: 1 })
    expect(await checkPassword('an older password', `scrypt$1024$8$1$${salt.toString('base64url')}$${key.toString('base64url')}`)).toBe(true)
  })
  it('does the same work for somebody who is not there', async () => {
    const kept = await hashPassword('correct horse battery'), work = vi.spyOn(crypto, 'scrypt')
    expect(await checkPassword('anything at all', kept)).toBe(false)
    expect(await checkPassword('anything at all', null)).toBe(false)
    const [there, nobody] = work.mock.calls.map(([password, salt, length, cost]) => ({ password, salt: (salt as Buffer).length, length, cost }))
    expect(nobody).toEqual(there)
  }, 30_000)
  it('stays calm when a thousand come at once: two at a time, twenty wait, the rest hears it right away', async () => {
    const real = crypto.scrypt as (...args: any[]) => void
    let now = 0, most = 0, finished = 0, turnedAwayFirst = true
    // The real one, with small settings: how many at once is what counts here.
    vi.spyOn(crypto, 'scrypt').mockImplementation(((password: any, salt: any, length: any, _: any, done: any) => { most = Math.max(most, ++now); real(password, salt, length, { N: 4096 }, (err: any, key: any) => { now--; finished++; done(err, key) }) }) as any)
    const all = await Promise.allSettled(Array.from({ length: 1000 }, (_, i) => checkPassword(`guess ${i}`, null).catch(err => { turnedAwayFirst &&= finished === 0; throw err })))
    const away = all.filter(r => r.status === 'rejected')
    expect(away).toHaveLength(978)
    expect(away[0].reason).toMatchObject({ status: 503, code: 'busy', message: expect.stringMatching(/Try again in a moment/) })
    expect([most, turnedAwayFirst]).toEqual([2, true])
    // And everything goes on afterwards.
    expect(await Promise.all(Array.from({ length: 5 }, () => checkPassword('x', null)))).toEqual([false, false, false, false, false])
    expect(most).toBe(2)
  }, 30_000)
  it('does not lose a place when something goes wrong', async () => {
    for (let i = 0; i < 5; i++) await expect(checkPassword('x', 'scrypt$3$8$1$AAAA$AAAA')).rejects.toThrow()
    expect(await checkPassword('x', null)).toBe(false)
  }, 30_000)

  const about = ['Kim Example', 'kim.example@example.com', 'Blue Door Bakery']
  it.each(['correct horse battery', 'violet-kettle-7-orbit', 'Tr0ub4dor&3xyzPlum', 'ünsere Straße im März', '我喜欢在星期天早上喝茶看书', 'my door is painted yellow', 'my family eats cheese on sunday'])('takes "%s"', password => { expect(weakPassword(password, about)).toBeNull() })
  it.each([
    ['short', /at least 12/], ['elevenchars', /at least 12/], ['x1'.repeat(101), /at most 200/], ['aaaaaaaaaaaaaaaa', /easy/], ['password1234', /easy/], ['PassWord!!!2024', /easy/], ['qwertyuiop123456', /easy/], ['123456789012', /easy/], ['0987654321098', /easy/], ['abcdefghijklmnop', /easy/], ['1q2w3e4r5t6y', /easy/], ['iloveyou12345', /easy/], ['administrator1', /easy/], ['Summer2024!!', /easy/], ['liverpool1234', /easy/], ['Charlie12345', /easy/], ['unbelievable', /easy/], ['Manchester123!', /easy/], ['chocolate2024', /easy/], ['hellohellohello', /easy/], ['asdfasdfasdfasdf', /easy/], ['            ', /easy/],
    ['kimexample2024', /Leave out/], ['KIM.example@example.com', /Leave out/], ['bluedoorbakery1', /Leave out/], ['Blue Door Bakery 24', /Leave out/],
  ])('does not take "%s"', (password, why) => { expect(weakPassword(password, about)).toMatch(why) })
  it('does without a name or business', () => { expect(weakPassword('correct horse battery', [null, undefined, '', '-'])).toBeNull() })
})

describe('six digits', () => {
  /** The same once more, the long way: letters to one big number, and the code from the text of the hash. */
  function slowCode(secret: string, ms: number) {
    let n = 0n
    for (const l of secret) n = n * 32n + BigInt('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(l))
    const key = Buffer.from(n.toString(16).padStart(40, '0'), 'hex'), hash = crypto.createHmac('sha1', key).update(Buffer.from(Math.floor(ms / 30_000).toString(16).padStart(16, '0'), 'hex')).digest('hex'), from = parseInt(hash[39], 16) * 2
    return ((parseInt(hash.slice(from, from + 8), 16) % 2 ** 31) % 1e6).toString().padStart(6, '0')
  }
  it('are the ones of the standard', () => {
    // RFC 6238, appendix B, the last six digits.
    for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']] as const) expect(codeOf('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', Math.floor(seconds / 30))).toBe(code)
  })
  it('come out the same as the long way, for random keys and times', () => {
    const dice = seeded(1)
    for (let i = 0; i < 300; i++) { const { secret } = newCodeApp('Acme', 'kim@example.com'), at = dice(2 ** 31) * 1000; expect(secret).toMatch(/^[A-Z2-7]{32}$/); expect(codeOf(secret, Math.floor(at / 30_000))).toBe(slowCode(secret, at)) }
  })
  it('come with an address for the picture that apps understand', () => {
    const { secret, link } = newCodeApp('Blue Door & Co: Bakery', 'kim+x@example.com'), url = new URL(link)
    expect([url.protocol, url.host, decodeURIComponent(url.pathname), url.searchParams.get('secret'), url.searchParams.get('issuer')]).toEqual(['otpauth:', 'totp', '/Blue Door & Co: Bakery:kim+x@example.com', secret, 'Blue Door & Co: Bakery'])
  })
  it('work once each, half a minute off, and never go back, whatever the clock does', () => {
    const dice = seeded(2)
    for (let world = 0; world < 40; world++) {
      const secret = Array.from({ length: 32 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[dice(32)]).join('')
      let row = { totp: secret as string | null, totpLast: null as number | null, recovery: [] as string[] }, server = NOW + dice(1e9), newest = 0
      for (let i = 0; i < 40; i++) {
        // Time goes on, sometimes the clock is put back or ahead. The phone is off by up to a minute and a half.
        server += dice(6) ? dice(70_000) : (dice(3) - 1) * dice(DAY)
        const step = Math.floor(server / 30_000), phone = step + dice(7) - 3, typed = codeOf(secret, phone), right = Math.abs(phone - step) <= 1 && phone > newest
        const got = checkCode(row, dice(2) ? typed : `${typed.slice(0, 3)} ${typed.slice(3)}`, server)
        expect(got, `world ${world}, try ${i}`).toEqual(right ? { totpLast: phone } : null)
        if (got) { row = { ...row, ...got }; newest = phone }
      }
    }
  })
  it('are nothing without an app, and nothing else goes for them', () => {
    const { secret } = newCodeApp('Acme', 'kim@example.com'), good = codeOf(secret, Math.floor(NOW / 30_000))
    expect(checkCode({ totp: null, totpLast: null, recovery: [] }, good, NOW)).toBeNull()
    for (const typed of ['', ' ', good.slice(1), `${good}0`, `0${good}`, 'abcdef', `${good}\n${good}`, '-1', '1e5', '٠١٢٣٤٥']) expect(checkCode({ totp: secret, totpLast: null, recovery: [] }, typed, NOW), typed).toBeNull()
  })
  it('have eight others for a lost phone, once each and in any order', () => {
    const { codes, kept } = newRecoveryCodes(), { secret } = newCodeApp('Acme', 'kim@example.com'), dice = seeded(3)
    expect(new Set(codes).size).toBe(8)
    for (const c of codes) { expect(c).toMatch(/^([a-z2-7]{4}-){3}[a-z2-7]{4}$/); expect(kept.join()).not.toContain(c.replaceAll('-', '')) }
    let row = { totp: secret as string | null, totpLast: null as number | null, recovery: kept }
    for (const [i, code] of [...codes].sort(() => dice(2) - 0.5).entries()) {
      const got = checkCode(row, [code, code.toUpperCase(), code.replaceAll('-', ' '), ` ${code} `][dice(4)], NOW)
      expect(got).toMatchObject({ recovery: expect.any(Array) })
      row = { ...row, ...got }
      expect(row.recovery).toHaveLength(7 - i)
      expect(checkCode(row, code, NOW)).toBeNull()
    }
  })
})

describe('sessions and steps', () => {
  it('has a new secret every time, and only its fingerprint in the row', () => {
    const made = [newSession('kim', { device: 'Chrome on Windows', ip: '192.0.2.1' }), newSession('kim', { device: null, ip: null }), newStep('kim'), newLink('invite', 'kim', 'owner')]
    expect(new Set(made.map(m => m.token)).size).toBe(4)
    for (const { token, row } of made) { expect(token).toMatch(/^[\w-]{43}$/); expect(JSON.stringify(row)).not.toContain(token); expect(Object.values(row)).toContain(fingerprint(token)) }
  })
  it('lasts 14 days unused and 30 in all, as written out by hand, at random times', () => {
    const dice = seeded(4)
    for (let i = 0; i < 3000; i++) {
      const { row } = newSession('kim', { device: null, ip: null }, NOW), now = NOW + dice(40 * DAY), s = { ...row, seenAt: NOW + dice(now - NOW + 1) }
      expect(sessionWorks(s, now)).toBe(now - NOW < 30 * DAY && now - s.seenAt < 14 * DAY)
      expect(provedLately(row, now)).toBe(now - NOW < 15 * MINUTE)
    }
    expect(sessionWorks(undefined)).toBe(false)
  })
  it('gets no longer life from a clock that was ahead, and survives a small correction', () => {
    for (const ahead of [DAY, 365 * DAY]) {
      const { row } = newSession('kim', { device: null, ip: null }, NOW + ahead), step = newStep('kim', NOW + ahead).row, { row: link } = newLink('invite', 'kim', 'owner', NOW + ahead)
      expect([sessionWorks(row, NOW), provedLately(row, NOW), stepWorks(step, NOW), linkWorks(link, { role: 'member', status: 'invited' }, { role: 'owner', status: 'active' }, NOW)]).toEqual([false, false, false, false])
    }
    const { row } = newSession('kim', { device: null, ip: null }, NOW)
    expect([sessionWorks(row, NOW - 2 * MINUTE), provedLately(row, NOW - 2 * MINUTE), stepWorks(newStep('kim', NOW).row, NOW - 2 * MINUTE)]).toEqual([true, true, true])
    expect(provedLately({ ...row, provedAt: null }, NOW)).toBe(false)
  })
  it('gives half a sign-in five minutes and five tries', () => {
    const { row } = newStep('kim', NOW)
    expect([0, 4, 5, 6].map(tries => stepWorks({ ...row, tries }, NOW))).toEqual([true, true, false, false])
    expect([5 * MINUTE - 1, 5 * MINUTE].map(later => stepWorks(row, NOW + later))).toEqual([true, false])
    expect(stepWorks(undefined)).toBe(false)
  })
  it('names its cookies so that a browser holds them to one address', () => {
    expect(cookie('crm', true)).toEqual({ name: '__Host-crm', options: { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' } })
    expect(cookie('crm-step', false)).toMatchObject({ name: 'crm-step', options: { httpOnly: true, secure: false } })
  })
})

describe('links', () => {
  const open = () => { const db = new Database(':memory:'); db.exec('create table links (token_hash text not null unique, kind text, member_id text, by_id text, created_at integer, expires_at integer not null, used_at integer, revoked_at integer)'); return db }
  const save = (db: Database.Database, l: Link) => { db.prepare('insert into links values (@tokenHash, @kind, @memberId, @byId, @createdAt, @expiresAt, @usedAt, @revokedAt)').run(l) }
  const get = (db: Database.Database) => (sql: string, ...values: (string | number)[]) => db.prepare(sql).get(...values)
  const statuses = ['invited', 'active', 'paused', 'leaving', 'left'] as const, roles = ['owner', 'admin', 'member'] as const

  it('works for whom and as long as it should, for every mix of them', () => {
    const dice = seeded(5), pick = <T>(l: readonly T[]) => l[dice(l.length)], db = open()
    let good = 0
    for (let i = 0; i < 6000; i++) {
      const kind = pick(['invite', 'reset'] as const), { token, row } = newLink(kind, 'kim', 'sam', NOW), now = NOW + dice(kind === 'invite' ? 9 * DAY : 2 * DAY)
      const link: Link = { ...row, usedAt: dice(5) ? null : pick([0, NOW]), revokedAt: dice(5) ? null : NOW }, person = { role: pick(roles), status: dice(3) ? (kind === 'invite' ? 'invited' : 'active') as 'active' : pick(statuses) }, by = { role: pick(roles), status: dice(3) ? 'active' as const : pick(statuses) }
      const fresh = link.usedAt === null && link.revokedAt === null && now - NOW < (kind === 'invite' ? 7 : 1) * DAY
      // Only an owner makes owners and admins.
      const allowed = by.status === 'active' && ({ owner: ['owner', 'admin', 'member'], admin: ['member'], member: [] as string[] })[by.role].includes(person.role), right = person.status === (kind === 'invite' ? 'invited' : 'active')
      expect(linkWorks(link, person, by, now)).toBe(fresh && allowed && right)
      if (linkWorks(link, person, by, now)) good++
      save(db, link)
      expect(takeLink(get(db), token, now)).toBe(fresh)
      expect(takeLink(get(db), token, now), 'a second time').toBe(false)
    }
    expect(good).toBeGreaterThan(200)
    expect(linkWorks(undefined, { role: 'member', status: 'invited' }, { role: 'owner', status: 'active' })).toBe(false)
    const { row } = newLink('invite', 'kim', 'sam')
    expect([linkWorks(row, undefined, { role: 'owner', status: 'active' }), linkWorks(row, { role: 'member', status: 'invited' }, undefined)]).toEqual([false, false])
  }, 30_000)
  it('is not used up by looking, and only once by using', () => {
    const db = open(), { token, row } = newLink('invite', 'kim', 'sam', NOW)
    save(db, row)
    for (let i = 0; i < 20; i++) expect(linkWorks(row, { role: 'member', status: 'invited' }, { role: 'admin', status: 'active' }, NOW + i)).toBe(true)
    expect(Array.from({ length: 10 }, () => takeLink(get(db), token, NOW + 5)).filter(Boolean)).toHaveLength(1)
    expect(db.prepare('select used_at from links').pluck().get()).toBe(NOW + 5)
  })
  it('cannot be guessed, cut short or read from the database', () => {
    const db = open(), { token, row } = newLink('reset', 'kim', 'sam', NOW)
    save(db, row)
    for (const wrong of ['', token.slice(1), `${token}x`, token.toLowerCase(), ` ${token}`, row.tokenHash, newToken(), '%', "' or 1 = 1 --"]) expect(takeLink(get(db), wrong, NOW), wrong).toBe(false)
    expect(takeLink(get(db), token, NOW)).toBe(true)
  })
})

describe('wrong tries', () => {
  it('waits as counted on paper, for random tries at random times', () => {
    const dice = seeded(6)
    for (let world = 0; world < 80; world++) {
      let person: Tries[] = [], address: Tries[] = [], now = NOW
      /** When every wrong try was that still counts: nine at most, and every quiet quarter of an hour forgets one. */
      let paper: number[] = [], window: number[] = []
      const pause = (n: number) => (n < 5 ? 0 : [1, 2, 4, 8, 15][Math.min(n - 5, 4)] * MINUTE)
      for (let i = 0; i < 80; i++) {
        now += [0, dice(MINUTE), dice(5 * MINUTE), dice(20 * MINUTE), 15 * MINUTE, dice(120 * MINUTE)][dice(6)]
        const last = paper.at(-1) ?? 0, free = last + pause(paper.length)
        for (let quiet = free + 15 * MINUTE; paper.length && now >= quiet; quiet += 15 * MINUTE) paper.shift()
        const wait = Math.max(0, paper.length ? free - now : 0), one = startTry(['person:x'], person, now)
        expect(one.wait, `person, world ${world}, try ${i}`).toBe(wait)
        if (!wait) { paper.push(now); if (paper.length > 9) paper.shift(); person = one.rows }
        if (dice(12) === 0 && !wait) { person = tryWorked(person, true); paper = [] }

        if (window.length && now >= window[0] + 15 * MINUTE) window = []
        const full = window.length >= 20 ? window[0] + 15 * MINUTE - now : 0, other = startTry(['address:x'], address, now)
        expect(other.wait, `address, world ${world}, try ${i}`).toBe(full)
        if (!full) { window.push(now); address = other.rows }
      }
    }
  })
  it('is 5 free, then 1, 2, 4, 8 and 15 minutes', () => {
    let rows: Tries[] = [], now = NOW
    const waits = Array.from({ length: 12 }, () => { rows = startTry(['person:x'], rows, now).rows; const { wait } = startTry(['person:x'], rows, now); now += wait; return wait / MINUTE })
    expect(waits).toEqual([0, 0, 0, 0, 1, 2, 4, 8, 15, 15, 15, 15])
  })
  it('shuts nobody out for longer because of a clock that was ahead', () => {
    let rows: Tries[] = []
    const ahead = NOW + 365 * DAY, keys = ['person:x', 'address:x']
    for (let i = 0; i < 5; i++) rows = startTry(keys, rows, ahead).rows
    expect(startTry(keys, rows, ahead).wait).toBe(MINUTE)
    expect(startTry(keys, rows, NOW).wait).toBe(0)
  })
  it('counts nothing at all when it has to wait', () => {
    const full: Tries = { key: 'address:x', count: 20, until: null, at: NOW }
    expect(startTry(['person:x', 'address:x'], [full], NOW + 1)).toEqual({ wait: 15 * MINUTE - 1, rows: [] })
  })
  it('counts one person as one, however the email is typed', () => {
    expect(tryKeys(' Kim@Example.COM ', '192.0.2.1', null)).toEqual(tryKeys('kim@example.com', '192.0.2.1', null))
    expect(tryKeys('kim@example.com', '192.0.2.1', null).join()).not.toContain('kim')
  })
  it('takes a home or office as one', () => {
    for (const [ip, want] of [['192.0.2.7', '192.0.2.7'], ['::ffff:192.0.2.7', '192.0.2.7'], ['::FFFF:c000:207', '192.0.2.7'], ['2001:db8:1:2::9', '2001:db8:1:2'], ['2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2'], ['2001:db8::1', '2001:db8:0:0'], ['::1', '0:0:0:0'], ['fe80::1%en0', 'fe80:0:0:0'], ['1:2:3:4:5:6:7:8', '1:2:3:4'], ['1:2:3::', '1:2:3:0'], [null, 'unknown'], [undefined, 'unknown'], ['', 'unknown'], ['192.0.2.7, 192.0.2.8', 'unknown'], ['999.1.1.1', 'unknown']] as const) expect(network(ip), String(ip)).toBe(want)
  })
  it('knows a browser again, only for its own person and only from this CRM', () => {
    const kept = newKnown('secret-of-this-crm', 'kim'), [id, mark] = kept.split('.')
    expect(knownBrowser('secret-of-this-crm', 'kim', kept)).toBe(id)
    for (const [key, who, given] of [['secret-of-this-crm', 'sam', kept], ['another-secret', 'kim', kept], ['secret-of-this-crm', 'kim', undefined], ['secret-of-this-crm', 'kim', ''], ['secret-of-this-crm', 'kim', id], ['secret-of-this-crm', 'kim', `x${id}.${mark}`], ['secret-of-this-crm', 'kim', `${id}.${'é'.repeat(43)}`], ['secret-of-this-crm', 'kim', `.${mark}`]] as const) expect(knownBrowser(key, who, given)).toBeNull()
  })
})

/** Signing in from beginning to end, in the order the file asks for. The password is only compared here, the real work is tested above. */
function desk() {
  const people = new Map<string, { id: string; password: string; totp: string | null; totpLast: number | null; recovery: string[] }>(), tries = new Map<string, Tries>(), steps = new Map<string, Step>(), looked = { passwords: 0, codes: 0 }
  const rowsOf = (keys: string[]) => keys.flatMap(k => tries.get(k) ?? []), save = (rows: Tries[]) => { for (const r of rows) tries.set(r.key, r) }
  const keysFor = (email: string, ip: string, known?: string) => { const who = people.get(email.trim().toLowerCase()); return tryKeys(email, ip, who ? knownBrowser('desk-secret', who.id, known) : null) }
  return {
    people, looked,
    password(email: string, password: string, from: { ip: string; known?: string }, now: number): 'wait' | 'wrong' | 'in' | { step: string } {
      const keys = keysFor(email, from.ip, from.known), { wait, rows } = startTry(keys, rowsOf(keys), now)
      if (wait) return 'wait'
      save(rows); looked.passwords++
      const who = people.get(email.trim().toLowerCase())
      if (who?.password !== password) return 'wrong'
      save(tryWorked(rowsOf(keys), !who.totp))
      if (!who.totp) return 'in'
      const { token, row } = newStep(email, now)
      steps.set(row.id, row)
      return { step: token }
    },
    code(token: string, code: string, from: { ip: string; known?: string }, now: number): 'wait' | 'wrong' | 'gone' | 'in' {
      const step = steps.get(fingerprint(token))
      if (!stepWorks(step, now)) return 'gone'
      const who = people.get(step.memberId)!, keys = keysFor(step.memberId, from.ip, from.known), { wait, rows } = startTry(keys, rowsOf(keys), now)
      if (wait) return 'wait'
      save(rows); looked.codes++
      steps.set(step.id, { ...step, tries: step.tries + 1 })
      const right = checkCode(who, code, now)
      if (!right) return 'wrong'
      Object.assign(who, right); steps.delete(step.id); save(tryWorked(rowsOf(keys), true))
      return 'in'
    },
    add(email: string, password: string, code = false) { const totp = code ? newCodeApp('Acme', email).secret : null; people.set(email, { id: email, password, totp, totpLast: null, recovery: [] }); return totp },
  }
}

/** Six digits that are wrong for sure. */
const wrongCode = (totp: string, now: number) => ['000000', '111111', '222222', '333333'].find(c => ![-1, 0, 1].some(n => codeOf(totp, Math.floor(now / 30_000) + n) === c))!

describe('attacks', () => {
  it('lets Kim in from her own browser while 200 addresses guess at her password', () => {
    const d = desk(), known = newKnown('desk-secret', 'kim@example.com')
    d.add('kim@example.com', 'right')
    const said = Array.from({ length: 200 }, (_, i) => d.password('kim@example.com', `guess ${i}`, { ip: `198.51.100.${i}` }, NOW + i * 100))
    expect([said.filter(s => s === 'wrong').length, said.filter(s => s === 'wait').length]).toEqual([5, 195])
    expect(d.password('kim@example.com', 'right', { ip: '203.0.113.5' }, NOW + 20_100), 'from a new one she waits too').toBe('wait')
    expect(d.password('kim@example.com', 'right', { ip: '203.0.113.5', known }, NOW + 20_100)).toBe('in')
    // Also behind the same address as whoever guesses.
    for (let i = 0; i < 30; i++) d.password(`other${i}@example.com`, 'x', { ip: '203.0.113.5' }, NOW + 20_200)
    expect(d.password('kim@example.com', 'right', { ip: '203.0.113.5', known }, NOW + 20_300)).toBe('in')
    // Made up, or from a colleague: no count of its own.
    for (const wrong of ['made.up', newKnown('another-secret', 'kim@example.com'), newKnown('desk-secret', 'sam@example.com')]) expect(d.password('kim@example.com', 'x', { ip: '192.0.2.9', known: wrong }, NOW + 20_400)).toBe('wait')
  })
  it('looks at five passwords when a thousand come in the same moment', () => {
    const d = desk()
    d.add('kim@example.com', 'right')
    for (let i = 0; i < 1000; i++) d.password('kim@example.com', `guess ${i}`, { ip: `10.0.${i >> 8}.${i & 255}` }, NOW)
    expect(d.looked.passwords).toBe(5)
  })
  it('stops one address that tries many people', () => {
    const d = desk()
    for (let i = 0; i < 500; i++) d.password(`person${i}@example.com`, 'spring', { ip: '192.0.2.1' }, NOW + i * 1000)
    expect(d.looked.passwords).toBe(20)
    for (let i = 0; i < 500; i++) d.password(`person${i}@example.com`, 'spring', { ip: `2001:db8:0:7::${i.toString(16)}` }, NOW + i * 1000)
    expect(d.looked.passwords).toBe(40)
  })
  it('gives nothing away about an email that is not there', () => {
    const d = desk()
    d.add('kim@example.com', 'right')
    const [kim, nobody] = ['kim@example.com', 'nobody@example.com'].map((email, n) => Array.from({ length: 40 }, (_, i) => d.password(i % 2 ? email : ` ${email.toUpperCase()}`, 'x', { ip: `192.0.${n}.${i}` }, NOW + i * 40_000)))
    expect(nobody).toEqual(kim)
  })
  it('gives whoever knows the password hardly any codes to try, in a whole day', () => {
    const d = desk(), totp = d.add('kim@example.com', 'right', true)!
    let now = NOW, step = ''
    for (; now < NOW + DAY; now += 10_000) {
      const from = { ip: `198.51.${(now / 10_000) % 200}.1` }
      const said = step ? d.code(step, wrongCode(totp, now), from, now) : 'gone'
      if (said === 'gone') { const p = d.password('kim@example.com', 'right', from, now); step = typeof p === 'object' ? p.step : '' }
      expect(said).not.toBe('in')
    }
    // Of a million, with three that are right at any time.
    expect(d.looked.codes).toBeLessThan(110)
    now += 20 * MINUTE
    const p = d.password('kim@example.com', 'right', { ip: '203.0.113.5' }, now) as { step: string }
    expect(d.code(p.step, codeOf(totp, Math.floor(now / 30_000)), { ip: '203.0.113.5' }, now)).toBe('in')
  })
  it('gives nobody more of them for being patient', () => {
    // After so many wrong ones, so long a break. Anything from hammering to one in a quarter of an hour.
    for (const [after, pause] of [[1, 15], [4, 15], [5, 16], [9, 151]]) {
      const d = desk(), totp = d.add('kim@example.com', 'right', true)!
      let now = NOW, step = '', wrong = 0, n = 0
      while (now < NOW + DAY) {
        const from = { ip: `198.51.${n >> 8 & 255}.${n++ & 255}` }, said = step ? d.code(step, wrongCode(totp, now), from, now) : 'gone'
        if (said === 'gone') { const p = d.password('kim@example.com', 'right', from, now); step = typeof p === 'object' ? p.step : ''; if (p === 'wait') now += MINUTE; continue }
        if (said === 'wait') now += MINUTE
        else if (++wrong % after === 0) now += pause * MINUTE
      }
      expect(d.looked.codes, `${after} and then ${pause} minutes`).toBeLessThan(110)
      // Kim herself is in after a quarter of an hour at most, and all is forgotten.
      now += 16 * MINUTE
      const p = d.password('kim@example.com', 'right', { ip: '203.0.113.5' }, now) as { step: string }
      expect(d.code(p.step, codeOf(totp, Math.floor(now / 30_000)), { ip: '203.0.113.5' }, now)).toBe('in')
    }
  }, 30_000)
  it('does not count a try nobody looked at, because too many were signing in', () => {
    const keys = tryKeys('kim@example.com', '192.0.2.1', null)
    let rows: Tries[] = []
    for (let i = 0; i < 50; i++) { const one = startTry(keys, rows, NOW + i); expect(one.wait).toBe(0); rows = tryWorked(one.rows, false) }
    // The wrong ones from before stay.
    for (let i = 0; i < 4; i++) rows = startTry(keys, rows, NOW + 100).rows
    rows = tryWorked(startTry(keys, rows, NOW + 100).rows, false)
    expect(rows.map(r => r.count)).toEqual([4, 4])
  })
  it('does not wipe an address clean for somebody who signs in as themselves in between', () => {
    const d = desk()
    d.add('mallory@example.com', 'own')
    for (let i = 0; i < 300; i++) { d.password('mallory@example.com', 'own', { ip: '192.0.2.1' }, NOW + i * 1000); d.password(`person${i}@example.com`, 'spring', { ip: '192.0.2.1' }, NOW + i * 1000) }
    expect(d.looked.passwords).toBeLessThanOrEqual(41)
  })
  it('lets a whole office in through one address', () => {
    const d = desk()
    for (let i = 0; i < 60; i++) { const email = `person${i}@example.com`, totp = d.add(email, 'right', true)!, from = { ip: '192.0.2.1' }, now = NOW + i * 5000, p = d.password(email, 'right', from, now) as { step: string }; expect(d.code(p.step, codeOf(totp, Math.floor(now / 30_000)), from, now), email).toBe('in') }
  })
  it('takes a code once, also of two at the same moment, and a step five times', () => {
    const d = desk(), totp = d.add('kim@example.com', 'right', true)!, from = { ip: '192.0.2.1' }, code = codeOf(totp, Math.floor(NOW / 30_000))
    const [a, b] = [0, 1].map(() => (d.password('kim@example.com', 'right', from, NOW) as { step: string }).step)
    expect([d.code(a, code, from, NOW), d.code(b, code, from, NOW), d.code(a, code, from, NOW)]).toEqual(['in', 'wrong', 'gone'])
    const c = (d.password('kim@example.com', 'right', from, NOW + MINUTE) as { step: string }).step
    let now = NOW + MINUTE
    const said = Array.from({ length: 8 }, () => { const s = d.code(c, wrongCode(totp, now), from, now); now += s === 'wait' ? 30_000 : 1000; return s })
    expect(said.filter(s => s === 'wrong').length).toBeLessThanOrEqual(5)
    expect(d.code('made-up', code, from, now)).toBe('gone')
  })
})
