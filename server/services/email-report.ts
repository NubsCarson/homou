import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { sql, type SQL } from 'drizzle-orm'
import type { DayStats, EmailReport, EmailStats, Interest, Outcomes, StatsRange, StepStats } from '../../shared/campaigns.ts'
import { between } from '../../shared/metrics.ts'
import type { DayKey, Workflow } from '../../shared/types.ts'
import { emailSteps, threadOf, wordingLetter, wordingsOf } from '../../shared/workflows.ts'
import { db } from '../db/index.ts'
import { startOf } from '../lib/day.ts'
import { AppError } from '../lib/errors.ts'
import { getAccount } from '../lib/settings.ts'
import { mailboxEmails } from './mailboxes.ts'

/**
 * Every number about the emails of automations comes from here, and from email_sends and email_events alone. A person is their contact id,
 * which stays in email_sends after the contact is deleted. What a mail scanner did is in email_events too, marked, and never counted.
 */
const DAY = 86_400_000
/** An opportunity this long after the first email of an automation has nothing to do with it any more. */
const CREDIT = 90 * DAY
/** Every timezone offset is a multiple of 15 minutes, so 15-minute groups from SQL always fall inside one local day. */
const SLOT = 900_000
// Written into the SQL as a whole number. A bound number arrives as a decimal, which would turn "/" into a decimal division.
const PER_SLOT = sql.raw(`/ ${SLOT}`)
const DAYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
export const NO_STATS: EmailStats = { contacted: 0, sent: 0, openable: 0, clickable: 0, opened: 0, clicked: 0, replied: 0, autoReplied: 0, positive: 0, bounced: 0, unsubscribed: 0, opportunities: 0, opportunityCents: 0, meetings: 0, won: 0, wonCents: 0 }

export type Span = { start: number; end: number }
/** All email campaigns together, everything that writes to people for real, or each automation by itself. */
const LISTS = 'lists', ALL = 'all', EACH = 'each'
/** One of those, or the id of one automation. */
type Which = string
const rows = <T>(query: SQL) => db.all<T>(query)
const text = (value: string) => `'${value.replaceAll("'", "''")}'`
const PERSON = sql.raw('coalesce(s.contact_id, s.message_id)')
const within = (column: string, span: Span | null) => (span ? sql`${sql.raw(column)} >= ${span.start} and ${sql.raw(column)} < ${span.end}` : sql`true`)
/** Automations with pacing: they email a list. */
export const EMAIL_LISTS = "(select id from workflows where json_type(settings, '$.sending') = 'object')"
/** What went out in practice only counts for an automation that is in practice, and never for all of them together. */
const counted = (which: Which) => which === ALL ? sql`not s.practice` : which === LISTS ? sql`not s.practice and c.id in ${sql.raw(EMAIL_LISTS)}` : which === EACH ? sql`s.practice = c.practice` : sql`s.practice = c.practice and c.id = ${which}`
const sends = (which: Which) => sql`email_sends s join workflows c on c.id = s.workflow_id and ${counted(which)} and s.sent_at > 0`
const events = (which: Which, span: Span | null) => sql`${sends(which)} join email_events e on e.message_id = s.message_id and not e.machine and ${within('e.at', span)}`

/**
 * What really went out or happened, on `messages m`. For an automation in practice only what was played counts. A real one never counts
 * practice, except for the sample data, which stands for the real thing.
 */
export const REAL = (practice: 0 | 1, m = 'm') => (practice ? `${m}.simulated = 1` : `(${m}.simulated = 0 or ${m}.provider_id like 'sample-%')`)
export const HOUR = 3_600_000
/** The task a call `k` was made for: the newest call task of an automation for this person that was open then, or ticked off up to an hour before. */
const CALL_TASK = `(select q.id from tasks q where q.contact_id = k.contact_id and q.type = 'call' and q.workflow_id is not null and q.created_at <= k.started_at and (q.completed_at is null or k.started_at <= q.completed_at + ${HOUR}) order by q.created_at desc, q.rowid desc limit 1)`

