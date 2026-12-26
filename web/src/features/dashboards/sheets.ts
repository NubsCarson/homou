import Papa from 'papaparse'
import { plainValue, withUnit, type Widget, type WidgetData } from '@shared/metrics'

type Rows = (string | number)[][]
/** What a widget shows as rows of a spreadsheet, headings first. Amounts are plain numbers there, so they can be added up. */
function rowsOf(data: WidgetData, currency: string): Rows {
  const { columns } = data, head = (label: string, i: number) => withUnit(label, columns[i].format, currency), cell = (v: number | null | undefined, i: number) => plainValue(v ?? null, columns[i].format) ?? ''
  if (!data.group) return [['What', 'Value', ...(columns.some(c => c.before != null) ? ['Period before'] : [])], ...columns.map((c, i) => [head(c.label, i), cell(c.total, i), ...(c.before != null ? [cell(c.before, i)] : [])])]
  const then = data.rows.some(r => r.before)
  return [
    [data.group, ...columns.flatMap((c, i) => [head(c.label, i), ...(then ? [`${head(c.label, i)}, period before`] : [])])],
    ...data.rows.map(r => [(data.time && r.title) || r.label, ...columns.flatMap((_, i) => [cell(r.values[i], i), ...(then ? [cell(r.before?.[i], i)] : [])])]),
  ]
}
export function save(name: string, rows: Rows) {
  // The mark at the start makes Excel read accents correctly.
  const url = URL.createObjectURL(new Blob(['\uFEFF', Papa.unparse(rows, { escapeFormulae: true })], { type: 'text/csv' }))
  Object.assign(document.createElement('a'), { href: url, download: `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'report'}.csv` }).click()
  URL.revokeObjectURL(url)
}
export const saveWidget = (title: string, data: WidgetData, currency: string, dates: string) => save(`${title} ${dates}`, rowsOf(data, currency))
/** The whole page in one file, one block after the other. */
export function savePage(name: string, widgets: Widget[], data: Record<string, WidgetData>, currency: string, dates: string) {
  save(`${name} ${dates}`, widgets.filter(w => data[w.id]?.columns.length).flatMap((w, i): Rows => [...(i ? [[]] : []), [w.title || data[w.id].columns[0].label], ...rowsOf(data[w.id], currency)]))
}
