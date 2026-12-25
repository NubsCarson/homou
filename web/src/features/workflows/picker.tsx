import { ClipboardPaste } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { WorkflowTrigger } from '@shared/types'
import { newTrigger, STEPS, stepDef, triggerDef, TRIGGERS, type StepDef, type TriggerDef } from '@shared/workflows'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { cn } from '@/lib/utils'
import { copiedStep, mostUsed, useWorkflows } from './data'
import { stepName } from './graph'
import { iconOf } from './icons'
import { StepBadge } from './needs'

/** Not a step of its own: an If / else that asks about the email before it. */
export const ASK_OPENED = 'ask_opened'
/** The step "Add task" for a call, under the name people look for. */
export const CALL_TASK = 'call_task', CALL_TASK_DOES = 'Puts them on your list of calls under Tasks'
/** The trigger "Call ended", for what you say about a call. */
export const CALL_RESULT = 'call_result'
export const triggerFor = (type: string) => (type === CALL_RESULT ? { ...newTrigger('call_ended'), config: { direction: '__any', status: 'picked' } } : newTrigger(type))
const STEP_MENU: StepDef[] = STEPS.flatMap(s => (s.type === 'create_task' ? [{ ...s, type: CALL_TASK, label: 'Call task', description: CALL_TASK_DOES, icon: 'phone' }, s] : s.type === 'if_else' ? [s, { ...s, type: ASK_OPENED, label: 'Did they open an email?', description: 'One path for yes, one for no', icon: 'mail-open' }] : [s]))
const TRIGGER_MENU: TriggerDef[] = TRIGGERS.filter(t => !t.hidden).flatMap(t => (t.type === 'call_ended' ? [t, { ...t, type: CALL_RESULT, label: 'Call result', description: 'When you say how a call went, like Meeting booked', icon: 'phone-call' }] : [t]))

/** A trigger by the name it was picked under. */
export const nameOfTrigger = (t: WorkflowTrigger) => (t.type === 'call_ended' && t.config.status === 'picked' ? TRIGGER_MENU.find(d => d.type === CALL_RESULT) : triggerDef(t.type))

function Choice({ def, prefix = '', onPick }: { def: StepDef | TriggerDef; prefix?: string; onPick: (type: string) => void }) {
  const Icon = iconOf(def.icon)
  return (
    <CommandItem value={prefix + def.type} onSelect={() => onPick(def.type)} className="gap-2.5">
      <span className={cn('grid size-7 shrink-0 place-items-center rounded-md bg-muted', 'ai' in def && def.ai && 'bg-brand-soft')}><Icon className={cn('size-3.5 text-foreground/80', 'ai' in def && def.ai && 'text-brand')} /></span>
      <span className="min-w-0"><span className="block text-[13px] leading-tight">{def.label}</span><span className="line-clamp-2 text-xs text-pretty text-muted-foreground" title={def.description}>{def.description}</span></span>
      <StepBadge type={def.type} />
    </CommandItem>
  )
}
/** Other words people know these by. */
const ALSO: Record<string, string> = {
  send_sms: 'sms message', notify_me: 'alert notification', wait: 'delay pause sleep', if_else: 'condition branch', split: 'a/b test', ai_decide: 'classify intent branch', ai_extract: 'parse', ask_opened: 'opens tracking if else yes no', create_opportunity: 'deal', move_opportunity: 'deal stage', opportunity_status: 'deal opportunity',
  update_fields: 'edit contact', set_value: 'math number text date', webhook: 'http api zapier', customer_replied: 'reply message received inbound text email sms', call_ended: 'missed call voicemail', call_task: 'phone dial ring manual', call_result: 'disposition outcome answered booked interested', wait_call: 'disposition outcome result answered phone', status_changed: 'opportunity deal status', stale_opportunity: 'deal stale', opportunity_created: 'deal', stage_changed: 'deal pipeline', manual: 'by hand', schedule: 'daily weekly time',
}
/** Names that start with what was typed come first, then other words in the name, then the rest. */
function score(def: StepDef | TriggerDef, typed: string) {
  const label = def.label.toLowerCase()
  if (label.startsWith(typed)) return 4
  if (label.split(/[^a-z]+/).some(w => w.startsWith(typed))) return 3
  if (ALSO[def.type]?.split(' ').some(w => w.startsWith(typed)) || (typed.length > 2 && label.includes(typed))) return 2
  return typed.split(/\s+/).every(t => `${label} ${def.description} ${def.group} ${ALSO[def.type] ?? ''}`.toLowerCase().includes(t)) && typed.length > 2 ? 1 : 0
}
function Picker({ placeholder, defs, top, onPick, onPaste }: { placeholder: string; defs: (StepDef | TriggerDef)[]; top?: string[]; onPick: (type: string) => void; onPaste?: () => void }) {
  const [search, setSearch] = useState(''), typed = search.trim().toLowerCase()
  const copied = onPaste ? copiedStep() : null, groups = Map.groupBy(defs, d => d.group)
  const found = typed ? defs.map(def => ({ def, n: score(def, typed) })).filter(x => x.n).sort((a, b) => b.n - a.n).map(x => x.def) : []
  // Enter always picks the best match.
  const [active, setActive] = useState(''), first = typed ? found[0]?.type ?? '' : copied ? 'paste' : top ? `top_${top[0]}` : defs[0].type
  useEffect(() => setActive(first), [first, typed])
  return (
    <Command shouldFilter={false} value={active} onValueChange={setActive}>
      <CommandInput placeholder={placeholder} value={search} onValueChange={setSearch} />
      <CommandList className="max-h-[min(24rem,50svh)]">
        {typed ? (found.length ? <CommandGroup>{found.map(d => <Choice key={d.type} def={d} onPick={onPick} />)}</CommandGroup> : <CommandEmpty>Nothing found</CommandEmpty>) : (
          <>
            {copied && <CommandGroup><CommandItem value="paste" onSelect={onPaste}><ClipboardPaste /><span className="truncate">Paste "{stepName(copied)}"</span></CommandItem></CommandGroup>}
            {top && <CommandGroup heading="Most used">{top.map(t => <Choice key={t} def={stepDef(t)!} prefix="top_" onPick={onPick} />)}</CommandGroup>}
            {[...groups].map(([name, items]) => <CommandGroup key={name} heading={name}>{items.map(d => <Choice key={d.type} def={d} onPick={onPick} />)}</CommandGroup>)}
          </>
        )}
      </CommandList>
    </Command>
  )
}
export function StepPicker({ onPick, onPaste, leaveOut }: { onPick: (type: string) => void; onPaste: () => void; leaveOut: string[] }) {
  const { data } = useWorkflows()
  const top = useMemo(() => mostUsed((data ?? []).map(w => w.draft)), [data])
  return <Picker placeholder="Find a step" defs={STEP_MENU.filter(s => !leaveOut.includes(s.type))} top={top} onPick={onPick} onPaste={onPaste} />
}
export const TriggerPicker = ({ onPick }: { onPick: (type: string) => void }) => <Picker placeholder="Find what starts it" defs={TRIGGER_MENU} onPick={onPick} />
