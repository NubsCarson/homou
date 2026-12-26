import './back.ts'

/** Just enough of vitest to run this project's test files inside a Durable Object. */
type Fn = (...a: any[]) => any
type Suite = { name: string; before: Fn[]; after: Fn[]; each: Fn[]; done: Fn[]; items: (Suite | { name: string; fn: Fn; skip?: boolean; only?: boolean; timeout?: number })[]; up: Suite | null; skip?: boolean }
const make = (name: string, up: Suite | null): Suite => ({ name, before: [], after: [], each: [], done: [], items: [], up })
export const root = make('', null)
let here = root
const later: (() => void | Promise<void>)[] = []
const fill = (name: string, args: any[], i: number) => { let n = 0; return name.replace(/%([sdjoi#%])/g, (_, k) => (k === '%' ? '%' : k === '#' ? String(i) : typeof args[n] === 'object' ? JSON.stringify(args[n++]) : String(args[n++]))).replace(/\$(\w+)/g, (_, k) => String(args[0]?.[k])) }
const table = (add: (name: string, fn: Fn, o?: any) => void) => (rows: any[]) => (name: string, fn: Fn, o?: any) => rows.forEach((r, i) => { const args = Array.isArray(r) ? r : [r]; add(fill(name, args, i), () => fn(...args), o) })
export const describe: any = (name: string, a: any, b?: any) => { const fn: Fn = typeof a === 'function' ? a : b; const s = make(name, here); here.items.push(s); const old = here; here = s; try { const r = fn(); if (r?.then) throw new Error('async describe') } finally { here = old } }
describe.skip = (name: string) => { here.items.push({ name, fn: () => {}, skip: true }) }
describe.each = table((n, f) => describe(n, f)); describe.skipIf = (no: any) => (no ? describe.skip : describe); describe.sequential = describe
export const it: any = (name: string, a: any, b?: any) => { const fn = typeof a === 'function' ? a : b, o = typeof a === 'function' ? b : a; here.items.push({ name, fn, timeout: typeof o === 'number' ? o : o?.timeout }) }
it.skip = (name: string) => { here.items.push({ name, fn: () => {}, skip: true }) }
it.each = table((n, f, o) => it(n, f, o)); it.for = (rows: any[]) => (name: string, fn: Fn) => rows.forEach((r, i) => it(fill(name, Array.isArray(r) ? r : [r], i), () => fn(r)))
it.fails = (name: string, fn: Fn) => it(name, async () => { try { await fn() } catch { return } throw new Error('was meant to fail') })
it.skipIf = (no: any) => (no ? it.skip : it); it.runIf = (yes: any) => (yes ? it : it.skip); it.only = it
export const test = it, suite = describe
export const beforeAll = (f: Fn) => { here.before.push(f) }, afterAll = (f: Fn) => { here.after.push(f) }, beforeEach = (f: Fn) => { here.each.push(f) }, afterEach = (f: Fn) => { here.done.push(f) }
export const onTestFinished = (f: Fn) => { later.push(f) }

// ---- equality ----
abstract class Like { abstract is(v: any): boolean; toString() { return this.constructor.name } }
const like = (is: (v: any) => boolean, name: string) => new (class extends Like { is(v: any) { return is(v) } toString() { return name } })()
const plain = (v: any) => v && typeof v === 'object'
function same(a: any, b: any, mode: 'equal' | 'strict' | 'match', seen = new Map()): boolean {
  if (b instanceof Like) return b.is(a)
  if (a instanceof Like) return a.is(b)
  if (Object.is(a, b)) return true
  if (!plain(a) || !plain(b)) return false
  if (seen.get(a) === b) return true
  seen.set(a, b)
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime())
  if (a instanceof RegExp && b instanceof RegExp) return String(a) === String(b)
  if (a instanceof Error && b instanceof Error) return a.message === b.message
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) { const x = Buffer.from(a.buffer, a.byteOffset, a.byteLength), y = Buffer.from(b.buffer, b.byteOffset, b.byteLength); return x.equals(y) }
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...b].every(v => [...a].some(x => same(x, v, 'equal')))
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...b].every(([k, v]) => a.has(k) && same(a.get(k), v, mode, seen))
  if (Array.isArray(a) !== Array.isArray(b) && !(mode === 'match' && Array.isArray(a))) return false
  if (Array.isArray(b)) return a.length === b.length && b.every((v: any, i: number) => same(a[i], v, mode, seen))
  if (mode === 'strict' && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  const keys = (o: any) => Object.keys(o).filter(k => mode === 'strict' || o[k] !== undefined)
  if (mode === 'match') return Object.keys(b).every(k => k in a && same(a[k], b[k], 'match', seen))
  const ka = keys(a), kb = keys(b)
  return ka.length === kb.length && kb.every(k => k in a && same(a[k], b[k], mode, seen))
}
const show = (v: any): string => { try { return (v instanceof Like ? String(v) : JSON.stringify(v, (_, x) => (x instanceof Like ? `<${x}>` : x instanceof RegExp ? String(x) : typeof x === 'bigint' ? String(x) : x === undefined ? '<undefined>' : x)) ?? String(v)).slice(0, 3000) } catch { return String(v) } }
const fits = (text: any, want: any) => typeof text === 'string' && (want instanceof RegExp ? new RegExp(want.source, want.flags.replace(/[gy]/g, '')).test(text) : text.includes(want))
const thrown = (e: any, want: any) => want === undefined || (typeof want === 'function' ? e instanceof want : want instanceof Like ? want.is(e) : want instanceof Error ? e?.message === want.message : typeof want === 'object' && !(want instanceof RegExp) ? same(e, want, 'match') : fits(e?.message ?? String(e), want))
const custom: Record<string, Fn> = {}
const calls = (f: any) => { if (!f?.mock) throw new Error('not a mock'); return f.mock.calls as any[][] }
const checks: Record<string, (v: any, ...a: any[]) => boolean> = {
  toBe: (v, w) => Object.is(v, w), toEqual: (v, w) => same(v, w, 'equal'), toStrictEqual: (v, w) => same(v, w, 'strict'), toMatchObject: (v, w) => plain(v) && same(v, w, 'match'),
  toContain: (v, w) => (typeof v === 'string' ? v.includes(w) : [...v].includes(w)), toContainEqual: (v, w) => [...v].some(x => same(x, w, 'equal')), toHaveLength: (v, n) => v.length === n, toMatch: fits,
  toBeNull: v => v === null, toBeUndefined: v => v === undefined, toBeDefined: v => v !== undefined, toBeTruthy: v => !!v, toBeFalsy: v => !v, toBeNaN: v => Number.isNaN(v),
  toBeGreaterThan: (v, n) => v > n, toBeGreaterThanOrEqual: (v, n) => v >= n, toBeLessThan: (v, n) => v < n, toBeLessThanOrEqual: (v, n) => v <= n, toBeCloseTo: (v, n, d = 2) => Math.abs(v - n) < 10 ** -d / 2,
  toBeInstanceOf: (v, c) => v instanceof c, toBeTypeOf: (v, t) => typeof v === t, toBeOneOf: (v, l) => l.some((x: any) => same(v, x, 'equal')), toSatisfy: (v, f) => !!f(v),
  toHaveProperty: (v, p, ...w) => { let o = v; for (const k of Array.isArray(p) ? p : String(p).split('.')) { if (o == null || !(k in Object(o))) return false; o = o[k] } return !w.length || same(o, w[0], 'equal') },
  toThrow: (f, w) => { try { f() } catch (e) { return thrown(e, w) } return false },
  toHaveBeenCalled: f => calls(f).length > 0, toHaveBeenCalledTimes: (f, n) => calls(f).length === n, toHaveBeenCalledOnce: f => calls(f).length === 1, toHaveBeenCalledWith: (f, ...a) => calls(f).some(c => same(c, a, 'equal')), toHaveBeenLastCalledWith: (f, ...a) => same(calls(f).at(-1), a, 'equal'),
}
checks.toThrowError = checks.toThrow
function expecting(v: any, not = false, note = '', kind: 'now' | 'resolves' | 'rejects' = 'now'): any {
  return new Proxy({}, { get: (_, name: string) => {
    if (name === 'not') return expecting(v, !not, note, kind)
    if (name === 'resolves' || name === 'rejects') return expecting(v, not, note, name)
    if (name === 'then') return undefined
    const check = checks[name] ?? (custom[name] && ((x: any, ...a: any[]) => custom[name](x, ...a).pass))
    if (!check) throw new Error(`The stand-in for vitest does not know ${name}`)
    const judge = (x: any, a: any[]) => { if (check(x, ...a) === not) throw new Error(`${note ? `${note}: ` : ''}expected ${show(typeof x === 'function' ? '[function]' : x)} ${not ? 'not ' : ''}${name} ${a.map(show).join(', ')}`) }
    return (...a: any[]) => {
      if (kind === 'now') return judge(v, a)
      const p = typeof v === 'function' ? v() : v
      if (kind === 'resolves') return Promise.resolve(p).then(x => judge(x, a))
      return Promise.resolve(p).then(x => { throw new Error(`expected a rejection, got ${show(x)}`) }, e => { if (name.startsWith('toThrow')) { if (thrown(e, a[0]) === not) throw new Error(`rejected with "${e?.message}", expected ${show(a[0])}`) } else judge(e, a) })
    }
  } })
}
const any = (c: any) => like(v => (c === String ? typeof v === 'string' : c === Number ? typeof v === 'number' : c === Boolean ? typeof v === 'boolean' : c === Function ? typeof v === 'function' : c === Object ? typeof v === 'object' : v instanceof c), `any ${c?.name}`)
const has = (list: any[]) => (v: any) => Array.isArray(v) && list.every(w => v.some(x => same(x, w, 'equal')))
const part = (o: any) => (v: any) => plain(v) && Object.keys(o).every(k => k in v && same(v[k], o[k], 'equal'))
const asym = { arrayContaining: (l: any[]) => like(has(l), `arrayContaining ${show(l)}`), objectContaining: (o: any) => like(part(o), `objectContaining ${show(o)}`), stringContaining: (s: string) => like(v => fits(v, s), `containing "${s}"`), stringMatching: (r: any) => like(v => fits(v, r instanceof RegExp ? r : new RegExp(r)), `matching ${r}`) }
export const expect: any = Object.assign((v: any, note?: string) => expecting(v, false, note), { any, anything: () => like(v => v != null, 'anything'), ...asym, extend: (m: any) => Object.assign(custom, m), soft: (v: any) => expecting(v), poll: (f: Fn) => ({ toBe: (w: any) => vi.waitFor(async () => expecting(await f()).toBe(w)), toEqual: (w: any) => vi.waitFor(async () => expecting(await f()).toEqual(w)) }),
  not: Object.fromEntries(Object.entries(asym).map(([k, f]) => [k, (x: any) => { const l = f(x) as any; return like(v => !l.is(v), `not ${l}`) }])), hasAssertions() {}, assertions() {} })

// ---- vi ----
const RealDate = Date, spies: (() => void)[] = [], globals = new Map<string, any>(), envs = new Map<string, any>()
let offset: number | null = null, frozen = 0
const nowFake = () => frozen
class FakeDate extends RealDate { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(nowFake()) } static now() { return nowFake() } static [Symbol.hasInstance](v: any) { return v instanceof RealDate } }
const real = { setTimeout: globalThis.setTimeout.bind(globalThis) }
export const vi: any = {
  fn(impl?: Fn) { const f: any = function (this: any, ...a: any[]) { f.mock.calls.push(a); try { const v = (f.once.shift() ?? f.impl)?.apply(this, a); f.mock.results.push({ type: 'return', value: v }); return v } catch (e) { f.mock.results.push({ type: 'throw', value: e }); throw e } }
    Object.assign(f, { impl, once: [], mock: { calls: [] as any[], results: [] as any[], get lastCall() { return this.calls.at(-1) } }, mockImplementation(i: Fn) { f.impl = i; return f }, mockImplementationOnce(i: Fn) { f.once.push(i); return f }, mockReturnValue(v: any) { f.impl = () => v; return f }, mockResolvedValue(v: any) { f.impl = async () => v; return f }, mockRejectedValue(v: any) { f.impl = async () => { throw v }; return f }, mockResolvedValueOnce(v: any) { f.once.push(async () => v); return f }, mockReturnValueOnce(v: any) { f.once.push(() => v); return f }, mockRejectedValueOnce(v: any) { f.once.push(async () => { throw v }); return f }, mockClear() { f.mock.calls.length = 0; f.mock.results.length = 0; return f }, mockReset() { f.mockClear(); f.impl = impl; f.once.length = 0; return f }, mockRestore() { f.restore?.() } }); return f },
  spyOn(o: any, k: string) { const old = o[k]; const f = vi.fn(function (this: any, ...a: any[]) { return old.apply(this, a) }); o[k] = f; if (o[k] !== f) Object.defineProperty(o, k, { value: f, configurable: true, writable: true }); f.restore = () => { o[k] = old }; spies.push(f.restore); return f },
  restoreAllMocks() { for (const r of spies.splice(0).reverse()) r() }, clearAllMocks() {}, mocked: (x: any) => x, isMockFunction: (f: any) => !!f?.mock,
  useFakeTimers({ now, toFake }: any = {}) { if (toFake && toFake.some((x: string) => x !== 'Date')) throw new Error('only Date can be faked'); frozen = now === undefined ? RealDate.now() : +new RealDate(now); offset = 0; globalThis.Date = FakeDate as any; return vi },
  useRealTimers() { globalThis.Date = RealDate; offset = null; return vi }, setSystemTime(t: any) { frozen = +new RealDate(t); if (offset === null) { globalThis.Date = FakeDate as any; offset = 0 } return vi },
  isFakeTimers: () => offset !== null, getRealSystemTime: () => RealDate.now(),
  stubGlobal(k: string, v: any) { if (!globals.has(k)) globals.set(k, (globalThis as any)[k]); (globalThis as any)[k] = v; return vi }, unstubAllGlobals() { for (const [k, v] of globals) (globalThis as any)[k] = v; globals.clear() },
  stubEnv(k: string, v: any) { if (!envs.has(k)) envs.set(k, process.env[k]); process.env[k] = v; return vi }, unstubAllEnvs() { for (const [k, v] of envs) if (v === undefined) delete process.env[k]; else process.env[k] = v; envs.clear() },
  async waitFor(f: Fn, o: any = {}) { const until = performance.now() + (typeof o === 'number' ? o : o.timeout ?? 4000); for (;;) { try { return await f() } catch (e) { if (performance.now() > until) throw e; await new Promise(r => real.setTimeout(r, 10)) } } },
  resetModules() { throw new Error('modules cannot be loaded again here') }, setConfig() {}, hoisted: (f: Fn) => f(),
}

