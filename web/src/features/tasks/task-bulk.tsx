import { CalendarDays, CircleCheckBig, Flag, Trash2, Undo2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { TaskView } from '@shared/types'
import { ContactSearch } from '@/components/app/contact'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AssignButton, SelectionBar } from '@/features/contacts/bulk-bar'
import { plural } from '@/lib/format'
import { DayPicker, toDay } from './due-picker'
import { dueLabel } from './parse'
import { givenTo } from './task-menu'
import { patchTasks, PRIORITIES, removeTask } from './tasks'

/** What you can do to all the tasks that are ticked. */
export function TaskBulkBar({ tasks, total, onSelectAll, onClear }: { tasks: TaskView[]; total: number; onSelectAll: () => void; onClear: () => void }) {
  const [who, setWho] = useState(false)
  const many = plural(tasks.length, 'task'), finished = tasks.every(t => t.completedAt)
  /** Each task goes back to what it was, not all of them to the same. */
  const change = (said: string, to: (t: TaskView) => Partial<TaskView>, list = tasks) => {
    const before = list.map(t => ({ id: t.id, ...Object.fromEntries(Object.keys(to(t)).map(k => [k, t[k as keyof TaskView]])) }))
    void patchTasks(list.map(t => ({ id: t.id, ...to(t) }))).then(saved => { if (saved) toast.success(said, { action: { label: 'Undo', onClick: () => void patchTasks(before) } }) })
  }
  const complete = () => { const list = finished ? tasks : tasks.filter(t => !t.completedAt), at = Date.now(); change(`${plural(list.length, 'task')} ${finished ? 'open again' : 'done'}`, () => ({ completedAt: finished ? null : at }), list); onClear() }
  return (
    <SelectionBar label="Actions for the selected tasks" count={tasks.length} total={total} onSelectAll={onSelectAll} onClear={onClear}>
      <AssignButton things={{ what: 'tasks', ids: tasks.map(t => t.id), name: tasks[0].title, about: tasks.length === 1 ? tasks[0].contactName : undefined }} onDone={onClear} />
      <Button variant="ghost" size="sm" onClick={complete}>{finished ? <><Undo2 />Not done</> : <><CircleCheckBig />Done</>}</Button>
      <DayPicker onChange={ms => change(ms ? `${many} moved to ${dueLabel(ms).replace(/^(Today|Tomorrow)/, w => w.toLowerCase())}` : `No date on ${many}`, t => ({ dueAt: ms && toDay(new Date(ms), t.dueAt) }))}><Button variant="ghost" size="sm"><CalendarDays />Due</Button></DayPicker>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="sm"><Flag />Priority</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="center">{PRIORITIES.map(p => <DropdownMenuItem key={p.value} onSelect={() => change(p.value === 'none' ? `No priority on ${many}` : `${p.label} priority on ${many}`, () => ({ priority: p.value }))}><Flag className={p.className} />{p.label}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>
      <Popover open={who} onOpenChange={setWho}>
        <PopoverTrigger asChild><Button variant="ghost" size="sm"><UserRound />Contact</Button></PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="center"><ContactSearch value={null} onPick={c => { setWho(false); change(`${many} for ${c.name}`, t => givenTo(t, c)) }} /></PopoverContent>
      </Popover>
      <Button variant="ghost" size="icon-sm" aria-label="Delete" title="Delete" className="text-destructive hover:text-destructive" onClick={() => { removeTask(tasks.map(t => t.id), `${many} deleted`); onClear() }}><Trash2 /></Button>
    </SelectionBar>
  )
}
