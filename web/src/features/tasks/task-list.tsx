import { useEffect, useMemo, useRef, useState } from 'react'
import type { TaskView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useSheet } from '@/features/records/sheets'
import { useWide } from '@/hooks/use-wide'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { taskColumns } from './cells'
import { AddTaskLine, NewTaskCard, TaskRow } from './task-row'
import { narrowest, useTasks, type Links } from './tasks'
import { DraftContext, NEW, useDraft } from './use-draft'

const WIDTH: Record<string, number> = { contact: 120, dueAt: 142, type: 78, priority: 92 }
/** Tasks of one contact, company or opportunity: open ones first, finished ones on request. The same row as on the Tasks page, with fewer columns. */
export function TaskList(links: Links) {
  const within = narrowest(links), { contactId, companyId, opportunityId } = within
  const { rows, isPending } = useTasks(within)
  const sheet = useSheet().open
  const box = useRef<HTMLDivElement>(null), wide = useWide(box, 440)
  const [openId, setOpenId] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)
  const [adding, setAdding] = useState<boolean | null>(null)
  // Opening an empty section means adding the first one.
  useEffect(() => { if (rows && adding === null) setAdding(!rows.some(t => !t.completedAt)) }, [rows, adding])
  const draft = useDraft({ open: adding, links, onClose: () => setAdding(false) })
  const props = useMemo(() => ({ within: { contactId, companyId, opportunityId }, sheet }), [contactId, companyId, opportunityId, sheet])
  const columns = useMemo(() => taskColumns(props).filter(c => ['title', ...(companyId ? ['contact', 'dueAt', 'priority'] : ['dueAt', 'type', 'priority'])].includes(c.id)), [props, companyId])
  const done = rows?.filter(t => t.completedAt).sort((a, b) => b.completedAt! - a.completedAt!) ?? []
  const shown = [...rows?.filter(t => !t.completedAt) ?? [], ...(showDone ? done : [])]
  const add = () => setAdding(true)
  const row = (t: TaskView, more?: object) => <tr key={t.id} data-task={t.id} {...more} className={cn('group/row h-10', t.id !== NEW && 'hover:bg-muted/50')}>{columns.map(c => <td key={c.id} className="p-0">{c.cell(t)}</td>)}</tr>
  return (
    <DraftContext value={draft}>
      <div ref={box}>
        {isPending ? <div className="space-y-2"><Skeleton className="h-8" /><Skeleton className="h-8" /></div> : wide ? (
          <table className="-mx-2 w-[calc(100%+1rem)] table-fixed">
            <colgroup>{columns.map(c => <col key={c.id} style={{ width: WIDTH[c.id] }} />)}</colgroup>
            <thead className={cn(!shown.length && !adding && 'sr-only')}><tr>{columns.map(c => <th key={c.id} className="h-7 px-2 text-left text-xs font-medium text-muted-foreground">{c.label}</th>)}</tr></thead>
            <tbody>{shown.map(t => row(t))}{adding ? row(draft.task, draft.row) : <tr key="add"><td colSpan={columns.length} className="p-0"><AddTaskLine onAdd={add} className="h-10 px-2" /></td></tr>}</tbody>
          </table>
        ) : (
          <>
            <ul className="-mx-2.5">{shown.map(t => <TaskRow key={t.id} task={t} {...props} open={openId === t.id} onOpenChange={o => setOpenId(o ? t.id : null)} />)}</ul>
            {adding ? <NewTaskCard task={draft.task} {...props} /> : <AddTaskLine onAdd={add} className="-mx-1 h-9 px-1" />}
          </>
        )}
        {done.length > 0 && <Button variant="ghost" size="xs" className="-ml-2 font-normal text-muted-foreground" onClick={() => setShowDone(s => !s)}>{showDone ? 'Hide finished' : `Show ${plural(done.length, 'finished task')}`}</Button>}
      </div>
    </DraftContext>
  )
}
