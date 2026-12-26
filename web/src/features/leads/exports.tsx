import { Download, Ellipsis, FileSpreadsheet, FileUp, Trash2, UserPlus, X, Zap } from 'lucide-react'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import type { LeadExport } from '@shared/leads'
import { FIRST_ID } from '@shared/team'
import { brandAt, BrandTile } from '@/components/app/brand-logo'
import { usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { downloadUrl } from '@/features/files/files'
import { useMay } from '@/features/records/assign'
import { dayLabel, shortWhen } from '@/lib/format'
import { cn } from '@/lib/utils'
import { macApp } from './app'
import { bringIn, dealtWith, people, removeExport, useAtHome, useDownloads, useExports, useSites, watchDownloads } from './data'

/** Both ways to use a file. Each opens the import that is already there, with the file in it. */
function useAdd(file: LeadExport) {
  const navigate = useNavigate(), go = (to: string) => () => { dealtWith(file.id); void navigate(to) }
  return { contacts: go(`/contacts?import=${file.id}`), automation: go(`/workflows/new?file=${file.id}`) }
}
/** "212 are already here, 8 may not be written to" */
export function warnings(f: Pick<LeadExport, 'here' | 'blocked' | 'rows'>) {
  const here = !f.here ? '' : f.here === f.rows ? (f.rows === 1 ? 'Already in the CRM' : 'All of them are already in the CRM') : `${f.here.toLocaleString()} ${f.here === 1 ? 'is' : 'are'} already here`
  return [here, f.blocked && `${here ? '' : 'Of them, '}${f.blocked.toLocaleString()} may not be emailed`].filter(Boolean).join(', ')
}

/** The newest file that nobody has decided about yet. */
export function ExportBar({ file, more, onList }: { file: LeadExport; more: number; onList: () => void }) {
  const add = useAdd(file), may = useMay(), warn = warnings(file), { data: sites } = useSites(), from = sites?.find(s => s.name === file.site)
  return (
    <section aria-label="New export" className="@container shrink-0 border-t bg-background">
      {/* Messages at the bottom right would cover the buttons. */}
      <style>{'[data-sonner-toaster][data-y-position=bottom] { bottom: 72px !important }'}</style>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        {from ? <BrandTile brand={brandAt(from.url)} name={from.name} className="max-sm:hidden" /> : <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand max-sm:hidden"><FileSpreadsheet className="size-4" /></span>}
        <div role="status" className="min-w-48 flex-1 leading-tight">
          <p className="truncate"><b className="font-medium">{people(file.rows)}</b> from {file.name}</p>
          <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{warn || 'Everyone in it is new'}{more > 0 && <>. <button type="button" onClick={onList} className="rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{more} more {more === 1 ? 'file' : 'files'}</button></>}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Not now" className="self-start text-muted-foreground @lg:hidden" onClick={() => dealtWith(file.id)}><X /></Button>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" className="text-muted-foreground @max-lg:hidden" onClick={() => dealtWith(file.id)}>Not now</Button>
          {may('import') && <Button variant="outline" size="sm" onClick={add.contacts}>Add to contacts</Button>}
          {may('bulk') && <Button size="sm" onClick={add.automation}>Add to automation</Button>}
        </div>
      </div>
    </section>
  )
}

/** Every list that came in, and what became of it. */
export function ExportList({ marked, onClose, title = true }: { marked: string | null; onClose?: () => void; title?: boolean }) {
  const { rows, error, refetch } = useExports()
  return (
    <div className="flex h-full min-h-0 flex-col">
      {title && <header className="flex h-10 shrink-0 items-center border-b pr-1.5 pl-4"><h2 className="font-medium">Exports</h2><Button variant="ghost" size="icon-xs" aria-label="Close" className="ml-auto text-muted-foreground" onClick={onClose}><X /></Button></header>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && !rows ? <div className="space-y-2 p-4 text-[13px]"><p className="text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
          : !rows ? <div className="space-y-4 p-4">{[0, 1, 2].map(i => <Skeleton key={i} className="h-12" />)}</div>
          : !rows.length ? <p className="p-4 text-[13px] text-pretty text-muted-foreground">Nothing yet. {macApp ? 'When you export a list on one of your platforms, it comes in here by itself.' : 'Lists you bring in from your platforms are kept here, with what became of them.'}</p>
          : <ul className="divide-y">{rows.map(f => <Item key={f.id} file={f} marked={f.id === marked} />)}</ul>}
      </div>
      <div className="shrink-0 space-y-3 border-t p-4"><WatchSwitch /><PickFile variant="outline" size="sm" className="w-full">Bring in a CSV file</PickFile></div>
    </div>
  )
}
function Item({ file: f, marked }: { file: LeadExport; marked: boolean }) {
  const { team, callIt } = usePeople(), who = callIt(f.memberId ?? FIRST_ID), may = useMay()
  const add = useAdd(f), row = useRef<HTMLLIElement>(null), warn = warnings(f), used = f.automations.length > 0 || f.added > 0
  useEffect(() => { if (marked) row.current?.scrollIntoView({ block: 'nearest' }) }, [marked])
  return (
    <li ref={row} aria-current={marked || undefined} className={cn('px-4 py-3', marked && 'bg-brand-soft/60')}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p title={f.name} className="truncate text-[13px] font-medium">{f.name}</p>
          <p className="truncate text-xs text-muted-foreground" title={dayLabel(f.createdAt)}>{[people(f.rows), f.site, shortWhen(f.createdAt), team.length > 0 && `added by ${who === 'You' ? 'you' : who}`].filter(Boolean).join(', ')}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`Options for ${f.name}`} className="-mr-1.5 text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {may('bulk') && <DropdownMenuItem onSelect={add.automation}><Zap />Add to automation</DropdownMenuItem>}
            {may('import') && <DropdownMenuItem onSelect={add.contacts}><UserPlus />Add to contacts</DropdownMenuItem>}
            <DropdownMenuItem asChild><a href={downloadUrl(f)} download={f.name}><Download />Download</a></DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => removeExport(f)}><Trash2 />Delete the file</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="mt-1.5 space-y-0.5 text-[13px]">
        {f.automations.map(w => <p key={w.id} className="truncate"><span className="tabular-nums">{w.count.toLocaleString()}</span> in <Link to={`/workflows/${w.id}?tab=people`} className="text-brand underline-offset-4 hover:underline">{w.name}</Link></p>)}
        {!f.automations.length && f.added > 0 && <p>{f.added.toLocaleString()} added to your contacts</p>}
        {!used && <><p className="text-muted-foreground">{f.here === f.rows ? warn : ['Not used yet', warn && warn.charAt(0).toLowerCase() + warn.slice(1)].filter(Boolean).join(', ')}</p>
          <div className="flex gap-1.5 pt-1.5">
            {may('bulk') && <Button variant="outline" size="xs" onClick={add.automation}>Add to automation</Button>}
            {may('import') && <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={add.contacts}>Add to contacts</Button>}
          </div></>}
      </div>
    </li>
  )
}

// ---- Bringing files in without the Mac app ----

const PRIVACY = 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'
export function WatchSwitch() {
  const { data } = useDownloads(), id = useId(), here = useAtHome()
  if (!here) return <p className="text-[13px] text-pretty text-muted-foreground">Your Downloads folder is only watched while the CRM runs on your own computer. Choose the file here instead.</p>
  const why: ReactNode = data?.problem === 'asking' ? 'Your Mac is asking whether that is all right. Choose Allow.'
    : data?.problem === 'blocked' ? <>Your Mac does not allow it. Open <a href={PRIVACY} className="text-foreground underline underline-offset-2">Files and Folders</a> in System Settings, find the app you started the CRM with ({macApp ? 'Homou' : 'usually Terminal'}), and turn on Downloads.</>
    : data?.problem === 'missing' ? `${data.folder} is not there.` : null
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="text-[13px] font-medium">Watch my Downloads folder</label>
        <p id={`${id}-hint`} role={why ? 'status' : undefined} className={cn('text-xs text-pretty text-muted-foreground', data?.problem && data.problem !== 'asking' && 'text-warning')}>{why ?? (data?.on ? 'On. New CSV files with people in them come in by themselves.' : 'New CSV files with people in them come in by themselves. Nothing else in it is opened. Your Mac asks once if that is all right.')}</p>
      </div>
      <Switch id={id} aria-describedby={`${id}-hint`} disabled={!data} checked={!!data?.on} onCheckedChange={on => void watchDownloads(on)} className="mt-0.5" />
    </div>
  )
}
export function PickFile({ children, ...props }: React.ComponentProps<typeof Button>) {
  const input = useRef<HTMLInputElement>(null)
  return <><input ref={input} type="file" multiple hidden accept=".csv,.tsv,.txt,text/csv" aria-label="Choose CSV files" onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; void bringIn(files) }} /><Button {...props} onClick={() => input.current?.click()}><FileUp />{children}</Button></>
}
