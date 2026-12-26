import { z } from 'zod'
import { DEFAULT_RANGE, type QueryField, type SourceInfo } from '../../shared/metrics.ts'
import { asSeen } from '../lib/bus.ts'
import { AppError } from '../lib/errors.ts'
import { createDashboard, dataText, describeDashboard, describeReports, getDashboard, listDashboards, queryInput, spanWords, updateDashboard, widgetInput, type WidgetInput } from '../services/dashboards.ts'
import { catalogInfo, runQuery } from '../services/metrics.ts'
import { add, briefs, id, lines, RANGE_WORDS, short } from './registry.ts'
import { describe } from './screen.ts'
import { fence, inline } from './voice.ts'

const link = (d: { id: string; name: string }) => `[${inline(d.name).replace(/[[\]]/g, '')}](/reports/${d.id})`

// ---- The catalogue, short enough to read in one go ----

const kindText = (f: QueryField, full: boolean) => {
  const choices = f.options?.map(o => inline(o.label, 60)) ?? []
  return choices.length && (full || choices.length <= 8) ? `one of ${choices.slice(0, 60).join(' | ')}` : f.options ? 'choice' : f.number ? { money: 'money', usd: 'dollars', percent: 'share', seconds: 'seconds', minutes: 'minutes', days: 'days', number: 'number' }[f.unit ?? 'number'] : f.kind === 'date' ? 'date' : f.kind === 'checkbox' ? 'yes/no' : 'text'
}
const SHARED = /^(contact|company)\./
function sourceText(s: SourceInfo, full = false) {
  const own = s.fields.filter(f => !SHARED.test(f.path) || (s.key === 'contacts' && f.path.startsWith('contact.')) || (s.key === 'companies'))
  return `## ${s.key}: ${s.description}\nmetrics: ${s.metrics.map(m => `${m.key} (${m.label})`).join(', ')}\nfields: ${(full ? s.fields : own).map(f => `${f.path} [${kindText(f, full)}]`).join(', ')}\ndates: ${s.dates.filter(d => full || !SHARED.test(d.path) || d.path === s.date).map(d => `${d.path}${d.path === s.date ? ' (default)' : ''}`).join(', ')}`
}
/** Goes along with the catalogue, because whoever asks a question or makes a page reads that first. */
const HOW = `How to ask, with run_report or as the query of a widget. Prefer ready-made metrics: they follow the same rules as the Reports page. Add "where" to a metric to narrow it. "date" in groupBy is the date the metric looks at (won deals go by the day they closed). A measure without a metric has op (count, unique, sum, avg, median, min, max, rate), field, where (for a rate: the part), of (for a rate: the whole) and dateField.
- Which steps of automations fail most: {"source":"workflow_steps","measures":[{"metric":"failed"},{"metric":"failure_rate"}],"groupBy":{"field":"step.name"},"limit":10,"range":"90d"}
- Leads by source this quarter against last: {"source":"contacts","measures":[{"metric":"contacts"}],"groupBy":{"field":"contact.source"},"range":"quarter","compare":true}
- Average deal value per month for law firms: {"source":"opportunities","measures":[{"metric":"average_won"}],"filters":{"match":"all","conditions":[{"field":"company.industry","op":"contains","value":"law"}]},"groupBy":{"field":"date","by":"month"},"range":"12m"}
- Share of texts that agents sent: {"source":"messages","measures":[{"label":"Sent by agents","op":"rate","where":{"match":"all","conditions":[{"field":"message.sent_by","op":"is","value":"AI agents"}]},"of":{"match":"all","conditions":[{"field":"message.direction","op":"is","value":"Sent"}]}}],"range":"30d"}`
const COMPARE = `- Compare teammates: {"source":"team","measures":[{"metric":"calls"},{"metric":"answers"},{"metric":"reply_time"},{"metric":"won_value"}],"groupBy":{"field":"team.member_id"},"range":"30d"}. Every other source has a field for the teammate too, such as call.member_id or opportunity.assigned_id. "me" is whoever asks.`
const LAYOUT = `How to lay out a dashboard, so it looks designed:
1. First three or four numbers in one row (type number, w 3 each, or w 4 for three). Pick the ones the owner would check first.
2. Then one or two trends over time (line, area or bar, w 6 to 8, h 5). Fill the row to 12.
3. Then what is behind it: bars by name, a donut (w 4), a funnel, and tables (w 6 or 12, h 5 or 6) with several metrics next to each other.
Every row adds up to 12 columns, with widgets in it equally high. Six to ten widgets is enough. Titles are short and plain, in sentence case: "Replies per automation". Leave out h and w only when the default (number 3 by 2, donut 4 by 5, others 6 by 5) fits.
Which type: number for one total. line or area for a trend, with groupBy "date". bar for comparing, by name or over time; splitBy turns one metric into stacked parts. pie only for how one total splits into a few parts. funnel for metrics in order (contacted, opened, replied) or groupBy "opportunity.stages_reached". table when there are several metrics per name. text for a heading or a note, h 1. One chart holds one kind of number: never money and counts together, use a table.
Leave "by" out of groupBy so it fits the dates, and leave range out of widgets so they follow the page. A widget: {"title":"Replies over time","type":"line","w":8,"h":5,"query":{"source":"emails","measures":[{"metric":"opened"},{"metric":"replied"}],"groupBy":{"field":"date"}}}`
add({
  name: 'list_metrics', label: 'Look up what can be reported', group: 'Reports', risk: 'read',
  description: 'What run_report and dashboards can count, how to ask, and with dashboard: true how to lay a page out. Read it once before your first report or dashboard. Give a source to see all of its fields with every choice, such as the names of stages or automations.',
  input: z.object({ source: z.string().max(60).optional(), dashboard: z.boolean().optional() }), title: a => (a.source ? `Look up what can be reported about ${a.source.replaceAll('_', ' ')}` : 'Look up what can be reported'),
  run: ({ source, dashboard }) => {
    const all = catalogInfo(), one = source && all.find(s => s.key === source)
    if (one) return fence('names of fields and choices in the CRM', sourceText(one, true), 14_000)
    if (source) throw new AppError(`There is no source "${source}". These exist: ${all.map(s => s.key).join(', ')}`, { code: 'invalid' })
    const people = all.find(s => s.key === 'contacts')!, firms = people.fields.filter(f => f.path.startsWith('company.'))
    return [all.some(s => s.key === 'team') ? `${HOW}\n${COMPARE}` : HOW, dashboard && LAYOUT, fence('names of fields and choices in the CRM', [
      ...all.map(s => sourceText(s)), `Every source also has the contact.* fields listed under contacts, and these about the company: ${firms.map(f => `${f.path} [${kindText(f, false)}]`).join(', ')}`,
      'A "choice" without a list has names from this CRM. Names work in filters, or give the source to see them all.',
    ].join('\n\n'), 26_000)].filter(Boolean).join('\n\n')
  },
})

