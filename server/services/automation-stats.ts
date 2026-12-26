import { sql, type SQL } from 'drizzle-orm'
import { MACHINE } from '../../shared/calls.ts'
import { POSITIVE, type AutomationStats, type PeopleStats, type StatsRange } from '../../shared/campaigns.ts'
import { between, type TeammateStats } from '../../shared/metrics.ts'
import type { WorkflowStep } from '../../shared/types.ts'
import { db } from '../db/index.ts'
import { getAccount, getSetting } from '../lib/settings.ts'
import { getWorkflow } from '../workflows/runs.ts'
import { PERSON_STATUS, REACHED } from '../workflows/status.ts'
import { checkDates, creditsOf, dayAt, HOUR, outcomesOf, REAL, reportOne, spanOf, type Credit, type Span } from './email-report.ts'
import { alone } from './members.ts'
import { STOP } from './messages.ts'
import { NOT_LISTED, sections } from './step-sections.ts'

/**
 * Everything the Stats tab of one automation shows. People are different contacts, counted once, and test runs never count. With dates
 * everything goes by the day it happened. What is open, late or here is how it stands right now.
 */
const ANSWER = 30 * 24 * HOUR
const rows = <T>(query: SQL) => db.all<T>(query)
type Row = { step: string; [n: string]: string | number }