export type Credit = { kind: 'opportunity' | 'meeting'; id: string; person: string; cents: number; won: number; at: number; wonAt: number | null; workflowId: string; channel: 'email' | 'text' | 'call'; stepId: string | null; variantId: string | null; mailboxId: string | null }
/**
 * Opportunities and meetings as SQL, each with the last email, text or answered call of an automation before it, unless that automation had
 * already been at it for 90 days. Email campaigns are only compared with each other, and so are all the others, so a reminder never takes a
 * win from the outreach. A record can be here twice for that reason.
 * A deleted automation keeps what it had, so deleting one never changes the numbers of another.
 * The dashboards count from these same rows, so both always say the same. `only`: which records to look at, when it is not about all of them.
 */
export const creditRows = (practice: 0 | 1, only = 'true') => `(
  with made as materialized (
    select 'opportunity' kind, id, contact_id, value_cents cents, status = 'won' won, created_at at, coalesce(closed_at, created_at) won_at from opportunities where contact_id is not null and ${only}
    union all select 'meeting', id, contact_id, 0, 0, created_at, null from appointments where contact_id is not null and status not in ('cancelled', 'invalid') and ${only}),
  touches as materialized (
    select contact_id, sent_at at, workflow_id, step_id, variant_id, mailbox_id, 'email' channel, paced, rowid nr from email_sends where contact_id in (select contact_id from made) and workflow_id is not null and sent_at > 0 and practice = ${practice}
    union all select m.contact_id, m.created_at, m.workflow_id, m.step_id, null, null, 'text', 0, m.rowid from messages m where m.contact_id in (select contact_id from made) and m.channel = 'sms' and m.direction = 'out' and m.workflow_id is not null and m.status in ('sent', 'delivered') and ${REAL(practice)}
    union all select k.contact_id, k.started_at, t.workflow_id, t.step_id, null, null, 'call', 0, k.rowid from calls k join messages m on m.id = k.message_id and ${REAL(practice)} join tasks t on t.id = ${CALL_TASK} where k.contact_id in (select contact_id from made) and k.direction = 'out' and k.status = 'completed'),
  known as materialized (select t.*, w.id is not null here, coalesce(json_type(w.settings, '$.sending') = 'object', case when w.id is null then t.paced end, 0) list from touches t left join workflows w on w.id = t.workflow_id),
  ranked as (select r.*, t.workflow_id, t.step_id, t.variant_id, t.mailbox_id, t.channel, t.list, t.here, row_number() over (partition by r.kind, r.id, t.list order by t.at desc, t.nr desc) nth, min(t.at) over (partition by r.kind, r.id, t.workflow_id) began from made r join known t on t.contact_id = r.contact_id and t.at <= r.at)
  select * from ranked where nth = 1 and here and at - began <= ${CREDIT})`
/** The automation an opportunity or an appointment came from, or null. The same rule as the numbers, and the email campaign when there is one. */
export function cameFrom(id: string) {
  const by = (practice: 0 | 1) => rows<{ id: string; name: string }>(sql`select k.id, k.name from ${sql.raw(creditRows(practice, `id = ${text(id)}`))} r join workflows k on k.id = r.workflow_id and k.practice = ${practice} order by r.list desc`)[0]
  return by(0) ?? by(1) ?? null
}
function credits(which: Which): Credit[] {
  const together = which === ALL || which === LISTS
  // For one automation only what its own people brought in has to be looked at.
  const only = together || which === EACH ? undefined : `contact_id in (${['email_sends', 'messages', 'tasks'].map(table => `select contact_id from ${table} where workflow_id = ${text(which)}`).join(' union ')})`
  const of = (practice: 0 | 1) => rows<Credit>(sql`select r.kind, r.id, r.contact_id person, r.cents, r.won, r.at, r.won_at wonAt, r.workflow_id workflowId, r.channel, r.step_id stepId, r.variant_id variantId, r.mailbox_id mailboxId
    from ${sql.raw(creditRows(practice, only))} r join workflows c on c.id = r.workflow_id ${which === LISTS ? sql`and c.id in ${sql.raw(EMAIL_LISTS)}` : sql``} ${together ? sql`` : sql`and c.practice = ${practice}`} ${together || which === EACH ? sql`` : sql`and c.id = ${which}`}`)
  return [...of(0), ...(together ? [] : of(1))]
}
/** Everything that is credited to one automation. */
export const creditsOf = (workflowId: string) => credits(workflowId)
/** What those come to, in people and in cents, for the ones that count. Nobody and nothing counts twice. */
export function outcomesOf(credited: Credit[], span: Span | null): Outcomes {
  const inside = (ms: number | null) => ms != null && (!span || (ms >= span.start && ms < span.end)), added = credited.filter(c => inside(c.at)), won = credited.filter(c => c.won && inside(c.wonAt)), of = (kind: Credit['kind']) => added.filter(c => c.kind === kind)
  const people = (list: Credit[]) => new Set(list.map(c => c.person)).size, cents = (list: Credit[]) => [...new Map(list.map(c => [c.id, c.cents])).values()].reduce((sum, n) => sum + n, 0)
  return { opportunities: people(of('opportunity')), opportunityCents: cents(of('opportunity')), meetings: people(of('meeting')), won: people(won), wonCents: cents(won) }
}