const range = z.string().max(40).optional().describe(RANGE_WORDS)
briefs.set(queryInput, 'As in list_metrics')
add({
  name: 'run_report', label: 'Work out numbers', group: 'Reports', risk: 'read', wide: true,
  description: 'Counts, adds up and compares anything in the CRM, exactly. Use it for every question about how many, how much, how often, which is best or worst, or how something changed. Never count or add up lists yourself. Read list_metrics first.',
  input: queryInput.extend({ range }), title: a => `Work out ${a.measures.map(m => m.label ?? (m.metric ?? m.op ?? '').replaceAll('_', ' ')).join(', ')} for ${a.source.replaceAll('_', ' ')}`,
  run: ({ range: dates = DEFAULT_RANGE, ...q }) => { const d = runQuery(q, { range: dates, type: 'table' }); return `${d.period ? `${spanWords(dates, !!q.compare)}.` : dates === 'all' ? 'All time.' : 'How things stand right now.'} ${d.about.replaceAll('\n', ' ')}\n${fence('numbers and names from the CRM', dataText(d), 8000)}` },
})

// ---- Dashboards ----

/** Also in the middle of a change only one of their own or everybody's, or a name would tell what somebody else has. */
const found = (value: string) => { const all = asSeen(listDashboards), d = all.find(x => x.id === value) ?? all.find(x => x.name.toLowerCase() === value.trim().toLowerCase()); if (!d) throw new AppError(`There is no dashboard "${value}".${all.length ? ` These exist: ${all.map(x => `${x.name} (${x.id})`).join(', ')}` : ''}`, { code: 'not_found', status: 404 }); return d }
add({
  name: 'list_dashboards', label: 'Look at dashboards', group: 'Reports', risk: 'read', wide: true, description: 'The reporting pages the owner has made, with their links. With dashboardId: everything on that page: the id and query of each widget, and the numbers it shows now.',
  input: z.object({ dashboardId: z.string().max(120).optional().describe('Id or exact name'), range }), title: a => (a.dashboardId ? `Look at the dashboard "${found(a.dashboardId).name}"` : 'Look at your dashboards'),
  run: a => (a.dashboardId ? fence('a dashboard in the CRM', describeDashboard(found(a.dashboardId).id, a.range, true), 16_000) : lines(listDashboards().map(d => `${link(d)} ${d.description ? `${inline(d.description, 120)}, ` : ''}${d.widgets.length} widgets (dashboardId ${d.id})`), 'No dashboards yet. The overview is at [Reports](/reports).')),
})
add({
  name: 'build_dashboard', label: 'Build a dashboard', group: 'Reports', risk: 'write', light: true,
  description: 'Makes a new reporting page from a request such as "a page about my cold email". Read list_metrics with dashboard: true first, and use run_report when you are not sure there is anything to show. Afterwards open the page with open_screen, and say in one or two sentences what is on it and what stands out. If a widget is empty, say why.',
  input: z.object({ name: z.string().trim().min(1).max(120).describe('Two or three words'), description: z.string().max(300).optional().describe('One short sentence about what it answers'), range: range.describe('What the page opens with. 30d when nothing was said'), widgets: z.array(widgetInput).min(1).max(20) }),
  title: a => `Build the dashboard "${short(a.name, 80)}" with ${a.widgets.length} ${a.widgets.length === 1 ? 'widget' : 'widgets'}`,
  run: a => { const d = createDashboard(a); return `Made ${link(d)}. This is on it now:\n${fence('a dashboard in the CRM', describeDashboard(d.id), 6000)}` },
})
const change = widgetInput.partial().extend({ id: id.describe('Widget id from list_dashboards') })
briefs.set(change, 'Its id, and the fields of "add" that change')
add({
  name: 'update_dashboard', label: 'Change a dashboard', group: 'Reports', risk: 'write',
  description: 'Changes a dashboard. Look at it with list_dashboards first for the ids and queries of its widgets, and read list_metrics with dashboard: true. Only pass what changes. "change" replaces the parts you give. A query is replaced as a whole, so start from the one it has and keep its filters. "order" lists every widget id from top left to bottom right.',
  input: z.object({
    dashboardId: z.string().max(120).describe('Id or exact name'), name: z.string().trim().min(1).max(120).optional(), description: z.string().max(300).optional(), range,
    add: z.array(widgetInput.extend({ before: z.string().max(64).optional().describe('Id of the widget it goes in front of. Left out, it goes at the end') })).max(20).optional(), change: z.array(change).max(40).optional(), remove: z.array(z.string().max(64)).max(40).optional(), order: z.array(z.string().max(64)).max(40).optional(),
  }),
  title: a => { const parts = [a.name && `rename it to "${short(a.name, 60)}"`, a.add?.length && `add ${a.add.map(w => `"${short(w.title, 40)}"`).join(', ')}`, a.change?.length && `change ${a.change.length} ${a.change.length === 1 ? 'widget' : 'widgets'}`, a.remove?.length && `remove ${a.remove.length}`, a.order && 'move things around', a.range && 'change the dates'].filter(Boolean); return `Change the dashboard "${found(a.dashboardId).name}"${parts.length ? `: ${parts.join(', ')}` : ''}` },
  run: a => {
    const d = found(a.dashboardId), gone = new Set(a.remove), ids = new Set(d.widgets.map(w => w.id))
    for (const x of [...gone, ...(a.change ?? []).map(c => c.id), ...(a.order ?? [])]) if (!ids.has(x)) throw new AppError(`There is no widget "${x}" on this page. Its widgets are: ${d.widgets.map(w => `${w.id} (${w.title})`).join(', ')}`, { code: 'invalid' })
    let widgets: WidgetInput[] = d.widgets.filter(w => !gone.has(w.id)).map(w => ({ ...w, ...a.change?.find(c => c.id === w.id) }))
    if (a.order) { const order = a.order; widgets = widgets.toSorted((x, y) => (order.indexOf(x.id!) + 1 || 1e3) - (order.indexOf(y.id!) + 1 || 1e3)) }
    for (const { before, ...w } of a.add ?? []) { const at = widgets.findIndex(x => x.id === before); widgets.splice(at < 0 ? widgets.length : at, 0, w) }
    const next = updateDashboard(d.id, { ...(a.name ? { name: a.name } : {}), ...(a.description !== undefined ? { description: a.description } : {}), ...(a.range ? { range: a.range } : {}), ...(a.add || a.change || a.remove || a.order ? { widgets } : {}) })
    return `Changed ${link(next)}. This is on it now:\n${fence('a dashboard in the CRM', describeDashboard(next.id), 6000)}`
  },
})

