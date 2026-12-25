import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import type { FieldDef } from '@shared/fields'
import type { ContactView, CustomField, Tag } from '@shared/types'
import type { GoogleStatus, WorkflowSummary } from '@shared/views'
import { api, showError, type ApiError } from '@/lib/api'
import { dayLabel, money } from '@/lib/format'
import { sendingChange, withChanges } from '@/lib/on-the-way'
import { useConnections } from '@/lib/queries'
import { useConfirm } from '@/components/app/confirm'
import { plural } from '@/lib/format'

export type ContactPatch = Partial<Omit<ContactView, 'tags' | 'custom'>> & { tags?: string[]; custom?: Record<string, unknown> }

/** Shows a change straight away, and puts it back with a message if the server refuses it. */
export function useUpdateContact(id: string) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const key = ['contacts', 'one', id]
  return useMutation({
    mutationFn: ({ companyName, ...patch }: ContactPatch) => api.patch<ContactView>(`/contacts/${id}`, companyName && !patch.companyId ? { ...patch, companyName } : patch),
    onMutate: async patch => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<ContactView>(key), { tags, custom, name, ...rest } = patch
      const change = (c: ContactView) => {
        const next = { ...c, ...rest, custom: { ...c.custom, ...custom } }
        next.name = name ?? (rest.firstName !== undefined || rest.lastName !== undefined ? `${next.firstName} ${next.lastName}`.trim() || c.name : c.name)
        if (tags) { const all = [...c.tags, ...(qc.getQueryData<Tag[]>(['tags']) ?? [])]; next.tags = tags.map(t => all.find(x => x.id === t)).filter(t => t !== undefined) }
        return next
      }
      const answered = sendingChange(id, change)
      if (before) qc.setQueryData(key, change(before))
      return { before, answered }
    },
    onError: (err: ApiError, _patch, ctx) => {
      ctx?.answered()
      if (ctx?.before) qc.setQueryData(key, withChanges(ctx.before))
      if (err.code === 'duplicate') toast.error(err.message, { action: { label: 'Open them', onClick: () => navigate(`/contacts/${err.data.contactId}`) } })
      else showError(err)
    },
    onSuccess: (contact, _patch, ctx) => { ctx.answered(); qc.setQueryData(key, withChanges(contact)) },
  })
}

export function useDeleteContacts() {
  const confirm = useConfirm()
  const { data: connections } = useConnections()
  const { data: google } = useQuery({ queryKey: ['connections', 'google'], queryFn: () => api.get<GoogleStatus>('/google/status'), enabled: !!connections?.google.connected })
  const inGoogle = google?.connected && google.syncCalendar ? ` Upcoming appointments are taken out of Google Calendar too${google.inviteGuests ? ', and Google emails the guests that they are cancelled' : ''}.` : ''
  return async (people: { ids: string[]; name?: string }) => {
    const n = people.ids.length, who = people.name ?? plural(n, 'person', 'people')
    if (!(await confirm({ title: `Delete ${who}?`, description: `This also deletes ${n === 1 ? 'their' : 'all their'} messages, notes, tasks, opportunities, appointments and files.${inGoogle} It cannot be undone.`, action: n === 1 ? 'Delete' : `Delete ${n.toLocaleString()}`, destructive: true }))) return false
    // Thousands of them take a few seconds.
    const id = n > 500 ? toast.loading(`Deleting ${who}`) : undefined
    try { await api.post('/contacts/delete', { ids: people.ids }); toast.success(`Deleted ${who}`, { id }); return true } catch (err) { toast.dismiss(id); showError(err); return false }
  }
}

/** What was typed to find someone, as the start of a new contact. */
export const typedPerson = (text: string): ContactPatch => (text.includes('@') ? { email: text } : /^[\d\s()+.-]{7,}$/.test(text) ? { phone: text } : { name: text })

/** Cold leads become ordinary leads, so they show up in every list. */
export async function moveToLeads(ids: string[], name?: string) {
  const move = (who: string[], from: ContactView['type'], to: ContactView['type']) => api.post<{ changed: string[] }>('/contacts/type', { ids: who, from, to })
  try {
    const { changed } = await move(ids, 'cold', 'lead')
    if (changed.length) toast.success(`${name ?? plural(changed.length, 'person', 'people')} moved to leads`, { action: { label: 'Undo', onClick: () => void move(changed, 'lead', 'cold').catch(showError) } })
  } catch (err) { showError(err) }
}

/** Why someone cannot be written to or called, if there is a reason. */
export const whyNot = (c: ContactView, how: 'sms' | 'email' | 'call') => (c.dnd.all || c.dnd[how] ? 'Marked do not contact this way' : (how === 'email' ? c.email : c.phone) ? undefined : how === 'email' ? 'No email address' : 'No phone number')

export const useWorkflows = () => useQuery({ queryKey: ['workflows', 'list'], queryFn: () => api.get<WorkflowSummary[]>('/workflows') })

/** A calendar day from a date picker, saved the way the database stores days. */
export const dayValue = (ms: unknown) => (typeof ms === 'number' ? format(ms, 'yyyy-MM-dd') : null)
export const options = (f: CustomField, value?: unknown) => {
  const known = f.options, extra = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && v !== '' && !known.includes(v))
  return [...known, ...extra].map(o => ({ value: o, label: o }))
}
/** How a custom field value reads in a table or a comparison. */
export function valueText(kind: FieldDef['kind'], value: unknown): string {
  if (value == null || value === '') return ''
  if (Array.isArray(value)) return value.join(', ')
  if (kind === 'checkbox') return value ? 'Yes' : 'No'
  if (kind === 'money') return money(Math.round(Number(value) * 100))
  if (kind === 'number') return Number(value).toLocaleString()
  if (kind === 'date') { const t = typeof value === 'number' ? value : new Date(`${value}T00:00`).getTime(); return Number.isNaN(t) ? String(value) : dayLabel(t) }
  return String(value)
}
/** Something you can click, or null when the text is not a safe web address. */
export function webLink(value: string | null | undefined) {
  if (!value) return null
  try { const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`); return /^https?:$/.test(url.protocol) ? url.href : null } catch { return null }
}
export const webText = (value: string) => value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
