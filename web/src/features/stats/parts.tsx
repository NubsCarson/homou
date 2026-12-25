import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import type { WorkflowSummary } from '@shared/views'
import { DateTimePicker } from '@/components/app/date-time'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Delta, Explain, type Change } from '@/features/reports/parts'
import { PRESETS, rangeText, useReportRange } from '@/features/reports/range'
import { percent } from '@/features/workflows/email-text'
import { useSearchParams } from '@/hooks/use-search-params'
import { cn } from '@/lib/utils'

// ---- Dates ----

/** The dates come from the address. Without any, one automation shows all of its time and everything together the last 30 days. */
export function useSpan(all: boolean) {
  const [params, setParams] = useSearchParams(), range = useReportRange()
  const everything = all && !params.get('range') && !params.get('from')
  return {
    ...range, everything, value: everything ? 'all' : range.value,
    choose: (v: string) => (v === 'all' ? setParams(p => { for (const k of ['range', 'from', 'to']) p.delete(k); return p }, { replace: true }) : all && v === '30d' ? setParams(p => { p.set('range', v); p.delete('from'); p.delete('to'); return p }, { replace: true }) : range.choose(v)),
  }
}
export type SpanChoice = ReturnType<typeof useSpan>
export function DateBar({ span, all, note, children }: { span: SpanChoice; all: boolean; note?: string; children?: ReactNode }) {
  const pickDay = (day: string, label: string, onChange: (d: string) => void) => { const [y, m, d] = day.split('-').map(Number); return <div role="group" aria-label={label}><DateTimePicker withTime={false} clearable={false} value={new Date(y, m - 1, d).getTime()} onChange={ms => ms && onChange(new Date(ms).toLocaleDateString('en-CA'))} className="w-36 [&_button]:h-8" /></div> }
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-2">
      {children}
      <Select value={span.value} onValueChange={span.choose}>
        <SelectTrigger size="sm" aria-label="Dates" className="w-40"><SelectValue /></SelectTrigger>
        <SelectContent>{all && <SelectItem value="all">All time</SelectItem>}{PRESETS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}<SelectItem value="custom">Pick dates</SelectItem></SelectContent>
      </Select>
      {span.value === 'custom' && pickDay(span.from, 'First day', d => span.setCustom(d, span.to))}
      {span.value === 'custom' && pickDay(span.to, 'Last day', d => span.setCustom(span.from, d))}
      {!span.everything && <span className="text-[13px] text-muted-foreground">{rangeText(span)}</span>}
      {note && <span className="text-[13px] text-muted-foreground sm:ml-auto">{note}</span>}
    </div>
  )
}

// ---- Numbers ----

