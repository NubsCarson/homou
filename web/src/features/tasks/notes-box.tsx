import { useEffect, useRef, useState } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import { LinkifiedText } from '@/components/app/linkified-text'
import { cn } from '@/lib/utils'

/** Hands over what is typed when the cell goes away while you are in it, such as by scrolling far off. */
export function useKeep(save: () => void) {
  const latest = useRef(save)
  latest.current = save
  useEffect(() => () => latest.current(), [])
}
/** The notes of a task. Non-empty notes show clickable links until clicked to edit, and save whichever way you leave. */
export function NotesBox({ value, onSave, onDone, className }: { value: string | null; onSave: (notes: string | null) => void; /** It lies in a window of its own, which this closes. */ onDone?: () => void; className?: string }) {
  const [typed, setTyped] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const keep = () => {
    if (typed !== null && typed.trim() !== (value ?? '')) onSave(typed.trim() || null)
    setTyped(null)
    setEditing(false)
  }
  useKeep(keep)
  if (!editing && value?.trim()) {
    return (
      <div className={cn('space-y-1.5', !onDone && 'min-w-0')}>
        <div
          role="button"
          tabIndex={0}
          aria-label="Edit notes"
          onClick={e => {
            if ((e.target as HTMLElement).closest('a') || window.getSelection()?.toString()) return
            setEditing(true)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true) }
            if (e.key === 'Escape' && onDone) { e.preventDefault(); onDone() }
          }}
          className={cn('max-h-72 overflow-y-auto rounded-md px-2.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words cursor-text outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/40', className)}
        >
          <LinkifiedText text={value} />
        </div>
        {onDone && (
          <div className="flex items-center justify-end gap-1 border-t px-1.5 pt-1">
            <button type="button" onClick={() => setEditing(true)} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">Edit</button>
            <button type="button" onClick={onDone} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">Close</button>
          </div>
        )}
      </div>
    )
  }
  return (
    <TextareaAutosize data-notes="" aria-label="Notes" value={typed ?? value ?? ''} maxLength={20_000} minRows={onDone ? 4 : 1} maxRows={14} autoFocus={editing || !!onDone} placeholder={onDone ? 'Anything to remember for this task' : 'Notes'} onChange={e => setTyped(e.target.value)} onBlur={keep}
      onFocus={e => { if (editing || onDone) e.currentTarget.setSelectionRange(1e6, 1e6) }}
      onKeyDown={e => { if (e.key === 'Escape') { keep(); if (onDone) onDone() } if (onDone && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); keep(); onDone() } }}
      className={cn('block w-full resize-none rounded-md bg-transparent px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground', className)} />
  )
}
