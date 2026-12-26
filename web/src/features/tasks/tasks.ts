import { useQuery } from '@tanstack/react-query'
import { CircleCheckBig, Mail, MessageSquare, Phone, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import type { Me } from '@shared/team'
import type { Task, TaskView } from '@shared/types'
import { api, qs } from '@/lib/api'
import { queryClient } from '@/lib/queries'
import { optimistic } from './optimistic'
import { dueLabel } from './parse'

export type Links = { contactId?: string; companyId?: string; opportunityId?: string }
/** Lists show what belongs to the narrowest record; anything added is linked to all of them. */
export const narrowest = ({ contactId, companyId, opportunityId }: Links): Links => (opportunityId ? { opportunityId } : contactId ? { contactId } : companyId ? { companyId } : {})

const store = optimistic<TaskView>('tasks')
export const { patch: patchTask, patchMany: patchTasks, remove: removeTask, useRows: useTaskRows } = store
export function useTasks(q: Links & { done?: boolean; who?: string }, enabled = true) {
  const query = useQuery({ queryKey: ['tasks', 'list', q], queryFn: () => api.get<TaskView[]>(`/tasks${qs(q)}`), enabled })
  return { ...query, rows: store.useRows(query.data) }
}
/** The new one is in every list it belongs to at once. The server's own news of it comes a moment later. */
export async function addTask(input: object) {
  const me = queryClient.getQueryData<Me>(['me'])?.id
  const task = await api.post<TaskView>('/tasks', input)
  for (const [key, rows] of queryClient.getQueriesData<TaskView[]>({ queryKey: ['tasks', 'list'] })) {
    const { done, who, ...links } = key[2] as Links & { done?: boolean; who?: string }, a = task.assignedId, theirs = !who || (who === 'none' ? !a : who === 'both' ? !a || a === me : a === (who === 'me' ? me : who))
    if (theirs && rows && !done && !rows.some(t => t.id === task.id) && Object.entries(links).every(([k, v]) => task[k as keyof Links] === v)) queryClient.setQueryData(key, [task, ...rows])
  }
  return task
}

export const TASK_TYPES: { value: Task['type']; label: string; plural: string; icon: LucideIcon }[] = [
  { value: 'todo', label: 'To-do', plural: 'To-dos', icon: CircleCheckBig }, { value: 'call', label: 'Call', plural: 'Calls', icon: Phone }, { value: 'sms', label: 'Text', plural: 'Texts', icon: MessageSquare }, { value: 'email', label: 'Email', plural: 'Emails', icon: Mail },
]
export const PRIORITIES: { value: Task['priority']; label: string; className: string }[] = [
  { value: 'high', label: 'High', className: 'text-destructive' }, { value: 'medium', label: 'Medium', className: 'text-warning' }, { value: 'low', label: 'Low', className: 'text-brand' }, { value: 'none', label: 'No priority', className: 'text-muted-foreground' },
]

export async function completeTask(t: TaskView) {
  if (!await patchTask(t.id, { completedAt: Date.now() })) return
  const next = t.repeat ? (await api.get<TaskView[]>(`/tasks${qs({ done: false, contactId: t.contactId, opportunityId: t.opportunityId })}`).catch(() => [])).find(x => x.title === t.title && x.id !== t.id && x.repeat) : null
  toast.success(`Done: ${t.title}`, { description: next?.dueAt ? `Next one: ${dueLabel(next.dueAt)}` : undefined, action: { label: 'Undo', onClick: () => void patchTask(t.id, { completedAt: null }) } })
}
export const reopenTask = (t: TaskView) => patchTask(t.id, { completedAt: null })
