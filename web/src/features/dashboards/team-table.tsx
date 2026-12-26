import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { formatValue, type Query, type WidgetData, type WorkItem } from '@shared/metrics'
import { PersonAvatar, PersonName } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, qs } from '@/lib/api'
import { shortWhen } from '@/lib/format'
import { useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { linkOf } from './charts'

const FIRST = 10
/** What stands behind each number of the source "team", for the list of it. */
const WHAT: Record<string, string> = { calls: 'call', texts: 'sms', emails: 'email', answers: 'answer', reply_time: 'answer', tasks: 'task', meetings: 'meeting', won: 'won', won_value: 'won' }
type Shown = { member: string; name: string; what: string; label: string }

/** Teammates side by side. Whoever has the most stands first, and a click on a heading sorts by that one. On a phone there is one number, chosen above. */
export function TeamTable({ data, query, currency, className }: { data: WidgetData; query?: Query; currency: string; className?: string }) {
  const [sort, setSort] = useState<{ by: number; up: boolean }>(), [all, setAll] = useState(false), [one, setOne] = useState(0), [shown, setShown] = useState<Shown | null>(null)
  const { columns } = data, people = data.rows.filter(r => !r.other), by = Math.min(sort?.by ?? 0, columns.length - 1)
  // Nothing at all always stands last, whichever way it is sorted.
  const sorted = sort ? people.toSorted((a, b) => Number(a.values[by] == null) - Number(b.values[by] == null) || (sort.up ? 1 : -1) * ((a.values[by] ?? 0) - (b.values[by] ?? 0))) : people, rows = all ? sorted : sorted.slice(0, FIRST)
  const range = query?.range ?? (data.period ? `${data.period.from}..${data.period.to}` : 'all'), cell = 'px-2 py-1.5 text-[13px] last:pr-0', wide = (i: number) => (i === one ? '' : 'hidden @lg:table-cell')
  return (
    <div data-numbers className={cn('@container min-h-0 overflow-auto [&>[data-slot=table-container]]:overflow-visible', className)}>
      {columns.length > 1 && (
        <Select value={String(one)} onValueChange={v => { setOne(Number(v)); setSort({ by: Number(v), up: false }) }}>
          <SelectTrigger size="sm" aria-label="Which number" className="mb-1 w-full @lg:hidden"><SelectValue /></SelectTrigger>
          <SelectContent>{columns.map((c, i) => <SelectItem key={c.key} value={String(i)}>{c.label}</SelectItem>)}</SelectContent>
        </Select>
      )}
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)] [&_tr]:border-0">
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-auto px-2 py-1.5 pl-0 align-bottom text-xs">{data.group}</TableHead>
            {columns.map((c, i) => (
              <TableHead key={c.key} aria-sort={sort?.by === i ? (sort.up ? 'ascending' : 'descending') : undefined} className={cn('h-auto px-2 py-1.5 text-right align-bottom text-xs whitespace-normal last:pr-0', wide(i))}>
                <button type="button" onClick={() => setSort({ by: i, up: sort?.by === i ? !sort.up : false })} className="inline-flex items-center gap-0.5 rounded-sm text-right align-bottom outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{sort?.by === i && (sort.up ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}{c.label}</button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(r => (
            <TableRow key={r.key} className="hover:bg-muted">
              <TableCell className={cn(cell, 'max-w-56 pl-0')}>{r.key ? <PersonName id={r.key} /> : <span className="flex items-center gap-2 text-muted-foreground"><PersonAvatar id={null} />{r.label}</span>}</TableCell>
              {r.values.map((v, i) => {
                const c = columns[i], text = formatValue(v, c.format, currency), what = query?.source === 'team' && r.key && v ? WHAT[query.measures[i]?.metric ?? ''] : undefined, to = v ? linkOf(r, i) : undefined, look = 'rounded underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'
                return <TableCell key={c.key} className={cn(cell, 'text-right whitespace-nowrap tabular-nums', !v && 'text-muted-foreground', wide(i))}>{what ? <button type="button" className={look} onClick={() => setShown({ member: r.key!, name: r.label, what, label: c.label })}>{text}</button> : to ? <Link to={to} className={look}>{text}</Link> : text}</TableCell>
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!all && people.length > FIRST && <Button variant="ghost" size="sm" className="mt-1 w-full font-normal text-muted-foreground" onClick={() => setAll(true)}>Show all {people.length}</Button>}
      <Dialog open={!!shown} onOpenChange={o => { if (!o) setShown(null) }}>{shown && <Work {...shown} range={range} />}</Dialog>
    </div>
  )
}

/** What is behind one number, the newest first. */
function Work({ member, name, what, label, range }: Shown & { range: string }) {
  const me = useMe(), { data, error } = useQuery({ queryKey: ['reports', 'work', member, what, range], queryFn: () => api.get<WorkItem[]>(`/dashboards/work${qs({ member, what, range })}`) })
  return (
    <DialogContent className="flex max-h-[80dvh] flex-col sm:max-w-md">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><PersonAvatar id={member} />{name}: {label.replace(/^./, c => c.toLowerCase())}</DialogTitle><DialogDescription className="sr-only">What this number counts, the newest first</DialogDescription></DialogHeader>
      {error ? <p className="text-muted-foreground">{error.message}</p> : !data ? <div className="space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-9" />)}</div> : (
        <ul className="-mx-2 min-h-0 overflow-y-auto">
          {data.map((w, i) => {
            const row = <><span className="min-w-0 flex-1"><span className="block truncate">{w.title ?? (me?.sees === 'all' ? 'Somebody who was deleted' : 'A contact you do not see')}</span>{w.about && <span className="block truncate text-[13px] text-muted-foreground">{w.about}</span>}</span><span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{shortWhen(w.at)}</span></>
            return <li key={i}>{w.link ? <Link to={w.link} className="flex items-center gap-3 rounded-md px-2 py-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">{row}</Link> : <span className="flex items-center gap-3 px-2 py-2 text-muted-foreground">{row}</span>}</li>
          })}
          {data.length === 200 && <li className="px-2 py-2 text-[13px] text-muted-foreground">These are the newest 200.</li>}
        </ul>
      )}
    </DialogContent>
  )
}
