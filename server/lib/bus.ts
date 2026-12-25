import { AsyncLocalStorage } from 'node:async_hooks'
import type { Actor } from '../../shared/types.ts'
import { duty } from './duty.ts'

export type EventType =
  | 'contact.created' | 'contact.updated' | 'contact.tag_added' | 'contact.tag_removed' | 'contact.dnd_changed'
  | 'note.created' | 'task.created' | 'task.completed' | 'file.added'
  | 'opportunity.created' | 'opportunity.updated' | 'opportunity.stage_changed' | 'opportunity.status_changed'
  | 'appointment.booked' | 'appointment.updated' | 'appointment.status_changed'
  | 'message.received' | 'message.sent' | 'message.failed' | 'call.completed' | 'call.result'
  | 'approval.decided'
  | 'email.opened' | 'email.clicked' | 'email.replied' | 'email.bounced' | 'email.unsubscribed' | 'campaign.started' | 'campaign.labelled' | 'campaign.finished'

export type CrmEvent = {
  type: EventType
  contactId?: string | null
  opportunityId?: string | null
  appointmentId?: string | null
  messageId?: string | null
  data: Record<string, any>
  actor: Actor
  /** Workflow run or AI run that caused this event, if any. */
  runId?: string
  /** How many automations deep this event is. Automations stop starting new ones past a limit. */
  depth: number
}

type ActorContext = { actor: Actor; runId?: string; depth: number }
const store = new AsyncLocalStorage<ActorContext>()
export const currentActor = (): ActorContext => store.getStore() ?? { actor: 'me', depth: 0 }
/** Runs fn so everything it changes is recorded as done by this actor. */
export const runAs = <T>(ctx: ActorContext, fn: () => T): T => store.run(ctx, fn)

type Handler = (event: CrmEvent) => void | Promise<void>
const handlers: Handler[] = []
const pending = new Set<Promise<void>>()

export const onEvent = (handler: Handler) => { handlers.push(handler) }

export function emit(type: EventType, event: Omit<CrmEvent, 'type' | 'actor' | 'depth' | 'runId'>) {
  const ctx = currentActor()
  const full: CrmEvent = { ...event, type, actor: ctx.actor, runId: ctx.runId, depth: ctx.depth }
  if (!duty.mine()) return duty.forward(full)
  for (const handler of handlers) {
    const job = new Promise<void>(resolve => setImmediate(resolve))
      .then(() => runAs(ctx, () => handler(full)))
      .catch(err => console.error(`[event ${type}]`, err))
    pending.add(job)
    void job.finally(() => pending.delete(job))
  }
}

/** Resolves once every event handler has finished, including ones they triggered. */
export async function eventsSettled() {
  while (pending.size) await Promise.all(pending)
}

const listeners = new Set<(topics: string[]) => void>()
const followers = new Set<(topics: string[]) => void>()
let dirty = new Set<string>()
let timer: NodeJS.Timeout | null = null, long = 0

/** Tells open browser tabs to refetch these topics. A topic is the first part of a client query key. */
export function changed(...topics: string[]) {
  // Home and Reports add up everything else, so any change can move their numbers.
  for (const t of [...topics, 'dashboard', 'reports']) dirty.add(t)
  timer ??= setTimeout(tell, long ? 1000 : 40)
}
function tell() {
  const batch = [...dirty]
  dirty = new Set()
  timer = null
  for (const send of [...listeners, ...followers]) send(batch)
}
/** For work that goes through thousands of records in parts. Open tabs hear of it once a second and at the end, instead of asking for everything again after each part. */
export async function takingLong<T>(work: () => Promise<T>): Promise<T> {
  long++
  try { return await work() } finally { if (!--long && timer) { clearTimeout(timer); timer = setTimeout(tell, 40) } }
}
/** How many CRM tabs are open right now. */
export const openTabs = () => listeners.size
export function onChanged(send: (topics: string[]) => void) {
  listeners.add(send)
  return () => { listeners.delete(send) }
}
/** For parts of the server that follow what changes. Unlike an open tab, they do not count as someone looking. */
export const onTopics = (fn: (topics: string[]) => void) => { followers.add(fn) }
/** Whether anyone is looking at the CRM right now, so background checks can slow down when nobody is. */
export const tabsOpen = () => listeners.size > 0
