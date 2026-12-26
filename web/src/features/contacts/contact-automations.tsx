import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { Interest, PersonStatus, PersonView } from '@shared/campaigns'
import type { ContactView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { AddPeopleDialog } from '@/features/workflows/add-people'
import { InterestMenu, PersonState } from '@/features/workflows/parts'
import { MayLink, useMay } from '@/features/records/assign'
import { labelAnswer } from '@/features/workflows/people-data'
import { api } from '@/lib/api'
import { putBack, queryClient as qc } from '@/lib/queries'

const keyOf = (contactId: string) => ['workflows', 'contact', contactId]
/** Every automation this person is or was in, the ones they are still in first. */
export const useContactAutomations = (contactId: string) => useQuery({ queryKey: keyOf(contactId), queryFn: () => api.get<PersonView[]>(`/workflows/contact/${contactId}`) })
const GOING: PersonStatus[] = ['waiting', 'active', 'paused']
export const isIn = (p: Pick<PersonView, 'status'>) => GOING.includes(p.status)

const SHOWN = 6
/** Where they are in each automation, what their answer meant, and the ways in and out. */
export function ContactAutomations({ contact: c }: { contact: ContactView }) {
  const may = useMay(), { data: rows, error, refetch } = useContactAutomations(c.id), [all, setAll] = useState(false), [adding, setAdding] = useState(false)
  const show = (id: string, patch: Partial<PersonView>) => qc.setQueryData<PersonView[]>(keyOf(c.id), old => old?.map(p => (p.id === id ? { ...p, ...patch } : p)))
  const label = (p: PersonView, interest: Interest | null) => { show(p.id, { interest }); void labelAnswer({ workflowId: p.workflowId, personId: p.id }, interest) }
  const takeOut = (p: PersonView) => {
    show(p.id, { status: 'stopped', where: 'Stopped', note: null })
    api.post(`/workflows/${p.workflowId}/people/update`, { ids: [p.id], action: 'stop' }).then(() => toast(`${c.name} gets nothing more from "${p.workflowName}"`), putBack('workflows'))
  }
  return (
    <>
      {error && !rows ? <p className="text-[13px] text-muted-foreground">{error.message} <button type="button" className="underline underline-offset-2" onClick={() => void refetch()}>Try again</button></p>
        : rows && !rows.length ? <p className="text-[13px] text-muted-foreground">Not in any automation yet.</p> : (
          <ul className="-mx-2">
            {(all ? rows : rows?.slice(0, SHOWN))?.map(p => (
              <li key={p.id} className="relative rounded-md px-2 py-1.5 hover:bg-muted/50">
                <div className="flex items-center gap-2">
                  <MayLink right="automations" to={`/workflows/${p.workflowId}?tab=people&person=${p.id}`} title={p.workflowName} className="min-w-0 flex-1 truncate outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring">{p.workflowName}</MayLink>
                  {isIn(p) && may('automations') && <Button variant="ghost" size="xs" className="relative -mr-1.5 h-5 shrink-0 px-1.5 text-muted-foreground" onClick={() => takeOut(p)}>Take out</Button>}
                </div>
                <div className="flex items-start gap-2 text-[13px] text-muted-foreground">
                  <div className="min-w-0 flex-1"><PersonState person={p} /></div>
                  {(p.lastAnswerAt || p.interest) && <InterestMenu value={p.interest} name={c.name} align="end" className="relative shrink-0" onChange={v => label(p, v)} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      {!all && !!rows && rows.length > SHOWN && <Button variant="ghost" size="xs" className="-ml-2 text-muted-foreground" onClick={() => setAll(true)}>Show {rows.length - SHOWN} more</Button>}
      {may('bulk') && <Button variant="ghost" size="sm" className="mt-1 -ml-2 text-muted-foreground" onClick={() => setAdding(true)}><Plus />Add to automation</Button>}
      <AddPeopleDialog contactIds={[c.id]} open={adding} onOpenChange={setAdding} />
    </>
  )
}
