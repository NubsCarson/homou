import { useState, type KeyboardEvent, type RefObject } from 'react'
import type { MemberLite } from '@shared/team'
import { fold } from '@shared/words'
import { PersonAvatar, usePeople } from '@/components/app/person'
import { cn } from '@/lib/utils'

/** The name that is being typed right in front of the cursor, after an @. */
export const typedName = (text: string, at: number) => /(?:^|[\s(])@([\p{L}\p{N}.'-]{0,30})$/u.exec(text.slice(0, at))?.[1]
const isHere = (p: MemberLite) => p.status === 'active' || p.status === 'invited'
/** Who of these is still named in the text, and whoever of the team was written out by hand instead of picked. */
export function stillNamed(ids: string[] | undefined, text: string, { team, callIt }: Pick<ReturnType<typeof usePeople>, 'team' | 'callIt'>): string[] {
  const written = ` ${fold(text)}`.split(/[\s(]@/).slice(1), says = (name: string) => written.some(w => w.startsWith(fold(name)) && !/^[\p{L}\p{N}]/u.test(w.slice(fold(name).length)))
  return [...new Set([...(ids ?? []).filter(id => text.includes(`@${callIt(id)}`)), ...team.slice(1).filter(p => isHere(p) && (says(callIt(p.id)) || says(p.name))).map(p => p.id)])]
}
/** Lee Novak before Kim Lee. */
const first = (p: MemberLite, typed: string) => Number(fold(p.name).startsWith(fold(typed)))

/**
 * Names a teammate with @ in a plain box: a short list opens while a name is typed. Put `menu` into the box around it, which has to be `relative`, give `onKeyDown` every key
 * first (true: it took it), and call `look` when the text or the cursor changes. Nothing of it is there while you work alone.
 */
export function useMentions({ box, onPick }: { box: RefObject<HTMLTextAreaElement | null>; onPick: (id: string, text: string) => void }) {
  const { team, callIt } = usePeople(), [typed, setTyped] = useState<string | null>(null), [on, setOn] = useState(0)
  const found = typed === null ? [] : team.slice(1).filter(p => isHere(p) && p.name.split(' ').some((_, i, words) => fold(words.slice(i).join(' ')).startsWith(fold(typed)))).sort((a, b) => first(b, typed) - first(a, typed)).slice(0, 8), active = Math.min(on, found.length - 1)
  const look = () => { const el = box.current, next = el && team.length && el.selectionStart === el.selectionEnd ? typedName(el.value, el.selectionStart) : undefined; if ((next ?? null) !== typed) { setTyped(next ?? null); setOn(0) } }
  const pick = (id: string) => {
    const el = box.current!, end = el.selectionStart, start = end - typed!.length - 1
    // Written into the box itself, so the cursor is behind the name before the next key.
    el.setRangeText(`@${callIt(id)} `, start, el.value[end] === ' ' ? end + 1 : end, 'end')
    setTyped(null)
    onPick(id, el.value)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (!found.length || e.nativeEvent.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setOn((active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length)
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.metaKey && !e.ctrlKey && !e.shiftKey) pick(found[active].id)
    else if (e.key === 'Escape') setTyped(null)
    else return false
    e.preventDefault()
    return true
  }
  const menu = found.length > 0 && (
    <div role="listbox" aria-label="Teammates" className="absolute bottom-full left-3 z-20 mb-1 w-60 max-w-[calc(100%-1.5rem)] rounded-md border bg-popover p-1 text-popover-foreground shadow-sm">
      {/* Taken before the box loses the cursor. */}
      {found.map((p, i) => <div key={p.id} role="option" aria-selected={i === active} onPointerDown={e => { e.preventDefault(); pick(p.id) }} onPointerMove={() => setOn(i)} className={cn('flex h-8 cursor-default items-center gap-2 rounded-sm px-2 max-sm:h-11', i === active && 'bg-accent')}><PersonAvatar id={p.id} /><span className="truncate">{p.name}</span></div>)}
    </div>
  )
  return { menu, onKeyDown, look, close: () => setTyped(null) }
}