/** An email from before there were wordings is wording A. */
type By = { sql: SQL; of: (c: Credit) => string }
const BY = {
  all: { sql: sql`''`, of: () => '' }, workflow: { sql: sql`s.workflow_id`, of: c => c.workflowId }, step: { sql: sql`coalesce(s.step_id, '')`, of: c => c.stepId ?? '' },
  variant: { sql: sql`coalesce(s.step_id, '') || '/' || coalesce(s.variant_id, 'a')`, of: c => `${c.stepId ?? ''}/${c.variantId ?? 'a'}` }, mailbox: { sql: sql`coalesce(s.mailbox_id, '')`, of: c => c.mailboxId ?? '' },
} satisfies Record<string, By>
const FROM_EVENT = { open: 'opened', click: 'clicked', reply: 'replied', auto_reply: 'autoReplied', unsubscribe: 'unsubscribed' } as const

/** The same numbers for every step, wording, mailbox or automation. */
function group(by: By, which: Which, span: Span | null, credited: Credit[]): Map<string, EmailStats> {
  const out = new Map<string, EmailStats>()
  const at = (key: string) => out.get(key) ?? out.set(key, { ...NO_STATS }).get(key)!
  for (const { k, ...n } of rows<{ k: string; sent: number; contacted: number; openable: number; clickable: number }>(sql`select ${by.sql} k, count(*) sent, count(distinct ${PERSON}) contacted, count(distinct case when s.tracks_opens then ${PERSON} end) openable, count(distinct case when s.tracks_clicks then ${PERSON} end) clickable
    from ${sends(which)} where ${within('s.sent_at', span)} group by 1`)) Object.assign(at(k), n)
  for (const r of rows<{ k: string; type: keyof typeof FROM_EVENT | 'bounce'; people: number; emails: number; good: number }>(sql`
    select ${by.sql} k, e.type, count(distinct ${PERSON}) people, count(distinct s.message_id) emails, count(distinct case when s.positive then ${PERSON} end) good from ${events(which, span)} group by 1, 2`)) {
    const stats = at(r.k)
    if (r.type === 'bounce') stats.bounced = r.emails
    else stats[FROM_EVENT[r.type]] = r.people
    if (r.type === 'reply') stats.positive = r.good
  }
  for (const [key, own] of Map.groupBy(credited.filter(c => c.channel === 'email'), by.of)) { const came = outcomesOf(own, span); if (came.opportunities || came.meetings || came.won) Object.assign(at(key), came) }
  return out
}

/** All-time numbers of every automation, or of one. */
export const statsByWorkflow = (id?: string) => group(BY.workflow, id ?? EACH, null, credits(id ?? EACH))

/** All-time numbers of every wording of one automation, by "<step id>/<wording id>". Without what came of it. */
export const statsByVariant = (id: string) => group(BY.variant, id, null, [])

// ---- Days ----

const nextDay = (day: string, n = 1) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
export const dayAt = (ms: number, timezone: string) => format(new TZDate(ms, timezone), 'yyyy-MM-dd')
/** Both days included. */
export const spanOf = (from: string, to: string, timezone: string): Span => ({ start: startOf(from, timezone), end: startOf(nextDay(to), timezone) })
export function checkDates(from: string, to: string) {
  if (to < from) throw new AppError('The end date must be on or after the start date')
  if (Date.parse(to) - Date.parse(from) >= 1830 * DAY) throw new AppError('Pick a range of up to 5 years')
}

