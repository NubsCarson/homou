import { ChevronDown, TriangleAlert } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import type { PhoneChoice } from '@shared/views'
import { MultiSelect } from '@/components/app/multi-select'
import { usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, qs } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { useConnections, useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'

const NONE: PhoneChoice[] = []
/** Your phone numbers that can do this, the default first. In a team your own come first and then everybody's. The ones of teammates are only there for admins. */
export function useNumbers(by: 'sms' | 'voice'): PhoneChoice[] {
  const all = useConnections().data?.phone.numbers.filter(n => n[by]) ?? NONE, me = useMe()
  if (!me || me.alone) return all
  const place = (n: PhoneChoice) => (n.memberId === me.id ? (n.number === me.number ? 0 : 1) : !n.memberId ? 2 : 3)
  return all.filter(n => place(n) < 3 || me.role !== 'member').sort((a, b) => place(a) - place(b))
}
/** What to call a number: "Your number", "Kim's number", or its own name when there are several. */
export function useNumberName() {
  const all = useConnections().data?.phone.numbers ?? NONE, { me, by, callIt } = usePeople()
  return (n: PhoneChoice) => (!me || !by(n.memberId) || all.filter(x => x.memberId === n.memberId).length > 1 ? shortName(n) : n.memberId === me.id ? 'Your number' : `${callIt(n.memberId)}'s number`)
}
/** "Sales" when you gave it a name, else the number itself. */
export const shortName = (n: Pick<PhoneChoice, 'number' | 'label'>) => n.label || phoneText(n.number)
export const fullName = (n: Pick<PhoneChoice, 'number' | 'label'>) => (n.label ? `${n.label} ${phoneText(n.number)}` : phoneText(n.number))
/** In the middle of a sentence. */
const within = (name: string) => name.replace(/^Your/, 'your')
/** Which of your numbers a message or call was on, for inside a sentence. Undefined while there is only one, because then it says nothing. */
export function useWhichNumber() {
  const all = useConnections().data?.phone.numbers ?? NONE, name = useNumberName()
  return (number: string | null | undefined) => { const own = all.length > 1 && number ? all.find(n => n.number === number) : undefined; return own && within(name(own)) }
}

/** Whether calls on this number of yours are recorded. */
export function useIsRecorded(number: string | undefined) { return !!(useConnections().data?.phone.numbers ?? NONE).find(n => n.number === number)?.recorded }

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
  const name = useNumberName(), { me } = usePeople()
  if (!number) return null
  const said = name(number), named = !!number.label || said !== shortName(number)
  const groups = !me ? [['', choices] as const] : ([['Yours', choices.filter(n => n.memberId === me.id)], ["Everybody's", choices.filter(n => !n.memberId)], ["Teammates'", choices.filter(n => n.memberId && n.memberId !== me.id)]] as const).filter(([, some]) => some.length)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="xs" aria-label={`${prefix} ${fullName(number)}. Change it`} title={`${prefix} ${fullName(number)}`} className={cn('min-w-0 shrink font-normal text-muted-foreground tabular-nums', number.problem && 'text-warning', className)}><span className="truncate"><span className="hidden @md:inline">{prefix} </span>{named ? within(said) : <><span className="@max-md:hidden">{phoneText(number.number)}</span><span className="hidden @max-md:inline">…{number.number.slice(-4)}</span></>}</span><ChevronDown /></Button>
      </DropdownMenuTrigger>
      {/* Above the phone window, which floats over everything else. */}
      <DropdownMenuContent align="end" side={side} className="z-[70] max-h-80 max-w-80" onCloseAutoFocus={e => { e.preventDefault(); onClosed() }}>
        <DropdownMenuRadioGroup value={number.number} onValueChange={onChange}>
          {groups.map(([title, some]) => (
            <Fragment key={title}>
              {title && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{title}</DropdownMenuLabel>}
              {some.map(n => <DropdownMenuRadioItem key={n.number} value={n.number} disabled={!!n.problem}><span className="min-w-0"><span className="block truncate tabular-nums">{name(n)}</span>{(n.problem || name(n) !== phoneText(n.number)) && <span className="block text-xs text-muted-foreground tabular-nums">{n.problem ? 'Not on your Twilio account any more' : phoneText(n.number)}</span>}</span></DropdownMenuRadioItem>)}
            </Fragment>
          ))}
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
  const numbers = useNumbers('sms'), connections = useConnections().data, loaded = !!connections, { me, by, callIt } = usePeople()
  const [turns, setTurns] = useState((value?.length ?? 0) > 1)
  // One of a teammate's that was chosen before stays, whoever looks at it.
  const all = connections?.phone.numbers.filter(n => n.sms) ?? NONE, gone = loaded ? value?.filter(v => !all.some(n => n.number === v && !n.problem)) ?? [] : [], shown = [...numbers, ...all.filter(n => value?.includes(n.number) && !numbers.includes(n))]
  const whose = (n: PhoneChoice) => (me && n.memberId ? ` · ${n.memberId === me.id ? 'Yours' : by(n.memberId) ? `${callIt(n.memberId)}'s` : ''}` : '')
  // One that is gone stays in the list, or it could not be taken out.
  const options = [...shown.map(n => ({ value: n.number, label: fullName(n) + whose(n) })), ...gone.filter(g => !all.some(n => n.number === g)).map(g => ({ value: g, label: `${phoneText(g)}, not yours any more` }))]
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
      {turns && <MultiSelect aria-label="Numbers that take turns" options={options.map(o => { const n = shown.find(x => x.number === o.value); return n?.label ? { value: o.value, label: n.label + whose(n), hint: phoneText(n.number) } : o })} value={value ?? []} onChange={v => onChange(v.length ? v : undefined)} placeholder="Choose the numbers" />}
      {gone.length > 0
        ? <p role="alert" className="flex gap-1.5 text-xs text-pretty text-warning"><TriangleAlert className="mt-px size-3.5 shrink-0" />{gone.map(phoneText).join(', ')} {gone.length > 1 ? 'are' : 'is'} not one of your numbers any more, so nothing goes out from {gone.length > 1 ? 'them' : 'it'}. Choose another one.</p>
        : <p className="text-xs text-pretty text-muted-foreground">{turns ? 'One person always hears from the same number.' : value?.length ? 'Also for people who wrote to another one of your numbers.' : 'People who wrote to or called another one of your numbers hear from that one.'}</p>}
    </div>
  )
}
