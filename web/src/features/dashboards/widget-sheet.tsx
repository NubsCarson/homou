import { AlignLeft, ChartArea, ChartColumn, ChartLine, ChartPie, ChevronDown, Filter, Hash, Plus, Table2, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import { BUCKET_LABELS, OP_LABELS, WIDGET_LABELS, type Bucket, type Measure, type Op, type Query, type SourceInfo, type Widget, type WidgetData, type WidgetType } from '@shared/metrics'
import { FieldSelect, FilterBuilder } from '@/components/app/filter-builder'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RangePicker } from '@/features/reports/range-picker'
import type { ReportRange } from '@/features/reports/range'
import { cn } from '@/lib/utils'
import { newId, useCatalog, usePreview } from './data'
import { autoTitle, shape } from './shape'
import { WidgetBody } from './widget-body'

const TYPES: [WidgetType, LucideIcon][] = [['number', Hash], ['line', ChartLine], ['area', ChartArea], ['bar', ChartColumn], ['pie', ChartPie], ['funnel', Filter], ['table', Table2], ['text', AlignLeft]]
const SIZE: Record<WidgetType, [w: number, h: number]> = { number: [3, 2], line: [6, 5], area: [6, 5], bar: [6, 5], pie: [4, 5], funnel: [6, 5], table: [6, 5], text: [12, 2] }
export const blankWidget = (): Widget => ({ id: newId(), title: '', type: 'bar', w: 6, h: 5, query: { source: 'contacts', measures: [{ metric: 'contacts' }], groupBy: { field: 'date' } } })
const CUSTOM = '~custom'

type Props = { widget: Widget | null; isNew: boolean; range: ReportRange; currency: string; onClose: () => void; /** Called for every change that works. `data` is what it shows now. */ onSave: (w: Widget, data?: WidgetData) => void }
/** Everything about one widget, with what it will look like on top. Changes to one that is on the page save by themselves. */
export function WidgetSheet({ widget, ...props }: Props) {
  // Keeps the content in place while the sheet slides out.
  const [last, setLast] = useState(widget)
  useEffect(() => { if (widget) setLast(widget) }, [widget])
  const shown = widget ?? last
  return (
    <Sheet open={!!widget} onOpenChange={o => { if (!o) props.onClose() }}>
      <SheetContent className="w-full gap-0 outline-none duration-200! sm:max-w-md" onOpenAutoFocus={e => e.preventDefault()}>
        <SheetTitle className="flex h-14 shrink-0 items-center border-b px-5 text-[15px]">{props.isNew ? 'Add to the page' : 'Edit'}</SheetTitle>
        <SheetDescription className="sr-only">What this part of the page shows and how</SheetDescription>
        {shown && <Editor key={shown.id} widget={shown} {...props} />}
      </SheetContent>
    </Sheet>
  )
}

