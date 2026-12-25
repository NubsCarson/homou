import { useState } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Reads like text, edits like an input. Blank goes back to what it was. `wrap` shows a long name whole, on more lines. */
export function NameInput({ value, label, onSave, wrap, className }: { value: string; label: string; onSave: (name: string) => void; wrap?: boolean; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const box = {
    'aria-label': label, value: draft ?? value,
    onBlur: () => { const next = draft?.trim(); setDraft(null); if (next && next !== value) onSave(next) },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) } },
  }
  if (wrap) return <TextareaAutosize {...box} onChange={e => setDraft(e.target.value.replace(/\n/g, ' '))} className={cn('block w-full resize-none rounded-md border border-transparent bg-transparent px-2 py-0.5 leading-snug outline-none hover:border-input focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50', className)} />
  return <Input {...box} onChange={e => setDraft(e.target.value)} className={cn('h-8 min-w-0 flex-1 border-transparent bg-transparent px-2 text-ellipsis shadow-none hover:border-input dark:bg-transparent', className)} />
}
