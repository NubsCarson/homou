import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConversationView } from '@shared/types'
import { api, qs, showError } from '@/lib/api'

export const VIEWS = [
  { value: 'open', label: 'Open', empty: 'Nothing open', hint: 'New texts, emails and calls land here.' },
  { value: 'unread', label: 'Unread', empty: 'All read', hint: 'Anything you have not opened yet shows here.' },
  { value: 'needs_reply', label: 'To reply', empty: 'Nobody is waiting on you', hint: 'People whose last message you have not answered show here.' },
  { value: 'starred', label: 'Starred', empty: 'Nothing starred', hint: 'Star a conversation to keep it at hand.' },
  { value: 'snoozed', label: 'Snoozed', empty: 'Nothing snoozed', hint: 'Snooze a conversation and it comes back at the time you pick.' },
  { value: 'closed', label: 'Closed', empty: 'Nothing closed', hint: 'Close a conversation when it is dealt with. A new message reopens it.' },
  { value: 'all', label: 'All', empty: 'No conversations yet', hint: 'Write to anyone to start the first one.' },
] as const
export type View = (typeof VIEWS)[number]['value']
export type ListQuery = { view: View; channel?: string; number?: string; mailbox?: string; search?: string; limit: number }

export const useConversations = (q: ListQuery) => useQuery({ queryKey: ['conversations', 'list', q], queryFn: () => api.get<ConversationView[]>(`/conversations${qs(q)}`), placeholderData: prev => prev })
export const useCounts = () => useQuery({ queryKey: ['conversations', 'counts'], queryFn: () => api.get<Record<View, number>>('/conversations/counts') })

export type ConversationPatch = Partial<Pick<ConversationView, 'status' | 'starred' | 'snoozedUntil' | 'unread'>>
/** Shows the change at once. The server's update follows and settles which lists it belongs to. */
export function usePatchConversation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ConversationPatch }) => api.patch(`/conversations/${id}`, patch),
    onMutate: ({ id, patch }) => {
      const edit = (c: ConversationView) => (c.id === id ? { ...c, ...patch } : c)
      qc.setQueriesData<ConversationView | ConversationView[]>({ queryKey: ['conversations'] }, data => (Array.isArray(data) ? data.map(edit) : data?.id === id ? edit(data) : data))
    },
    onError: err => { showError(err); void qc.invalidateQueries({ queryKey: ['conversations'] }) },
  }).mutate
}
