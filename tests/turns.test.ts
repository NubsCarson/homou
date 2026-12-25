import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { beforeAll, describe, expect, it } from 'vitest'
import { db, sqlite } from '../server/db/index.ts'
import { nextPerson } from '../server/services/turns.ts'
import type { Share } from '../shared/team.ts'

const TABLE = 'create table if not exists turns (list_id text not null, member_id text not null, given integer not null default 0, last_at integer not null default 0, primary key (list_id, member_id))'
beforeAll(() => { sqlite.exec(TABLE) })

let list = 0
type How = Parameters<typeof nextPerson>[2]
const team = (...shares: number[]): Share[] => shares.map((share, i) => ({ id: 'abcdefgh'[i], share }))
/** So many turns on one list, and how many each got. */
function sharing() {
  const id = `list/${++list}`
  const take = (people: Share[], how?: How) => nextPerson(id, people, how)
  return { id, take, many: (n: number, people: Share[], how?: How) => { const got: Record<string, number> = {}; for (let i = 0; i < n; i++) { const p = take(people, how); if (p) got[p] = (got[p] ?? 0) + 1 } return got } }
}
const without = (...ids: string[]) => (id: string) => ids.includes(id), only = (...ids: string[]) => (id: string) => ids.includes(id)
const seeded = (seed: number) => { const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }; return (n: number) => Math.floor(next() * n) }

describe('sharing out', () => {
  it('gives everybody the same, also when a fourth joins', () => {
    const l = sharing()
    expect(l.many(300, team(1, 1, 1))).toEqual({ a: 100, b: 100, c: 100 })
    expect(l.many(100, team(1, 1, 1, 1))).toEqual({ a: 25, b: 25, c: 25, d: 25 })
  })
  it('keeps to the shares', () => {
    expect(sharing().many(100, team(50, 30, 20))).toEqual({ a: 50, b: 30, c: 20 })
    expect(sharing().many(20, team(5, 3, 2, 0))).toEqual({ a: 10, b: 6, c: 4 })
  })
  it('does not make up for days off, but does for a busy hour', () => {
    const l = sharing(), three = team(1, 1, 1)
    l.many(30, three)
    expect(l.many(60, three, { away: without('b') })).toEqual({ a: 30, c: 30 })
    for (const n of Object.values(l.many(60, three))) expect(Math.abs(n - 20)).toBeLessThanOrEqual(1)
    expect(l.many(30, three, { can: only('a', 'c') })).toEqual({ a: 15, c: 15 })
    expect(l.many(60, three)).toEqual({ a: 15, b: 30, c: 15 })
  })
  it('starts level again after being off the list', () => {
    const l = sharing()
    l.many(30, team(1, 1, 1))
    l.many(100, team(1, 1))
    expect(l.many(30, team(1, 1, 1))).toEqual({ a: 10, b: 10, c: 10 })
  })
  it('gives nobody everything when the whole team was away and somebody new held the fort', () => {
    const l = sharing()
    l.many(200, team(1, 1))
    expect(l.many(50, team(1, 1, 1), { away: without('a', 'b') })).toEqual({ c: 50 })
    expect(l.many(60, team(1, 1, 1))).toEqual({ a: 20, b: 20, c: 20 })
  })
  it('does not start somebody new where a small share or an always busy colleague stands', () => {
    const small = sharing()
    small.many(40, team(50, 49, 1))
    for (const [p, n] of Object.entries(small.many(20, team(50, 49, 1, 50)))) expect(n, p).toBeLessThanOrEqual(8)
    const busy = sharing(), can = only('b', 'c', 'd')
    busy.many(300, team(1, 1, 1), { can })
    // `a` happens to be free for this one, then never again.
    expect(busy.take(team(1, 1, 1, 1))).toBe('a')
    expect(busy.many(60, team(1, 1, 1, 1), { can })).toEqual({ b: 20, c: 20, d: 20 })
    // The same with one of two.
    const two = sharing(), others = only('b', 'c')
    two.many(300, team(1, 1), { can: others })
    expect(two.take(team(1, 1, 1))).toBe('a')
    expect(two.many(60, team(1, 1, 1), { can: others })).toEqual({ b: 30, c: 30 })
  })
  it('does not forget over a day off that somebody had more than the others', () => {
    const l = sharing(), three = team(1, 1, 1)
    l.many(20, three, { can: only('a') })
    expect(l.many(2, three, { away: without('a') })).toEqual({ b: 1, c: 1 })
    expect(l.many(38, three)).toEqual({ b: 19, c: 19 })
  })
  it('gives nobody a second one in a row over a year of holidays', () => {
    const l = sharing(), five = team(1, 1, 1, 1, 1), dice = seeded(11), got: Record<string, number> = {}, due: Record<string, number> = {}
    const off = Object.fromEntries(five.map(p => [p.id, new Set([dice(330), dice(330), dice(330)].flatMap(from => Array.from({ length: 10 }, (_, i) => from + i)))]))
    let last = '', again = 0
    for (let day = 0; day < 365; day++) {
      const away = (id: string) => off[id].has(day), here = five.filter(p => !away(p.id))
      for (let n = 0; n < 4; n++) {
        const p = l.take(five, { away })!
        if (p === last && here.length > 1) again++
        last = p; got[p] = (got[p] ?? 0) + 1
        for (const h of here) due[h.id] = (due[h.id] ?? 0) + 1 / here.length
      }
    }
    expect(again).toBeLessThanOrEqual(3)
    for (const p of five) expect(Math.abs(got[p.id] - due[p.id]), p.id).toBeLessThan(3)
  })
  it('gives to nobody when nobody can, and then nothing is counted', () => {
    const l = sharing(), count = () => sqlite.prepare('select coalesce(sum(given), 0) from turns where list_id = ?').pluck().get(l.id)
    for (const [people, how] of [[[]], [team(0, 0)], [team(1, 1), { away: () => true }], [team(1, 1), { can: () => false }]] as [Share[], How?][]) expect(l.take(people, how)).toBeNull()
    expect(count()).toBe(0)
  })
  it('keeps two lists apart', () => {
    const one = sharing(), two = sharing()
    one.many(7, team(1, 1))
    expect(two.many(2, team(1, 1))).toEqual({ a: 1, b: 1 })
    one.many(5, team(1, 1))
    expect(two.many(4, team(1, 1))).toEqual({ a: 2, b: 2 })
    expect(sqlite.prepare('select sum(given) from turns where list_id = ?').pluck().get(two.id)).toBe(6)
  })
})