const HIT = { sent: 'sent', contacted: 'contacted', open: 'opened', click: 'clicked', reply: 'replied', good: 'positive', bounce: 'bounced', unsubscribe: 'unsubscribed' } as const
/** Each person counts on the day it first happened in this period, so the days add up to the totals. */
function byDay(which: Which, span: Span, days: string[], starts: number[]): DayStats[] {
  const out = days.map((day): DayStats => ({ day, sent: 0, contacted: 0, opened: 0, clicked: 0, replied: 0, positive: 0, bounced: 0, unsubscribed: 0 }))
  const first = (type: string, name: string, per: SQL, more = sql`true`) => sql`union all select ${name}, min(e.at) from ${events(which, span)} where e.type = ${type} and ${more} group by ${per}`
  const found = rows<{ k: keyof typeof HIT; slot: number; n: number }>(sql`select k, at ${PER_SLOT} slot, count(*) n from (
    select 'sent' k, s.sent_at at from ${sends(which)} where ${within('s.sent_at', span)}
    union all select 'contacted', min(s.sent_at) from ${sends(which)} where ${within('s.sent_at', span)} group by ${PERSON}
    ${first('open', 'open', PERSON)} ${first('click', 'click', PERSON)}
    union all select * from (select null k, null at where 0 ${first('reply', 'reply', PERSON)} ${first('reply', 'good', PERSON, sql`s.positive`)} ${first('unsubscribe', 'unsubscribe', PERSON)} ${first('bounce', 'bounce', sql`s.message_id`)})
  ) group by 1, 2`)
  for (const r of found) {
    let lo = 0, hi = starts.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= r.slot * SLOT) lo = mid; else hi = mid - 1 }
    out[lo][HIT[r.k]] += r.n
  }
  return out
}

// ---- The whole report ----

/** Mailboxes that sent something and were removed since, with the address they had. */
export const removedMailboxes = () => { const known = mailboxEmails(); return rows<{ id: string | null }>(sql`select distinct mailbox_id id from email_sends where sent_at > 0 and not practice`).flatMap(({ id }) => (id && id !== 'main' && !known.has(id) ? [{ id, email: addressOf(id) }] : [])) }
/** A mailbox that was removed is still known by what it sent. */
const addressOf = (id: string) => mailboxEmails().get(id)
  ?? rows<{ email: string }>(sql`select from_address email from all_messages where id in (select message_id from email_sends where mailbox_id = ${id} and sent_at > 0 order by sent_at desc limit 20) and from_address like '%@%' limit 1`)[0]?.email ?? (id === 'main' ? 'Practice' : 'A mailbox that was removed')