export function automationStats(workflowId: string, { from, to, before }: StatsRange = {}): AutomationStats & { teammates?: TeammateStats[] } {
  const w = getWorkflow(workflowId), { timezone } = getAccount(), now = Date.now(), ranged = !!(from || to), credited = creditsOf(w.id), practice = w.practice ? 1 : 0, real = (m: string) => sql.raw(REAL(practice, m))
  // One end is enough: up to today, or from the day the first one started.
  if (ranged) {
    const first = rows<{ at: number | null }>(sql`select min(started_at) at from workflow_people where workflow_id = ${w.id}`)[0].at ?? now
    from ??= [dayAt(first, timezone), to!].sort()[0]; to ??= [dayAt(now, timezone), from].sort()[1]
    checkDates(from, to); before ??= between(from, to).before
  }
  const span = ranged ? spanOf(from!, to!, timezone) : null, within = (column: string, over: Span | null = span) => { const at = sql.raw(column); return over ? sql`${at} >= ${over.start} and ${at} < ${over.end}` : sql`${at} is not null` }

  const states = new Map(rows<{ status: string; n: number }>(sql`select ${sql.raw(PERSON_STATUS)} status, count(*) n from workflow_people p left join workflow_runs r on r.id = p.run_id where p.workflow_id = ${w.id} group by 1`).map(s => [s.status, s.n])), many = (...s: string[]) => s.reduce((n, x) => n + (states.get(x) ?? 0), 0)
  const people = (over: Span | null): PeopleStats => ({
    ...rows<Pick<PeopleStats, 'people' | 'reached' | 'answered' | 'interested'>>(sql`select count(*) filter (where ${within('p.started_at', over)}) people, count(*) filter (where ${within('p.started_at', over)} and ${sql.raw(REACHED)}) reached,
      count(*) filter (where ${within('p.first_answer_at', over)}) answered, count(*) filter (where p.interest in ${POSITIVE} ${over ? sql`and ${within('p.interest_at', over)}` : sql``}) interested
      from workflow_people p left join workflow_runs r on r.id = p.run_id where p.workflow_id = ${w.id}`)[0], ...outcomesOf(credited, over),
  })

  /** By whose they are now. Nothing while you work alone, or while nobody in it is anybody's. */
  const byTeammate = (): TeammateStats[] => {
    if (alone()) return []
    const whose = new Map(rows<{ id: string; who: string | null }>(sql`select c.id, c.assigned_id who from contacts c where c.id in (select contact_id from workflow_people where workflow_id = ${w.id})`).map(c => [c.id, c.who]))
    const mine = Map.groupBy(credited, c => whose.get(c.person) ?? null), out = new Map<string | null, TeammateStats>()
    const at = (memberId: string | null) => out.get(memberId) ?? out.set(memberId, { memberId, people: 0, answered: 0, sent: 0, meetings: 0, won: 0, wonCents: 0 }).get(memberId)!
    for (const { who, ...n } of rows<{ who: string | null; people: number; answered: number }>(sql`select c.assigned_id who, count(*) filter (where ${within('p.started_at')}) people, count(*) filter (where ${within('p.first_answer_at')}) answered from workflow_people p join contacts c on c.id = p.contact_id where p.workflow_id = ${w.id} group by 1`)) Object.assign(at(who), n)
    for (const [who, own] of mine) { const { meetings, won, wonCents } = outcomesOf(own, span); Object.assign(at(who), { meetings, won, wonCents }) }
    for (const { who, n } of rows<{ who: string; n: number }>(sql`select who, count(*) n from (
      select s.member_id who, s.sent_at at from email_sends s where s.workflow_id = ${w.id} and s.sent_at > 0 and s.practice = ${practice} union all select m.member_id, m.created_at from ${outgoing} and m.status <> 'failed') where who is not null and ${within('at')} group by 1`)) at(who).sent = n
    const all = [...out.values()].filter(t => t.people || t.answered || t.sent || t.meetings || t.won)
    return all.some(t => t.memberId) ? all.sort((a, b) => Number(!a.memberId) - Number(!b.memberId) || b.wonCents - a.wonCents || b.meetings - a.meetings || b.answered - a.answered || b.people - a.people) : []
  }

  // ---- Step by step ----

  const draft = sections(w.draft)
  const named = new Map(rows<{ step: string; name: string }>(sql`select step_id step, name, max(rowid) from workflow_logs where workflow_id = ${w.id} group by step_id`).map(l => [l.step, l.name]))
  const byStep = (list: Row[]) => new Map(list.map(r => [r.step, r])), n = (r: Row | undefined, key: string) => Number(r?.[key] ?? 0)
  /** The steps of one kind in reading order, then the ones that were deleted since. A blank id is from before steps were counted. */
  const lines = (draft: { step: WorkflowStep; name: string }[], had: string[], removedName: (id: string, i: number) => string, earlier: string) => {
    const gone = [...new Set(had)].filter(id => !draft.some(d => d.step.id === id)).sort((a, b) => Number(!a) - Number(!b))
    return [...draft.map(d => ({ stepId: d.step.id, name: d.name })), ...gone.map((id, i) => ({ stepId: id, name: id ? removedName(id, draft.length + i) : earlier, removed: true as const }))]
  }
  const creditAt = (channel: Credit['channel'], stepId: string) => { const { meetings, won, wonCents } = outcomesOf(credited.filter(c => c.channel === channel && (c.stepId ?? '') === stepId), span); return { meetings, won, wonCents } }

  // Texts that went out stay counted, also with somebody who was deleted since.
  const outgoing = sql`all_messages m where m.workflow_id = ${w.id} and m.channel = 'sms' and m.direction = 'out' and m.status in ('sent', 'delivered', 'failed') and ${real('m')}`
  const sent = byStep(rows<Row>(sql`select coalesce(m.step_id, '') step, count(*) filter (where m.status <> 'failed') sent, count(distinct case when m.status <> 'failed' then m.contact_id end) people, count(*) filter (where m.status = 'delivered') delivered, count(*) filter (where m.status = 'failed') failed from ${outgoing} and ${within('m.created_at')} group by 1`))
  /** Every text from someone who got one of these, with the last text they had been sent by then, whoever wrote it. */
  const replies = rows<{ step: string; person: string; body: string }>(sql`select coalesce(o.step_id, '') step, i.contact_id person, i.body from all_messages i join all_messages o on o.id = (select x.id from all_messages x where x.contact_id = i.contact_id and x.channel = 'sms' and x.direction = 'out' and x.status in ('sent', 'delivered') and ${real('x')} and x.created_at <= i.created_at order by x.created_at desc, x.rowid desc limit 1)
    where i.contact_id in (select m.contact_id from ${outgoing}) and i.channel = 'sms' and i.direction = 'in' and ${real('i')} and ${within('i.created_at')} and o.workflow_id = ${w.id} and i.created_at - o.created_at <= ${ANSWER}`)
  const whoSaid = (step: string, stop: boolean) => new Set(replies.filter(r => r.step === step && STOP.test(r.body) === stop).map(r => r.person)).size
  const texts = lines(draft.texts, rows<Row>(sql`select coalesce(m.step_id, '') step from ${outgoing} group by 1 order by min(m.created_at)`).map(r => r.step), (_, i) => `Text ${i + 1}`, 'Earlier texts')
    .map(l => { const r = sent.get(l.stepId); return { ...l, sent: n(r, 'sent'), people: n(r, 'people'), delivered: n(r, 'delivered'), failed: n(r, 'failed'), answered: whoSaid(l.stepId, false), stopped: whoSaid(l.stepId, true), ...creditAt('text', l.stepId) } })

  const jobs = (call: boolean) => rows<Row>(sql`select coalesce(t.step_id, '') step, count(*) filter (where ${within('t.created_at')}) added, count(*) filter (where ${within('t.completed_at')}) done, count(*) filter (where t.completed_at is null) open, count(*) filter (where t.completed_at is null and t.due_at < ${now}) late from tasks t where t.workflow_id = ${w.id} and (t.type = 'call') = ${call ? 1 : 0} group by 1 order by min(t.created_at)`)
  const taskLines = (call: boolean, had: Row[]) => lines(call ? draft.calls : draft.tasks, had.map(r => r.step), id => named.get(id) ?? 'Deleted task', call ? 'Earlier calls' : 'Earlier tasks')
  const toCall = jobs(true), toDo = jobs(false), rang = byStep(rows<Row>(sql`select coalesce(t.step_id, '') step, count(distinct t.contact_id) called, count(distinct case when k.status = 'completed' and not ${sql.raw(MACHINE)} then t.contact_id end) reached
    from tasks t join calls k on k.contact_id = t.contact_id and k.direction = 'out' and k.started_at >= t.created_at and k.started_at <= coalesce(t.completed_at + ${HOUR}, ${now}) join messages m on m.id = k.message_id and ${real('m')} where t.workflow_id = ${w.id} and t.type = 'call' and ${within('k.started_at')} group by 1`))
  const calls = taskLines(true, toCall).map(l => { const r = byStep(toCall).get(l.stepId), k = rang.get(l.stepId); return { ...l, tasks: n(r, 'added'), done: n(r, 'done'), open: n(r, 'open'), late: n(r, 'late'), called: n(k, 'called'), reached: n(k, 'reached'), ...creditAt('call', l.stepId) } })
  const tasks = taskLines(false, toDo).map(l => { const r = byStep(toDo).get(l.stepId); return { ...l, added: n(r, 'added'), done: n(r, 'done'), open: n(r, 'open'), late: n(r, 'late') } })

  const logs = sql`workflow_logs l join workflow_runs r on r.id = l.run_id and not r.test where l.workflow_id = ${w.id} and l.type not in ${NOT_LISTED}`
  const known = rows<{ step: string; type: string }>(sql`select l.step_id step, max(l.type) type from ${logs} and l.status <> 'waiting' group by 1 order by min(l.rowid)`)
  const ran = byStep(rows<Row>(sql`select l.step_id step, count(distinct case when l.status = 'done' then l.run_id end) done, count(distinct case when l.status = 'skipped' then l.run_id end) skipped, count(distinct case when l.status = 'failed' then l.run_id end) failed from ${logs} and ${within('l.created_at')} group by 1`))
  const taken = rows<{ step: string; path: string; runs: number }>(sql`select l.step_id step, json_extract(l.output, '$.path') path, count(distinct l.run_id) runs from ${logs} and ${within('l.created_at')} and json_type(l.output, '$.path') = 'text' group by 1, 2`)
  const here = byStep(rows<Row>(sql`select step_id step, count(distinct coalesce(contact_id, id)) n from workflow_runs where workflow_id = ${w.id} and not test and status in ('active', 'waiting') and step_id is not null group by 1`))
  const typeOf = new Map([...known.map(k => [k.step, k.type] as const), ...draft.other.map(({ step }) => [step.id, step.type] as const)])
  const other = lines(draft.other, known.map(k => k.step), id => named.get(id) ?? 'Deleted step', 'Earlier steps').map(l => {
    const r = ran.get(l.stepId), branches = draft.other.find(d => d.step.id === l.stepId)?.step.branches ?? [], took = taken.filter(t => t.step === l.stepId)
    const paths = [...branches.map(b => ({ id: b.id, name: b.name })), ...took.filter(t => !branches.some(b => b.id === t.path)).map(t => ({ id: t.path, name: 'A deleted path' }))].map(b => ({ ...b, runs: took.find(t => t.path === b.id)?.runs ?? 0 }))
    return { ...l, type: typeOf.get(l.stepId)!, done: n(r, 'done'), skipped: n(r, 'skipped'), failed: n(r, 'failed'), here: n(here.get(l.stepId), 'n'), paths }
  })

  const since = getSetting<number>('stats_since'), older = since && !w.settings.sending && rows(sql`select 1 from workflow_runs where workflow_id = ${w.id} and not test and created_at < ${since} limit 1`).length
  const email = reportOne(w, { from, to, before })
  // One that was skipped because it had gone out before says which one that was.
  const reasons = rows<{ why: string; n: number }>(sql`select l.detail why, count(distinct l.run_id) n from workflow_logs l join workflow_runs r on r.id = l.run_id and not r.test where l.workflow_id = ${w.id} and l.type = 'send_email' and l.status = 'skipped' and l.output is null and l.detail is not null and ${within('l.created_at')} group by l.step_id, l.detail order by n desc`)
  const teammates = byTeammate()
  return {
    practice: w.practice, since: older ? since : null, now: { waiting: many('waiting'), going: many('active', 'paused'), over: many('replied', 'done', 'bounced', 'unsubscribed', 'stopped', 'failed'), failed: many('failed'), leftOut: rows<{ n: number }>(sql`select count(*) n from workflow_people where workflow_id = ${w.id} and run_id is null and left_out is not null`)[0].n },
    people: people(span), previous: ranged ? people(spanOf(before!.from, before!.to, timezone)) : null, email: email.steps.length ? email : null,
    unsent: reasons.length ? { emails: reasons.reduce((sum, r) => sum + r.n, 0), why: reasons[0].why.replace(/^Skipped: |\.$/g, ''), same: reasons.every(r => r.why === reasons[0].why) } : null, texts, calls, tasks, other, ...(teammates.length ? { teammates } : {}),
  }
}