describe('whoever is free', () => {
  it('takes the most important ones first, then who waited longest', () => {
    const people: Share[] = [{ id: 'a', share: 1, priority: 2 }, { id: 'b', share: 1, priority: 1 }, { id: 'c', share: 1 }, { id: 'd', share: 1, priority: 3 }], l = sharing(), take = (...can: string[]) => l.take(people, { by: 'free', can: only(...can) })
    expect([take('a', 'b', 'c', 'd'), take('a', 'b', 'c', 'd'), take('a', 'c', 'd'), take('a', 'c', 'd'), take('a', 'c', 'd'), take('d')]).toEqual(['b', 'b', 'a', 'c', 'a', 'd'])
  })
})

describe('random orders, days off and clocks that jump', () => {
  /** Whatever the clock says at that moment: years off in both directions. */
  const clock = (dice: (n: number) => number) => 1_770_000_000_000 + (dice(3) ? dice(1000) : (dice(2_000) - 1_000) * 86_400_000)
  const shuffled = <T>(from: T[], dice: (n: number) => number) => from.map(v => [dice(1e9), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v)

  it('is never far from what is fair, whoever comes and goes', () => {
    let ahead = 0, behind = 0
    for (let world = 1; world <= 60; world++) {
      const dice = seeded(world), l = sharing(), most = world % 2 ? 9 : 60, person = (i: number): Share => ({ id: `p${i}`, share: 1 + dice(most) })
      let people = Array.from({ length: 2 + dice(4) }, (_, i) => person(i)), made = people.length
      const away = new Set<string>()
      /** What everybody got, less what they should have by now: for every turn that they were here for, their share of it. */
      const over = new Map<string, number>()
      for (let turn = 0; turn < 200; turn++) {
        if (!dice(20)) {
          const change = dice(4), one = people[dice(people.length)]
          if (change === 0 && people.length < 9) people = [...people, person(made++)]
          else if (change === 1 && people.length > 2) { people = people.filter(p => p !== one); away.delete(one.id); over.delete(one.id) }
          else if (!away.delete(one.id)) away.add(one.id)
        }
        const here = people.filter(p => !away.has(p.id)), all = here.reduce((sum, p) => sum + p.share, 0), got = l.take(shuffled(people, dice), { away: id => away.has(id), now: clock(dice) })
        if (!here.length) { expect(got).toBeNull(); continue }
        expect(here.map(p => p.id)).toContain(got)
        for (const p of here) { const o = (over.get(p.id) ?? 0) + (p.id === got ? 1 : 0) - p.share / all; over.set(p.id, o); ahead = Math.max(ahead, o); behind = Math.min(behind, o) }
      }
    }
    expect(ahead).toBeLessThan(5)
    expect(behind).toBeGreaterThan(-5)
  }, 60_000)

  it('picks the same as a list on paper when it goes by who is free', () => {
    for (let world = 1; world <= 40; world++) {
      const dice = seeded(world + 500), l = sharing(), people: Share[] = Array.from({ length: 2 + dice(5) }, (_, i) => ({ id: `p${i}`, share: 1, priority: [1, 2, 3, undefined][dice(4)] as Share['priority'] }))
      const paper: string[] = []
      for (let turn = 0; turn < 60; turn++) {
        const busy = new Set(people.filter(() => !dice(3)).map(p => p.id)), away = new Set(people.filter(() => !dice(6)).map(p => p.id)), order = shuffled(people, dice)
        let best: Share | null = null
        for (const p of order) {
          if (busy.has(p.id) || away.has(p.id)) continue
          const rank = p.priority ?? 2, other = best?.priority ?? 2
          if (!best || rank < other || (rank === other && paper.lastIndexOf(p.id) < paper.lastIndexOf(best.id))) best = p
        }
        const got = l.take(order, { by: 'free', can: id => !busy.has(id), away: id => away.has(id), now: clock(dice) })
        expect(got, `world ${world}, turn ${turn}`).toBe(best?.id ?? null)
        if (got) paper.push(got)
      }
    }
  }, 60_000)

  it('lets nobody wait until a clock that was ahead has caught up', () => {
    const l = sharing(), two = team(1, 1), now = Date.now()
    l.take(two, { by: 'free', now: now + 86_400_000 })
    expect(Array.from({ length: 6 }, (_, i) => l.take(two, { by: 'free', now: now + i })).join('')).toBe('bababa')
  })
})

describe('two at once', () => {
  it('gives the turn back when what they should get does not work out', () => {
    const l = sharing(), two = team(1, 1)
    expect(() => db.transaction(() => { expect(l.take(two)).toBe('a'); throw new Error('no') })).toThrow('no')
    expect([l.take(two), l.take(two)]).toEqual(['a', 'b'])
  })
  it('counts every turn when two programs share out the same list', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-turns-')), url = (file: string) => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '..', file)).href)
    const code = `const { sqlite } = await import(${url('server/db/index.ts')}), { nextPerson } = await import(${url('server/services/turns.ts')})
      sqlite.exec(${JSON.stringify(TABLE)}); console.log('ready'); await new Promise(go => process.stdin.once('data', go))
      const got = {}; for (let i = 0; i < 150; i++) { const p = nextPerson('one', [{ id: 'a', share: 1 }, { id: 'b', share: 1 }, { id: 'c', share: 1 }]); got[p] = (got[p] ?? 0) + 1 } console.log(JSON.stringify(got)); process.exit(0)`
    const { CRM_DB_MEMORY: _, ...env } = process.env
    const start = () => { const run = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, CRM_DATA_DIR: dir } }); let out = '', wrong = ''; run.stdout.on('data', d => { out += d }); run.stderr.on('data', d => { wrong += d }); const ready = new Promise<void>((yes, no) => { run.stdout.on('data', () => { if (out.includes('ready')) yes() }); run.on('exit', () => no(new Error(wrong))) }); const done = new Promise<string>(yes => run.on('exit', () => yes(out + wrong))); return { run, ready, done } }
    try {
      const both = [start(), start()]
      await Promise.all(both.map(b => b.ready))
      for (const b of both) b.run.stdin.write('go\n')
      const said = await Promise.all(both.map(b => b.done)), got = said.map(s => JSON.parse(s.split('\n')[1]) as Record<string, number>)
      for (const p of 'abc') expect(got.reduce((sum, g) => sum + (g[p] ?? 0), 0), said.join()).toBe(100)
      const file = new Database(path.join(dir, 'crm.db'), { readonly: true })
      expect(file.prepare('select given from turns order by member_id').pluck().all()).toEqual([100, 100, 100])
      file.close()
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }, 60_000)
})
