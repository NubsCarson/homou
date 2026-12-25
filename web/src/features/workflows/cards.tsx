import { Check, ClipboardPaste, Clock, Copy, CopyPlus, Ellipsis, Plus, Power, SkipForward, Trash2, TriangleAlert, UserPlus, Users, X } from 'lucide-react'
import { memo, use, useRef, useState, type ReactNode } from 'react'
import type { WorkflowBranch, WorkflowStep, WorkflowTrigger } from '@shared/types'
import { emailsBefore, resultsOf, stepDef, triggerDef, wordingLetter, wordingsOf } from '@shared/workflows'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { keys } from '@/lib/keys'
import { cn } from '@/lib/utils'
import { DragContext, useCards, type Mark } from './context'
import { copiedStep } from './data'
import { cardText, filterText, stepTitle, triggerText, type Part } from './describe'
import { find, insertStep, type Spot } from './graph'
import { iconOf, stepIcon } from './icons'
import { ASK_OPENED, StepPicker, TriggerPicker } from './picker'

export function Tagged({ parts }: { parts: Part[] }) {
  return parts.map((p, i) => (p.tag ? <span key={i} className="rounded-[4px] bg-muted px-0.5 text-foreground/80">{p.text}</span> : p.text))
}
export function StepIcon({ type, trigger, icon, className }: { type: string; trigger?: boolean; icon?: string; className?: string }) {
  const def = trigger ? triggerDef(type) : stepDef(type), Icon = iconOf(icon ?? def?.icon)
  return <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground/80', trigger ? 'bg-foreground text-background' : (def as { ai?: boolean })?.ai && 'bg-brand-soft text-brand', className)}><Icon className="size-4" /></span>
}

const MARKS: Record<Exclude<Mark, 'now'>, { icon: typeof Check; className: string; border: string }> = {
  done: { icon: Check, className: 'bg-success text-white dark:text-background', border: 'border-success/60' },
  waiting: { icon: Clock, className: 'bg-muted-foreground text-background', border: 'border-muted-foreground/50' },
  skipped: { icon: SkipForward, className: 'bg-muted-foreground text-background', border: 'border-muted-foreground/40' },
  failed: { icon: X, className: 'bg-destructive text-white dark:text-background', border: 'border-destructive/60' },
}

