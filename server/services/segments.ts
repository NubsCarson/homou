import { and, asc, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { Segment, SegmentView } from '../../shared/types.ts'
import { companies, contacts, db, opportunities, pipelines, projects, segments } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { slugify } from './projects.ts'
import { foundIn, inOrder } from './search.ts'

export type SegmentInput = Partial<Omit<Segment, 'id' | 'createdAt' | 'updatedAt'>>

const HAYSTACK = sql`${segments.name} || ' ' || ${segments.slug} || ' ' || coalesce(${segments.icpSummary}, '') || ' ' || coalesce(${segments.disqualifiers}, '') || ' ' || coalesce(${segments.notes}, '')`
const STATUS_ORDER = sql`case ${segments.status} when 'active' then 0 when 'testing' then 1 when 'paused' then 2 else 3 end`

function toViews(rows: Segment[]): SegmentView[] {
  if (!rows.length) return []
  const projectNames = new Map(db.select({ id: projects.id, name: projects.name }).from(projects).all().map(r => [r.id, r.name]))
  const pipelineNames = new Map(db.select({ id: pipelines.id, name: pipelines.name }).from(pipelines).all().map(r => [r.id, r.name]))
  const companyCounts = new Map(db.select({ id: companies.segmentId, n: sql<number>`count(*)` }).from(companies).where(isNotNull(companies.segmentId)).groupBy(companies.segmentId).all().map(r => [r.id, r.n]))
  const contactCounts = new Map(db.select({ id: contacts.segmentId, n: sql<number>`count(*)` }).from(contacts).where(isNotNull(contacts.segmentId)).groupBy(contacts.segmentId).all().map(r => [r.id, r.n]))
  const oppCounts = new Map(db.select({ id: opportunities.segmentId, n: sql<number>`count(*)` }).from(opportunities).where(isNotNull(opportunities.segmentId)).groupBy(opportunities.segmentId).all().map(r => [r.id, r.n]))

  return rows.map(s => ({
    ...s,
    projectName: s.projectId ? projectNames.get(s.projectId) ?? null : null,
    pipelineName: s.pipelineId ? pipelineNames.get(s.pipelineId) ?? null : null,
    companyCount: companyCounts.get(s.id) ?? 0,
    contactCount: contactCounts.get(s.id) ?? 0,
    opportunityCount: oppCounts.get(s.id) ?? 0,
  }))
}

function assertLinks(input: Pick<SegmentInput, 'projectId' | 'pipelineId'>) {
  if (input.projectId) {
    const p = db.select({ id: projects.id }).from(projects).where(eq(projects.id, input.projectId)).get()
    if (!p) throw notFound('Project')
  }
  if (input.pipelineId) {
    const p = db.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, input.pipelineId)).get()
    if (!p) throw notFound('Pipeline')
  }
}

export type SegmentQuery = {
  projectId?: string
  pipelineId?: string
  status?: Segment['status']
  includeIgnored?: boolean
  search?: string
}

export function listSegments(q: SegmentQuery = {}): SegmentView[] {
  const needle = q.search?.trim()
  const where = and(
    isNull(segments.deletedAt),
    q.projectId ? eq(segments.projectId, q.projectId) : undefined,
    q.pipelineId ? eq(segments.pipelineId, q.pipelineId) : undefined,
    q.status ? eq(segments.status, q.status) : q.includeIgnored ? undefined : ne(segments.status, 'ignored'),
    needle ? foundIn(HAYSTACK, needle) : undefined,
  )
  const rows = db.select().from(segments).where(where).orderBy(asc(STATUS_ORDER), inOrder(segments.name)).all()
  return toViews(rows)
}

export function getSegment(id: string): SegmentView {
  const row = db.select().from(segments).where(and(eq(segments.id, id), isNull(segments.deletedAt))).get()
  if (!row) throw notFound('Segment')
  return toViews([row])[0]
}

export function createSegment(input: SegmentInput): SegmentView {
  const name = input.name?.trim()
  if (!name) throw new AppError('Segment needs a name')
  assertLinks(input)
  const slug = input.slug?.trim() ? slugify(input.slug, 'segment') : slugify(name, 'segment')
  const status = input.status ?? 'testing'
  const row = db.insert(segments).values({
    projectId: input.projectId ?? null,
    pipelineId: input.pipelineId ?? null,
    slug,
    name,
    status,
    ignoredReason: status === 'ignored' ? (input.ignoredReason?.trim() || null) : null,
    icpSummary: input.icpSummary?.trim() || null,
    disqualifiers: input.disqualifiers?.trim() || null,
    demandScore: input.demandScore ?? null,
    aeoScore: input.aeoScore ?? null,
    notes: input.notes?.trim() || null,
    deletedAt: null,
  }).returning().get()
  changed('segments', 'projects')
  return getSegment(row.id)
}

export function updateSegment(id: string, input: SegmentInput): SegmentView {
  getSegment(id)
  assertLinks(input)
  const values: Partial<Segment> = {}
  if (input.name !== undefined) {
    const name = input.name.trim()
    if (!name) throw new AppError('Segment needs a name')
    values.name = name
  }
  if (input.slug !== undefined) values.slug = slugify(input.slug, 'segment')
  if (input.projectId !== undefined) values.projectId = input.projectId ?? null
  if (input.pipelineId !== undefined) values.pipelineId = input.pipelineId ?? null
  if (input.status !== undefined) {
    values.status = input.status
    if (input.status !== 'ignored' && input.ignoredReason === undefined) values.ignoredReason = null
  }
  if (input.ignoredReason !== undefined) values.ignoredReason = input.ignoredReason?.trim() || null
  if (input.icpSummary !== undefined) values.icpSummary = input.icpSummary?.trim() || null
  if (input.disqualifiers !== undefined) values.disqualifiers = input.disqualifiers?.trim() || null
  if (input.demandScore !== undefined) values.demandScore = input.demandScore ?? null
  if (input.aeoScore !== undefined) values.aeoScore = input.aeoScore ?? null
  if (input.notes !== undefined) values.notes = input.notes?.trim() || null
  if (input.deletedAt !== undefined) values.deletedAt = input.deletedAt ?? null
  if (Object.keys(values).length) {
    db.update(segments).set(values).where(eq(segments.id, id)).run()
    changed('segments', 'projects')
  }
  return getSegment(id)
}

export function setSegmentStatus(id: string, input: { status: Segment['status']; ignoredReason?: string | null }): SegmentView {
  const before = getSegment(id)
  const ignoredReason = input.status === 'ignored'
    ? (input.ignoredReason !== undefined ? input.ignoredReason?.trim() || null : before.ignoredReason)
    : null
  db.update(segments).set({ status: input.status, ignoredReason }).where(eq(segments.id, id)).run()
  changed('segments', 'projects')
  return getSegment(id)
}

export function deleteSegment(id: string): void {
  const { changes } = db.delete(segments).where(eq(segments.id, id)).run()
  if (!changes) throw notFound('Segment')
  changed('segments', 'projects', 'companies', 'contacts', 'opportunities')
}