// ---- What the owner sees, for Ask AI ----

const ideasFor = { page: ['What stands out here?', 'Add a comparison with the period before', 'What is missing on this page?'], reports: ['What stands out in these numbers?', 'Create a dashboard about my cold email', 'Which steps of automations fail most?'] }
/** The dates in the address, the way the date menu writes them. */
const rangeIn = (query: URLSearchParams) => query.get('range') ?? (query.get('from') && query.get('to') ? `${query.get('from')}..${query.get('to')}` : undefined)
describe('/reports/:id', (params, query) => {
  const d = getDashboard(params.id)
  return { label: d.name, ideas: ideasFor.page, text: `A dashboard the owner made (dashboardId ${d.id}). "This page" or "this dashboard" means this one: change it with update_dashboard, after looking at its queries with list_dashboards.\n${fence('a dashboard in the CRM', describeDashboard(d.id, rangeIn(query)), 6000)}` }
})
describe('/reports', (_, query) => ({ label: 'Reports', ideas: ideasFor.reports, text: `${lines(listDashboards().map(d => `${link(d)} (dashboardId ${d.id})`), 'No dashboards of their own yet.', 20)}\n${fence('numbers and labels from the CRM', describeReports(rangeIn(query), query.get('pipeline') ?? undefined), 6000)}` }))
