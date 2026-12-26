import type { Began } from './google-auth.ts'

/** Something that happened on the public page. `n` is its own number there. */
export type Pulled<T = any> = { n: number; kind: string; token: string; at: number; data: T }

// On its own, because services sign up here while they are still loading.
export const sources = new Map<string, () => unknown>()
export const receivers = new Map<string, (item: Pulled) => unknown>()

/** Keeps `key` on the public page up to date with whatever `make` returns, ready for getDoc(env, key) there. Null takes it off. Call queuePush() after a change. */
export const onPush = (key: string, make: () => unknown) => { sources.set(key, make) }
/**
 * Called for everything the page noted with event(env, kind, ...), oldest first. It stays on the page until this returns, and comes back
 * later when this throws. Only a crash in between can bring the same one twice, so look at `n` before doing something that cannot be undone.
 */
export const onPulled = <T>(kind: string, handler: (item: Pulled<T>) => unknown) => { receivers.set(kind, handler) }

/** Filled in by booking: whether the page looks at Google Calendar by itself, and the Google sign-in that lets it. */
export const liveCalendar: { on: () => boolean; signIn?: (began: Began) => string | Promise<string> } = { on: () => false }
