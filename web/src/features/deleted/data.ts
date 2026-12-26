import { toast } from 'sonner'
import { DELETED_DAYS } from '@shared/views'
import { api, showError } from '@/lib/api'
import { plural } from '@/lib/format'

/** Puts back what was deleted, with everything that belonged to it. `said`: what to say about it, where it does not show by itself. */
export async function bringBack(ids: string[], said?: string): Promise<boolean> {
  const id = ids.length > 500 ? toast.loading('Bringing them back') : undefined
  try {
    await api.post('/trash/back', { ids })
    if (said || id) toast.success(said ?? `${plural(ids.length, 'person is', 'people are')} back`, { id })
    return true
  } catch (err) { toast.dismiss(id); showError(err); return false }
}

/** Deletes and offers to undo it. Nothing is gone for good yet, so nobody is asked first. Says whether that worked. */
export async function deleteNow(ids: string[], who: string, send: () => Promise<{ appointments?: number }>): Promise<boolean> {
  const id = ids.length > 500 ? toast.loading(`Deleting ${who}`) : undefined
  try {
    const { appointments = 0 } = await send()
    toast(`Deleted ${who}`, {
      id, duration: 10_000, action: { label: 'Undo', onClick: () => void bringBack(ids) },
      description: `${appointments ? `${plural(appointments, 'planned appointment is', 'planned appointments are')} off your calendar too, and nobody was told. ` : ''}Kept for ${DELETED_DAYS} days under Settings, Data.`,
    })
    return true
  } catch (err) { toast.dismiss(id); showError(err); return false }
}
