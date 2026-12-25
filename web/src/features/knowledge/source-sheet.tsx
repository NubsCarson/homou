import { ArrowLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { useState } from 'react'
import type { KnowledgeView } from '@shared/ai'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SearchInput } from '@/components/app/search-input'
import { useAutoSave } from '@/features/ai/use-auto-save'
import { NameInput } from '@/features/contacts/name-input'
import { cn } from '@/lib/utils'
import { items, patchSource, statusText, usePage, usePages } from './data'
import { WhoUses } from './who-uses'

/** One source: who uses it, and exactly what was read. `path` is the page that is open. */
export function SourceSheet({ source, path, onPath, onClose }: { source: KnowledgeView | undefined; path: string | null; onPath: (path: string | null) => void; onClose: () => void }) {
  // Keeps the last one on screen while the sheet slides away.
  const [shown, setShown] = useState(source)
  if (source && source !== shown) setShown(source)
  return (
    <Sheet open={!!source} onOpenChange={o => { if (!o) onClose() }}>
      <SheetContent className="w-full gap-0 outline-none sm:max-w-xl" onOpenAutoFocus={e => e.preventDefault()}>{shown && <Body key={shown.id} source={shown} path={path} onPath={onPath} />}</SheetContent>
    </Sheet>
  )
}
function Body({ source: k, path, onPath }: { source: KnowledgeView; path: string | null; onPath: (path: string | null) => void }) {
  return (
    <>
      <SheetHeader className="gap-1 border-b pr-12">
        <SheetTitle asChild><div><NameInput value={k.title} label="Name" onSave={title => void patchSource(k.id, { title })} className="-mx-2 w-[calc(100%+1rem)] font-semibold" /></div></SheetTitle>
        <SheetDescription asChild><div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {k.kind !== 'note' && <span className={cn(k.status === 'failed' && 'text-destructive')}>{k.status === 'failed' ? k.error : statusText(k)}</span>}
          {k.config.url && <a href={k.config.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-foreground underline-offset-4 hover:underline"><span className="truncate">{k.config.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span><ExternalLink className="size-3 shrink-0" /></a>}
        </div></SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <WhoUses source={k} />
        {k.kind === 'link' && <label className="flex items-center gap-3"><Switch size="sm" checked={!!k.config.pages} onCheckedChange={pages => void patchSource(k.id, { config: { pages } }, { config: { ...k.config, pages }, status: 'working', progress: null })} />Read the pages below this address too</label>}
        {k.kind === 'note' ? <Note source={k} /> : <Pages source={k} path={path} onPath={onPath} />}
      </div>
    </>
  )
}
function Note({ source: k }: { source: KnowledgeView }) {
  const { text, type, done } = useAutoSave(k.body, body => patchSource(k.id, { body }).then(saved => !!saved))
  return <Textarea aria-label={k.title} value={text} onChange={e => type(e.target.value)} onBlur={done} placeholder="What it should know" className="min-h-80" />
}
function Pages({ source: k, path, onPath }: { source: KnowledgeView; path: string | null; onPath: (path: string | null) => void }) {
  const { data: pages } = usePages(k.id, true), [search, setSearch] = useState('')
  const only = pages?.length === 1 ? pages[0].path : null
  if (path !== null || only !== null) return <Text source={k} path={path ?? only!} onBack={only === null ? () => onPath(null) : undefined} />
  if (!pages) return <div className="space-y-2">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-10" />)}</div>
  if (!pages.length) return <p className="py-6 text-center text-pretty text-muted-foreground">{k.status === 'working' ? 'What it reads shows up here.' : 'Nothing was read yet.'}</p>
  const words = search.toLowerCase().split(/\s+/).filter(Boolean), shown = pages.filter(p => words.every(w => `${p.path} ${p.title}`.toLowerCase().includes(w)))
  return (
    <div>
      <div className="mb-2 flex items-center gap-3"><h3 className="flex-1 font-medium">What was read</h3><span className="text-[13px] text-muted-foreground tabular-nums">{items(k, pages.length)}</span></div>
      {pages.length > 8 && <SearchInput placeholder="Search by name" value={search} onChange={setSearch} className="mb-2 sm:w-full" />}
      <ul className="divide-y rounded-lg border">
        {shown.slice(0, 200).map(p => (
          <li key={p.path}><button type="button" onClick={() => onPath(p.path)} className="flex w-full items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
            <span className="min-w-0 flex-1">{k.kind === 'link' ? <><span className="block truncate">{p.title}</span><span className="block truncate text-xs text-muted-foreground">{p.path.replace(/^https?:\/\/[^/]+/, '') || '/'}</span></> : <span className="block truncate">{k.kind === 'file' ? p.path.replace(/^page/, 'Page') : p.path}</span>}</span>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </button></li>
        ))}
        {!shown.length && <li className="px-3 py-6 text-center text-muted-foreground">Nothing matches "{search}"</li>}
      </ul>
      {shown.length > 200 && <p className="mt-2 text-[13px] text-muted-foreground">The first 200. Search to find the others.</p>}
    </div>
  )
}
function Text({ source: k, path, onBack }: { source: KnowledgeView; path: string; onBack?: () => void }) {
  const { data: page, error } = usePage(k.id, path)
  return (
    <article className="min-w-0">
      <header className="mb-3 flex min-w-0 items-center gap-1">{onBack && <Button size="icon-sm" variant="ghost" aria-label="Back to all pages" className="-ml-1.5" onClick={onBack}><ArrowLeft /></Button>}<h3 className="min-w-0 flex-1 truncate font-medium" title={path}>{k.kind === 'link' ? page?.title ?? path : k.kind === 'file' && /^page \d+$/.test(path) ? path.replace(/^page/, 'Page') : path}</h3>{k.kind === 'link' && <Button size="icon-sm" variant="ghost" asChild><a href={path} target="_blank" rel="noreferrer" aria-label="Open the page" title="Open the page"><ExternalLink /></a></Button>}</header>
      {error ? <p className="text-muted-foreground">This page is not there any more.</p> : !page ? <Skeleton className="h-60" /> : <div className={cn('rounded-lg bg-muted/40 p-3.5 whitespace-pre-wrap [overflow-wrap:anywhere]', k.kind === 'repo' ? 'font-mono text-xs leading-relaxed' : 'text-[13px] leading-relaxed')}>{page.text}</div>}
    </article>
  )
}
