import { and, asc, desc, eq, inArray, isNotNull, max, ne, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { ConditionGroup, Opportunity, OpportunityView, Pipeline, PipelineView, Stage } from '../../shared/types.ts'
import { matches } from '../../shared/conditions.ts'
import { triggerDef } from '../../shared/workflows.ts'
import { activities, companies, contacts, db, files, notes, opportunities, pipelines, stages, tasks, workflowRuns } from '../db/index.ts'
import { changed, currentActor, emit, runAs } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { formatPhone } from '../lib/phone.ts'
import { getSetting, setSetting } from '../lib/settings.ts'
import { undoWindow } from '../lib/undo.ts'
import { finish, GOING } from '../workflows/runs.ts'
import { logActivity, logChanges } from './activity.ts'
import { createContact, findOrCreateCompany, touchContact, typedPerson } from './contacts.ts'
import { hasWords } from './search.ts'

// ---- Pipelines ----
const STALE_DAYS = 7
const staleDays = () => getSetting<Record<string, number | null>>('stage_stale_days') ?? {}
export function listPipelines(): PipelineView[] {
  const stale = staleDays()
  const all = db.select().from(stages).orderBy(asc(stages.position)).all().map(s => ({ ...s, staleDays: s.id in stale ? stale[s.id] : STALE_DAYS }))
  return db.select().from(pipelines).orderBy(asc(pipelines.position)).all().map(p => ({ ...p, stages: all.filter(s => s.pipelineId === p.id) }))
}
export function getPipeline(id: string) {
  const row = listPipelines().find(p => p.id === id)
  if (!row) throw notFound('Pipeline')
  return row
}
type StageInput = Pick<Stage, 'name'> & Partial<Stage> & { staleDays?: number | null }
type Db = Pick<typeof db, 'select' | 'update'>
/** Housekeeping, not progress: automations are not told, so tidying up a pipeline never sends anyone a message. */
function moveAll(tx: Db, from: string[], stageId: string) {
  const to = tx.select().from(stages).where(eq(stages.id, stageId)).get()
  if (!to || from.includes(stageId)) throw new AppError('Choose a stage that is staying')
  const last = tx.select({ p: max(opportunities.position) }).from(opportunities).where(eq(opportunities.stageId, stageId)).get()?.p ?? 0
  const rows = tx.select({ id: opportunities.id }).from(opportunities).where(inArray(opportunities.stageId, from)).orderBy(asc(opportunities.position)).all()
  rows.forEach((o, i) => { tx.update(opportunities).set({ stageId, pipelineId: to.pipelineId, position: last + i + 1, stageChangedAt: Date.now() }).where(eq(opportunities.id, o.id)).run() })
}
export function createPipeline(input: Pick<Pipeline, 'name'> & { stages?: StageInput[] }) {
  if (!input.name.trim()) throw new AppError('Pipeline needs a name')
  const row = db.insert(pipelines).values({ name: input.name.trim(), position: listPipelines().length }).returning().get()
  return savePipeline(row.id, { stages: input.stages?.length ? input.stages : [{ name: 'New' }] })
}
/** Replaces the pipeline's name and stages. A stage that still holds opportunities needs a place in `moveTo` for them. */
export function savePipeline(id: string, input: { name?: string; position?: number; stages?: StageInput[]; moveTo?: Record<string, string> }) {
  const before = getPipeline(id)
  const stale = staleDays()
  db.transaction(tx => {
    if (input.name !== undefined || input.position !== undefined) tx.update(pipelines).set({ name: input.name?.trim() || before.name, position: input.position ?? before.position }).where(eq(pipelines.id, id)).run()
    if (!input.stages) return
    if (!input.stages.length) throw new AppError('A pipeline needs at least one stage')
    const keep = new Set(input.stages.map(s => s.id))
    for (const s of before.stages.filter(s => !keep.has(s.id))) {
      const target = input.moveTo?.[s.id]
      if (target) {
        if (before.stages.some(b => b.id === target) && !keep.has(target)) throw new AppError('Choose a stage that is staying')
        moveAll(tx, [s.id], target)
      }
      const used = tx.select({ n: sql<number>`count(*)` }).from(opportunities).where(eq(opportunities.stageId, s.id)).get()!.n
      if (used) throw new AppError(`Move the ${used} opportunit${used === 1 ? 'y' : 'ies'} out of "${s.name}" before deleting it`)
      tx.delete(stages).where(eq(stages.id, s.id)).run()
      delete stale[s.id]
    }
    // An unknown id is a deleted stage coming back through Undo, so whatever pointed at it works again.
    input.stages.forEach((s, position) => {
      const values = { name: s.name.trim() || 'Untitled', color: s.color ?? '#64748B', probability: s.probability ?? 0, position }
      const known = before.stages.find(b => b.id === s.id)
      if (known) tx.update(stages).set(values).where(eq(stages.id, known.id)).run()
      const stageId = known?.id ?? tx.insert(stages).values({ ...values, ...(s.id ? { id: s.id } : {}), pipelineId: id }).returning().get().id
      if (s.staleDays !== undefined) stale[stageId] = s.staleDays
    })
    setSetting('stage_stale_days', stale)
  })
  changed('pipelines', 'opportunities')
  return getPipeline(id)
}
/** Call before the deals go. The database would delete their workflow runs too, and with them the history and who has already been through. Notes, tasks and files are also on the page of the person or company, and stay there. */
export function letGo(which: SQL) {
  const theirs = db.select({ id: opportunities.id }).from(opportunities).where(which), mine = inArray(workflowRuns.opportunityId, theirs)
  for (const table of [notes, tasks, files] as const) db.update(table as typeof notes).set({ opportunityId: null }).where(and(inArray((table as typeof notes).opportunityId, theirs), or(isNotNull((table as typeof notes).contactId), isNotNull((table as typeof notes).companyId)))).run()
  // These were about the deal itself. Anything else a person is in carries on without it.
  for (const run of db.select().from(workflowRuns).where(and(mine, inArray(workflowRuns.status, [...GOING]))).all())
    if (triggerDef(String(run.trigger.type))?.scopes.includes('opportunity')) finish(run, 'removed', 'The opportunity was deleted')
  db.update(workflowRuns).set({ opportunityId: null }).where(mine).run()
}
/** Deletes the opportunities in it too, unless `moveTo` names a stage in another pipeline for them. */
export function deletePipeline(id: string, moveTo?: string) {
  if (listPipelines().length <= 1) throw new AppError('Keep at least one pipeline')
  const from = getPipeline(id).stages.map(s => s.id)
  db.transaction(tx => {
    if (moveTo) moveAll(tx, from, moveTo)
    else letGo(eq(opportunities.pipelineId, id))
    tx.delete(pipelines).where(eq(pipelines.id, id)).run()
  })
  changed('pipelines', 'opportunities', 'contacts', 'companies', 'tasks', 'notes', 'files')
}

// ---- Opportunities ----
export type OpportunityInput = Partial<Omit<Opportunity, 'id' | 'createdAt' | 'updatedAt' | 'stageChangedAt' | 'closedAt'>>
const direct = alias(companies, 'direct_company'), viaContact = alias(companies, 'contact_company')

function query(where?: SQL): OpportunityView[] {
  return db.select({
    opp: opportunities, first: contacts.firstName, last: contacts.lastName, email: contacts.email, phone: contacts.phone,
    companyName: sql<string | null>`coalesce(${direct.name}, ${viaContact.name})`, stageName: stages.name, stageColor: stages.color, pipelineName: pipelines.name,
  }).from(opportunities)
    .innerJoin(stages, eq(stages.id, opportunities.stageId)).innerJoin(pipelines, eq(pipelines.id, opportunities.pipelineId))
    .leftJoin(contacts, eq(contacts.id, opportunities.contactId)).leftJoin(direct, eq(direct.id, opportunities.companyId)).leftJoin(viaContact, eq(viaContact.id, contacts.companyId))
    .where(where).orderBy(asc(opportunities.position), desc(opportunities.createdAt)).all()
    .map(r => ({ ...r.opp, contactName: `${r.first ?? ''} ${r.last ?? ''}`.trim() || r.email || formatPhone(r.phone) || null, contactEmail: r.email, contactPhone: r.phone, companyName: r.companyName, stageName: r.stageName, stageColor: r.stageColor, pipelineName: r.pipelineName }))
}
export type OpportunityQuery = { pipelineId?: string; contactId?: string; companyId?: string; status?: Opportunity['status']; search?: string; filters?: ConditionGroup }
export function listOpportunities(q: OpportunityQuery = {}) {
  const needle = q.search?.trim()
  return query(and(
    q.pipelineId ? eq(opportunities.pipelineId, q.pipelineId) : undefined, q.contactId ? eq(opportunities.contactId, q.contactId) : undefined,
    q.companyId ? sql`(${opportunities.companyId} = ${q.companyId} or ${contacts.companyId} = ${q.companyId})` : undefined, q.status ? eq(opportunities.status, q.status) : undefined,
  )).filter(o => (!needle || hasWords(`${o.name} ${o.contactName ?? ''} ${o.companyName ?? ''}`, needle)) && matches({ opportunity: opportunityRecord(o) }, q.filters))
}
/** How many there are in each pipeline. */
export const countOpportunities = (q: Pick<OpportunityQuery, 'status' | 'filters'>) => listOpportunities(q).reduce<Record<string, number>>((n, o) => { n[o.pipelineId] = (n[o.pipelineId] ?? 0) + 1; return n }, {})
/** Why deals were lost so far, most common first. */
export const lostReasons = () => db.all<{ reason: string }>(sql`select ${opportunities.lostReason} reason from ${opportunities} where ${opportunities.status} = 'lost' and coalesce(${opportunities.lostReason}, '') <> '' group by 1 order by count(*) desc limit 5`).map(r => r.reason)
export const findOpportunity = (id: string | null | undefined) => (id ? query(eq(opportunities.id, id))[0] ?? null : null)
export function getOpportunity(id: string) {
  const row = findOpportunity(id)
  if (!row) throw notFound('Opportunity')
  return row
}
export function opportunityRecord(o: OpportunityView) {
  return {
    ...o.custom, id: o.id, name: o.name, pipeline_id: o.pipelineId, stage_id: o.stageId, pipeline_name: o.pipelineName, stage_name: o.stageName, status: o.status,
    value: o.valueCents / 100, source: o.source, lost_reason: o.lostReason, expected_close_at: o.expectedCloseAt, created_at: o.createdAt, stage_changed_at: o.stageChangedAt, closed_at: o.closedAt,
  } as Record<string, any>
}
/** Checks the stage belongs to the pipeline, falling back to the first stage. */
function place(pipelineId: string | undefined, stageId: string | undefined) {
  const all = listPipelines()
  const p = pipelineId ? all.find(x => x.id === pipelineId) : stageId ? all.find(x => x.stages.some(s => s.id === stageId)) : all[0]
  if (!p) throw notFound('Pipeline')
  if (stageId && !p.stages.some(s => s.id === stageId)) throw new AppError('That stage is not in this pipeline')
  return { pipelineId: p.id, stageId: stageId ?? p.stages[0].id }
}

/** `contactName` and `companyName` are for people and companies that are not here yet. They are added along with it. */
export function createOpportunity({ contactName, companyName, ...input }: OpportunityInput & { contactName?: string; companyName?: string }) {
  const spot = place(input.pipelineId, input.stageId), typed = input.name?.trim()
  if (input.contactId && !db.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, input.contactId)).get()) throw notFound('Contact')
  if (!typed && !input.contactId && !contactName?.trim()) throw new AppError('Opportunity needs a name')
  // Together, so a person who turns out to be here already does not leave an empty company behind.
  db.transaction(() => {
    if (companyName?.trim()) input.companyId = findOrCreateCompany(companyName.trim())
    if (contactName?.trim()) input.contactId = createContact({ ...typedPerson(contactName.trim()), companyId: input.companyId }).id
  })
  const contact = input.contactId ? db.select().from(contacts).where(eq(contacts.id, input.contactId)).get()! : null
  const top = db.select({ p: sql<number | null>`min(${opportunities.position})` }).from(opportunities).where(eq(opportunities.stageId, spot.stageId)).get()?.p ?? 1
  const name = typed || `${contact!.firstName} ${contact!.lastName}`.trim() || contact!.email || 'New opportunity'
  const status = input.status ?? 'open'
  const row = db.insert(opportunities).values({ ...input, ...spot, name, status, position: input.position ?? top - 1, closedAt: status === 'open' ? null : Date.now() }).returning().get()
  const view = getOpportunity(row.id)
  logActivity({ type: 'opportunity_created', title: `Opportunity added: ${name}`, contactId: row.contactId, companyId: row.companyId, opportunityId: row.id, meta: { stage: view.stageName, pipeline: view.pipelineName } })
  if (row.contactId) touchContact(row.contactId)
  emit('opportunity.created', { contactId: row.contactId, opportunityId: row.id, data: { pipelineId: row.pipelineId, stageId: row.stageId } })
  changed('opportunities', 'contacts', 'companies')
  return view
}

