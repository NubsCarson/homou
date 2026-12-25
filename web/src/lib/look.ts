import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { macApp, tellApp } from '@/features/leads/app'
import { paint, type SceneKey } from './scenes'

/** How glass looks on this computer. Light and dark belong to next-themes. `clear` goes from 0, frosted, to 1. `behind` is one of the landscapes, or your own picture. */
export type Look = { glass: boolean; clear: number; behind: SceneKey | 'own' }
type Shown = { glass: boolean; desktop: boolean; dark: boolean }
declare global {
  interface Window { showLook: ((look?: Partial<Look>, theme?: string | null) => Shown) & { last: Shown } }
  interface Navigator { windowControlsOverlay?: EventTarget & { visible: boolean } }
}

/** Subtle at first, as the owner wants it: soft colour from behind, no shapes. The slider goes further. */
const FIRST: Look = { glass: false, clear: 0.2, behind: 'ridge' }
const read = (): Look => ({ ...FIRST, ...JSON.parse(localStorage.getItem('look') ?? '{}') as Partial<Look> })
let look = read(), shown = window.showLook.last
const listeners = new Set<() => void>(), tell = () => listeners.forEach(fn => fn())
const listen = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const useLook = () => useSyncExternalStore(listen, () => look)
/** What really shows: `glass` is off when the computer asks for less transparency, `desktop` is on where the desktop shines through. */
export const useShown = () => useSyncExternalStore(listen, () => shown)

export function setLook(change: Partial<Look>) {
  look = { ...look, ...change }
  localStorage.setItem('look', JSON.stringify(look))
  showLook()
}
/** Light or dark and glass at once, chosen for the first time. */
export function keepLook({ theme, glass }: { theme: 'light' | 'dark'; glass: boolean }) { localStorage.setItem('theme', theme); setLook({ glass }) }
/** Keeps it for the next time the page opens, and shows nothing of it yet. */
export function rememberLook({ theme, glass }: { theme: 'light' | 'dark'; glass: boolean }) { localStorage.setItem('theme', theme); localStorage.setItem('look', JSON.stringify({ ...look, glass })) }
/** Shows a look without keeping it, such as the one the mouse is on. Without one it goes back to what is kept. */
export function tryLook(change?: Partial<Look> & { theme?: 'light' | 'dark' | 'system' }) { painting = show({ ...look, ...change }, change?.theme ?? localStorage.getItem('theme')) }
/** After light and dark changed, or anything on the computer that glass depends on. */
export const showLook = () => { look = read(); painting = show(look, localStorage.getItem('theme')) }

/** How long one look takes to turn into the next (web/src/index.css). */
const FADE = 450
let painting: Promise<void> | null = null, telling: ReturnType<typeof setTimeout> | undefined
/** What showed before, while the page stands still between two looks. */
let before: Shown | null = null
/** From one look to the next without a cut, where the browser can do that. */
export function fade(change: () => void) {
  if (!document.startViewTransition) { change(); return Promise.resolve() }
  const going = document.startViewTransition(async () => { before = shown; try { flushSync(change); await painting } finally { before = null } })
  // The next one may come before this one has begun.
  going.ready.catch(() => {})
  // Meanwhile the browser gives every click to the page as a whole, and does not say what is under the mouse.
  const through = (e: MouseEvent) => {
    if (e.target !== document.documentElement) return
    const under = (el: Element) => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom }
    ;[...document.querySelectorAll<HTMLElement>('a, button, input, label, [role=button]')].findLast(el => under(el) && !el.closest('[inert], [aria-hidden=true]') && el.checkVisibility({ visibilityProperty: true }))?.click()
  }
  window.addEventListener('click', through, true)
  return going.finished.catch(() => {}).then(() => { window.removeEventListener('click', through, true); delete document.documentElement.dataset.behind })
}

let own: Promise<HTMLImageElement> | null = null, latest = 0
async function show(want: Look, theme: string | null) {
  const mine = ++latest
  shown = window.showLook(want, theme)
  tell()
  // The window itself is told too: what is behind it, and what it shows before a page is there. While glass still fades out, what is behind it
  // stays, and from light to dark it changes halfway, covered.
  if (macApp?.glass != null) {
    const command = { do: 'look', glass: shown.glass && macApp.glass, theme: theme === 'dark' || theme === 'light' ? theme : 'system', opening: !!document.documentElement.dataset.opening } as const
    const behind = !before?.desktop ? null : !shown.desktop ? 'stays' : before.dark !== shown.dark ? 'changes' : null
    if (behind) document.documentElement.dataset.behind = behind
    clearTimeout(telling)
    if (behind) telling = setTimeout(() => void tellApp(command), behind === 'stays' ? FADE : FADE / 2); else void tellApp(command)
  }
  if (!shown.glass || shown.desktop) return
  const { dark } = shown, name = dark ? 'look-dark' : 'look-light', made = `${want.behind} ${want.clear} ${want.behind === 'own' ? localStorage.getItem('look-own-at') : ''}`
  if (localStorage.getItem(`${name}-of`) === made) return
  const picture = want.behind === 'own' ? await (own ??= loadPicture(localStorage.getItem('look-own') ?? '')).catch(() => null) : null
  // Dragging the slider asks for many, and only the last one counts. Within a fade the page stands still until this is done.
  if (!before) await new Promise(requestAnimationFrame)
  if (mine !== latest) return
  localStorage.setItem(name, paint({ scene: want.behind, own: picture, dark, clear: want.clear }))
  localStorage.setItem(`${name}-of`, made)
  window.showLook(want, theme)
}

export const loadPicture = async (src: string) => { const image = new Image(); image.src = src; await image.decode(); return image }
/** Keeps your own picture on this computer, no larger than it has to be. */
export async function setOwnPicture(file: File) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be opened. Try a JPG or PNG.') })
  const size = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height)), canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * size), height: Math.round(bitmap.height * size) })
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const src = canvas.toDataURL('image/jpeg', 0.82)
  try { localStorage.setItem('look-own', src) } catch { throw new Error('There is no room left for this picture. Try a smaller one.') }
  localStorage.setItem('look-own-at', String(Date.now()))
  own = loadPicture(src)
  await own
  void fade(() => setLook({ behind: 'own' }))
}
export const ownPicture = () => localStorage.getItem('look-own')

for (const query of ['(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)', '(forced-colors: active)']) matchMedia(query).addEventListener('change', showLook)
let buttons = navigator.windowControlsOverlay?.visible
navigator.windowControlsOverlay?.addEventListener('geometrychange', () => { const now = navigator.windowControlsOverlay?.visible; if (now !== buttons) { buttons = now; showLook() } })
// Changed in another tab.
window.addEventListener('storage', e => { if (e.key === 'look' || e.key === 'look-own-at') { own = null; showLook() } })