// ---- running ----
export type Result = { name: string; ok: boolean; skipped?: boolean; error?: string }
const cap = (p: any, ms: number) => Promise.race([p, new Promise((_, no) => real.setTimeout(() => no(new Error(`took longer than ${ms} ms`)), ms))])
async function run(s: Suite, path: string, before: Fn[], after: Fn[], out: Result[], limit: number) {
  const each = [...before, ...s.each], done = [...s.done, ...after]
  try { for (const f of s.before) await cap(f(), limit * 3) } catch (e: any) { out.push({ name: `${path}beforeAll`, ok: false, error: e?.stack ?? String(e) }); return }
  for (const i of s.items) {
    if ('items' in i) { await run(i, `${path}${i.name} > `, each, done, out, limit); continue }
    if (i.skip) { out.push({ name: path + i.name, ok: true, skipped: true }); continue }
    let error: any
    try { for (const f of each) await cap(f(), limit); await cap(i.fn({ expect, onTestFinished }), i.timeout ?? limit) } catch (e) { error = e ?? new Error('threw nothing') }
    for (const f of [...later.splice(0), ...done]) try { await cap(f(), limit) } catch (e) { error ??= e }
    out.push({ name: path + i.name, ok: !error, ...(error && { error: String(error?.stack ?? error).slice(0, 6000) }) })
  }
  try { for (const f of s.after) await cap(f(), limit) } catch (e: any) { out.push({ name: `${path}afterAll`, ok: false, error: e?.stack ?? String(e) }) }
}
export async function runAll(limit = 20_000) { const out: Result[] = []; await run(root, '', [], [], out, limit); return out }
