import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { keysBusy } from '@/features/contacts/record-table'
import { useSearchParams } from '@/hooks/use-search-params'
import { begin } from './draft'

/** The records that open in the side sheet, by their name in the address: ?contact=<id>, or ?contact=new to add one. */
export type Kind = 'contact' | 'company' | 'deal'
const KINDS: Kind[] = ['contact', 'company', 'deal']
export type SheetTab = 'details' | 'messages' | 'activity'
/** `deep`: how many steps back the page without a sheet is, or null when the sheet was there from the start. `under`: another record was open before this one. */
type Trail = { deep: number | null; under: boolean } | null

/**
 * One sheet lies over whatever page you are on and shows one record. It is in the address, so a reload or a link brings it back.
 * The next record in the same list takes its place, so Back closes the sheet. Another kind of record goes on top, so Back returns to the first,
 * and so does anything opened from a draft.
 */
export function useSheet() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation(), navigate = useNavigate()
  const trail = state as Trail, deep = trail?.deep ?? null
  const kind = KINDS.find(k => params.get(k)) ?? null, id = kind && params.get(kind)
  const tab = (params.get('sheet') ?? 'details') as SheetTab
  const go = useRef<(next: Kind, nextId: string, among?: string[], instead?: boolean) => void>(() => {})
  go.current = (next, nextId, among, instead = next === kind && id !== 'new') => {
    setAround('given', next, among)
    setParams(prev => {
      const p = new URLSearchParams(prev)
      for (const k of KINDS) p.delete(k)
      if (nextId === 'new' || next !== kind) p.delete('sheet')
      p.set(next, nextId)
      return p
    }, instead ? { replace: true, state } : { state: { deep: kind ? deep && deep + 1 : 1, under: !!kind } satisfies Trail })
  }
  // The same function every time, so long lists do not have to be drawn again. `among`: the list it is in. `instead`: takes the place of the one that is open.
  const open = useCallback((next: Kind, nextId: string, among?: string[], instead?: boolean) => go.current(next, nextId, among, instead), [])
  const setTab = (next: SheetTab) => setParams(prev => { const p = new URLSearchParams(prev); if (next === 'details') p.delete('sheet'); else p.set('sheet', next); return p }, { replace: true, state })
  const close = () => { if (deep) void navigate(-deep); else setParams(prev => { const p = new URLSearchParams(prev); for (const k of [...KINDS, 'sheet']) p.delete(k); return p }, { replace: true }) }
  const add = useCallback((next: Kind, start?: object) => { begin(next, start); open(next, 'new') }, [open])
  return { kind, id, tab, setTab, open, /** Opens an empty one to fill in. `start` is what is known already. */ add, close, back: trail?.under ? () => void navigate(-1) : null }
}

/** The lists the arrows step through: the one the record was opened from, or else the page behind the sheet. */
let around: Record<'page' | 'given', Partial<Record<Kind, string[]>>> = { page: {}, given: {} }
const listeners = new Set<() => void>()
function setAround(where: keyof typeof around, kind: Kind, ids: string[] | undefined) {
  if (around[where][kind] === ids) return
  around = { ...around, [where]: { ...around[where], [kind]: ids } }
  for (const l of listeners) l()
}
/** Tells the sheet which records this page lists, in order. */
export function usePageRecords(kind: Kind, ids: string[]) {
  useEffect(() => { setAround('page', kind, ids) }, [kind, ids])
  useEffect(() => () => setAround('page', kind, undefined), [kind])
}
export function useNeighbours(kind: Kind, id: string) {
  const { page, given } = useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => around)
  const ids = [given[kind], page[kind]].find(l => l?.includes(id)) ?? [], at = ids.indexOf(id)
  return { at, total: ids.length, previous: ids[at - 1], next: at < 0 ? undefined : ids[at + 1] }
}

/** N adds one, on the pages that list them. */
export function useNewKey(add: () => void) {
  const latest = useRef(add)
  latest.current = add
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'n' && !keysBusy(e)) { e.preventDefault(); latest.current() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