/** Dropping a card between two others halves the gap each time. When the gap gets too small to split, the stage is renumbered. */
function spreadOut(stageId: string, id: string, position: number) {
  const gap = db.select({ n: sql<number | null>`min(abs(${opportunities.position} - ${position}))` }).from(opportunities).where(and(eq(opportunities.stageId, stageId), ne(opportunities.id, id))).get()?.n
  if (gap == null || gap > 1e-6) return
  const rows = db.select({ id: opportunities.id }).from(opportunities).where(eq(opportunities.stageId, stageId)).orderBy(asc(opportunities.position), desc(opportunities.createdAt)).all()
  db.transaction(tx => rows.forEach((o, i) => { tx.update(opportunities).set({ position: i + 1 }).where(eq(opportunities.id, o.id)).run() }))
}

// ---- Moves made by hand ----

type Held = Pick<Opportunity, 'stageId' | 'stageChangedAt' | 'status' | 'closedAt'> & { timer?: NodeJS.Timeout; activityIds: string[] }
const held = new Map<string, Held>()

function announce(o: OpportunityView, from: Pick<Opportunity, 'stageId' | 'status'>) {
  const link = { contactId: o.contactId, opportunityId: o.id }
  if (o.stageId !== from.stageId) emit('opportunity.stage_changed', { ...link, data: { from: from.stageId, to: o.stageId, pipelineId: o.pipelineId } })
  if (o.status !== from.status) emit('opportunity.status_changed', { ...link, data: { from: from.status, to: o.status } })
}
function release(id: string) {
  const from = held.get(id), o = findOpportunity(id)
  clearTimeout(from?.timer)
  held.delete(id)
  // The owner's move, even when an automation is what made it final.
  if (from && o) runAs({ actor: 'me', depth: 0 }, () => announce(o, from))
}
/** For when the CRM closes: nothing that was moved may be forgotten. */
export const releaseMoves = () => { for (const id of [...held.keys()]) release(id) }

