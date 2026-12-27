import { addDays, nextMonday } from 'date-fns'
import { ArrowLeft, ArrowRight, CalendarClock, Check, CircleCheckBig, KanbanSquare, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { TaskView } from '@shared/types'
import { ContactLink } from '@/components/app/contact'
import { LinkifiedText } from '@/components/app/linkified-text'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Progress } from '@/components/ui/progress'
import { Textarea } from '@/components/ui/textarea'
import { ContactPanel } from '@/features/contacts/contact-panel'
import { api, showError } from '@/lib/api'
import { plural } from '@/lib/format'
import { keys } from '@/lib/keys'
import { cn } from '@/lib/utils'
import { toDay } from './due-picker'
import { dueLabel } from './parse'
import { TaskMenu, useTaskAction } from './task-menu'
import { completeTask, patchTask, PRIORITIES, TASK_TYPES } from './tasks'

/** One task at a time with the person beside it. The queue is fixed when it starts, so finishing or moving a task never reshuffles it. */
export function WorkThrough({ tasks, onExit }: { tasks: TaskView[]; onExit: () => void }) {
  const [queue] = useState(() => tasks.map(t => t.id))
  const [at, setAt] = useState(0)
  const [handled, setHandled] = useState(0)
  const [note, setNote] = useState('')
  const act = useTaskAction()
  const byId = new Map(tasks.map(t => [t.id, t]))
  const task = byId.get(queue[at])
  const go = (to: number) => { setNote(''); setAt(Math.max(0, Math.min(queue.length, to))) }
  /** The closest earlier task that is still open. */
  const before = queue.findLastIndex((id, i) => i < at && byId.has(id))
  const back = () => { if (before >= 0) go(before) }
  const saveNote = (t: TaskView) => { if (note.trim()) api.post('/notes', { body: note.trim(), contactId: t.contactId, companyId: t.companyId, opportunityId: t.opportunityId }).catch(showError) }
  // A task finished elsewhere, or in the panel beside it, is no longer in the list. Step past it, and keep what was written about it with that person.
  const last = useRef(task)
  useEffect(() => {
    if (task) last.current = task
    else if (at < queue.length) { if (last.current?.id === queue[at]) saveNote(last.current); go(at + 1) }
  }, [at, task, queue.length])

  const done = () => {
    if (!task) return
    saveNote(task)
    void completeTask(task)
    setHandled(n => n + 1)
    go(at + 1)
  }
  const later = (day: Date) => { if (task) void patchTask(task.id, { dueAt: toDay(day, task.dueAt) }); go(at + 1) }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role=dialog],[role=menu],[role=alertdialog]')) return
      const typing = (e.target as HTMLElement).closest('input,textarea,[contenteditable=true]')
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); done(); return }
      if (e.key === 'Escape') { if (typing) (typing as HTMLElement).blur(); else onExit(); return }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowRight' || e.key === 'j') go(at + 1)
      if (e.key === 'ArrowLeft' || e.key === 'k') back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const type = task && TASK_TYPES.find(t => t.value === task.type)!
  const priority = task && PRIORITIES.find(p => p.value === task.priority)!
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-4 py-2.5">
        <Progress value={queue.length ? (at / queue.length) * 100 : 100} className="h-1.5 flex-1 bg-muted" aria-label="Progress" />
        <span className="text-[13px] text-muted-foreground tabular-nums">{Math.min(at + 1, queue.length)} of {queue.length}</span>
        <Button variant="ghost" size="sm" onClick={onExit}><X />Close</Button>
      </div>
      {!task || !type || !priority ? (
        <EmptyState icon={CircleCheckBig} title={handled === queue.length ? 'All done' : 'End of the list'} description={handled === queue.length ? `You finished ${plural(handled, 'task')}.` : `You finished ${handled} of ${queue.length}.`} className="m-auto"><div className="flex gap-2">{before >= 0 && <Button variant="ghost" onClick={back}><ArrowLeft />Go back</Button>}<Button variant="outline" onClick={onExit}>Back to tasks</Button></div></EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t lg:flex-row lg:overflow-hidden">
          <section aria-label="Current task" className="flex flex-1 flex-col p-6 lg:overflow-y-auto lg:p-10">
            <div className="w-full max-w-2xl">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                <span className="flex items-center gap-1.5"><type.icon className="size-3.5" />{type.label}</span>
                {task.dueAt && <span className={cn('tabular-nums', task.dueAt < Date.now() && 'text-destructive')}>{task.dueAt < Date.now() ? 'Was due ' : 'Due '}{dueLabel(task.dueAt).replace(/^(Today|Tomorrow|Yesterday)/, w => w.toLowerCase())}</span>}
                {task.priority !== 'none' && <span className={priority.className}>{priority.label} priority</span>}
                <TaskMenu task={task} className="ml-auto" />
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-balance">{task.title}</h2>
              {task.contactId && <p className="mt-1 lg:hidden"><ContactLink id={task.contactId} name={task.contactName} className="text-brand" /></p>}
              {task.opportunityId && <Link to={`/opportunities?deal=${task.opportunityId}`} className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-muted-foreground underline-offset-4 hover:underline"><KanbanSquare className="size-3.5" />{task.opportunityName}</Link>}
              {task.description && <p className="mt-4 whitespace-pre-wrap break-words"><LinkifiedText text={task.description} /></p>}
              {task.type !== 'todo' && task.contactId && <Button variant="outline" className="mt-5" onClick={() => void act(task)}><type.icon />{{ call: 'Call', sms: 'Text', email: 'Email' }[task.type]} {task.contactName}</Button>}
              {(task.contactId || task.companyId || task.opportunityId) && <Textarea aria-label="Note" value={note} onChange={e => setNote(e.target.value)} placeholder="Anything to remember? Saved as a note when you mark this done." className="mt-6 min-h-20" />}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button onClick={done}><Check />Done<Kbd className="hidden bg-primary-foreground/15 md:inline-flex text-primary-foreground">{keys('⌘↵')}</Kbd></Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="outline"><CalendarClock />Later</Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="start"><DropdownMenuItem onSelect={() => later(addDays(new Date(), 1))}>Tomorrow</DropdownMenuItem><DropdownMenuItem onSelect={() => later(addDays(new Date(), 3))}>In 3 days</DropdownMenuItem><DropdownMenuItem onSelect={() => later(nextMonday(new Date()))}>Next week</DropdownMenuItem></DropdownMenuContent>
                </DropdownMenu>
                <Button variant="ghost" onClick={() => go(at + 1)}>Skip<ArrowRight /></Button>
                {before >= 0 && <Button variant="ghost" className="ml-auto text-muted-foreground" onClick={back}><ArrowLeft />Back</Button>}
              </div>
            </div>
          </section>
          {task.contactId && <aside aria-label="Contact" className="shrink-0 border-t lg:w-96 lg:overflow-y-auto lg:border-t-0 lg:border-l"><ContactPanel key={task.contactId} contactId={task.contactId} /></aside>}
        </div>
      )}
    </div>
  )
}
