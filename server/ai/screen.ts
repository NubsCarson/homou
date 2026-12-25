/**
 * What the owner has in front of them, worked out from the address alone. It imports nothing, so any feature can add its
 * screens from anywhere: `describe('/workflows/:id', ({ id }, query) => ({ label, text, ideas }))`.
 */
export type Screen = {
  /** A few words for the chip in Ask AI, such as "Maya Chen" or "Sales pipeline". */
  label: string
  /** What is on it, for Claude. Short, and with everything that came from outside in `fence` or `inline` from voice.ts. */
  text: string
  /** Questions that fit this screen, three at most. */
  ideas?: string[]
  /** The person it is about. The chat is filed under them. */
  contactId?: string | null
}
export type Describe = (params: Record<string, string>, query: URLSearchParams) => Screen | string | null

const screens = new Map<string, Describe>()
/** `pattern` is an address in which `:id` stands for anything. Describing the same one again replaces it. */
export const describe = (pattern: string, fn: Describe) => { screens.set(pattern, fn) }
// Named here, so nothing is missing until their feature describes them properly.
for (const [pattern, label] of [['/workflows', 'Automations'], ['/workflows/new', 'New automation'], ['/workflows/:id', 'An automation'], ['/leads', 'Find leads'], ['/reports/:id', 'A dashboard']]) describe(pattern, () => ({ label, text: `The screen "${label}".` }))

const plainly = (part: string) => { try { return decodeURIComponent(part) } catch { return part } }
const parts = (path: string) => path.split('/').filter(Boolean)
function find(pathname: string) {
  const at = parts(pathname)
  // A word in the pattern beats ":id", so /reports/new is never read as a report called "new".
  const fits = [...screens].map(([pattern, fn]) => ({ is: parts(pattern), fn })).filter(({ is }) => is.length === at.length && is.every((p, i) => p[0] === ':' || p === at[i]))
    .sort((a, b) => a.is.filter(p => p[0] === ':').length - b.is.filter(p => p[0] === ':').length)[0]
  return fits && { fn: fits.fn, params: Object.fromEntries(fits.is.flatMap((p, i) => (p[0] === ':' ? [[p.slice(1), plainly(at[i])]] : []))) }
}
/** Whether an address leads to a screen that exists. */
export const isScreen = (path: string) => /^\/(?![/\\])/.test(path) && !!find(URL.parse(path, 'http://crm')?.pathname ?? '')

/** Things that can lie open on top of any screen, by their name in the address. */
const overlays = new Map<string, (id: string) => Screen | null>()
export const describeOverlay = (param: string, fn: (id: string) => Screen | null) => { overlays.set(param, fn) }

const attempt = (fn: () => Screen | string | null | undefined): Screen | null => { try { const s = fn(); return typeof s === 'string' ? { label: '', text: s } : s ?? null } catch { return null } }
/** Whether an address wants to lay something over a screen that is not there any more. */
export const isGone = (path: string) => { const query = URL.parse(path, 'http://crm')?.searchParams; return [...overlays].some(([param, fn]) => { const id = query?.get(param); return !!id && !attempt(() => fn(id)) }) }

const MAX = 9000
/** Cut short without leaving a <from_outside> block open, because what comes after it is the owner speaking. */
export const clip = (text: string, max: number) => { const cut = text.slice(0, max); return text.length <= max ? text : `${cut}...${cut.split('<from_outside ').length > cut.split('</from_outside>').length ? '\n</from_outside>' : ''}` }
/** Never fails: a screen nobody described is still named, and a record that is gone is left out. */
export function lookAt(path: string): Screen {
  const url = URL.parse(path, 'http://crm')
  const plain: Screen = { label: '', text: '' }
  if (!url) return plain
  const found = find(url.pathname), below = (found && attempt(() => found.fn(found.params, url.searchParams))) ?? plain
  const over = [...overlays].flatMap(([param, fn]) => { const id = url.searchParams.get(param), s = id ? attempt(() => fn(id)) : null; return s ? [s] : [] })[0]
  if (!over) return { ...below, text: clip(below.text, MAX) }
  return { ...over, text: `${clip(over.text, MAX)}${below.text && `\n\nBehind it:\n${clip(below.text, 1500)}`}` }
}
