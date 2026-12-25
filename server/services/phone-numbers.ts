import { and, eq, inArray, sql } from 'drizzle-orm'
import type { PhoneChoice, PhoneUse, PhoneUses } from '../../shared/views.ts'
import { agents, aiRuns, calls, db, messages, workflowVersions, workflows } from '../db/index.ts'
import { currentActor } from '../lib/bus.ts'
import { AppError, notConnected } from '../lib/errors.ts'
import { formatPhone } from '../lib/phone.ts'
import { myNumbers } from '../providers/index.ts'
import { nextDefault } from '../providers/twilio-setup.ts'

/** Which of your numbers a text or a call goes out from. */
type By = 'sms' | 'voice'

/** Why nothing can go out from it, in plain words. */
function trouble(number: string, by: By, all: PhoneChoice[]): string | null {
  const own = all.find(n => n.number === number)
  if (!own) return `${formatPhone(number)} is not one of your numbers any more. Choose another one to ${by === 'sms' ? 'send' : 'call'} from.`
  if (own.problem) return `${own.problem}. Choose another one to ${by === 'sms' ? 'send' : 'call'} from, or take it off your list under Settings, Phone numbers.`
  return own[by] ? null : `${formatPhone(number)} is for ${by === 'sms' ? 'calls' : 'texts'} only. Choose another one to ${by === 'sms' ? 'send' : 'call'} from.`
}
function working(number: string, by: By, all: PhoneChoice[]) {
  const why = trouble(number, by, all)
  if (why) throw new AppError(why, { status: 409, code: 'number', data: { number } })
  return number
}

/** The one of these that somebody knows: where they last wrote to or called, or you last picked for them, and else what they last got something from. */
function known(contactId: string, among: string[]): string | undefined {
  if (!among.length) return undefined
  const list = sql.join(among.map(n => sql`${n}`), sql`, `)
  return db.get<{ n: string } | undefined>(sql`select n from (
    select iif(direction = 'in', to_address, from_address) as n, direction = 'in' or source = 'me' as strong, created_at as at, rowid as r from messages where contact_id = ${contactId} and channel = 'sms' and provider = 'twilio'
    union all select iif(direction = 'in', to_number, from_number), 1, started_at, 0 from calls where contact_id = ${contactId}
  ) where n in (${list}) order by strong desc, at desc, r desc limit 1`)?.n
}

/** Whose turn it was last, for each group of numbers that take turns. Looked up once, then counted on. */
const turns = new Map<string, number>()
function nextInTurn(numbers: string[]) {
  const key = numbers.join(), last = turns.get(key) ?? numbers.indexOf(db.select({ n: messages.fromAddress }).from(messages).where(and(eq(messages.channel, 'sms'), eq(messages.direction, 'out'), inArray(messages.fromAddress, numbers))).orderBy(sql`rowid desc`).limit(1).get()?.n ?? '')
  const now = (last + 1) % numbers.length
  turns.set(key, now)
  return numbers[now]
}

/**
 * `wanted`: one number, or several that take turns, where one person always hears from the same one. Left out, it is the number they
 * know, and the default for somebody new. Says why instead of quietly taking another one.
 */
export function numberFor(contactId: string | null, by: By, wanted?: string[]): string {
  const all = myNumbers()
  if (wanted?.length === 1) return working(wanted[0], by, all)
  if (wanted?.length) {
    const before = contactId && known(contactId, wanted)
    if (before) return working(before, by, all)
    const fine = wanted.filter(n => !trouble(n, by, all))
    return fine.length ? nextInTurn(fine) : working(wanted[0], by, all)
  }
  const { number, problem } = usualNumber(contactId, by)
  if (!number) throw notConnected('phone')
  if (problem) throw new AppError(problem, { status: 409, code: 'number', data: { number } })
  return number
}
/** The number somebody is written to or called from when nobody picks another one, and why that would not work. */
export function usualNumber(contactId: string | null, by: By): { number: string | null; problem: string | null } {
  const all = myNumbers(), number = (contactId && known(contactId, all.filter(n => n[by]).map(n => n.number))) || all[0]?.number
  return number ? { number, problem: trouble(number, by, all) } : { number: null, problem: null }
}
/** For a step that has numbers of its own: says early when none of them can send. */
export function checkNumbers(wanted: string[] | undefined) {
  const all = myNumbers()
  if (wanted?.length && all.length && wanted.every(n => trouble(n, 'sms', all))) working(wanted[0], 'sms', all)
}
/** What an agent was told to send from. */
export function agentNumbers(): string[] | undefined {
  const { actor, runId } = currentActor()
  if (actor !== 'agent' || !runId) return undefined
  return db.select({ scope: agents.scope }).from(aiRuns).innerJoin(agents, eq(agents.id, aiRuns.agentId)).where(eq(aiRuns.id, runId)).get()?.scope.fromNumbers
}

// ---- What a number is used for ----
/** Automations, drafts included, and agents that were told to send from it. */
export function usedBy(number: string): PhoneUse[] {
  // The number is stored on its own, so its quotes tell it apart from one inside a sentence.
  const inside = (value: unknown) => JSON.stringify(value ?? null).includes(`"${number}"`)
  const flows = db.select({ id: workflows.id, name: workflows.name, draft: workflows.draft, live: workflowVersions.graph }).from(workflows).leftJoin(workflowVersions, eq(workflowVersions.id, workflows.versionId)).all().filter(w => inside(w.draft) || inside(w.live))
  const bots = db.select({ id: agents.id, name: agents.name, scope: agents.scope }).from(agents).all().filter(a => a.scope.fromNumbers?.includes(number))
  return [...flows.map(w => ({ kind: 'automation' as const, id: w.id, name: w.name, link: `/workflows/${w.id}` })), ...bots.map(a => ({ kind: 'agent' as const, id: a.id, name: a.name, link: `/agents/${a.id}` }))]
}
export function usesOf(sid: string, number: string): PhoneUses {
  const count = (query: ReturnType<typeof sql>) => db.get<{ n: number }>(query)!.n
  return {
    usedBy: usedBy(number),
    planned: count(sql`select count(*) as n from ${messages} where status = 'scheduled' and channel = 'sms' and from_address = ${number}`),
    people: count(sql`select count(distinct contact_id) as n from (select contact_id from ${messages} where channel = 'sms' and provider = 'twilio' and ${number} in (from_address, to_address) union all select contact_id from ${calls} where ${number} in (from_number, to_number))`),
    nextDefault: nextDefault(sid)?.number ?? null,
  }
}
