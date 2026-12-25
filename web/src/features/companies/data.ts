import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { CompanyView } from '@shared/types'
import { useConfirm } from '@/components/app/confirm'
import { api, showError } from '@/lib/api'
import { plural } from '@/lib/format'
import { sendingChange, withChanges } from '@/lib/on-the-way'
import { known } from '@/lib/queries'

export type CompanyPatch = Partial<Omit<CompanyView, 'custom'>> & { custom?: Record<string, unknown> }
export const useCompany = (id: string | null) => useQuery({ queryKey: ['companies', 'one', id], queryFn: () => api.get<CompanyView>(`/companies/${id}`).then(withChanges), enabled: !!id, placeholderData: () => known<CompanyView>('companies', id) })
/** Shows a change straight away, and puts it back with a message if the server refuses it. */
export function useUpdateCompany(id: string) {
  const qc = useQueryClient()
  const key = ['companies', 'one', id]
  return useMutation({
    mutationFn: (patch: CompanyPatch) => api.patch<CompanyView>(`/companies/${id}`, patch),
    onMutate: async patch => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<CompanyView>(key), change = (c: CompanyView) => ({ ...c, ...patch, custom: { ...c.custom, ...patch.custom } }), answered = sendingChange(id, change)
      if (before) qc.setQueryData(key, change(before))
      return { before, answered }
    },
    onError: (err, _patch, ctx) => { ctx?.answered(); if (ctx?.before) qc.setQueryData(key, withChanges(ctx.before)); showError(err) },
    onSuccess: (company, _patch, ctx) => { ctx.answered(); qc.setQueryData(key, withChanges(company)) },
  })
}
export function useDeleteCompany() {
  const confirm = useConfirm()
  return async (c: CompanyView) => {
    if (!(await confirm({ title: `Delete ${c.name}?`, description: `${c.contactCount ? `Its ${plural(c.contactCount, 'person stays', 'people stay')} in your contacts, without a company. ` : ''}Its own notes, tasks and files are deleted. This cannot be undone.`, action: 'Delete', destructive: true }))) return false
    try { await api.del(`/companies/${c.id}`); toast.success(`Deleted ${c.name}`); return true } catch (err) { showError(err); return false }
  }
}