function report(which: Which, { from, to, before: earlier }: StatsRange, steps?: (span: Span | null, credited: Credit[]) => StepStats[]): EmailReport {
  const { timezone } = getAccount(), today = dayAt(Date.now(), timezone), ranged = !!(from || to)
  const known = rows<{ first: number | null; last: number | null }>(sql`select min(s.sent_at) first, max(s.sent_at) last from ${sends(which)}`)[0]
  const begin = from ?? dayAt(known.first ?? Date.now(), timezone), until = to ?? (known.last ? [today, dayAt(known.last, timezone)].sort()[1] : today)
  const length = Math.round((Date.parse(until) - Date.parse(begin)) / DAY) + 1
  if (from && to) checkDates(from, to)
  const days = known.first || ranged ? Array.from({ length: Math.max(0, length) }, (_, i) => nextDay(begin, i)) : []
  const starts = days.map(d => startOf(d, timezone)), whole: Span = { start: starts[0] ?? 0, end: startOf(nextDay(until), timezone) }
  const span = ranged ? whole : null, credited = credits(which)
  const compared = earlier ?? between(begin, until).before, before = ranged ? spanOf(compared.from, compared.to, timezone) : null

  const times = new Map<string, number>()
  for (const { at, n } of rows<{ at: number; n: number }>(sql`select e.at ${PER_SLOT} * ${sql.raw(String(SLOT))} at, count(*) n from ${events(which, span)} where e.type = 'reply' group by 1`)) { const d = new TZDate(at, timezone), key = `${DAYS[d.getDay()]} ${d.getHours()}`; times.set(key, (times.get(key) ?? 0) + n) }
  return {
    totals: group(BY.all, which, span, credited).get('') ?? { ...NO_STATS },
    previous: (before && group(BY.all, which, before, credited).get('')) ?? { ...NO_STATS },
    byDay: days.length ? byDay(which, whole, days, starts) : [],
    steps: steps?.(span, credited) ?? [],
    mailboxes: [...group(BY.mailbox, which, span, credited)].map(([mailboxId, stats]) => ({ ...stats, mailboxId, email: addressOf(mailboxId) })).sort((a, b) => b.sent - a.sent || a.email.localeCompare(b.email)),
    replyTimes: [...times].map(([key, count]) => { const [day, hour] = key.split(' '); return { day: day as DayKey, hour: Number(hour), count } }),
    // The label belongs to the automation they answered last. Someone who only sent an automatic reply shows as out of office.
    interests: rows<{ interest: Interest | null; count: number }>(sql`
      select l.interest, count(*) count from (select max(e.at + (e.type = 'reply') * 1e15), total(e.type = 'reply') real, s.workflow_id, s.contact_id from ${events(which, span)} where e.type in ('reply', 'auto_reply') group by ${PERSON}) a
      left join all_workflow_people l on l.workflow_id = a.workflow_id and l.contact_id = a.contact_id where a.real or l.interest = 'out_of_office' group by 1 order by 2 desc`),
  }
}
/** Over every email campaign, or over every automation. */
export const reportAll = (range: StatsRange = {}, kind: 'campaigns' | 'all' = 'campaigns') => report(kind === 'all' ? ALL : LISTS, range)

export function reportOne(w: Pick<Workflow, 'id' | 'draft' | 'wordingsOff'>, range: StatsRange = {}): EmailReport {
  return report(w.id, range, (span, credited) => {
    const byStep = group(BY.step, w.id, span, credited), byVariant = group(BY.variant, w.id, span, credited), now = emailSteps(w.draft).map(e => ({ ...e, wordings: wordingsOf(e.step).map(v => (threadOf(w.draft, e.step) === 'reply' ? { ...v, subject: '' } : v)) }))
    // What went out and was deleted since. Leaving it out would make the steps add up to less than the total.
    const gone = rows<{ step: string; variant: string; last: string }>(sql`select coalesce(s.step_id, '') step, coalesce(s.variant_id, 'a') variant, max(s.message_id) last from ${sends(w.id)} group by 1, 2 order by min(s.sent_at)`)
      .filter(g => !now.some(e => e.step.id === g.step && e.wordings.some(v => v.id === g.variant)))
    const numbers = (stepId: string, wordingId: string) => byVariant.get(`${stepId}/${wordingId}`) ?? NO_STATS
    const removed = (stepId: string, from: number): StepStats['variants'] => gone.filter(g => g.step === stepId).map((g, i) => ({ ...numbers(stepId, g.variant), variantId: g.variant, letter: wordingLetter(from + i), subject: rows<{ subject: string | null }>(sql`select subject from all_messages where id = ${g.last}`)[0]?.subject ?? '', off: true, removed: true }))
    const steps = now.map(({ step: { id }, name, wordings }): StepStats => ({
      ...(byStep.get(id) ?? NO_STATS), stepId: id, name,
      variants: [...wordings.map((v, n) => ({ ...numbers(id, v.id), variantId: v.id, letter: wordingLetter(n), subject: v.subject, off: w.wordingsOff.includes(`${id}/${v.id}`) })), ...removed(id, wordings.length)],
    }))
    const lost = [...new Set(gone.map(g => g.step))].filter(id => !now.some(e => e.step.id === id))
    return [...steps, ...lost.map((id, i): StepStats => ({ ...(byStep.get(id) ?? NO_STATS), stepId: id, name: `Email ${steps.length + i + 1}`, removed: true, variants: removed(id, 0) }))]
  })
}
