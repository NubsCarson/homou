import { Ellipsis, FileText, Globe, RefreshCw, StickyNote, Trash2, Users } from 'lucide-react'
import { useRef, useState, type ComponentType, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { KnowledgeView } from '@shared/ai'
import type { FileRow, Knowledge } from '@shared/types'
import { GithubLogo } from '@/components/app/brand-logo'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { useAgents, useOwnsAi } from '@/features/ai/data'
import { DropZone, UploadProgress } from '@/features/files/file-parts'
import { FilePicker } from '@/features/files/file-picker'
import { uploadFiles, useFiles } from '@/features/files/files'
import { useSearchParams } from '@/hooks/use-search-params'
import { api, showError } from '@/lib/api'
import { useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { AddCode } from './add-code'
import { AddLink } from './add-link'
import { addSource, KINDS, patchSource, removeSource, statusText, useKnowledge } from './data'
import { SourceSheet } from './source-sheet'
import { usersText } from './who-uses'

type Kind = Knowledge['kind']
const ADDS: { kind: Kind; icon: ComponentType<{ className?: string }>; label: string; hint: string }[] = [
  { kind: 'link', icon: Globe, label: 'Link', hint: 'Your help center or any other web page' },
  { kind: 'file', icon: FileText, label: 'File', hint: 'PDF, Word, text, Markdown or CSV' },
  { kind: 'repo', icon: GithubLogo, label: 'GitHub', hint: 'The code of your product' },
  { kind: 'note', icon: StickyNote, label: 'Note', hint: 'Something you write yourself' },
]
const ACCEPT = '.pdf,.docx,.txt,.md,.markdown,.csv'
const readable = (f: Pick<FileRow, 'name'>) => ACCEPT.split(',').some(end => f.name.toLowerCase().endsWith(end))

/** Which source is open, kept in the address. */
export function useOpenSource() {
  const [params, setParams] = useSearchParams()
  const open = (id: string | null, page: string | null = null) => setParams(old => { const p = new URLSearchParams(old); for (const [k, v] of [['source', id], ['page', page]] as const) if (v !== null) p.set(k, v); else p.delete(k); return p }, { replace: true })
  return { id: params.get('source'), page: params.get('page'), open }
}

/**
 * The list of what is known, with every way to add to it. `agentIds` is who a new one is for. Without `kinds` it takes notes too.
 */
export function Sources({ sources, agentIds, kinds = ['link', 'file', 'repo', 'note'], empty }: { sources: KnowledgeView[]; agentIds: string[] | null; kinds?: Kind[]; empty: ReactNode }) {
  const { all } = useKnowledge(), { id, page, open } = useOpenSource()
  const [adding, setAdding] = useState<Kind | null>(null), input = useRef<HTMLInputElement>(null)
  // Without anything to pick from, the way there goes straight to this computer.
  const { rows: files } = useFiles()
  // Only owners connect GitHub, and only whoever sets things up changes what AI knows.
  const owner = useOwnsAi(), may = useMayTeach(), adds = ADDS.filter(a => may && kinds.includes(a.kind) && (a.kind !== 'repo' || owner)), target = { folder: 'Knowledge' }
  // What the whole company has already is not read a second time for one agent.
  const added = (k: KnowledgeView) => { if (agentIds && !k.agentIds) toast(`Every agent knows "${k.title}" already`, { description: 'It is under Company knowledge.' }) }
  const take = (fileId: string) => addSource({ kind: 'file', config: { fileId }, agentIds }).then(added, showError)
  const read = async (files: Iterable<File>) => { for (const file of await uploadFiles(files, target)) await take(file.id) }
  const start = (kind: Kind) => (kind === 'file' && !files?.some(readable) ? input.current?.click() : kind === 'note' ? void addSource({ kind, title: 'New note', agentIds }).then(k => open(k.id), showError) : setAdding(kind))
  return (
    <DropZone target={target} onUploaded={rows => { for (const f of rows) void take(f.id) }} hint="Drop to add" className="@container space-y-3">
      <input ref={input} type="file" multiple hidden accept={ACCEPT} aria-label="Choose files" onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; void read(files) }} />
      {!sources.length ? (
        <>
          <p className="text-pretty text-muted-foreground">{may ? empty : 'Nothing here yet. An admin can add to it.'}</p>
          <div className="grid gap-2 @lg:grid-cols-2">{adds.map(({ kind, icon: Icon, label, hint }) => (
            <button key={kind} type="button" onClick={() => start(kind)} className="flex items-center gap-3 rounded-lg border p-3 text-left transition-colors outline-none hover:border-foreground/25 hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"><span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted"><Icon className="size-4 text-foreground/80" /></span><span className="min-w-0"><span className="block font-medium">Add a {label === 'GitHub' ? 'GitHub repository' : label.toLowerCase()}</span><span className="block truncate text-[13px] text-muted-foreground">{hint}</span></span></button>
          ))}</div>
        </>
      ) : <div className="flex flex-wrap gap-2">{adds.map(({ kind, icon: Icon, label, hint }) => <Button key={kind} size="sm" variant="outline" className="font-normal" title={hint} onClick={() => start(kind)}><Icon className="size-4 text-muted-foreground" />{label}</Button>)}</div>}
      <UploadProgress target={target} />
      {sources.length > 0 && <ul className="divide-y rounded-lg border">{sources.map(k => <Source key={k.id} source={k} showUsers={!!agentIds} onOpen={() => open(k.id)} />)}</ul>}
      <FilePicker open={adding === 'file'} onOpenChange={o => setAdding(o ? 'file' : null)} title="Add files" verb="Add" fits={readable} folder="Knowledge" onPick={picked => { for (const f of picked) void take(f.id) }} />
      <AddLink open={adding === 'link'} onOpenChange={o => setAdding(o ? 'link' : null)} agentIds={agentIds} onAdded={added} />
      <AddCode open={adding === 'repo'} onOpenChange={o => setAdding(o ? 'repo' : null)} agentIds={agentIds} onAdded={added} />
      <SourceSheet source={id ? all?.find(k => k.id === id) : undefined} path={page} onPath={path => open(id, path)} onClose={() => open(null)} />
    </DropZone>
  )
}
const useMayTeach = () => useMe()?.rights.setup !== false

