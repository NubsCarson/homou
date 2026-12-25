import { useSyncExternalStore } from 'react'

/** How wide Ask AI is while it is docked at the right, so a side sheet can open next to it and not over it. 0 when it is not there. */
let room = 0
const listeners = new Set<() => void>()
export const setAskRoom = (width: number) => { if (width !== room) { room = width; for (const fn of listeners) fn() } }
export const useAskRoom = () => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => room)
