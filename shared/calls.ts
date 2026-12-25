import type { Call, Task } from './types.ts'

/** What happens to the call task: finished, again the next working day, or on a day and time you choose. */
export type Then = 'done' | 'next_day' | 'ask'
export const THEN: Record<Then, string> = { done: 'The call is done', next_day: 'Try again the next working day', ask: 'Ask me when to call again' }
/** How a call went. `off`: not offered. `gone`: one of your own that was removed. Old calls and automations still know its name. */
export type CallResult = { id: string; name: string; then: Then; own?: true; off?: boolean; gone?: boolean }
/** Always there, in this order until you change it. */
export const RESULTS: CallResult[] = [
  { id: 'answered', name: 'Answered', then: 'done' }, { id: 'no_answer', name: 'No answer', then: 'next_day' }, { id: 'call_back', name: 'Call back', then: 'ask' }, { id: 'meeting_booked', name: 'Meeting booked', then: 'done' },
  { id: 'not_interested', name: 'Not interested', then: 'done' }, { id: 'wrong_number', name: 'Wrong number', then: 'done' }, { id: 'do_not_call', name: 'Do not call', then: 'done' },
]
/** Going through a list of calls cannot do without these. */
export const ALWAYS_ON = ['no_answer', 'do_not_call']

/** What was saved before results had ids of their own. */
const OLD_RESULTS: Record<string, string> = { Talked: 'answered', 'No answer': 'no_answer', 'Left a voicemail': 'no_answer', 'Call back later': 'call_back', 'Wrong number': 'wrong_number' }
export const resultId = (saved: string | null | undefined) => (saved ? OLD_RESULTS[saved] ?? saved : null)
export const resultName = (all: CallResult[], saved: string | null | undefined) => { const id = resultId(saved); return id && (all.find(r => r.id === id)?.name ?? saved!) }
/** In a query: `k` is the call. Answered by a machine is answered for the phone company, and not for you. */
export const MACHINE = `(k.direction = 'out' and coalesce(k.outcome, '') in ('no_answer', ${Object.entries(OLD_RESULTS).filter(([, id]) => id === 'no_answer').map(([was]) => `'${was}'`).join(', ')}))`
/** Which result it is in a query, also for what was saved before. */
export const RESULT_SQL = `case k.outcome ${Object.entries(OLD_RESULTS).map(([was, id]) => `when '${was}' then '${id}'`).join(' ')} else k.outcome end`

/** Why the second of two people with one number is left out. */
export const TWIN = 'With the same number as somebody else on the list'
/** Somebody with an open call task, and whether they can be called now. */
export type CallRow = {
  taskId: string; contactId: string | null; name: string; phone: string | null
  /** Why they are left out. */
  out?: string
  /** Planned for this moment, which is still to come. */
  planned?: number
  /** From when on it is not too early and not too late where they are. 0: it is fine now. */
  opensAt: number
  zone: string
  /** They agreed to texts at some point. A yes to calls is not kept anywhere. */
  agreed: boolean
  practice: boolean
  /** Called or answered in some other way since the day they were due, and nobody has said yet how that went. */
  call?: Pick<Call, 'id' | 'startedAt' | 'direction'> & { /** It goes on right now, in another window. */ going: boolean }
}
/** `ready`: whom calling one by one would put on the list. `unasked`: how many who can be called never said yes to texts, whether they are in `ready` or not. */
export type CallCheck = { ready: string[]; unasked: number; wait: { count: number; first: number } | null; left: { why: string; count: number }[]; practice: number }
/** What a result did, so the screen can say it and change it. `before`: what to send to have it as it was. */
export type Resulted = Call & { tasks: Pick<Task, 'id' | 'title' | 'dueAt' | 'completedAt'>[]; before: { outcome: string | null; at?: number } }