function Source({ source: k, showUsers, onOpen }: { source: KnowledgeView; showUsers: boolean; onOpen: () => void }) {
  const { data: agents } = useAgents(), may = useMayTeach()
  const { icon: Icon, label } = KINDS[k.kind], working = k.status === 'working', failed = k.status === 'failed'
  const again = () => { void api.post(`/knowledge/${k.id}/sync`).catch(showError) }
  const total = k.progress?.total ?? 0
  return (
    <li className="relative flex items-start gap-3 px-3 py-2.5 hover:bg-muted/30">
      <span title={label} className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground/80', !k.enabled && 'opacity-50')}><Icon className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} title={k.title} className={cn('block max-w-full truncate text-left font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset', !k.enabled && 'text-muted-foreground')}>{k.title}</button>
        <p className={cn('text-[13px] text-muted-foreground', failed ? 'text-pretty' : 'truncate')}>{failed ? <span className="text-destructive">{k.error}</span> : statusText(k)}{!k.enabled && ' · not used'}</p>
        {failed && k.itemCount > 0 && <p className="text-[13px] text-muted-foreground">What was read before is still used.</p>}
        {k.status === 'ready' && k.error && <p className="text-[13px] text-pretty text-warning">{k.error}</p>}
        {showUsers && (k.agentIds?.length ?? 0) > 1 && <p className="flex items-start gap-1 text-[13px] text-pretty text-muted-foreground"><Users className="mt-0.75 size-3.5 shrink-0" />Shared by {usersText(k.agentIds, agents)}</p>}
        {working && <Progress aria-label={`Reading ${k.title}`} value={total > 1 ? (k.progress!.done / total) * 100 : undefined} className={cn('mt-2 h-1 max-w-72 bg-muted', total <= 1 && 'animate-pulse')} />}
      </div>
      {may && <div className="relative z-10 flex shrink-0 items-center gap-1">
        {failed ? <Button size="xs" variant="outline" onClick={again}>Try again</Button> : k.kind !== 'note' && <Button size="icon-xs" variant="ghost" disabled={working} aria-label={`Read ${k.title} again`} title="Read it again" className="text-muted-foreground max-sm:hidden" onClick={again}><RefreshCw className={cn(working && 'animate-spin')} /></Button>}
        <Switch size="sm" aria-label={`AI uses ${k.title}`} title={k.enabled ? 'AI uses this' : 'AI ignores this'} checked={k.enabled} onCheckedChange={enabled => void patchSource(k.id, { enabled })} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" aria-label={`More for ${k.title}`} className="text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onOpen}><Users />Who uses it</DropdownMenuItem>
            {k.kind !== 'note' && <DropdownMenuItem disabled={working} onSelect={again}><RefreshCw />Read it again</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => removeSource(k.id, `Removed "${k.title}"`)}><Trash2 />Remove</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>}
    </li>
  )
}