function Editor({ widget, isNew, range, currency, onSave, onClose }: Omit<Props, 'widget'> & { widget: Widget }) {
  const { data: catalog } = useCatalog()
  const [w, setW] = useState(widget), [picked, setPicked] = useState<Query>(widget.query ?? blankWidget().query!), [named, setNamed] = useState(!!widget.title)
  const source = catalog?.find(s => s.key === picked.source), text = w.type === 'text', query = source && !text ? shape(picked, w.type, source) : undefined
  const { data, isPlaceholderData } = usePreview({ query, type: w.type }, range.range), good = !!data && !isPlaceholderData && !data.error
  const title = named || !query || !source ? w.title : autoTitle(query, source), next: Widget = { id: w.id, title, type: w.type, w: w.w, h: w.h, ...(text ? { text: w.text } : { query, ...(w.sideways === undefined ? {} : { sideways: w.sideways }), ...(w.stacked === undefined ? {} : { stacked: w.stacked }) }) }
  const key = JSON.stringify(next), saved = useRef(key), save = useRef(onSave), latest = useRef({ next, data })
  save.current = onSave
  latest.current = { next, data }
  useEffect(() => {
    if (isNew || key === saved.current || !(text ? next.text?.trim() || next.title : good)) return
    // Typing a title or a number settles for a moment before it is saved.
    const t = setTimeout(() => { saved.current = key; save.current(latest.current.next, text ? undefined : latest.current.data) }, 300)
    return () => clearTimeout(t)
  }, [isNew, key, good, text, next.text, next.title])

  const set = (patch: Partial<Widget>) => setW(old => ({ ...old, ...patch })), ask = (patch: Partial<Query>) => setPicked(old => ({ ...old, ...patch }))
  const setType = (type: WidgetType) => { const [cw, ch] = SIZE[type], [ow, oh] = SIZE[w.type]; set({ type, ...(w.w === ow && w.h === oh ? { w: cw, h: ch } : type === 'number' ? { w: Math.min(w.w, 4), h: 2 } : w.type === 'number' ? { w: cw, h: ch } : {}) }) }
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!text && (
          <div className="border-b bg-muted/30 px-5 py-4">
            <div className={cn('flex flex-col rounded-lg border bg-card px-4 pt-2 pb-3', w.type === 'number' ? 'h-28' : 'h-64')}>
              <p className="truncate pb-1 text-sm font-medium">{title || 'Preview'}</p>
              <div className={cn('min-h-0 flex-1 transition-opacity', isPlaceholderData && 'opacity-60')}><WidgetBody widget={next} data={data} currency={currency} /></div>
            </div>
          </div>
        )}
        <div className="space-y-5 px-5 py-4">
          <Row label="Show as">
            <ToggleGroup type="single" value={w.type} onValueChange={v => v && setType(v as WidgetType)} className="grid w-full grid-cols-4 gap-1.5" spacing={1}>
              {TYPES.map(([t, Icon]) => <ToggleGroupItem key={t} value={t} className="h-14 flex-col gap-1 rounded-md border text-xs font-normal text-muted-foreground data-[state=on]:border-foreground/40 data-[state=on]:bg-accent data-[state=on]:text-foreground"><Icon className="size-4" />{WIDGET_LABELS[t]}</ToggleGroupItem>)}
            </ToggleGroup>
          </Row>
          <Row label={text ? 'Heading' : 'Title'} htmlFor="widget-title"><Input id="widget-title" value={title} placeholder={text ? 'Optional' : 'Say what it shows'} onChange={e => { setNamed(!!e.target.value); set({ title: e.target.value }) }} /></Row>
          {text ? <Row label="Text" htmlFor="widget-text"><TextareaAutosize id="widget-text" minRows={5} maxRows={20} value={w.text ?? ''} onChange={e => set({ text: e.target.value })} placeholder="A note for yourself, or what to look for on this page. **Bold** and lists work." className="w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" /></Row>
            : source && catalog && query && <Question {...{ catalog, source, picked, query, ask, w, set, range, type: w.type }} />}
        </div>
      </div>
      {isNew && <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-3"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={text ? !w.text?.trim() && !w.title.trim() : !good} onClick={() => onSave({ ...next, title: title.trim() }, text ? undefined : data)}>Add to page</Button></div>}
    </>
  )
}
const Row = ({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) => <div className="space-y-1.5"><Label htmlFor={htmlFor} className="text-[13px]">{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>

type QuestionProps = { catalog: SourceInfo[]; source: SourceInfo; picked: Query; query: Query; ask: (q: Partial<Query>) => void; w: Widget; set: (w: Partial<Widget>) => void; range: ReportRange; type: WidgetType }
function Question({ catalog, source: s, picked, query, ask, w, set, range, type }: QuestionProps) {
  const [more, setMore] = useState(!!(picked.range || picked.compare || picked.limit || picked.sort))
  const { measures } = query, several = type !== 'number' && type !== 'pie' && !(type === 'funnel' && query.groupBy) && !query.splitBy
  const setAt = (i: number, m: Measure | null) => ask({ measures: m ? measures.map((x, n) => (n === i ? m : x)) : measures.filter((_, n) => n !== i) })
  const unused = s.metrics.find(m => !measures.some(x => x.metric === m.key))
  const groupable = s.fields.filter(f => f.group), names = groupable.filter(f => f.kind !== 'date'), date = { path: 'date', label: 'Date', kind: 'date' as const, group: true, number: false }
  const grouped = query.groupBy && (query.groupBy.field === 'date' ? date : s.fields.find(f => f.path === query.groupBy!.field)), overTime = grouped?.kind === 'date', line = type === 'line' || type === 'area'
  return (
    <>
      <Row label="About" hint={s.description}>
        <Select value={s.key} onValueChange={source => { const to = catalog.find(x => x.key === source)!; ask({ source, measures: [{ metric: to.metrics[0].key }], filters: undefined, splitBy: undefined, dateField: undefined, ...(picked.groupBy?.field === 'date' ? {} : { groupBy: undefined }) }) }}>
          <SelectTrigger className="w-full" aria-label="About"><SelectValue /></SelectTrigger>
          <SelectContent>{catalog.map(x => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}</SelectContent>
        </Select>
      </Row>
      <Row label={several && measures.length > 1 ? 'Numbers' : 'Number'}>
        <div className="space-y-2">
          {measures.map((m, i) => <MeasureRow key={i} m={m} source={s} onChange={x => setAt(i, x)} onRemove={measures.length > 1 ? () => setAt(i, null) : undefined} />)}
          {several && unused && measures.length < 8 && <Button variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground" onClick={() => ask({ measures: [...measures, { metric: unused.key }] })}><Plus />Add a number</Button>}
        </div>
      </Row>
      {type !== 'number' && !(type === 'funnel' && measures.length > 1) && (
        <Row label={{ table: 'One row per', pie: 'Split up by', bar: 'One bar per', funnel: 'One step per' }[type as string] ?? 'Along'}>
          <div className="flex gap-2">
            <FieldPick label={grouped?.label ?? 'Nothing'} fields={line ? [date, ...groupable.filter(f => f.kind === 'date')] : type === 'pie' || type === 'funnel' ? names : [date, ...groupable]} onPick={field => ask({ groupBy: { field } })} onClear={measures.length > 1 && !line && query.groupBy ? () => ask({ groupBy: undefined }) : undefined} />
            {overTime && (
              <Select value={query.groupBy!.by ?? 'auto'} onValueChange={by => ask({ groupBy: { field: query.groupBy!.field, ...(by === 'auto' ? {} : { by: by as Bucket }) } })}>
                <SelectTrigger className="w-40 shrink-0" aria-label="Per"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="auto">Fits the dates</SelectItem><SelectSeparator />{Object.entries(BUCKET_LABELS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
        </Row>
      )}
      {['line', 'area', 'bar', 'table'].includes(type) && measures.length === 1 && query.groupBy && <Row label="Split into"><FieldPick label={s.fields.find(f => f.path === query.splitBy)?.label ?? 'Nothing'} fields={names.filter(f => f.path !== query.groupBy!.field)} onPick={splitBy => ask({ splitBy })} onClear={query.splitBy ? () => ask({ splitBy: undefined }) : undefined} /></Row>}
      <Row label="Only count"><FilterBuilder value={picked.filters} onChange={filters => ask({ filters: filters.conditions.length ? filters : undefined })} fields={s.fields} addLabel="Add filter" /></Row>
      <Collapsible open={more} onOpenChange={setMore}>
        <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground">More options<ChevronDown className={cn('transition-transform', more && 'rotate-180')} /></Button></CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-3">
          <Line label="Dates"><RangePicker range={{ ...range, range: picked.range ?? range.range }} inherit={{ label: 'Same as the page', on: !picked.range, choose: () => ask({ range: undefined }) }} onPick={r => ask({ range: r })} /></Line>
          {/* A chart with several numbers has no room for a second one of each. */}
          {type !== 'pie' && type !== 'funnel' && !query.splitBy && (type === 'table' || type === 'number' || measures.length === 1) && <Line label="Compare with the period before" htmlFor="w-compare"><Switch id="w-compare" checked={type === 'number' ? picked.compare !== false : !!picked.compare} onCheckedChange={on => ask({ compare: type === 'number' ? (on ? undefined : false) : on || undefined })} /></Line>}
          {grouped && !overTime && (
            <>
              <Line label="Order">
                <Select value={query.sort === 'label' ? 'label' : query.sort === 'value' ? (query.dir === 'asc' ? 'low' : 'high') : 'auto'} onValueChange={v => ask({ sort: v === 'auto' ? undefined : v === 'label' ? 'label' : 'value', dir: v === 'low' ? 'asc' : undefined })}>
                  <SelectTrigger size="sm" className="w-40" aria-label="Order"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="auto">What fits best</SelectItem><SelectItem value="high">Highest first</SelectItem><SelectItem value="low">Lowest first</SelectItem><SelectItem value="label">By name</SelectItem></SelectContent>
                </Select>
              </Line>
              <Line label="Show at most" htmlFor="w-limit"><Input id="w-limit" type="number" min={1} max={200} placeholder={type === 'pie' ? '5' : type === 'table' ? '25' : '10'} className="h-8 w-20" value={picked.limit ?? ''} onChange={e => { const n = Math.round(Number(e.target.value)); ask({ limit: n > 0 ? Math.min(200, n) : undefined }) }} /></Line>
            </>
          )}
          {type === 'bar' && <Line label="Lying down" htmlFor="w-side"><Switch id="w-side" checked={w.sideways ?? !overTime} onCheckedChange={sideways => set({ sideways })} /></Line>}
          {(type === 'bar' || type === 'area') && (query.splitBy || measures.length > 1) && <Line label="On top of each other" htmlFor="w-stack"><Switch id="w-stack" checked={w.stacked ?? !!query.splitBy} onCheckedChange={stacked => set({ stacked })} /></Line>}
          <Line label="Width">
            <ToggleGroup type="single" variant="outline" size="sm" value={String(w.w)} onValueChange={v => v && set({ w: Number(v) })}>{([[3, '¼', 'A quarter'], [4, '⅓', 'A third'], [6, '½', 'Half'], [8, '⅔', 'Two thirds'], [12, 'Full', 'Full']] as const).map(([n, label, name]) => <ToggleGroupItem key={n} value={String(n)} aria-label={name} title={name} className="min-w-9 px-2">{label}</ToggleGroupItem>)}</ToggleGroup>
          </Line>
        </CollapsibleContent>
      </Collapsible>
    </>
  )
}
const Line = ({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) => <div className="flex min-h-8 items-center justify-between gap-3"><Label htmlFor={htmlFor} className="text-[13px] font-normal">{label}</Label>{children}</div>
function FieldPick({ label, fields, onPick, onClear }: { label: string; fields: SourceInfo['fields']; onPick: (path: string) => void; onClear?: () => void }) {
  return (
    <div className="relative min-w-0 flex-1">
      <FieldSelect fields={fields} onSelect={f => onPick(f.path)}><Button variant="outline" className={cn('w-full justify-between font-normal', onClear && 'pr-9')}><span className="truncate">{label}</span>{!onClear && <ChevronDown className="opacity-50" />}</Button></FieldSelect>
      {onClear && <Button variant="ghost" size="icon-xs" aria-label="Leave this out" className="absolute inset-y-0 right-1.5 my-auto text-muted-foreground" onClick={onClear}><X /></Button>}
    </div>
  )
}

/** One number: a ready-made one, or put together from what to do and with which field. */
function MeasureRow({ m, source: s, onChange, onRemove }: { m: Measure; source: SourceInfo; onChange: (m: Measure) => void; onRemove?: () => void }) {
  const op = m.op ?? 'count', numbers = s.fields.filter(f => f.number), fields = op === 'unique' ? s.fields.filter(f => f.group && f.kind !== 'multiselect') : numbers
  const setOp = (to: Op) => onChange({ ...m, op: to, field: to === 'count' || to === 'rate' ? undefined : to === 'unique' ? s.fields.find(f => f.path === 'contact.name')?.path : numbers.some(f => f.path === m.field) ? m.field : numbers[0]?.path })
  return (
    <div className={cn(!m.metric && 'space-y-2 rounded-lg border bg-muted/30 p-2')}>
      <div className="flex gap-1.5">
        <Select value={m.metric ?? CUSTOM} onValueChange={v => onChange(v === CUSTOM ? { op: 'count' } : { metric: v })}>
          <SelectTrigger className="min-w-0 flex-1 bg-background" aria-label="Number"><SelectValue /></SelectTrigger>
          <SelectContent>{s.metrics.map(x => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}<SelectSeparator /><SelectItem value={CUSTOM}>Something else</SelectItem></SelectContent>
        </Select>
        {onRemove && <Button variant="ghost" size="icon" aria-label="Remove this number" className="shrink-0 text-muted-foreground" onClick={onRemove}><X /></Button>}
      </div>
      {!m.metric && (
        <>
          <div className="flex gap-1.5">
            <Select value={op} onValueChange={v => setOp(v as Op)}>
              <SelectTrigger size="sm" className="min-w-0 flex-1 bg-background" aria-label="What to do"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(OP_LABELS) as Op[]).filter(o => numbers.length || !['sum', 'avg', 'median', 'min', 'max'].includes(o)).map(o => <SelectItem key={o} value={o}>{OP_LABELS[o]}</SelectItem>)}</SelectContent>
            </Select>
            {op !== 'count' && op !== 'rate' && <div className="min-w-0 flex-1"><FieldSelect fields={fields} onSelect={f => onChange({ ...m, field: f.path })}><Button variant="outline" size="sm" className="w-full justify-between font-normal"><span className="truncate">{fields.find(f => f.path === m.field)?.label ?? 'Choose'}</span><ChevronDown className="opacity-50" /></Button></FieldSelect></div>}
          </div>
          <FilterBuilder value={m.where} onChange={where => onChange({ ...m, where: where.conditions.length ? where : undefined })} fields={s.fields} addLabel={op === 'rate' ? 'Are what' : 'Only count where'} />
          <Input aria-label="What to call it" placeholder="What to call it" className="h-8 bg-background" value={m.label ?? ''} onChange={e => onChange({ ...m, label: e.target.value || undefined })} />
        </>
      )}
    </div>
  )
}
