import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ChevronDown, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Voicemail } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { Call } from '@shared/types'
import type { Writing } from '@shared/calls'
import type { RecentCall } from '@shared/views'
import { ContactAvatar } from '@/components/app/contact'
import { PersonAvatar, usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { CommandItem } from '@/components/ui/command'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { api, qs } from '@/lib/api'
import { useNow } from '@/hooks/use-now'
import { duration, phoneText, shortWhen } from '@/lib/format'
import { useConnections, usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { shortName, useWhichNumber } from './numbers'
import { OnItsWay, PlayBar, PlayButton, useOnItsWay, useSound, WrittenCall } from './recording'
import type { DialTarget } from './phone-provider'

const PAGE = 50, ALL = 'all'
const isMissed = (c: RecentCall) => c.direction === 'in' && ['missed', 'voicemail', 'busy', 'no_answer', 'canceled'].includes(c.status)
const ENDED: Partial<Record<RecentCall['status'], [string | undefined, string]>> = { voicemail: ['Voicemail', 'No answer'], no_answer: [undefined, 'No answer'], busy: [undefined, 'Busy'], failed: [undefined, 'Failed'], canceled: [undefined, 'Canceled'], ringing: ['Ringing', 'Ringing'], in_progress: ['Going on now', 'Going on now'] }
const Icon = ({ call: c }: { call: RecentCall }) => { const Is = c.status === 'voicemail' ? Voicemail : isMissed(c) ? PhoneMissed : c.direction === 'out' ? PhoneOutgoing : PhoneIncoming; return <Is className={cn('size-3', isMissed(c) && 'text-destructive')} /> }

/** Which calls the log shows. Whose and which number stay as they were chosen. */
export function useCallLog(search: string) {
  // Draws the calls again as time passes.
  useNow()
  const { me, team } = usePeople(), numbers = useConnections().data?.phone.numbers ?? []
  const [whose, setWhose] = usePref('recent_calls', 'mine'), [number, setNumber] = usePref('recent_calls_number', ALL), [missed, setMissed] = useState(false)
  const who = !me || whose === ALL ? undefined : whose === 'mine' || !team.some(p => p.id === whose) ? 'me' : whose, on = numbers.length > 1 && numbers.some(n => n.number === number) ? number : undefined
  const { data, isPending, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['calls', 'log', { who, on, missed, search }], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam: before }) => api.get<RecentCall[]>(`/phone/calls${qs({ who, number: on, missed: missed ? 1 : undefined, search: search || undefined, limit: PAGE, before })}`), getNextPageParam: last => (last.length === PAGE ? last.at(-1)!.id : undefined), placeholderData: prev => prev,
  })
  return { calls: data?.pages.flat().filter(c => c.phone) ?? [], isPending, more: hasNextPage ? () => void fetchNextPage() : undefined, narrowed: missed || !!on, filters: { me, team, numbers, whose: who === undefined ? ALL : who, setWhose, number: on ?? ALL, setNumber, missed, setMissed } }
}
type Filters = ReturnType<typeof useCallLog>['filters']