export function Tile({ label, value, note, explain, change = null, className }: { label: string; value: ReactNode; note: ReactNode; explain: string; change?: Change; className?: string }) {
  return (
    <div className={cn('min-w-0 bg-background px-4 py-3 @xl:px-2.5 @3xl:px-4', className)}>
      <p className="flex items-center gap-1 @3xl:gap-1.5 text-[13px] text-muted-foreground"><span className="truncate">{label}</span><Explain about={label}>{explain}</Explain></p>
      <p className="mt-0.5 flex min-h-7 flex-wrap items-baseline gap-x-2"><span className="truncate text-xl font-semibold">{value}</span><Delta change={change} /></p>
      <div className="text-[13px] text-pretty text-muted-foreground">{note}</div>
    </div>
  )
}
/** How much more or less than before, in percent. Too little to compare says nothing. */
export function countChange(now: number, before: number, lessIsBetter = false): Change {
  const gap = now - before
  return !gap || !before ? null : { text: now >= before * 4 ? `${Math.round(now / before)}x` : percent(Math.abs(gap), before)!, up: gap > 0, better: gap > 0 !== lessIsBetter }
}
export const people = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'person' : 'people'}`

/** A share with the count behind it. In a short time more can answer than were written to, and then a share would make no sense. */
export function Both({ n, of }: { n: number; of: number }) {
  const p = n > of ? null : percent(n, of)
  return p ? <><span className={cn(!n && 'text-muted-foreground')}>{p}</span><span className="ml-1.5 inline-block min-w-6 text-xs text-muted-foreground">{n.toLocaleString()}</span></> : n ? <Count n={n} /> : <span className="text-muted-foreground">–</span>
}
export const Count = ({ n, className }: { n: number; className?: string }) => <span className={cn(!n && 'text-muted-foreground', n > 0 && className)}>{n.toLocaleString()}</span>

// ---- Tables, one line per step ----

/** The name of a number that says what it counts when you point at it, tab to it or tap it. */
export function Hint({ label, explain }: { label: string; explain?: string }) {
  const [open, setOpen] = useState(false)
  if (!explain) return <>{label}</>
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild><button type="button" onClick={e => { e.preventDefault(); setOpen(true) }} className="cursor-help rounded underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{label}</button></TooltipTrigger>
      <TooltipContent className="max-w-64 text-pretty">{explain}</TooltipContent>
    </Tooltip>
  )
}
export type StepColumn<R> = { label: string; explain?: string; cell: (row: R) => ReactNode }
/** `sub`: lines below it, such as the wordings of an email or the paths of a split. */
export type StepRow<R> = { key: string; row: R; name: ReactNode; sub?: { key: string; row: R; name: ReactNode; quiet?: boolean }[] }
const HEAD = 'px-2 py-2 text-right text-xs font-medium whitespace-nowrap text-muted-foreground last:pr-4', CELL = 'px-2 text-right whitespace-nowrap tabular-nums last:pr-4', NAME = 'sticky left-0 z-[1] max-w-0 min-w-28 bg-background pl-4 group-hover/row:bg-[color-mix(in_oklab,var(--muted)_40%,var(--background))] sm:min-w-52'
export function StepTable<R>({ title, explain, first, columns, rows, note, wide = true }: { title: string; explain: string; first: string; columns: StepColumn<R>[]; rows: StepRow<R>[]; note?: ReactNode; /** Has more numbers than fit a phone. */ wide?: boolean }) {
  const cells = (row: R, py: string) => columns.map(c => <td key={c.label} className={cn(CELL, py)}>{c.cell(row)}</td>)
  return (
    <section aria-label={title} className="min-w-0 rounded-lg border">
      <h3 className="flex items-center gap-1.5 px-4 pt-3 font-medium">{title}<Explain about={title}>{explain}</Explain></h3>
      <div className="overflow-x-auto rounded-b-lg">
        <table className={cn('w-full text-[13px]', wide && 'min-w-[40rem]')}>
          <thead><tr className="border-b"><th className="sticky left-0 z-[1] bg-background py-2 pl-4 text-left text-xs font-medium text-muted-foreground">{first}</th>{columns.map(c => <th key={c.label} className={HEAD}><Hint label={c.label} explain={c.explain} /></th>)}</tr></thead>
          {rows.map(r => (
            <tbody key={r.key} className="border-b last:border-b-0">
              <tr className="group/row hover:bg-muted/40"><td className={cn(NAME, 'py-2')}>{r.name}</td>{cells(r.row, 'py-2')}</tr>
              {r.sub?.map(s => <tr key={s.key} className={cn('group/row hover:bg-muted/40', s.quiet && 'text-muted-foreground')}><td className={cn(NAME, 'py-1.5 pl-8')}>{s.name}</td>{cells(s.row, 'py-1.5')}</tr>)}
            </tbody>
          ))}
        </table>
      </div>
      {note && <p className="border-t px-4 py-2.5 text-[13px] text-pretty text-muted-foreground">{note}</p>}
    </section>
  )
}
/** The name of a step, which opens it, and quietly behind it what it says or does. A deleted one has nowhere to go. */
export function StepName({ workflow, stepId, name, detail, removed, wordingId }: { workflow: WorkflowSummary; stepId: string; name: string; detail?: string; removed?: boolean; wordingId?: string }) {
  const navigate = useNavigate()
  return (
    <button type="button" disabled={removed} title={detail ? `${name}: ${detail}` : name} onClick={() => void navigate(`/workflows/${workflow.id}?step=${encodeURIComponent(stepId)}${wordingId ? `&w=${encodeURIComponent(wordingId)}` : ''}`)} className="flex max-w-full items-baseline rounded text-left outline-none enabled:hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 truncate"><span className="font-medium">{name}</span>{detail && <span className="ml-2 text-muted-foreground">{detail}</span>}</span>
      {removed && stepId && <span className="ml-2 shrink-0 text-xs text-muted-foreground">Deleted</span>}
    </button>
  )
}
export const SectionTitle = ({ title, children }: { title: string; children?: ReactNode }) => <div className="pt-4"><h2 className="text-base font-semibold">{title}</h2>{children && <p className="text-[13px] text-muted-foreground">{children}</p>}</div>