/** What the timeline tells about, besides the stage and the status, which have lines of their own. */
const details = (o: Opportunity) => ({ ...o.custom, name: o.name, value: o.valueCents / 100, expected_close_at: o.expectedCloseAt, source: o.source })
export function updateOpportunity(id: string, input: OpportunityInput) {
  const byHand = currentActor().actor === 'me' && undoWindow.ms > 0
  if (!byHand) release(id)
  const before = getOpportunity(id)
  const values: Partial<Opportunity> = { ...input }
  if (input.name !== undefined && !input.name.trim()) throw new AppError('Opportunity needs a name')
  if (input.custom) values.custom = { ...before.custom, ...input.custom }
  if (input.pipelineId || input.stageId) Object.assign(values, place(input.pipelineId ?? (input.stageId ? undefined : before.pipelineId), input.stageId))
  const stageMoved = values.stageId && values.stageId !== before.stageId
  const statusMoved = values.status && values.status !== before.status
  if (stageMoved) {
    values.stageChangedAt = Date.now()
    values.position ??= (db.select({ p: max(opportunities.position) }).from(opportunities).where(eq(opportunities.stageId, values.stageId!)).get()?.p ?? 0) + 1
  }
  if (statusMoved) {
    values.closedAt = values.status === 'open' ? null : Date.now()
    if (values.status !== 'lost') values.lostReason = null
  }
  const moved = stageMoved || statusMoved, first = held.get(id)
  if (first && stageMoved && values.stageId === first.stageId) values.stageChangedAt = first.stageChangedAt
  if (first && statusMoved && values.status === first.status) values.closedAt = first.closedAt
  db.update(opportunities).set(values).where(eq(opportunities.id, id)).run()
  if (values.position !== undefined) spreadOut(values.stageId ?? before.stageId, id, values.position)
  const after = getOpportunity(id)
  const link = { contactId: after.contactId, opportunityId: id }
  const logged: string[] = []
  logChanges({ type: 'opportunity_updated', title: `Opportunity updated: ${after.name}`, ...link, companyId: after.companyId }, details(before), details(after))
  if (stageMoved) {
    logged.push(logActivity({ type: 'stage_changed', title: `${after.name}: ${before.stageName} → ${after.stageName}`, ...link, companyId: after.companyId, meta: { from: before.stageId, to: after.stageId, pipelineId: after.pipelineId } }).id)
  }
  if (statusMoved) {
    logged.push(logActivity({ type: 'status_changed', title: `${after.name} marked ${after.status}`, ...link, companyId: after.companyId, meta: { from: before.status, to: after.status, lostReason: after.lostReason, valueCents: after.valueCents } }).id)
  }
  if (moved && !byHand) announce(after, before)
  if (moved && byHand) {
    const from: Held = first ?? { stageId: before.stageId, stageChangedAt: before.stageChangedAt, status: before.status, closedAt: before.closedAt, activityIds: [] }
    clearTimeout(from.timer)
    from.activityIds.push(...logged)
    if (after.stageId === from.stageId && after.status === from.status) {
      held.delete(id)
      db.delete(activities).where(inArray(activities.id, from.activityIds)).run()
      changed('activities')
    } else {
      from.timer = setTimeout(release, undoWindow.ms, id)
      held.set(id, from)
    }
  }
  if (!stageMoved && !statusMoved && Object.keys(input).some(k => k !== 'position')) emit('opportunity.updated', { ...link, data: { fields: Object.keys(input) } })
  if (after.contactId && (stageMoved || statusMoved)) touchContact(after.contactId)
  changed('opportunities', 'contacts', 'companies', ...(after.name !== before.name ? ['tasks'] : []))
  return after
}
export function deleteOpportunity(id: string) {
  const o = getOpportunity(id)
  db.transaction(tx => {
    letGo(eq(opportunities.id, id))
    tx.delete(opportunities).where(eq(opportunities.id, id)).run()
  })
  logActivity({ type: 'opportunity_deleted', title: `Opportunity deleted: ${o.name}`, contactId: o.contactId, companyId: o.companyId })
  changed('opportunities', 'contacts', 'companies', 'tasks', 'notes', 'files')
}