type CardProps = { id: string; icon: ReactNode; title: ReactNode; label: string; children?: ReactNode; /** At the right, next to how many people are here. */ aside?: ReactNode; menu?: ReactNode; off?: boolean; start?: boolean; onOpen?: () => void }
/** The frame around a step or what starts it. Click or Enter opens it in the side panel. */
function Card({ id, icon, title, label, children, aside, menu, off, start, onOpen }: CardProps) {
  const b = useCards(), drag = use(DragContext)
  const open = b.selected === id, problems = b.problems.get(id), mark = b.marks?.get(id), fresh = b.fresh?.get(id)
  const faded = drag?.inside.has(id) || (b.marks && !mark && !start)
  const done = mark && mark !== 'now' ? MARKS[mark] : null
  return (
    <div data-card={id}
      className={cn('group/card relative flex h-full w-full items-center gap-2.5 rounded-xl border bg-card pr-2.5 pl-2.5 text-left shadow-xs transition-[border-color,box-shadow,opacity] hover:border-foreground/25 has-[>button:focus-visible]:border-ring has-[>button:focus-visible]:ring-[3px] has-[>button:focus-visible]:ring-ring/40', b.lines && 'rounded-lg shadow-none',
        off && 'border-dashed bg-background shadow-none', open && 'border-brand! ring-[3px] ring-brand/20', done?.border, mark === 'now' && 'border-brand ring-4 ring-brand/25', fresh && 'border-brand', faded && 'opacity-40', drag?.id === id && 'rotate-1 shadow-lg')}>
      <button type="button" aria-pressed={onOpen ? undefined : open} aria-label={`${label}${problems ? `. To fix: ${problems.join('. ')}` : ''}`} onClick={onOpen ?? (() => b.select(id))} className={cn('absolute inset-0 outline-none', b.lines ? 'rounded-lg' : 'rounded-xl')} />
      <span className={cn('pointer-events-none relative', off && 'opacity-50')}>{icon}{done && <span className={cn('absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full ring-2 ring-card', done.className)}><done.icon className="size-2.5" strokeWidth={3} /></span>}</span>
      <span className={cn('pointer-events-none min-w-0 flex-1', b.lines && 'flex items-baseline gap-2', off && 'opacity-50')}>
        <span className={cn('block text-[13px] leading-snug font-medium', !children && !b.lines ? 'line-clamp-2' : 'truncate', b.lines && 'max-w-[70%] shrink-0')}>{title}</span>
        {children && <span className={cn('block truncate text-xs text-muted-foreground', b.lines && 'min-w-0')}>{children}</span>}
      </span>
      {off && <span className="shrink-0 text-xs text-muted-foreground">Off</span>}
      {!off && aside && <span className="flex shrink-0 group-has-focus-visible/card:hidden group-hover/card:hidden">{aside}</span>}
      <Counts id={id} />
      {problems && !off && <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />}
      {menu && <div className={cn('nodrag relative -ml-2.5 w-0 overflow-hidden opacity-0 group-has-focus-visible/card:ml-0 group-has-focus-visible/card:w-6 group-has-focus-visible/card:opacity-100 group-hover/card:ml-0 group-hover/card:w-6 group-hover/card:opacity-100 has-data-[state=open]:ml-0 has-data-[state=open]:w-6 has-data-[state=open]:opacity-100 pointer-coarse:ml-0 pointer-coarse:w-6 pointer-coarse:opacity-100')}>{menu}</div>}
      {fresh && <span className="absolute -top-2 right-3 rounded-full bg-brand px-1.5 text-[11px] leading-4 font-medium text-brand-foreground">{fresh}</span>}
    </div>
  )
}
/** "64 here", "31 in line" and "2 failed". Click for who they are. */
function Counts({ id }: { id: string }) {
  const b = useCards(), n = b.counts?.[id]
  if (!n || b.marks || b.fresh) return null
  const line = b.settings.sending && id && find(b.draft.graph, id)?.step.type === 'send_email', button = 'nodrag relative shrink-0 rounded text-xs tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <>
      {n.failed > 0 && <button type="button" aria-label={`${n.failed.toLocaleString()} failed here. Show them`} onClick={() => b.showPeople(id, 'failed')} className={cn(button, 'text-destructive')}>{n.failed.toLocaleString()} failed</button>}
      {n.waiting > 0 && <button type="button" aria-label={`${n.waiting.toLocaleString()} ${line ? 'in line' : 'here'}. Show them`} onClick={() => b.showPeople(id)} className={cn(button, 'text-muted-foreground')}>{n.waiting.toLocaleString()} {line ? 'in line' : 'here'}</button>}
    </>
  )
}

export function StepMenu({ step }: { step: WorkflowStep }) {
  const b = useCards(), name = stepTitle(step, b.graph, b.names)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={`More for ${name}`} className="text-muted-foreground"><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48" onCloseAutoFocus={e => e.preventDefault()}>
        <DropdownMenuItem onSelect={() => b.duplicate(step.id)}><CopyPlus />Duplicate<DropdownMenuShortcut>{keys('⌘D')}</DropdownMenuShortcut></DropdownMenuItem>
        <DropdownMenuItem onSelect={() => b.copy(step.id)}><Copy />Copy<DropdownMenuShortcut>{keys('⌘C')}</DropdownMenuShortcut></DropdownMenuItem>
        <PasteBelow onPaste={() => { const at = find(b.draft.graph, step.id)!.spot; b.paste({ ...at, index: at.index + 1 }) }} />
        <DropdownMenuItem onSelect={() => b.toggle(step.id)}><Power />{step.disabled ? 'Turn on' : 'Turn off'}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => b.remove(step.id)}><Trash2 />Delete<DropdownMenuShortcut>⌫</DropdownMenuShortcut></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
/** On its own so that it looks for a copied step when the menu opens. */
function PasteBelow({ onPaste }: { onPaste: () => void }) {
  return copiedStep() && <DropdownMenuItem onSelect={onPaste}><ClipboardPaste />Paste below<DropdownMenuShortcut>{keys('⌘V')}</DropdownMenuShortcut></DropdownMenuItem>
}
export function TriggerMenu({ trigger }: { trigger: WorkflowTrigger }) {
  const b = useCards()
  return <Button variant="ghost" size="icon-xs" aria-label={`Delete "${triggerText(trigger, b.names)}"`} title="Delete" className="text-muted-foreground" onClick={() => b.remove(trigger.id)}><Trash2 /></Button>
}

