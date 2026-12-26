import os from 'node:os'
import { HOST_NAMES, type HostKey } from '../../shared/host.ts'
import { asc, eq, inArray } from 'drizzle-orm'
import { db, messages, waitingEvents } from '../db/index.ts'
import { changed, emit, runAs, type CrmEvent } from '../lib/bus.ts'
import { DATA } from '../db/update.ts'
import { beginDuty, duty, type Reach } from '../lib/duty.ts'
import { isStandby, keep, link, recall, saveLink, setStandby } from './state.ts'

/**
 * Which computer does the work. The one that has it tells Supabase every few seconds. It stops by itself when that did not get
 * through for a while, and well before another one may take over (three minutes in setup.sql), so two never do it at once.
 */
const HOLD = 150_000
export type Beat = {
  mine: boolean
  pushNo: number
  holder: { id: string; name: string; reach: Reach | null; data?: number | null; quietMs: number; unsure: boolean } | null
  wanted: { id: string; name: string } | null
  others: number
  /** The newest version of the CRM that was here in the last hour. */
  newest?: number | null
}
let confirmedAt = 0, giving = false, wanting = false, on = false
let holder: (NonNullable<Beat['holder']> & { heardAt: number }) | null = null

/** Filled in by the parts that know, so this file needs none of them. */
export const mine = {
  reach: (): Reach => ({ phone: null, mail: {}, everyday: 'main', page: null, claude: false }),
  /** This computer has the work from now on. `from`: who had it. `asked`: by a click, not by itself. `older`: it could not go on, because it has an older version. */
  tookOver: (_from: string | null, _missing: string[], _asked: boolean, _older: boolean) => {},
}

export const thisComputer = () => HOST_NAMES[process.env.CRM_HOST as HostKey] ?? (os.hostname().replace(/\.(local|lan|home|fritz\.box)$/i, '').replace(/-/g, ' ') || 'This computer')

duty.mine = () => {
  if (duty.asleep()) return false
  const l = link()
  if (!l) return !isStandby()
  return l.mine && !l.apart && !giving && (l.alone || Date.now() - confirmedAt < HOLD)
}
duty.reach = () => holder?.reach ?? null
duty.forward = event => { if (link()) db.insert(waitingEvents).values({ event: event as unknown as Record<string, unknown> }).run() }

/** What the one that does the work can reach and this computer cannot. */
export function missingHere(): string[] {
  const theirs = holder?.reach, own = mine.reach()
  if (!theirs) return []
  const boxes = Object.keys(theirs.mail).filter(id => !own.mail[id])
  return [theirs.phone && !own.phone && 'Twilio', ...boxes.map(id => theirs.mail[id]), theirs.page && !own.page && 'Cloudflare', theirs.claude && !own.claude && 'AI'].filter(s => typeof s === 'string')
}

/** Supabase is at an older version than this computer. Whoever has the work brings the update, so it moves here first, the way it always does. */
let ahead = false
export const setAhead = (yes: boolean) => { ahead = yes }
export const holderIsOlder = () => !!holder && (holder.data ?? 0) < DATA
/** A computer with a newer version is here too and waits for this one to be updated. */
let waitedFor = false
export const isWaitedFor = () => waitedFor && !!link()

const busySending = () => !!db.select({ id: messages.id }).from(messages).where(eq(messages.status, 'sending')).limit(1).get()
let givingSince = 0
/** What to tell Supabase this time. `sent`: everything from here has gone up. */
export function say(sent: boolean): 'give' | 'hold' | 'take' | 'spare' | 'look' {
  const l = link()!
  if (l.mine) return giving && !ahead && sent && (!busySending() || Date.now() - givingSince > 60_000) ? 'give' : 'hold'
  // One that was not heard from since this computer came may not know that there is another one. It goes on by itself, so taking over is up to you.
  if (wanting || (ahead && holder?.heardAt && !holder.unsure && holderIsOlder() && !missingHere().length)) return 'take'
  // Taking over by itself must not make things fail that worked over there.
  return missingHere().length ? 'look' : 'spare'
}
/** Supabase has answered. */
export function hear(beat: Beat) {
  const l = link()!, before = workState()
  if (beat.mine && !l.mine) mine.tookOver(holder?.name ?? null, missingHere(), wanting, ahead)
  // Remembered over a restart, so what is sent without internet is written for the right connection.
  if (JSON.stringify([beat.holder?.name, beat.holder?.reach]) !== JSON.stringify([holder?.name, holder?.reach])) keep('holder', beat.holder)
  holder = beat.holder && { ...beat.holder, heardAt: Date.now() }
  waitedFor = (beat.newest ?? 0) > DATA
  if (beat.mine !== l.mine || (beat.others === 0) !== l.alone) saveLink({ mine: beat.mine, alone: beat.others === 0 })
  if (beat.mine) {
    wanting = false
    if (beat.wanted && !giving) { giving = true; givingSince = Date.now() } else if (!beat.wanted) giving = false
  } else { giving = false; on = false }
  if (before !== workState()) changed('supabase')
}
/** Everything from Supabase is in, so the work can go on from there. `asked`: when the question went out. */
export function confirm(asked: number) {
  confirmedAt = asked
  if (!duty.mine()) return
  if (!on) { on = true; beginDuty(); changed('supabase') }
  // What happened on the other computers meanwhile.
  for (const w of db.select().from(waitingEvents).orderBy(asc(waitingEvents.createdAt)).limit(500).all()) {
    if (!db.delete(waitingEvents).where(eq(waitingEvents.id, w.id)).run().changes) continue
    // Nobody expects a welcome text for something that happened days ago.
    if (Date.now() - w.createdAt > 86_400_000) continue
    const { type, actor, by = null, runId, depth, ...event } = w.event as unknown as CrmEvent
    runAs({ actor, by, runId, depth }, () => emit(type, event))
  }
}
/** At the start: a computer by itself goes on right away, also without internet. With others around it asks first. */
export function startOfDay() {
  const last = link() && recall<NonNullable<Beat['holder']>>('holder')
  holder = last ? { ...last, quietMs: 0, heardAt: 0 } : null
  on = duty.mine()
}
export function want(yes: boolean) { wanting = yes; changed('supabase') }
/** Forgets who did what, after connecting to something else. */
export function resetDuty() { confirmedAt = 0; giving = wanting = ahead = waitedFor = false; holder = null; keep('holder', null); on = duty.mine() }

/** Only for tests: as if time had gone by. */
export const age = (ms: number) => { confirmedAt -= ms; if (holder) holder.heardAt -= ms }

/** On a copy that was disconnected. */
export function workHere() {
  setStandby(false)
  if (!on) { on = true; beginDuty() }
  changed('supabase')
}

export function workState(): 'here' | 'elsewhere' | 'moving' | 'nobody' | 'off' {
  const l = link()
  if (!l) return isStandby() ? 'off' : 'here'
  if (duty.mine()) return 'here'
  if (wanting) return 'moving'
  if (l.mine && !giving) return holder ? 'here' : 'nobody'
  return holder && holder.quietMs + Date.now() - holder.heardAt < 300_000 ? 'elsewhere' : 'nobody'
}
export const theHolder = () => holder && { name: holder.name, seenAt: holder.heardAt - holder.quietMs, unsure: holder.unsure }
