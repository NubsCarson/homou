import { ChevronDown, TriangleAlert } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { PhoneChoice } from '@shared/views'
import { MultiSelect } from '@/components/app/multi-select'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, qs } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { useConnections } from '@/lib/queries'
import { cn } from '@/lib/utils'

const NONE: PhoneChoice[] = []
/** Your phone numbers that can do this, the default first. */
export const useNumbers = (by: 'sms' | 'voice'): PhoneChoice[] => useConnections().data?.phone.numbers.filter(n => n[by]) ?? NONE
/** "Sales" when you gave it a name, else the number itself. */
export const shortName = (n: Pick<PhoneChoice, 'number' | 'label'>) => n.label || phoneText(n.number)
export const fullName = (n: Pick<PhoneChoice, 'number' | 'label'>) => (n.label ? `${n.label} ${phoneText(n.number)}` : phoneText(n.number))
/** Which of your numbers a message or call was on. Undefined while there is only one, because then it says nothing. */
export function useWhichNumber() {
  const all = useConnections().data?.phone.numbers ?? NONE
  return (number: string | null | undefined) => { const own = all.length > 1 && number ? all.find(n => n.number === number) : undefined; return own && shortName(own) }
}

/** The number somebody is written to or called from: the one that was picked, or else the one they know. `choices` is empty while there is only one. */
export function useFromNumber(contactId: string | null, by: 'sms' | 'voice', picked: string | undefined, enabled = true) {
  const all = useNumbers(by), several = enabled && all.length > 1
  const { data: usual } = useQuery({
    queryKey: ['messages', 'number', contactId, by, all[0]?.number], enabled: several && !!contactId, placeholderData: (prev, query) => (query?.queryKey[2] === contactId ? prev : undefined),
    queryFn: () => api.get<{ number: string | null }>(`/phone/from${qs({ contactId, for: by === 'voice' ? 'call' : undefined })}`),
  })
  const number = all.find(n => n.number === picked) ?? all.find(n => n.number === usual?.number) ?? (contactId && several && !usual ? undefined : all[0])
  return { number: enabled ? number : undefined, choices: several ? all : NONE }
}

/** A small button that says which number it goes out from, and changes it. */
export function FromMenu({ number, choices, onChange, onClosed, prefix, side, className }: { number: PhoneChoice | undefined; choices: PhoneChoice[]; onChange: (number: string) => void; /** Puts the cursor back where it was, so Enter goes on from there. */ onClosed: () => void; prefix: string; side?: 'top' | 'bottom'; className?: string }) {
  if (!number) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="xs" aria-label={`${prefix} ${fullName(number)}. Change it`} title={`${prefix} ${fullName(number)}`} className={cn('min-w-0 shrink font-normal text-muted-foreground tabular-nums', number.problem && 'text-warning', className)}><span className="truncate"><span className="hidden @md:inline">{prefix} </span>{number.label || <><span className="@max-md:hidden">{phoneText(number.number)}</span><span className="hidden @max-md:inline">…{number.number.slice(-4)}</span></>}</span><ChevronDown /></Button>
      </DropdownMenuTrigger>
      {/* Above the phone window, which floats over everything else. */}
      <DropdownMenuContent align="end" side={side} className="z-[70] max-h-80 max-w-80" onCloseAutoFocus={e => { e.preventDefault(); onClosed() }}>
        <DropdownMenuRadioGroup value={number.number} onValueChange={onChange}>
          {choices.map(n => <DropdownMenuRadioItem key={n.number} value={n.number} disabled={!!n.problem}><span className="min-w-0"><span className="block truncate tabular-nums">{shortName(n)}</span>{(n.label || n.problem) && <span className="block text-xs text-muted-foreground tabular-nums">{n.problem ? 'Not on your Twilio account any more' : phoneText(n.number)}</span>}</span></DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const DEFAULT = '__default', TURNS = '__turns'
/** Is there anything to choose? With one number only when something else was chosen before. */
export const useCanPick = (value: string[] | undefined) => useNumbers('sms').length > 1 || !!value?.length
/** The default number, a certain one, or several that take turns. */
export function SendFrom({ id, value, onChange }: { id?: string; value: string[] | undefined; onChange: (value: string[] | undefined) => void }) {
  const numbers = useNumbers('sms'), loaded = !!useConnections().data
  const [turns, setTurns] = useState((value?.length ?? 0) > 1)
  const gone = loaded ? value?.filter(v => !numbers.some(n => n.number === v && !n.problem)) ?? [] : []
  // One that is gone stays in the list, or it could not be taken out.
  const options = [...numbers.map(n => ({ value: n.number, label: fullName(n) })), ...gone.filter(g => !numbers.some(n => n.number === g)).map(g => ({ value: g, label: `${phoneText(g)}, not yours any more` }))]
  return (
    <div className="space-y-2">
      <Select value={turns ? TURNS : value?.[0] ?? DEFAULT} onValueChange={v => { setTurns(v === TURNS); if (v !== TURNS) onChange(v === DEFAULT ? undefined : [v]) }}>
        <SelectTrigger id={id} aria-label={id ? undefined : 'Send from'} className="w-full tabular-nums"><SelectValue /></SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value={DEFAULT}>Your default number</SelectItem>
          {options.map(o => <SelectItem key={o.value} value={o.value} disabled={gone.includes(o.value)}>{o.label}</SelectItem>)}
          {(numbers.length > 1 || turns) && <SelectItem value={TURNS}>Several that take turns</SelectItem>}
        </SelectContent>
      </Select>
      {turns && <MultiSelect aria-label="Numbers that take turns" options={options.map(o => { const n = numbers.find(x => x.number === o.value); return n?.label ? { value: o.value, label: n.label, hint: phoneText(n.number) } : o })} value={value ?? []} onChange={v => onChange(v.length ? v : undefined)} placeholder="Choose the numbers" />}
      {gone.length > 0
        ? <p role="alert" className="flex gap-1.5 text-xs text-pretty text-warning"><TriangleAlert className="mt-px size-3.5 shrink-0" />{gone.map(phoneText).join(', ')} {gone.length > 1 ? 'are' : 'is'} not one of your numbers any more, so nothing goes out from {gone.length > 1 ? 'them' : 'it'}. Choose another one.</p>
        : <p className="text-xs text-pretty text-muted-foreground">{turns ? 'One person always hears from the same number.' : value?.length ? 'Also for people who wrote to another one of your numbers.' : 'People who wrote to or called another one of your numbers hear from that one.'}</p>}
    </div>
  )
}
