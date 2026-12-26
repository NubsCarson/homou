import { ArrowUpDown, Download, Ellipsis, Eye, FileX, FolderClosed, FolderInput, FolderPlus, Folders, Grid2x2, List, MessagesSquare, PencilLine, Search, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { FileView } from '@shared/types'
import { hasWords } from '@shared/words'
import { FIRST_ID } from '@shared/team'
import { ContactLink } from '@/components/app/contact'
import { PersonName, usePeople } from '@/components/app/person'
import { EmptyState, Page } from '@/components/app/page'
import { SearchInput } from '@/components/app/search-input'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { DropZone, FileThumb, UploadButton, UploadProgress } from '@/features/files/file-parts'
import { FilePreview, RenameInput } from '@/features/files/file-preview'
import { downloadUrl, folderOf, FROM_MESSAGES, GENERAL, patchFile, removeFile, uploadFiles, useFiles } from '@/features/files/files'
import { MoveMenu, useFolders } from '@/features/files/move-menu'
import { useMay, useMine } from '@/features/records/assign'
import { useGone } from '@/hooks/use-gone'
import { useMore } from '@/hooks/use-more'
import { useSearchParams } from '@/hooks/use-search-params'
import { showError } from '@/lib/api'
import { dayLabel, fileSize, plural } from '@/lib/format'
import { usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'

const SORTS = [{ value: 'newest', label: 'Newest first' }, { value: 'name', label: 'Name' }, { value: 'size', label: 'Largest first' }]
const DRAG = 'application/x-crm-file'

export default function FilesPage() {
  const may = useMay()
  const [params, setParams] = useSearchParams()
  const set = (patch: Record<string, string | null>, replace = false) => setParams(prev => { const p = new URLSearchParams(prev); for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k); return p }, { replace })
  const [view, setView] = usePref<'grid' | 'list'>('files_view', 'grid')
  const [sort, setSort] = usePref('files_sort', 'newest')
  const [search, setSearch] = useState(params.get('q') ?? '')
  const [naming, setNaming] = useState(false)
  const { rows, error, refetch } = useFiles()
  const folders = useFolders()
  const folder = params.get('folder'), openId = params.get('open')
  const needle = search.trim()
  const files = rows?.filter(f => (!folder || folderOf(f) === folder) && (!needle || hasWords(f.name, needle)))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : sort === 'size' ? b.size - a.size : b.createdAt - a.createdAt))
  const gone = useGone(openId, rows)
  const shown = useMore(files?.length ?? 0, `${folder}|${needle}|${sort}|${view}`)
  const target = folder && folder !== FROM_MESSAGES ? { folder } : {}
  const count = (name: string) => rows?.filter(f => folderOf(f) === name).length ?? 0

  const renameFolder = (from: string, to: string) => {
    const clean = to.trim()
    if (!clean || clean === from) return
    if ([FROM_MESSAGES, ...folders.names].some(n => n !== from && n.toLowerCase() === clean.toLowerCase())) return showError(new Error(`There is already a folder called ${clean}`))
    folders.setSaved([...folders.saved.filter(n => n !== from), clean])
    for (const f of rows ?? []) if (!f.messageId && f.folder === from) void patchFile(f.id, { folder: clean })
    if (folder === from) set({ folder: clean }, true)
  }
  const removeFolder = (name: string) => {
    const { saved, setSaved } = folders, inside = rows?.filter(f => !f.messageId && f.folder === name) ?? []
    const move = (to: string) => { for (const f of inside) void patchFile(f.id, { folder: to }) }
    setSaved(saved.filter(n => n !== name))
    move(GENERAL)
    if (folder === name) set({ folder: null }, true)
    toast(`Removed the folder "${name}"`, { description: inside.length ? `${plural(inside.length, 'file')} moved to ${GENERAL}` : undefined, action: { label: 'Undo', onClick: () => { setSaved([...new Set([...saved, name])]); move(name) } } })
  }
  const folderItem = (name: string | null, label: string, icon: React.ReactNode, n: number) => (
    <FolderItem key={label} name={name} label={label} icon={icon} count={n} active={folder === name} onOpen={() => set({ folder: name })} onRename={renameFolder} onRemove={removeFolder} />
  )
  const item = (f: FileView) => (view === 'grid' ? <GridItem key={f.id} file={f} onOpen={() => set({ open: f.id })} /> : <ListItem key={f.id} file={f} onOpen={() => set({ open: f.id })} showFolder={!folder} />)

  return (
    <Page title="Files" count={rows?.length || undefined} flush columns actions={(
      <>
        <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={v => v && setView(v as 'grid' | 'list')} aria-label="View">
          <ToggleGroupItem value="grid" aria-label="Grid" title="Grid" className="px-2"><Grid2x2 /></ToggleGroupItem><ToggleGroupItem value="list" aria-label="List" title="List" className="px-2"><List /></ToggleGroupItem>
        </ToggleGroup>
        {may('write') && <UploadButton target={target} size="sm">Upload</UploadButton>}
      </>
    )}>
      <div className="flex h-full flex-col md:flex-row">
        <nav aria-label="Folders" className="glass-pane flex shrink-0 items-center gap-1 overflow-x-auto border-b p-2 md:block md:w-52 md:space-y-0.5 md:overflow-y-auto md:border-r md:border-b-0 md:p-3">
          {folderItem(null, 'All files', <Folders />, rows?.length ?? 0)}
          {folders.names.map(n => folderItem(n, n, <FolderClosed />, count(n)))}
          {count(FROM_MESSAGES) > 0 && folderItem(FROM_MESSAGES, FROM_MESSAGES, <MessagesSquare />, count(FROM_MESSAGES))}
          {naming ? <NameFolder onDone={name => { setNaming(false); if (!name) return; const made = folders.add(name); if (made) set({ folder: made }); else showError(new Error('Pick another name for this folder')) }} />
            : <Button variant="ghost" size="sm" className="shrink-0 justify-start gap-2 px-2! text-[13px] font-normal text-muted-foreground md:w-full" onClick={() => setNaming(true)}><FolderPlus />New folder</Button>}
        </nav>
        <DropZone target={target} hint={`Drop to upload to ${target.folder ?? GENERAL}`} className="glass-work min-h-0 min-w-0 flex-1 overflow-clip">
          <div className="h-full overflow-y-auto p-4">
            <div className="mb-4 flex items-center gap-2">
              <SearchInput placeholder={folder ? `Search in ${folder}` : 'Search files'} value={search} onChange={q => { setSearch(q); set({ q: q || null }, true) }} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" className="font-normal text-muted-foreground"><ArrowUpDown />{SORTS.find(s => s.value === sort)?.label}</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="start"><DropdownMenuRadioGroup value={sort} onValueChange={setSort}>{SORTS.map(s => <DropdownMenuRadioItem key={s.value} value={s.value}>{s.label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuContent>
              </DropdownMenu>
            </div>
            <UploadProgress target={{}} />
            {error ? <EmptyState icon={FolderClosed} title="Files did not load" description={error.message}><Button variant="outline" onClick={() => void refetch()}>Try again</Button></EmptyState>
              : !files ? <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-40" />)}</div>
              : gone ? <EmptyState icon={FileX} title="This file no longer exists" description="It was deleted, or the link is out of date."><Button variant="outline" onClick={() => { setSearch(''); set({ open: null, q: null, folder: null }, true) }}>Back to all files</Button></EmptyState>
              : !files.length ? (needle ? <EmptyState icon={Search} title="No files match" description={folder ? `Nothing in ${folder} has that name.` : undefined}><Button variant="outline" onClick={() => { setSearch(''); set({ q: null, folder: null }) }}>Search everywhere</Button></EmptyState>
                : <EmptyState icon={FolderClosed} title={folder ? 'This folder is empty' : 'Keep your files here'} description="Drop files anywhere on this page. Attach them to messages, contacts and opportunities later."><UploadButton target={target} variant="outline">Upload files</UploadButton></EmptyState>)
              : <ul className={view === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3' : 'divide-y rounded-lg border'}>{files.slice(0, shown.n).map(item)}</ul>}
            {shown.end}
          </div>
        </DropZone>
      </div>
      <FilePreview files={files ?? []} openId={openId} onOpen={id => set({ open: id }, true)} />
    </Page>
  )
}

function NameFolder({ initial = '', onDone }: { initial?: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial)
  return <Input autoFocus aria-label="Folder name" placeholder="Folder name" value={name} onChange={e => setName(e.target.value)} onFocus={e => e.currentTarget.select()} onBlur={() => onDone(name.trim() || null)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(''); onDone(null) } }} className="h-8 w-40 shrink-0 md:w-full" />
}
function FolderItem({ name, label, icon, count, active, onOpen, onRename, onRemove }: { name: string | null; label: string; icon: React.ReactNode; count: number; active: boolean; onOpen: () => void; onRename: (from: string, to: string) => void; onRemove: (name: string) => void }) {
  const [over, setOver] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const rename = useRef(false)
  const own = name !== null && name !== GENERAL && name !== FROM_MESSAGES
  const accepts = name !== null && name !== FROM_MESSAGES
  if (renaming) return <NameFolder initial={name!} onDone={next => { setRenaming(false); if (next) onRename(name!, next) }} />
  return (
    <div className={cn('group/folder relative shrink-0 rounded-md', active ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground', over && 'bg-brand-soft text-brand ring-2 ring-brand')}
      onDragEnter={() => accepts && setOver(true)} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) }} onDragOver={e => { if (accepts) e.preventDefault() }}
      onDrop={e => { if (!accepts) return; e.preventDefault(); e.stopPropagation(); setOver(false); const id = e.dataTransfer.getData(DRAG); if (id) void patchFile(id, { folder: name }); else if (e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files, { folder: name }) }}>
      <button type="button" onClick={onOpen} aria-current={active ? 'page' : undefined} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0">
        {icon}<span className="truncate">{label}</span><span className={cn('ml-auto pl-1 text-xs text-muted-foreground tabular-nums', own && 'md:group-hover/folder:invisible pointer-coarse:invisible', own && active && 'max-md:invisible')}>{count || ''}</span>
      </button>
      {own && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for ${label}`} className={cn('absolute top-1 right-1 opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100', active ? 'max-md:opacity-100' : 'max-md:hidden')}><Ellipsis /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={e => { if (rename.current) { e.preventDefault(); rename.current = false; setRenaming(true) } }}><DropdownMenuItem onSelect={() => { rename.current = true }}><PencilLine />Rename</DropdownMenuItem><DropdownMenuItem onSelect={() => onRemove(name)}><Trash2 />{count ? `Remove, move files to ${GENERAL}` : 'Remove'}</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

function FileMenu({ file, onOpen, onRename, className }: { file: FileView; onOpen: () => void; onRename: () => void; className?: string }) {
  const [moving, setMoving] = useState(false), mine = useMine()(file.memberId)
  // Runs once the menu is gone. Any sooner and the menu takes the focus back, which closes what was just opened.
  const after = useRef<(() => void) | null>(null)
  return (
    <span className={cn('relative', className)} onClick={e => e.stopPropagation()}>
      <MoveMenu file={file} open={moving} onOpenChange={setMoving}><span className="absolute inset-0" aria-hidden /></MoveMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`More for ${file.name}`} className="relative text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={e => { if (!after.current) return; e.preventDefault(); after.current(); after.current = null }}>
          <DropdownMenuItem onSelect={onOpen}><Eye />Open</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { after.current = onRename }}><PencilLine />Rename</DropdownMenuItem>
          {!file.messageId && <DropdownMenuItem onSelect={() => { after.current = () => setMoving(true) }}><FolderInput />Move to</DropdownMenuItem>}
          <DropdownMenuItem asChild><a href={downloadUrl(file)} download={file.name}><Download />Download</a></DropdownMenuItem>
          {mine && <><DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => removeFile(file.id, `${file.name} deleted`)}><Trash2 />Delete</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
const draggable = (f: FileView) => (f.messageId ? {} : { draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(DRAG, f.id); e.dataTransfer.effectAllowed = 'move' } })
type ItemProps = { file: FileView; onOpen: () => void }

function GridItem({ file: f, onOpen }: ItemProps) {
  const [renaming, setRenaming] = useState(false)
  return (
    <li {...draggable(f)} className="group/file relative rounded-lg border bg-card transition-colors hover:border-foreground/20">
      <button type="button" aria-label={`Open ${f.name}`} onClick={onOpen} className="block w-full rounded-t-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"><FileThumb file={f} className="aspect-[4/3] w-full rounded-b-none" /></button>
      <div className="flex items-center gap-1 py-1.5 pr-1 pl-3">
        <div className="min-w-0 flex-1 text-[13px]">
          {renaming ? <RenameInput file={f} autoFocus onDone={() => setRenaming(false)} /> : <button type="button" tabIndex={-1} onClick={onOpen} className="block max-w-full truncate font-medium outline-none hover:underline" title={f.name}>{f.name}</button>}
          <p className="truncate text-xs text-muted-foreground tabular-nums">{fileSize(f.size)} · {dayLabel(f.createdAt)}</p>
        </div>
        <FileMenu file={f} onOpen={onOpen} onRename={() => setRenaming(true)} />
      </div>
    </li>
  )
}
function ListItem({ file: f, onOpen, showFolder }: ItemProps & { showFolder: boolean }) {
  const [renaming, setRenaming] = useState(false), team = usePeople().team.length > 0
  return (
    <li {...draggable(f)} className="flex items-center gap-3 px-3 py-1.5 text-[13px] hover:bg-muted/40">
      <button type="button" tabIndex={-1} aria-hidden onClick={onOpen}><FileThumb file={f} className="size-9" /></button>
      <div className="min-w-0 flex-1">{renaming ? <RenameInput file={f} autoFocus onDone={() => setRenaming(false)} /> : <button type="button" onClick={onOpen} className="block max-w-full truncate rounded-sm text-sm font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">{f.name}</button>}</div>
      <span className="hidden w-36 truncate text-muted-foreground lg:block">{f.contactId && <ContactLink id={f.contactId} name={f.contactName} />}</span>
      {team && <span className="hidden w-28 text-muted-foreground lg:block" title="Added by">{!f.messageId && <PersonName id={f.memberId ?? FIRST_ID} />}</span>}
      {showFolder && <span className="hidden w-32 truncate text-muted-foreground sm:block">{folderOf(f)}</span>}
      <span className="w-16 text-right text-muted-foreground tabular-nums">{fileSize(f.size)}</span>
      <span className="hidden w-24 text-right text-muted-foreground tabular-nums sm:block">{dayLabel(f.createdAt)}</span>
      <FileMenu file={f} onOpen={onOpen} onRename={() => setRenaming(true)} />
    </li>
  )
}