function Choice({ label, value, options, onChange, onClosed }: { label: string; value: string; options: { value: string; name: string; face?: ReactNode }[]; onChange: (value: string) => void; onClosed: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="xs" aria-label={`${label}: ${options.find(o => o.value === value)?.name}. Change it`} className="min-w-0 shrink text-muted-foreground"><span className="truncate">{options.find(o => o.value === value)?.name}</span><ChevronDown /></Button></DropdownMenuTrigger>
      {/* Above the phone window, which floats over everything else. */}
      <DropdownMenuContent align="end" className="z-[70] max-h-80 max-w-72" onCloseAutoFocus={e => { e.preventDefault(); onClosed() }}>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>{options.map(o => <DropdownMenuRadioItem key={o.value} value={o.value}>{o.face}<span className="truncate tabular-nums">{o.name}</span></DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export function LogFilters({ filters: { me, team, numbers, whose, setWhose, number, setNumber, missed, setMissed }, onClosed }: { filters: Filters; onClosed: () => void }) {
  return (
    <div role="group" aria-label="Which calls" className="flex items-center gap-1 border-b px-2 py-1.5">
      {([[false, 'All'], [true, 'Missed']] as const).map(([on, name]) => <Button key={name} type="button" variant={missed === on ? 'secondary' : 'ghost'} size="xs" aria-pressed={missed === on} onClick={() => { setMissed(on); onClosed() }}>{name}</Button>)}
      <span className="ml-auto flex min-w-0">
        {numbers.length > 1 && <Choice label="Number" value={number} onChange={setNumber} onClosed={onClosed} options={[{ value: ALL, name: 'All numbers' }, ...numbers.map(n => ({ value: n.number, name: shortName(n) }))]} />}
        {me && <Choice label="Whose calls" value={whose} onChange={v => setWhose(v === 'me' ? 'mine' : v)} onClosed={onClosed} options={[{ value: 'me', name: 'Yours', face: <PersonAvatar id={me.id} /> }, { value: ALL, name: "Everybody's" }, ...team.filter(p => p.id !== me.id && p.status !== 'invited').map(p => ({ value: p.id, name: p.name, face: <PersonAvatar id={p.id} /> }))]} />}
      </span>
    </div>
  )
}

/** One call. A click on it or Enter calls them, the buttons play and open it. */
export function CallLine({ call: c, onCall }: { call: RecentCall; onCall: (target: DialTarget) => void }) {
  const { me, callIt } = usePeople(), which = useWhichNumber()(c.line), sound = useSound(c.recordingFileId, c.durationSec), [open, setOpen] = useState(false), [bar, setBar] = useState(false)
  // Somebody you do not see.
  const title = c.name || (c.of !== undefined && !c.contactId ? (c.of ? `A contact of ${callIt(c.of)}'s` : 'A contact nobody has yet') : null), what = c.status === 'voicemail' ? 'voicemail' : 'recording', coming = useOnItsWay(c, c.line), more = !!(c.written || c.writing || c.notes || which || coming)
  return (
    <>
      <CommandItem value={c.id} className="group/row py-1" onSelect={() => onCall({ phone: c.phone, contactId: c.contactId || null, name: c.name || null })}>
        {c.name ? <ContactAvatar name={c.name} className="size-7" /> : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted"><Phone /></span>}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5"><span className={cn('truncate', isMissed(c) && 'text-destructive')}>{title ?? phoneText(c.phone)}</span>{c.memberId && c.memberId !== me?.id && <PersonAvatar id={c.memberId} alone className="size-4" />}</span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums"><Icon call={c} /><span className="truncate">{[title && title !== phoneText(c.phone) && phoneText(c.phone), ENDED[c.status]?.[c.direction === 'in' ? 0 : 1], c.durationSec > 0 && duration(c.durationSec)].filter(Boolean).join(' · ') || 'Not named yet'}</span></span>
          {c.found && <span className="block truncate text-xs text-muted-foreground italic">{c.found}</span>}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-data-[selected=true]/row:hidden">{shortWhen(c.startedAt)}</span>
        <span className="hidden shrink-0 items-center gap-1 text-xs group-data-[selected=true]/row:flex"><Phone className="size-3.5 text-foreground" />Call</span>
        {/* Neither a click nor Enter in here calls. */}
        <span className="-mr-1 flex w-16 shrink-0 justify-end" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation() }}>
          {c.recordingFileId && <PlayButton sound={{ ...sound, toggle: () => { setBar(true); sound.toggle() } }} what={what} />}
          {more && <Button type="button" variant="ghost" size="icon-sm" aria-label={open ? 'Close' : 'Transcript and notes'} aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown className={cn('transition-transform', open && 'rotate-180')} /></Button>}
        </span>
      </CommandItem>
      {(bar || (open && c.recordingFileId)) && <div className="flex py-1 pr-2 pl-11"><PlayBar sound={sound} /></div>}
      {open && <Opened call={c} which={which} coming={coming} sound={c.recordingFileId ? { ...sound, playFrom: sec => { setBar(true); sound.playFrom(sec) } } : undefined} />}
    </>
  )
}
function Opened({ call: c, which, coming, sound }: { call: RecentCall; which?: string; coming: boolean; sound?: ReturnType<typeof useSound> }) {
  const { data } = useQuery({ queryKey: ['calls', c.id], queryFn: () => api.get<Call & { writing?: Writing }>(`/phone/calls/${c.id}`), enabled: !!(c.written || c.writing) })
  return (
    <div className="space-y-2.5 pt-1 pr-2 pb-3 pl-11">
      {which && <p className="text-xs text-muted-foreground">{c.direction === 'in' ? 'Called' : 'Called from'} {which}</p>}
      {c.notes && <p className="text-[13px] whitespace-pre-wrap">{c.notes}</p>}
      {coming && <OnItsWay />}
      {data ? <WrittenCall call={data} them={c.name || phoneText(c.phone)} sound={sound} /> : (c.written || c.writing) && <Spinner className="size-3.5 text-muted-foreground" />}
    </div>
  )
}
