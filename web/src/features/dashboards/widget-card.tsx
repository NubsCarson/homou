import { useDraggable } from '@dnd-kit/core'
import { useSortable } from '@dnd-kit/sortable'
import { ChartNoAxesColumn, Copy, Download, Ellipsis, GripVertical, Pencil, Sparkles, Table2, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { rangeLabel, type Widget, type WidgetData } from '@shared/metrics'
import { useShell } from '@/components/app/shell'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Explain } from '@/features/reports/parts'
import { useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { WidgetBody } from './widget-body'

/** Out of the way until the pointer or the keyboard gets here. Where there is no pointer to hover with, they are always there. */
const ON_HOVER = 'opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 has-data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100 print:hidden'

/** Dragging needs a mouse or keys. On a touch screen the menu is enough, and a finger should scroll. */
const NO_TOUCH = '[@media(hover:none)]:hidden'

/** A title that turns into a box when you click it. Enter or leaving it saves, Esc does not. */
export function EditableText({ value, onSave, label, placeholder, className, inputClassName }: { value: string; onSave: (text: string) => void; label: string; placeholder?: string; className?: string; inputClassName?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft === null) return <button type="button" title={value ? `${value}. Click to rename` : undefined} aria-label={`${label}: ${value || 'none'}. Click to change`} onClick={() => setDraft(value)} className={cn('min-w-0 cursor-text truncate rounded-sm text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring', !value && 'text-muted-foreground', className)}>{value || placeholder}</button>
  const done = (save: boolean) => { const text = draft.trim(); setDraft(null); if (save && text !== value) onSave(text) }
  return <input autoFocus aria-label={label} placeholder={placeholder} value={draft} maxLength={200} onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} onBlur={() => done(true)} onPointerDown={e => e.stopPropagation()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') done(false) }} className={cn('min-w-0 flex-1 rounded-sm bg-background outline-2 outline-offset-1 outline-ring', className, inputClassName)} />
}

type Actions = { onRename: (title: string) => void; onEdit: () => void; onDuplicate: () => void; onDelete: () => void; onSave: () => void }
export function WidgetCard({ widget: w, data, currency, columns, style, actions, resizing, locked }: { widget: Widget; /** It can be looked at and not changed. */ locked?: boolean; data: WidgetData | undefined; currency: string; /** How many the page has now. On a small screen every widget is as wide as it can be. */ columns: number; style: React.CSSProperties; actions: Actions; resizing: boolean }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } = useSortable({ id: w.id, disabled: locked })
  const exports = useMe()?.rights.export, { openAssistant } = useShell(), [asTable, setAsTable] = useState(false), plain = w.type === 'text', chart = !plain && w.type !== 'number' && w.type !== 'table'
  const menu = locked && plain ? null : (
    <div className={cn('ml-auto flex shrink-0 items-center', ON_HOVER)}>
      {!locked && <Button variant="ghost" size="icon-xs" aria-label={`Edit ${w.title || 'this widget'}`} title="Edit" className={cn('text-muted-foreground', NO_TOUCH)} onClick={actions.onEdit}><Pencil /></Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for ${w.title || 'this widget'}`} className="text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={e => e.preventDefault()}>
          {!locked && <DropdownMenuItem onSelect={actions.onEdit}><Pencil />Edit</DropdownMenuItem>}
          {!locked && <DropdownMenuItem onSelect={actions.onDuplicate}><Copy />Duplicate</DropdownMenuItem>}
          {chart && <DropdownMenuItem onSelect={() => setAsTable(!asTable)}>{asTable ? <ChartNoAxesColumn /> : <Table2 />}{asTable ? 'Show as a chart' : 'Show as a table'}</DropdownMenuItem>}
          {!plain && exports && <DropdownMenuItem disabled={!data?.columns.length} onSelect={actions.onSave}><Download />Save as a spreadsheet</DropdownMenuItem>}
          {!plain && <DropdownMenuItem onSelect={() => openAssistant(`What stands out in "${w.title}" on this page?`)}><Sparkles />Ask AI about this</DropdownMenuItem>}
          {!locked && <><DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={actions.onDelete}><Trash2 />Remove</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
  return (
    <section ref={setNodeRef} style={style} aria-label={w.title || 'Text'} data-widget={w.id} className={cn('group/card relative flex min-w-0 flex-col rounded-lg print:break-inside-avoid', plain ? 'border border-transparent hover:border-border' : 'border bg-card', isDragging && 'opacity-35', resizing && 'ring-2 ring-brand/50')}>
      <div {...listeners} className={cn('@container relative flex shrink-0 touch-pan-y items-center gap-1.5 pr-1.5', !locked && 'cursor-grab active:cursor-grabbing', plain ? 'h-8 pl-0.5' : 'h-9 pl-4')}>
        {!locked && <button type="button" ref={setActivatorNodeRef} {...attributes} aria-label={`Move ${w.title || 'this widget'}. Press space, then the arrow keys`} className={cn('absolute top-1/2 -translate-y-1/2 cursor-grab rounded text-muted-foreground/60 outline-none focus-visible:ring-2 focus-visible:ring-ring', plain ? '-left-4' : 'left-0.5', ON_HOVER, NO_TOUCH)}><GripVertical className="size-3.5" /></button>}
        <h3 className={cn('flex min-w-0', plain ? 'text-[15px] font-semibold tracking-tight' : w.type === 'number' ? 'text-[13px] text-muted-foreground' : 'text-sm font-medium')}>{locked ? <span className="truncate">{w.title}</span> : <EditableText label="Title" placeholder={plain ? 'Add a heading' : 'Add a title'} value={w.title} onSave={actions.onRename} />}</h3>
        {data?.about && <span className="print:hidden"><Explain about={w.title || 'this'}><span className="whitespace-pre-line">{data.about}</span></Explain></span>}
        {/* In a narrow tile the title needs the room. A number says "Right now" underneath. */}
        {(data?.now ? w.type !== 'number' : w.query?.range) && <span className="hidden shrink-0 truncate text-xs text-muted-foreground @[15rem]:inline">{data?.now ? 'Right now' : rangeLabel(w.query!.range!)}</span>}
        {menu}
      </div>
      <div className={cn('min-h-0 flex-1', plain ? 'overflow-y-auto px-0.5' : w.type === 'number' ? 'px-4 pb-1.5' : 'px-4 pt-1 pb-3')}><WidgetBody widget={w} data={data} currency={currency} asTable={asTable} /></div>
      {!locked && <Corner id={w.id} title={w.title} wide={columns === 12} />}
    </section>
  )
}
/** Drag it to make the widget bigger or smaller. Also works with space and the arrow keys. */
function Corner({ id, title, wide }: { id: string; title: string; wide: boolean }) {
  const { setNodeRef, listeners, attributes } = useDraggable({ id: `size:${id}` })
  return <button type="button" ref={setNodeRef} {...attributes} {...listeners} aria-label={`Resize ${title || 'this widget'}. Press space, then the arrow keys`} className={cn('absolute right-0 bottom-0 size-5 touch-none rounded-br-lg outline-none after:absolute after:right-1 after:bottom-1 after:size-2 after:rounded-br-[3px] after:border-r-2 after:border-b-2 after:border-muted-foreground/40 hover:after:border-foreground/60 focus-visible:ring-2 focus-visible:ring-ring', wide ? 'cursor-nwse-resize' : 'cursor-ns-resize', ON_HOVER, NO_TOUCH)} />
}
/** What hangs on the pointer while a widget is moved. Light on purpose, so it follows without a stutter. */
export const Ghost = ({ children }: { children: ReactNode }) => <div className="flex h-9 w-56 cursor-grabbing items-center gap-1.5 rounded-lg border bg-popover px-3 text-sm font-medium shadow-lg"><GripVertical className="size-3.5 text-muted-foreground" /><span className="truncate">{children}</span></div>
