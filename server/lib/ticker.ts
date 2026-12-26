import { duty } from './duty.ts'

const timers: NodeJS.Timeout[] = []
let going = 0
/** How many jobs are in the middle of something. */
export const jobsGoing = () => going

/**
 * Repeats a job in the background. A slow run is never overlapped, and an error never stops the next run.
 * When several computers share the CRM it only runs on the one that does the work, unless it is about the computer itself (`everywhere`).
 * `quiet`: it sends nobody anything by itself, so it goes on while automations are on hold.
 */
export function every(ms: number, name: string, job: () => unknown | Promise<unknown>, { everywhere = false, quiet = false } = {}) {
  let busy = false
  const run = async () => {
    if (busy || duty.closing || duty.asleep() || !(everywhere || (quiet ? duty.mine() : duty.here()))) return
    busy = true
    going++
    try { await job() } catch (err) { console.error(`[${name}]`, err instanceof Error ? err.message : err) } finally { busy = false; going-- }
  }
  timers.push(setInterval(run, ms))
  return run
}
export function stopAll() { for (const t of timers.splice(0)) clearInterval(t) }
