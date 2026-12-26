import { place } from './place.ts'
import { ask } from './shelf.ts'

/**
 * Everything the CRM asks of the outside goes through here instead of the plain `fetch`, for two reasons.
 * 1. An object that was already replaced can go on for a moment without knowing. Before anything that is not only a question, one line is saved, and the request leaves
 *    when that is safe. Whoever was replaced cannot save any more, so nothing of theirs goes out next to what the new one sends.
 * 2. On the free plan 50 requests may go out for each thing that comes in. When they are used up, the object asks for a wake-up call first, which counts as a new one.
 */
const plain = globalThis.fetch, MOST = 45
/** Asks for news every few seconds, and has a rule of its own for who may write (server/sync/duty.ts). */
const COPY = /^https:\/\/[a-z\d]+\.supabase\.co\//
let left = MOST
/** Something came in from outside: a request or the alarm. */
export const again = () => { left = MOST }

ask('create table if not exists host_sends (one integer primary key check (one = 1), n integer not null)')
const outside: typeof plain = async (input, init) => {
  while (left <= 0) await place.breathe()
  left--
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  if (method !== 'GET' && method !== 'HEAD' && !COPY.test(input instanceof Request ? input.url : String(input))) {
    ask('insert into host_sends values (1, 1) on conflict do update set n = n + 1')
    await place.storage.sync()
  }
  return plain(input, init)
}
export { outside as fetch }
