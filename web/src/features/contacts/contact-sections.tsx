import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ContactView } from '@shared/types'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ContactBrief } from '@/features/ai/contact-brief'
import { AppointmentList } from '@/features/calendar/appointment-list'
import { FileList } from '@/features/files/file-list'
import { OpportunityList } from '@/features/opportunities/opportunity-list'
import { NoteList } from '@/features/tasks/note-list'
import { TaskList } from '@/features/tasks/task-list'
import { api, qs } from '@/lib/api'
import { usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { ContactAutomations, isIn, useContactAutomations } from './contact-automations'

/** One collapsible block. Empty ones start closed, and closing a full one is remembered everywhere. */
export function Section({ id, title, count, children }: { id: string; title: string; count: number | undefined; children: ReactNode }) {
  const [closed, setClosed, loading] = usePref<string[]>('contact_closed_sections', [])
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? (!!count && !loading && !closed.includes(id))
  // Finishing the last task must not fold the section away while you are in it.
  useEffect(() => { if (chosen === null && open) setChosen(true) }, [chosen, open])
  const content = useRef<HTMLDivElement>(null)
  const toggle = (next: boolean) => {
    setChosen(next)
    // Opening an empty one means adding the first.
    if (next && !count) requestAnimationFrame(() => content.current?.querySelector<HTMLElement>('textarea, input:not([type=file])')?.focus())
    if (count) setClosed(next ? closed.filter(x => x !== id) : [...new Set([...closed, id])])
  }
  return (
    <Collapsible open={open} onOpenChange={toggle} className="border-b last:border-b-0">
      <CollapsibleTrigger className="group/section flex h-11 w-full items-center gap-1.5 px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
        <span className="font-medium">{title}</span>
        {!!count && <span className="text-xs text-muted-foreground tabular-nums">{count}</span>}
        {count || open ? <ChevronRight className={cn('ml-auto size-4 text-muted-foreground transition-transform', open && 'rotate-90')} /> : <Plus aria-label="Add" className="ml-auto size-4 text-muted-foreground group-hover/section:text-foreground" />}
      </CollapsibleTrigger>
      <CollapsibleContent ref={content} className="px-4 pb-4">{children}</CollapsibleContent>
    </Collapsible>
  )
}
type Links = { contactId?: string; companyId?: string; opportunityId?: string }
/** How many records of one kind this person, company or opportunity has. */
export function useCount(topic: 'tasks' | 'notes' | 'opportunities' | 'appointments' | 'files', links: Links, filter: Record<string, string | boolean> = {}) {
  return useQuery({ queryKey: [topic, 'count', links, filter], queryFn: () => api.get<unknown[]>(`/${topic}${qs({ ...links, ...filter })}`).then(rows => rows.length) }).data
}

export function ContactSections({ contact: c }: { contact: ContactView }) {
  const links = { contactId: c.id }
  return (
    <>
      <div className="empty:hidden [&>*]:border-b [&>*]:p-4"><ContactBrief contactId={c.id} /></div>
      <Section id="tasks" title="Tasks" count={useCount('tasks', links, { done: false })}><TaskList {...links} /></Section>
      <Section id="notes" title="Notes" count={useCount('notes', links)}><NoteList {...links} /></Section>
      <Section id="opportunities" title="Opportunities" count={useCount('opportunities', links)}><OpportunityList {...links} /></Section>
      <Section id="appointments" title="Appointments" count={useCount('appointments', links)}><AppointmentList contactId={c.id} /></Section>
      <Section id="files" title="Files" count={useCount('files', links)}><FileList {...links} /></Section>
      <Section id="workflows" title="Automations" count={useContactAutomations(c.id).data?.filter(isIn).length}><ContactAutomations contact={c} /></Section>
    </>
  )
}
