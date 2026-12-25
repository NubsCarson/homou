import { useEffect, useRef, useState } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import { cn } from '@/lib/utils'

/** Hands over what is typed when the cell goes away while you are in it, such as by scrolling far off. */
export function useKeep(save: () => void) {
  const latest = useRef(save)
  latest.current = save
  useEffect(() => () => latest.current(), [])
}
/** The notes of a task. They are saved whichever way you leave, also with Esc, because they can be long. */
export function NotesBox({ value, onSave, onDone, className }: { value: string | null; onSave: (notes: string | null) => void; /** It lies in a window of its own, which this closes. */ onDone?: () => void; className?: string }) {
  const [typed, setTyped] = useState<string | null>(null)
  const keep = () => { if (typed !== null && typed.trim() !== (value ?? '')) onSave(typed.trim() || null); setTyped(null) }
  useKeep(keep)
  return (
    <TextareaAutosize data-notes="" aria-label="Notes" value={typed ?? value ?? ''} maxLength={20_000} minRows={onDone ? 4 : 1} maxRows={14} autoFocus={!!onDone} placeholder={onDone ? 'Anything to remember for this task' : 'Notes'} onChange={e => setTyped(e.target.value)} onBlur={keep}
      onFocus={e => { if (onDone) e.currentTarget.setSelectionRange(1e6, 1e6) }}
      onKeyDown={e => { if (e.key === 'Escape') keep(); if (onDone && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); keep(); onDone() } }}
      className={cn('block w-full resize-none rounded-md bg-transparent px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground', className)} />
  )
}
