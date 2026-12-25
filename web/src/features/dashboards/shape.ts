import type { Measure, Query, SourceInfo, WidgetType } from '@shared/metrics'

/** The choice a source is best split up by, when nothing was picked yet. People and companies would be split up by their names, one slice each. */
const MAIN: Record<string, string> = { opportunities: 'opportunity.stage_id', contacts: 'contact.source', companies: 'company.industry' }
const mainGroup = (s: SourceInfo) => (MAIN[s.key] ?? s.fields.find(f => f.group && f.options?.length && !f.path.startsWith('contact.') && !f.path.startsWith('company.'))?.path ?? s.fields.find(f => f.group && f.kind !== 'date')?.path)
const FUNNELS: Record<string, string[]> = { emails: ['contacted', 'opened', 'replied', 'positive'] }
const isDate = (s: SourceInfo, path: string | undefined) => path === 'date' || s.fields.find(f => f.path === path)?.kind === 'date'
/** How things stand right now has no past to draw. */
const NOW = ['open', 'open_value', 'forecast', 'needs_reply', 'overdue', 'pending', 'going', 'waiting']
const still = (s: SourceInfo, m: Measure) => m.dateField === 'any' || (!!m.metric && NOW.includes(m.metric) && s.key !== 'workflow_steps')

/** What was picked, bent to what this kind of chart can show. The picks themselves stay, so going back to another kind brings them back. */
export function shape(q: Query, type: WidgetType, s: SourceInfo): Query {
  const one = q.measures.slice(0, 1), group = mainGroup(s), byName = group ? { field: group } : undefined
  const anyway = q.groupBy ?? (still(s, q.measures[0]) ? byName : { field: 'date' })
  switch (type) {
    case 'number': return { ...q, measures: one, groupBy: undefined, splitBy: undefined }
    case 'line': case 'area': return { ...q, groupBy: isDate(s, q.groupBy?.field) ? q.groupBy : { field: 'date' }, splitBy: q.measures.length > 1 ? undefined : q.splitBy }
    case 'bar': return { ...q, groupBy: q.measures.length > 1 ? q.groupBy : anyway, splitBy: q.measures.length > 1 ? undefined : q.splitBy }
    case 'pie': return { ...q, measures: one, groupBy: q.groupBy && !isDate(s, q.groupBy.field) ? q.groupBy : byName, splitBy: undefined }
    case 'funnel': return q.measures.length > 1 ? { ...q, groupBy: undefined, splitBy: undefined } : FUNNELS[s.key] && (!q.groupBy || isDate(s, q.groupBy.field)) ? { ...q, measures: FUNNELS[s.key].map(metric => ({ metric })), groupBy: undefined, splitBy: undefined } : { ...q, groupBy: q.groupBy && !isDate(s, q.groupBy.field) ? q.groupBy : s.key === 'opportunities' ? { field: 'opportunity.stages_reached' } : byName, splitBy: undefined }
    default: return { ...q, groupBy: q.measures.length > 1 ? q.groupBy : anyway, splitBy: q.measures.length > 1 ? undefined : q.splitBy }
  }
}
/** What to call it until it gets a name: "Won value by source". */
export function autoTitle(q: Query, s: SourceInfo): string {
  const names = q.measures.map(m => m.label || s.metrics.find(x => x.key === m.metric)?.label || s.label), group = q.groupBy && q.groupBy.field !== 'date' ? s.fields.find(f => f.path === q.groupBy!.field)?.label.toLowerCase() : null
  const what = names.length > 2 ? s.label : names.map((n, i) => (i && !/^[A-Z]{2}/.test(n) ? n.replace(/^./, c => c.toLowerCase()) : n)).join(' and ')
  return `${what}${q.groupBy ? (group ? ` by ${group}` : q.groupBy.by === 'weekday' ? ' by day of the week' : q.groupBy.by === 'hour' ? ' by hour' : ' over time') : ''}`
}
