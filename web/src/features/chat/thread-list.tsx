import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { useDeferredValue, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SearchInput } from '@/components/app/search-input'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useNow } from '@/hooks/use-now'
import { cn } from '@/lib/utils'
import { groupThreads } from './group'
import { patchThread, readyThread, removeThread, restoreThread, useThreads, type ThreadRow } from './store'

/** Every past chat: find one, open it, or keep it in order. */
export function ThreadList({ current, onOpen, autoFocus, className }: { current: string | null; onOpen: (id: string | null) => void; /** It takes the place of what had the focus. */ autoFocus?: boolean; className?: string }) {
  const [search, setSearch] = useState(''), wanted = useDeferredValue(search.trim())
  const { data, error, refetch } = useThreads(wanted), now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const remove = async (t: ThreadRow) => {
    if (t.id === current) onOpen(null)
    if (await removeThread(t.id)) toast('Chat deleted', { description: t.title, action: { label: 'Undo', onClick: () => void restoreThread(t.id).then(() => { if (t.id === current) onOpen(t.id) }) } })
  }
  const move = (e: React.KeyboardEvent) => {
    // The first Esc only empties the search.
    if (e.key === 'Escape' && search) { e.preventDefault(); return (e.target as HTMLElement).focus() }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step || (e.target as HTMLElement).closest('[data-renaming]')) return
    const all = [...box.current!.querySelectorAll<HTMLElement>('[data-thread]')], to = all[all.indexOf(document.activeElement as HTMLElement) + step]
    if (to) { e.preventDefault(); to.focus() }
  }
  return (
    <div className={cn('flex min-h-0 flex-col', className)} onKeyDown={move}>
      <div className="shrink-0 px-3 pt-3 pb-1"><SearchInput autoFocus={autoFocus} placeholder="Search chats" value={search} onChange={setSearch} className="sm:w-full" /></div>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {error && !data ? <div className="space-y-2 p-2 text-muted-foreground"><p>Your chats did not load.</p><Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button></div>
          : !data ? <div className="space-y-1.5 px-2 pt-4">{[70, 85, 55, 75].map(w => <Skeleton key={w} className="h-6" style={{ width: `${w}%` }} />)}</div>
          : !data.length ? <p className="px-2 pt-3 text-pretty text-muted-foreground">{wanted ? `No chat has "${wanted}" in it.` : 'Every chat is kept here, so you can come back to it.'}</p>
          : groupThreads(data, now).map(g => (
            <section key={g.label} aria-label={g.label}>
              <h3 className="px-2 pt-4 pb-1 text-xs text-muted-foreground">{g.label}</h3>
              <ul>{g.rows.map(t => <Row key={t.id} thread={t} active={t.id === current} onOpen={() => void readyThread(t.id).then(() => onOpen(t.id))} onRemove={() => void remove(t)} />)}</ul>
            </section>
          ))}
      </div>
    </div>
  )
}
function Row({ thread: t, active, onOpen, onRemove }: { thread: ThreadRow; active: boolean; onOpen: () => void; onRemove: () => void }) {
  const [naming, setNaming] = useState(false)
  if (naming) return <li data-renaming><Rename title={t.title} onDone={title => { setNaming(false); if (title && title !== t.title) patchThread(t.id, { title }) }} /></li>
  return (
    <li className="group/row relative">
      <button type="button" data-thread aria-current={active || undefined} title={t.title} onClick={onOpen} className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left outline-none group-hover/row:pr-8 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:pr-8', active && 'bg-accent font-medium')}>
        <span className="min-w-0 flex-1 truncate">{t.title}</span>
        {t.state && <span className="shrink-0 group-hover/row:hidden">{t.state === 'running' ? <Spinner className="size-3.5 text-muted-foreground" aria-label="Working on it" /> : <span role="img" aria-label="Waiting for your OK" title="Waiting for your OK" className="block size-2 rounded-full bg-warning" />}</span>}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for ${t.title}`} className="absolute top-1 right-1 text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={e => { if (document.querySelector('[data-renaming]')) e.preventDefault() }}>
          <DropdownMenuItem onSelect={() => patchThread(t.id, { pinned: !t.pinned })}>{t.pinned ? <PinOff /> : <Pin />}{t.pinned ? 'Unpin' : 'Pin'}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setNaming(true)}><Pencil />Rename</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={onRemove}><Trash2 />Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}
function Rename({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const done = useRef(false), finish = (value: string | null) => { if (!done.current) { done.current = true; onDone(value) } }
  return (
    <span className="flex h-8 items-center px-0.5"><input autoFocus aria-label="Name of this chat" defaultValue={title} maxLength={200} onFocus={e => e.currentTarget.select()} onBlur={e => finish(e.currentTarget.value.trim())}
        onKeyDown={e => { if (e.key === 'Enter') finish(e.currentTarget.value.trim()); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null) } }} className="h-7 w-full min-w-0 rounded-md border border-ring bg-background px-1.5 text-base ring-[3px] ring-ring/20 outline-none md:text-sm" />
    </span>
  )
}