export const StepCard = memo(function StepCard({ step }: { step: WorkflowStep }) {
  const { graph, names, lines } = useCards()
  const { title, parts, todo } = cardText(step, graph, names), said = parts.map(p => p.text).join(''), n = step.type === 'send_email' ? wordingsOf(step).length : 1
  return (
    <Card id={step.id} icon={<StepIcon type={step.type} icon={stepIcon(step)} className={cn(lines && 'size-6 rounded-md')} />} title={title} label={[title, said].filter(Boolean).join('. ')} off={step.disabled} menu={<StepMenu step={step} />}
      aside={n > 1 && <span title={`${n} wordings are tested against each other`} className="shrink-0 rounded-md bg-muted px-1.5 text-xs leading-5 whitespace-nowrap text-muted-foreground">{n < 4 ? Array.from({ length: n }, (_, i) => wordingLetter(i)).join(' / ') : `A to ${wordingLetter(n - 1)}`}</span>}>
      {todo ? <span className="text-warning">{said}</span> : parts.length > 0 && <Tagged parts={parts} />}
    </Card>
  )
})
export const TriggerCard = memo(function TriggerCard({ trigger }: { trigger: WorkflowTrigger }) {
  const { names, lines } = useCards()
  const said = triggerText(trigger, names), only = filterText(trigger.filters, names)
  return <Card id={trigger.id} icon={<StepIcon type={trigger.type} trigger className={cn(lines && 'size-6 rounded-md')} />} title={said} label={`Starts when: ${said}`} start menu={<TriggerMenu trigger={trigger} />}>{only && `Only if ${only.replace(/^[A-Z](?=[a-z ])/, c => c.toLowerCase())}`}</Card>
})
/** People who are added by hand, from a file or from a list. Always possible, whatever else starts it. */
export function PeopleCard() {
  const { people: p, addPeople, showPeople, lines } = useCards(), Icon = p.total ? Users : UserPlus
  return <Card id="people" start icon={<span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', p.total ? 'bg-foreground text-background' : 'bg-brand-soft text-brand', lines && 'size-6 rounded-md')}><Icon className="size-4" /></span>} title={p.total ? 'A list of people' : 'Add people'} label={`${p.total ? 'A list of people' : 'Add people'}. ${p.line}`} onOpen={() => (p.total ? showPeople(null) : addPeople())}
    menu={p.total > 0 && <Button variant="ghost" size="icon-xs" aria-label="Add more people" title="Add more people" className="text-muted-foreground" onClick={addPeople}><UserPlus /></Button>}>{p.line}</Card>
}
/** Names nobody chose, so what it is for says more. */
const PLAIN_NAME = /^Path (\d+|[A-Z])$/
export const BranchPill = memo(function BranchPill({ step, branch }: { step: WorkflowStep; branch: WorkflowBranch }) {
  const b = useCards(), kind = stepDef(step.type)?.branching, last = step.branches!.at(-1)!.id === branch.id
  const how = kind === 'percent' ? `${branch.percent ?? 0}% of people` : kind === 'results' ? (last ? 'Every other result, or no call in time' : resultsOf(branch).map(id => b.names.of('call_result', id) ?? 'A removed result').join(', ')) : kind === 'filters' ? (last ? 'Fits none of the others' : filterText(branch.filters, b.names)) : kind === 'described' ? (last ? 'When nothing else fits' : branch.description) : ''
  const open = b.selected === step.id && b.branch === branch.id, todo = !how && kind !== 'fixed'
  const passed = b.marks && find(b.draft.graph, step.id)?.step.branches?.find(x => x.id === branch.id)?.steps.some(s => b.marks!.has(s.id))
  const runs = b.counts?.[step.id]?.paths, all = runs ? Object.values(runs).reduce((n, x) => n + x, 0) : 0, share = all && !b.marks ? Math.round(((runs![branch.id] ?? 0) / all) * 100) : null
  const name = kind === 'percent' ? `${branch.name}, ${branch.percent ?? 0}%` : PLAIN_NAME.test(branch.name) && how ? how : branch.name
  return (
    <div className={cn('flex h-full', b.lines ? 'justify-start' : 'justify-center')}>
      <button type="button" title={todo ? undefined : how || undefined} onClick={() => b.select(step.id, branch.id)} className={cn('nodrag flex h-full max-w-full items-center gap-1 rounded-full border bg-background px-2.5 text-xs text-muted-foreground transition-colors outline-none hover:border-foreground/25 hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40', open && 'border-brand text-foreground', b.marks && !passed && 'opacity-60')}>
        <span className="truncate">{name}{share != null && kind !== 'percent' && <span className="tabular-nums">, {share}%</span>}</span>
        {todo && <span className="shrink-0 text-warning">Say who goes here</span>}
      </button>
    </div>
  )
}, (a, b) => a.step.id === b.step.id && a.step.branches!.at(-1)!.id === b.step.branches!.at(-1)!.id && a.branch.name === b.branch.name && a.branch.percent === b.branch.percent && a.branch.description === b.branch.description && a.branch.filters === b.branch.filters && a.branch.id === b.branch.id)

/** After a pick the new card has the focus. Closing the menu without one gives it back to the "+". */
function useStay() {
  const done = useRef(false)
  return { picked: () => { done.current = true }, onClose: (e: Event) => { if (done.current) e.preventDefault(); done.current = false } }
}
/** The "+" between two steps. A dragged card can be dropped on it. `quiet` ones wait for the mouse or the keyboard. */
export const AddButton = memo(function AddButton({ id, spot, first, quiet, className }: { id: string; spot: Spot; first?: boolean; quiet?: boolean; className?: string }) {
  const b = useCards(), drag = use(DragContext), [open, setOpen] = useState(false), stay = useStay()
  if (b.marks) return null
  const over = drag?.over === id
  /** Whether somebody can have had an email on getting here. */
  const afterEmail = () => emailsBefore(insertStep(b.draft.graph, spot, { id: '__here', type: 'end', config: {} }), '__here').ids.length > 0
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="group/add grid h-full w-full place-items-center">
        <PopoverTrigger asChild>
          {first ? <button type="button" data-first="step" className={cn(BIG, className)}><Plus className="size-4" />Add the first step</button>
            : <button type="button" aria-label="Add a step here" title="Add a step here" className={cn('nodrag grid size-[22px] place-items-center rounded-full border bg-background text-muted-foreground transition-[transform,color,background-color,border-color,opacity] outline-none hover:scale-110 hover:border-foreground/40 hover:text-foreground focus-visible:border-ring focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/40', quiet && !open && !drag && 'opacity-0 group-hover/add:opacity-100 pointer-coarse:opacity-100', open && 'border-brand text-brand', drag && !over && 'border-brand/60 text-brand', over && 'scale-150 border-brand bg-brand text-brand-foreground', className)}><Plus className="size-3.5" /></button>}
        </PopoverTrigger>
      </div>
      <PopoverContent className="w-80 p-0" align="center" onCloseAutoFocus={stay.onClose}><StepPicker leaveOut={open && !afterEmail() ? [ASK_OPENED] : []} onPick={type => { stay.picked(); setOpen(false); b.addStep(type, spot) }} onPaste={() => { stay.picked(); setOpen(false); b.paste(spot) }} /></PopoverContent>
    </Popover>
  )
  // The id says where it is.
}, (a, b) => a.id === b.id && a.first === b.first && a.quiet === b.quiet)
const BIG = 'nodrag flex h-full w-full items-center justify-center gap-2 rounded-xl border border-dashed bg-background text-[13px] font-medium text-muted-foreground outline-none hover:border-foreground/40 hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40'
/** Next to the people. Nothing has to start an automation by itself, so it stays quiet. */
export const AddTrigger = memo(function AddTrigger({ none, inList, className }: { none?: boolean; inList?: boolean; className?: string }) {
  const b = useCards(), [open, setOpen] = useState(false), stay = useStay(), label = none ? 'Something that starts it' : 'Another way to start'
  if (b.marks) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {inList ? <Button variant="ghost" size="xs" data-first="trigger" className="text-muted-foreground"><Plus />{label}</Button>
          : <button type="button" data-first="trigger" aria-label={label} title={label} className={cn('nodrag grid size-7 place-items-center rounded-lg border border-dashed bg-background text-muted-foreground outline-none hover:border-foreground/40 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40', className)}><Plus className="size-3.5" /></button>}
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="center" onCloseAutoFocus={stay.onClose}><TriggerPicker onPick={type => { stay.picked(); setOpen(false); b.addTrigger(type) }} /></PopoverContent>
    </Popover>
  )
})
