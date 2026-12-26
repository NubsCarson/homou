/**
 * Takes the place of `Date` in the whole program (scripts/build-cloudflare.mjs). At Cloudflare every clock runs on UTC, and nothing can change that, so "today" and
 * "11:59 pm" would mean London. This one goes by process.env.TZ, the way a computer does, which server/host/online.ts sets to the time zone of the business.
 */
const Real = globalThis.Date
const QUARTER = 900_000, known = new Map<string, number>(), formats = new Map<string, Intl.DateTimeFormat>()
const zone = () => process.env.TZ || 'UTC'
/** How far that clock is ahead of UTC at that moment. It only ever changes at a full quarter of an hour. */
function ahead(at: number): number {
  const z = zone()
  if (z === 'UTC' || Number.isNaN(at)) return 0
  const start = Math.floor(at / QUARTER) * QUARTER, key = `${z} ${start}`, had = known.get(key)
  if (had !== undefined) return had
  const format = formats.get(z) ?? new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short' })
  formats.set(z, format)
  const p = Object.fromEntries(format.formatToParts(start).map(({ type, value }) => [type, value])), there = Real.UTC(2000, Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)), full = new Real(there)
  full.setUTCFullYear(p.era === 'BC' ? 1 - Number(p.year) : Number(p.year), Number(p.month) - 1, Number(p.day))
  const out = full.getTime() - start
  if (known.size > 5_000) known.clear()
  known.set(key, out)
  return out
}
/** What the clock on the wall says, as if it were UTC, to the moment. An hour that is skipped counts from before, one that comes twice is the first. */
function moment(wall: number): number {
  const before = ahead(wall - 86_400_000), after = ahead(wall + 86_400_000)
  if (before === after || ahead(wall - before) === before) return wall - before
  return ahead(wall - after) === after ? wall - after : wall - before
}
/** A text without a zone means the clock on the wall. A day alone is UTC, as everywhere. */
function read(text: string): number {
  if (/(z|gmt|utc|[+-]\d\d:?\d\d)(\s*\(.*\))?\s*$/i.test(text) || /^\s*[+-]?\d{4,6}(-\d\d){0,2}\s*$/.test(text)) return Real.parse(text)
  return moment(Real.parse(/^\s*[+-]?\d{4,6}-\d\d-\d\dT/.test(text) ? `${text.trim()}Z` : `${text} UTC`))
}
/** Tests put another clock there. */
const now = () => (globalThis.Date as unknown === Here ? Real : globalThis.Date).now()
class Here extends Real {
  constructor(...a: any[]) { super(!a.length ? now() : a.length > 1 ? moment(Real.UTC(...a as [number, number])) : typeof a[0] === 'string' ? read(a[0]) : a[0]) }
  static now() { return now() }
  static parse(text: string) { return read(String(text)) }
  /** One from outside this program is one as well. */
  static [Symbol.hasInstance](v: unknown) { return this === Here ? v instanceof Real : Function.prototype[Symbol.hasInstance].call(this, v) }
  getTimezoneOffset() { return 0 - ahead(this.getTime()) / 60_000 }
  toDateString() { return this.toString().slice(0, 15) }
  toTimeString() { return this.toString().slice(16) }
  toString() {
    if (Number.isNaN(this.getTime())) return 'Invalid Date'
    const wall = new Real(this.getTime() + ahead(this.getTime())).toUTCString(), off = ahead(this.getTime()) / 60_000, two = (n: number) => String(Math.floor(n)).padStart(2, '0')
    return `${wall.slice(0, 3)} ${wall.slice(8, 11)} ${wall.slice(5, 7)} ${wall.slice(12, 25)} GMT${off < 0 ? '-' : '+'}${two(Math.abs(off) / 60)}${two(Math.abs(off) % 60)}`
  }
  toLocaleString(l?: Intl.LocalesArgument, o?: Intl.DateTimeFormatOptions) { return super.toLocaleString(l, { timeZone: zone(), ...o }) }
  toLocaleDateString(l?: Intl.LocalesArgument, o?: Intl.DateTimeFormatOptions) { return super.toLocaleDateString(l, { timeZone: zone(), ...o }) }
  toLocaleTimeString(l?: Intl.LocalesArgument, o?: Intl.DateTimeFormatOptions) { return super.toLocaleTimeString(l, { timeZone: zone(), ...o }) }
}
for (const part of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
  const put = (name: string, value: unknown) => Object.defineProperty(Here.prototype, name, { value, configurable: true, writable: true })
  put(`get${part}`, function (this: Date) { return (new Real(this.getTime() + ahead(this.getTime())) as any)[`getUTC${part}`]() })
  if (part !== 'Day') put(`set${part}`, function (this: Date, ...a: number[]) {
    const wall = new Real(Number.isNaN(this.getTime()) && part === 'FullYear' ? 0 : this.getTime() + ahead(this.getTime()))
    ;(wall as any)[`setUTC${part}`](...a)
    // Not this.setTime: TZDate has one of its own that starts over from here, and is in the middle of setting the hour. Every day would begin now.
    return Real.prototype.setTime.call(this, moment(wall.getTime()))
  })
}
function DateTimeFormat(l?: Intl.LocalesArgument, o?: Intl.DateTimeFormatOptions) { return new globalThis.Intl.DateTimeFormat(l, { ...o, timeZone: o?.timeZone ?? zone() }) }
/** Without a zone it says and uses the one of the business, too. */
const Words = Object.create(globalThis.Intl, { DateTimeFormat: { value: Object.assign(DateTimeFormat, { supportedLocalesOf: globalThis.Intl.DateTimeFormat.supportedLocalesOf }) } })
export { Here as Date, Words as Intl }
