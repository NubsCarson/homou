import { getSetting, setQuietly } from './settings.ts'

/** Undo has to mean it never happened, so automations only hear about a change made by hand once it has stood this long. */
export const undoWindow = { ms: Number(process.env.CRM_UNDO_MS ?? 6_000) }

/** How it was before each change that is still held. Written down, or a program that ends in these seconds forgets to tell anybody. Online the host ends it whenever it likes. */
export function heldBefore<T>(name: string) {
  const all = () => getSetting<Record<string, T>>(name) ?? {}
  return { all, keep(id: string, before: T | null) { const { [id]: had, ...rest } = all(); if (had || before) setQuietly(name, before ? { ...rest, [id]: before } : rest) } }
}
