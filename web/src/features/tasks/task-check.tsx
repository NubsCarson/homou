import { Check } from 'lucide-react'
import { useState } from 'react'
import type { TaskView } from '@shared/types'
import { cn } from '@/lib/utils'
import { completeTask, reopenTask } from './tasks'

export function TaskCheck({ task: t, ticked, onTick, className }: { task: TaskView; ticked: boolean; onTick: () => void; className?: string }) {
  const tone = { high: 'border-destructive', medium: 'border-warning', low: 'border-brand', none: 'border-muted-foreground/50' }[t.priority]
  return (
    <button type="button" role="checkbox" data-tick aria-checked={ticked} aria-label={`${ticked ? 'Not done' : 'Done'}: ${t.title}`} onClick={e => { e.stopPropagation(); onTick() }}
      className={cn('group/check relative grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] outline-none transition-colors duration-200 after:absolute after:-inset-2 focus-visible:ring-[3px] focus-visible:ring-ring/50', ticked ? 'border-success bg-success text-background' : tone, className)}>
      <Check strokeWidth={3} className={cn('size-3 transition-[opacity,scale] duration-200', ticked ? 'scale-100 opacity-100' : 'scale-75 opacity-0 group-hover/check:opacity-40')} />
    </button>
  )
}
/** Ticks it off, or puts it back. */
export function useTick(t: TaskView) {
  const [ticking, setTicking] = useState(false)
  const tick = () => {
    if (t.completedAt) return void reopenTask(t)
    if (ticking) return
    setTicking(true)
    // Long enough to see the tick land before the row leaves.
    setTimeout(() => void completeTask(t).finally(() => setTicking(false)), 420)
  }
  return { ticked: !!t.completedAt || ticking, tick }
}
