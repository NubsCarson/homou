import { eq } from 'drizzle-orm'
import { getPath } from '../../shared/conditions.ts'
import type { Schedule, Workflow, WorkflowTrigger } from '../../shared/types.ts'
import { triggerDef } from '../../shared/workflows.ts'
import { db, opportunities } from '../db/index.ts'
import { runAs } from '../lib/bus.ts'
import { getSetting, setSetting } from '../lib/settings.ts'
import { companyRecord, findCompany } from '../services/companies.ts'
import { allContacts, contactRecord, listContacts } from '../services/contacts.ts'
import { buildContext } from '../services/context.ts'
import { listSmartLists } from '../services/lists.ts'
import { enrollAs, type EnrollIds } from './engine.ts'
import { publishedWorkflows } from './events.ts'
import { alertOnce } from './runs.ts'
import { asMaker, holds, keepers } from './team.ts'
import { birthdayIn, clockTime, dateKey, lastDue, local, moments, savedDate, shift } from './time.ts'

const DAY = 86_400_000
/** How late each of these may still go out after the Mac was off. A birthday wish days later is worse than none. */
const LATEST = { birthday: DAY, date_reminder: 7 * DAY }

const CLOCK = 'workflow_clock'
let checkedUntil: number | null = null
/** Another computer may have checked since, so what is saved counts. */
export const resetClock = () => { checkedUntil = null }
/**
 * Starts the workflows that begin at a time. Every check covers the stretch since the last one, so nothing is missed while the
 * Mac sleeps. Nothing fires for a moment before the workflow was published, and each start carries a key so it happens once.
 */
export function checkClock(now = Date.now()) {
  const from = checkedUntil ?? getSetting<number>(CLOCK) ?? now
  let started = false
  for (const { wf, version } of publishedWorkflows()) for (const t of version.graph.triggers) {
    const since = Math.max(from, version.createdAt)
    const start = (ids: EnrollIds, key: string) => {
      if (t.filters?.conditions.length && !holds(wf, buildContext(ids), t.filters, now)) return
      if ('run' in runAs({ actor: 'workflow', depth: 0 }, () => enrollAs(wf, ids, { type: t.type, label: triggerDef(t.type)?.label, key }))) started = true
    }
    if (t.type === 'schedule') onSchedule(wf, t, since, now, start)
    else if (t.type === 'birthday') onBirthday(t, since, now, start)
    else if (t.type === 'date_reminder') onDate(t, since, now, start)
    else if (t.type === 'stale_opportunity') onStale(t, since, now, start)
  }
  // Saved now and then rather than every time. The keys cover the overlap after a restart.
  if (started || now - (getSetting<number>(CLOCK) ?? 0) > 300_000) setSetting(CLOCK, now)
  checkedUntil = now
}
type Start = (ids: EnrollIds, key: string) => void

function onSchedule(wf: Workflow, t: WorkflowTrigger, since: number, now: number, start: Start) {
  const at = lastDue(t.config.schedule as Schedule, since, now)
  if (at == null) return
  const key = `${t.id}:${at}`, { smartListId } = t.config
  if (!smartListId) return start({}, key)
  const list = listSmartLists('contact').find(l => l.id === smartListId)
  if (!list) return alertOnce(`list:${wf.id}`, DAY, `"${wf.name}" did not run`, { body: 'The list it runs for was deleted. Pick another one in its trigger.', link: `/workflows/${wf.id}`, to: keepers(wf) })
  for (const contactId of asMaker(wf, () => listContacts({ filters: list.filters, limit: 1 })).ids) start({ contactId }, key)
}

function onBirthday(t: WorkflowTrigger, since: number, now: number, start: Start) {
  const due = moments(t.config.time, Math.max(since, now - LATEST.birthday), now)
  if (!due.length) return
  const people = allContacts().filter(c => c.dateOfBirth)
  for (const { day } of due) {
    const date = dateKey(local(clockTime(day, '12:00', Number(t.config.daysBefore) || 0))), year = Number(date.slice(0, 4))
    for (const c of people) if (birthdayIn(year, c.dateOfBirth!) === date) start({ contactId: c.id }, `${t.id}:${year}`)
  }
}

function onDate(t: WorkflowTrigger, since: number, now: number, start: Start) {
  const due = moments(t.config.time, Math.max(since, now - LATEST.date_reminder), now)
  if (!due.length) return
  const field = t.config.field as string, people = allContacts()
  for (const { day } of due) {
    const date = dateKey(local(clockTime(day, '12:00', -(Number(t.config.offsetDays) || 0))))
    for (const c of people) {
      const value = getPath({ contact: contactRecord(c, NO_STATS), company: field.startsWith('company.') && c.companyId ? companyRecord(findCompany(c.companyId)!) : {} }, field)
      const saved = savedDate(value)
      if (saved == null) continue
      // A birthday comes round every year. Other dates happen once.
      if ((field === 'contact.date_of_birth' ? birthdayIn(Number(date.slice(0, 4)), String(value)) : dateKey(local(saved))) === date) start({ contactId: c.id }, `${t.id}:${date}`)
    }
  }
}
const NO_STATS = { lastInboundAt: null, lastOutboundAt: null, openOpportunities: 0 }

function onStale(t: WorkflowTrigger, since: number, now: number, start: Start) {
  const { days, pipelineId, stageId } = t.config
  for (const o of db.select().from(opportunities).where(eq(opportunities.status, 'open')).all()) {
    if ((pipelineId && o.pipelineId !== pipelineId) || (stageId && o.stageId !== stageId)) continue
    const at = shift(o.stageChangedAt, { amount: Number(days), unit: 'days' })
    if (at > since && at <= now) start({ contactId: o.contactId, opportunityId: o.id }, `${t.id}:${o.id}:${o.stageChangedAt}`)
  }
}
