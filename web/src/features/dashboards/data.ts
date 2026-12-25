import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { customRange, type Dashboard, type Query, type SourceInfo, type Widget, type WidgetData, type WidgetType } from '@shared/metrics'
import { api, qs, showError } from '@/lib/api'
import { putBack, queryClient } from '@/lib/queries'

const LIST = ['dashboards', 'list']
/** Everything about the pages themselves comes with the list, so moving between them shows the next one straight away. */
export const useDashboards = () => useQuery({ queryKey: LIST, queryFn: () => saving.then(() => api.get<Dashboard[]>('/dashboards')) })
export const useCatalog = () => useQuery({ queryKey: ['reports', 'catalog'], queryFn: () => api.get<SourceInfo[]>('/dashboards/catalog'), placeholderData: old => old })
const dataKey = (id: string, range: string) => ['reports', 'dashboard', id, range]
const loadData = (id: string, range: string) => ({ queryKey: dataKey(id, range), queryFn: () => api.get<Record<string, WidgetData>>(`/dashboards/${id}/data${qs({ range })}`) })
/** Has the numbers ready before the page is opened. `search` holds dates that stay chosen from page to page. */
export function prefetchData(d: Dashboard, search: string) {
  const q = new URLSearchParams(search)
  void queryClient.prefetchQuery(loadData(d.id, q.get('from') ? customRange(q.get('from')!, q.get('to') ?? '') : q.get('range') ?? d.range))
}
/** While other dates load, the numbers of before stay. Numbers of another page never do. */
export const useDashboardData = (id: string, range: string, enabled: boolean) => useQuery({
  ...loadData(id, range), enabled, placeholderData: (old, query) => (query?.queryKey[2] === id ? old : undefined),
})
/** The numbers for a widget that is being made or changed. */
export const usePreview = (q: { query?: Query; type: WidgetType }, range: string) => useQuery({ queryKey: ['reports', 'preview', q, range], queryFn: () => api.post<WidgetData>('/dashboards/run', { ...q, range }), enabled: !!q.query?.measures.length, placeholderData: old => old, gcTime: 60_000 })

const put = (id: string, change: (d: Dashboard) => Dashboard) => queryClient.setQueryData<Dashboard[]>(LIST, old => old?.map(d => (d.id === id ? change(d) : d)))
type Patch = Partial<Pick<Dashboard, 'name' | 'description' | 'range' | 'widgets'>>
/** Changes go out one after the other, and the list is only read again after the last one, so an older version never comes back on screen. */
let saving: Promise<unknown> = Promise.resolve()
/** On screen first. What the server refuses is put back. */
export function saveDashboard(id: string, patch: Patch): Promise<boolean> {
  void queryClient.cancelQueries({ queryKey: LIST })
  put(id, d => ({ ...d, ...patch }))
  const job = saving.then(() => api.patch<Dashboard>(`/dashboards/${id}`, patch)).then(() => true, err => { putBack('dashboards')(err); return false })
  saving = job
  return job
}
export function seedData(id: string, range: string, widgetId: string, data: WidgetData) { queryClient.setQueryData<Record<string, WidgetData>>(dataKey(id, range), old => ({ ...old, [widgetId]: data })) }

type New = Partial<Omit<Dashboard, 'widgets'>> & { name: string; widgets?: Omit<Widget, 'id'>[] }
export async function createDashboard(input: New): Promise<Dashboard> {
  const { id, name, description, range, widgets, position } = input
  const made = await api.post<Dashboard>('/dashboards', { id, name, description, range, widgets, position })
  queryClient.setQueryData<Dashboard[]>(LIST, old => [...(old ?? []).filter(d => d.id !== made.id), made].sort((a, b) => a.position - b.position))
  return made
}
export const duplicateDashboard = async (id: string) => { const made = await api.post<Dashboard>(`/dashboards/${id}/duplicate`); await queryClient.invalidateQueries({ queryKey: LIST }); return made }
export function orderDashboards(ids: string[]) {
  queryClient.setQueryData<Dashboard[]>(LIST, old => ids.map((id, position) => { const d = old?.find(x => x.id === id); return d && { ...d, position } }).filter(d => d !== undefined))
  api.post('/dashboards/order', { ids }).catch(putBack('dashboards'))
}
export async function removeDashboard(d: Dashboard, onUndo: (id: string) => void) {
  queryClient.setQueryData<Dashboard[]>(LIST, old => old?.filter(x => x.id !== d.id))
  try { await api.del(`/dashboards/${d.id}`) } catch (err) { return putBack('dashboards')(err) }
  toast(`Deleted "${d.name}"`, { action: { label: 'Undo', onClick: () => void createDashboard(d).then(made => onUndo(made.id), showError) } })
}

// ---- Widgets on a page ----

export const newId = () => crypto.randomUUID().slice(0, 8)
export const removeWidget = (d: Dashboard, widget: Widget) => {
  const at = d.widgets.indexOf(widget)
  void saveDashboard(d.id, { widgets: d.widgets.filter(w => w.id !== widget.id) })
  toast(`Removed "${widget.title || 'widget'}"`, { action: { label: 'Undo', onClick: () => {
    // The page may have changed since, so it goes back into the page as it is now.
    const now = queryClient.getQueryData<Dashboard[]>(LIST)?.find(x => x.id === d.id)
    if (now && !now.widgets.some(w => w.id === widget.id)) void saveDashboard(d.id, { widgets: now.widgets.toSpliced(at, 0, widget) })
  } } })
}
