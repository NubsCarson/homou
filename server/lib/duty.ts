import type { PhoneChoice } from '../../shared/views.ts'
import type { CrmEvent } from './bus.ts'

/** What a computer is connected to. `mail`: the address of every connected mailbox by its id. `everyday`: the one for everyday email. `page`: the public page. */
export type Reach = { phone: string | null; /** Every phone number, the default first. */ phones?: PhoneChoice[]; mail: Record<string, string>; everyday: string; page: string | null; claude: boolean }

/**
 * Several computers can share one CRM through Supabase. Only one of them sends, checks for mail and runs automations, or people
 * would get everything twice. This says whether it is this one. The sync decides (server/sync/duty.ts); by itself a computer always is.
 */
export const duty = {
  /** Nothing happens in this copy, not even what a computer does for itself: the CRM is somewhere else, or on its way (host/work.ts). */
  asleep: () => false,
  /** It is about to go to sleep. What is going on is brought to its end, and nothing new begins. */
  closing: false,
  /** Changes somebody asked for that are not done yet. */
  busy: 0,
  /** This computer does the work. */
  mine: () => !duty.asleep(),
  /** Automations are on hold, because the owner went back to a backup (hold.ts). */
  held: () => false,
  /** Whether anything automatic may go out from here. What automations, campaigns and agents ask first. */
  here: () => duty.mine() && !duty.held(),
  /** What the computer that does it is connected to. Null when that is not known. */
  reach: (): Reach | null => null,
  /** Takes what happened to the computer that runs the automations. */
  forward: (_event: CrmEvent) => {},
}

const jobs: (() => unknown)[] = []
const run = (job: () => unknown) => { try { job() } catch (err) { console.error('[duty]', err) } }
/** Picks up what was going before. Runs now when this computer does the work, and again whenever it takes over. */
export function onDuty(job: () => unknown) {
  jobs.push(job)
  if (duty.mine()) job()
}
export const beginDuty = () => jobs.forEach(run)
