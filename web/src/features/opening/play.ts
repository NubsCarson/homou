import { useSyncExternalStore } from 'react'

/** first: a new copy, with the questions. again: from Settings, only to look at. lights: it is over and the screen underneath can be used already. */
type Film = 'first' | 'again' | 'lights' | null
let film: Film = null
const listeners = new Set<() => void>()
export const playOpening = (next: Film) => { film = next; for (const fn of listeners) fn() }
export const useFilm = () => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => film)
