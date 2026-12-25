import { QueryClient, queryOptions, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'
import type { MailboxView } from '@shared/campaigns'
import type { AccountSettings, Calendar, ContactView, CustomField, CustomValue, PipelineView, Tag } from '@shared/types'
import type { FieldSources } from '@shared/fields'
import type { NeedStates } from '@shared/needs'
import type { PhoneChoice, SetupView } from '@shared/views'
import { api, qs, showError } from './api'
import { START_IT } from './keys'
import { withChanges } from './on-the-way'
import { own } from './format'

export const queryClient = new QueryClient({
  defaultOptions: {
    // The server pushes changes, so data never goes stale by itself.
    queries: { staleTime: Infinity, retry: (n, err) => (err as { code?: string }).code === 'offline' && n < 3, refetchOnWindowFocus: false },
    mutations: { onError: showError },
  },
})

/** For a change that was on screen before the server agreed to it: says why it was refused and brings back what is saved. */
export const putBack = (topic: string) => (err: unknown) => { showError(err); void queryClient.invalidateQueries({ queryKey: [topic] }) }

/** What was changed, that the connection is back after a gap, or that it has been gone for a while. */
type News = string[] | 'back' | 'away'
/** After an update the server has new files while this tab still runs the old ones. Loads the new ones by itself, unless something is being typed or open. */
async function showNewVersion() {
  const src = document.querySelector('script[type=module][src]')?.getAttribute('src'), page = await fetch('/', { cache: 'no-store' }).then(r => r.text(), () => '')
  if (!src || !page.includes('type="module"') || page.includes(src)) return
  if (!document.querySelector('[role=dialog], input:focus, textarea:focus, [contenteditable=true]:focus')) return location.reload()
  toast('The CRM was updated', { id: 'updated', duration: Infinity, action: { label: 'Show it', onClick: () => location.reload() } })
}
/**
 * Listens for changes made anywhere (this tab, automations, sync) and refetches what they touch. Query keys start with the topic.
 * A browser only keeps six connections to one place, and this one stays open. So one tab listens and tells the others, or the sixth tab would never load.
 */
export function useLiveUpdates() {
  const qc = useQueryClient()
  useEffect(() => {
    const tabs = new BroadcastChannel('crm-live'), left = new AbortController(), since = Date.now()
    const hear = (news: News) => {
      if (news === 'away') return void toast.error('The CRM has stopped', { id: 'away', duration: Infinity, description: `Nothing new comes in. ${START_IT}, and this page carries on by itself.` })
      if (news === 'back') { toast.dismiss('away'); void showNewVersion(); return void qc.invalidateQueries() }
      for (const topic of news) void qc.invalidateQueries({ queryKey: [topic] })
    }
    const tell = (news: News) => { hear(news); tabs.postMessage(news) }
    tabs.onmessage = e => hear(e.data)
    const listen = () => new Promise<void>(done => {
      let source: EventSource, opened = false, away = 0, again = 0
      const connect = () => {
        source = new EventSource('/api/events')
        // Taking over from a tab that was closed leaves a gap too.
        source.onopen = () => { clearTimeout(away); away = 0; if (opened || Date.now() - since > 2000) tell('back'); opened = true }
        source.onmessage = e => tell(JSON.parse(e.data))
        source.onerror = () => {
          // A restart takes a moment. Only a longer silence is worth saying.
          away ||= window.setTimeout(() => tell('away'), 5000)
          if (source.readyState === EventSource.CLOSED) again = window.setTimeout(connect, 3000)
        }
      }
      connect()
      left.signal.addEventListener('abort', () => { clearTimeout(away); clearTimeout(again); source.close(); done() })
    })
    // Whoever holds this lock listens. The browser hands it to another tab when that one closes.
    navigator.locks.request('crm-live', { signal: left.signal }, listen).catch(() => { /* left before it was its turn */ })
    return () => { left.abort(); tabs.close() }
  }, [qc])
}

export type Account = AccountSettings & { practiceMode: boolean; sampleLoaded: boolean; primaryCalendarId: string | null; dataDir: string }
/** For what every screen asks for. One that failed is asked for again when something changes or the CRM is back, and not by each part that shows up: with nothing to show, those come and go forever. */
const ONCE = { retryOnMount: false }
const ACCOUNT = queryOptions({ ...ONCE, queryKey: ['settings', 'account'], queryFn: () => api.get<Account>('/account').then(a => { own.currency = a.currency; return a }) })
export const useAccount = () => useQuery(ACCOUNT)
export const useTags = () => useQuery({ queryKey: ['tags'], queryFn: () => api.get<(Tag & { contactCount: number })[]>('/tags') })
export const useFields = () => useQuery({ queryKey: ['fields'], queryFn: () => api.get<CustomField[]>('/fields') })
export const useValues = () => useQuery({ queryKey: ['values'], queryFn: () => api.get<CustomValue[]>('/values') })
export const usePipelines = () => useQuery({ queryKey: ['pipelines'], queryFn: () => api.get<PipelineView[]>('/pipelines') })
export const useCalendars = () => useQuery({ queryKey: ['calendars'], queryFn: () => api.get<Calendar[]>('/calendars') })
/** The same record in a list that is loaded already, so opening it shows it at once while the rest comes in. */
export function known<T extends { id: string }>(topic: string, id: string | null | undefined): T | undefined {
  if (id) for (const [, data] of queryClient.getQueriesData<T[] | { rows?: T[] }>({ queryKey: [topic] })) { const rows = Array.isArray(data) ? data : data?.rows, row = Array.isArray(rows) && rows.find(r => r?.id === id); if (row) return row }
}
export const useContact = (id: string | null | undefined) => useQuery({ queryKey: ['contacts', 'one', id], queryFn: () => api.get<ContactView>(`/contacts/${id}`).then(withChanges), enabled: !!id, placeholderData: () => known<ContactView>('contacts', id) })
export const useMailboxes = (enabled = true) => useQuery({ queryKey: ['mailboxes', 'list'], queryFn: () => api.get<MailboxView[]>('/mailboxes'), enabled })
/** The automation an opportunity or an appointment came from, by the same rule as its own numbers. */
export const useCameFrom = (recordId: string) => useQuery({ queryKey: ['workflows', 'source', recordId], queryFn: () => api.get<{ id: string; name: string } | null>(`/workflows/source/${recordId}`) }).data
export const useContactSearch = (search: string) => useQuery({ queryKey: ['contacts', 'search', search], queryFn: () => api.get<{ rows: ContactView[]; total: number }>(`/contacts${qs({ search, limit: 20 })}`), placeholderData: prev => prev })

/** Everything the filter builder and merge tag menu need to list fields. */
export function useFieldSources(): FieldSources {
  const fields = useFields(), tags = useTags(), pipelines = usePipelines(), calendars = useCalendars()
  return { customFields: fields.data ?? [], tags: tags.data ?? [], pipelines: pipelines.data ?? [], calendars: calendars.data ?? [] }
}

export type Connections = {
  /** `numbers`: every one there is, the default first. */
  phone: { connected: boolean; number: string | null; numbers: PhoneChoice[] }
  /** `email` is where everyday email goes out from. `calendar`: the calendar of at least one account counts. */
  google: { connected: boolean; email: string | null; calendar: boolean }
  /** Any AI, whichever company it is from. */
  ai: { connected: boolean }
}
const CONNECTIONS = queryOptions({ ...ONCE, queryKey: ['connections'], queryFn: () => api.get<Connections>('/connections') })
export const useConnections = () => useQuery(CONNECTIONS)

const PREFS = queryOptions({ ...ONCE, queryKey: ['prefs'], queryFn: () => api.get<Record<string, unknown>>('/prefs') })
/** A saved per-screen choice (columns, last pipeline, view). Stored in the CRM, not the browser. All of them come at once, so a screen opens the way you left it instead of changing in front of you. */
export function usePref<T>(key: string, fallback: T): [T, (value: T) => void, boolean] {
  const qc = useQueryClient()
  const { data, isPending } = useQuery(PREFS)
  const save = useMutation({ mutationFn: (value: T) => api.put(`/prefs/${key}`, { value }), onMutate: value => { qc.setQueryData(PREFS.queryKey, old => ({ ...old, [key]: value })) }, onError: putBack('prefs') })
  return [(data?.[key] as T | null | undefined) ?? fallback, save.mutate, isPending]
}

export const SETUP = queryOptions({ ...ONCE, queryKey: ['settings', 'setup'], queryFn: () => api.get<SetupView>('/setup') })
/** What is there of everything in shared/needs.ts. Screens ask through useNeed. */
export const NEED_STATES = queryOptions({ ...ONCE, queryKey: ['needs'], queryFn: () => api.get<NeedStates>('/connections/needs') })
/** What the frame and nearly every screen need to look right the first time. Asked for while the screen itself is still loading. */
const BASICS = [SETUP, ACCOUNT, CONNECTIONS, PREFS, NEED_STATES]
export const askForBasics = () => { for (const q of BASICS) void queryClient.prefetchQuery(q as typeof SETUP) }
/** One that failed before does not count when it is tried again, or the whole page would go blank for that. */
export const useBasics = () => useQueries({ queries: BASICS, combine: all => all.every(q => !q.isPending || q.failureCount > 0 || q.errorUpdateCount > 0) })
