import { useQuery } from '@tanstack/react-query'
import { UsersRound } from 'lucide-react'
import { useState } from 'react'
import { teamOfOne } from '@shared/booking'
import { FIRST_ID, type CalendarTeam, type Shares } from '@shared/team'
import type { Calendar } from '@shared/types'
import { DateTimePicker } from '@/components/app/date-time'
import { PeopleSelect, PeopleShare, PersonAvatar, PersonName, PersonPicker, sharesAddUp, usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { blurOnEnter, Line, Stack } from '@/features/settings/calendar-rows'
import { api } from '@/lib/api'
import { useMe } from '@/lib/queries'

/** Who a type is with. Nobody chose: the first person, as before there was a team. */
export const teamOf = (type: Calendar): CalendarTeam => type.team ?? teamOfOne(FIRST_ID)
/** With this person and nobody else, so it is a page of their own. */
export const withOnly = (type: Calendar, id: string | undefined) => { const { people } = teamOf(type); return people !== 'everyone' && people.length === 1 && people[0].id === id }
/** "Kim", "Kim or Lee", "Kim, Lee and Jo", "everybody in the team". Nothing while you work alone. */
export function useWithWords() {
  const { team, callIt } = usePeople()
  return (type: Calendar) => { const { mode, people } = teamOf(type), names = people === 'everyone' ? [] : people.map(p => callIt(p.id)).filter(Boolean).map(n => (n === 'You' ? 'you' : n)); return !team.length ? '' : people === 'everyone' ? (mode === 'together' ? 'everybody in the team' : 'anybody in the team') : new Intl.ListFormat('en', { type: mode === 'shared' ? 'disjunction' : 'conjunction' }).format(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names) }
}
export function TypeFaces({ type }: { type: Calendar }) {
  const { team, me } = usePeople(), { people } = teamOf(type)
  if (!team.length || withOnly(type, me.id)) return null
  return people === 'everyone' ? <span className="grid size-5 place-items-center rounded-full bg-muted text-muted-foreground" title="Everybody in the team"><UsersRound className="size-3" /></span> : <span className="flex shrink-0 -space-x-1">{people.slice(0, 3).map(p => <PersonAvatar key={p.id} id={p.id} alone className="ring-1 ring-background" />)}</span>
}

type Props = { type: Calendar; onChange: (patch: Partial<Calendar>) => void }
/** Changes some of it. A type nobody touched starts from the first person. */
const use = ({ type, onChange }: Props) => { const t = teamOf(type); return { t, set: (patch: Partial<CalendarTeam>) => onChange({ team: { ...t, ...patch } }) } }
const MODES: Record<CalendarTeam['mode'], string> = { one: 'One teammate', shared: 'One of several', together: 'All together' }
const small = 'h-auto p-0 text-[13px] text-foreground'

/** "Who is it with?" Three choices, and then only who. Everything else is set already and waits under More options. */
export function WithWhom(props: Props) {
  const { t, set } = use(props), { team, me } = usePeople(), role = useMe()?.role, words = useWithWords(), [draft, setDraft] = useState<Shares | null>(null)
  if (!team.length) return null
  // Putting others into a type is for admins. Whoever may set types up makes their own.
  if (role === 'member') return <Stack label="Who is it with?">{() => <p className="text-pretty text-muted-foreground">{withOnly(props.type, me.id) ? 'With you.' : `With ${words(props.type)}. An admin can change that.`}</p>}</Stack>
  const all = t.people === 'everyone', list = t.people === 'everyone' ? [] : t.people, one = list[0]?.id ?? me.id
  // Their place and how important they are stay with them, whoever else comes or goes.
  const choose = (people: Shares) => people === 'everyone' ? people : (people.length ? people : [{ id: me.id, share: 1 }]).map(p => ({ ...list.find(x => x.id === p.id), ...p }))
  const save = (people: Shares) => { if (sharesAddUp(people)) { setDraft(null); set({ people: choose(people) }) } else setDraft(people) }
  const pick = (ids: string[] | 'everyone') => save(ids === 'everyone' ? ids : ids.map(id => ({ id, share: 1 })))
  const ids = all ? 'everyone' as const : list.map(p => p.id)
  return (
    <div className="flex flex-col gap-2">
      <Stack label="Who is it with?">{id => (
        <Select value={t.mode} onValueChange={mode => set({ mode: mode as CalendarTeam['mode'], ...(mode === 'one' && { people: [{ id: one, share: 1 }] }) })}>
          <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(MODES).map(([k, text]) => <SelectItem key={k} value={k}>{text}</SelectItem>)}</SelectContent>
        </Select>
      )}</Stack>
      {t.mode === 'shared' && <p className="-mt-0.5 text-[13px] text-muted-foreground">Also called round robin.</p>}
      {t.mode === 'one' ? <PersonPicker aria-label="Teammate" value={one} nobody={false} onChange={id => { if (id) set({ people: [{ id, share: 1 }] }) }} />
        : t.mode === 'together' ? <><PeopleSelect value={ids} onChange={pick} /><p className="text-[13px] text-pretty text-muted-foreground">Only times when all of them are free.</p></>
        : t.shareBy === 'free' ? <>
          <PeopleSelect value={ids} onChange={pick} />
          <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground"><span>Whoever is free gets it</span><Button variant="link" size="sm" className={small} onClick={() => set({ shareBy: 'even' })}>Take turns instead</Button></div>
        </> : <>
          <PeopleShare value={draft ?? t.people} onChange={save} />
          <Button variant="link" size="sm" className={`${small} self-start`} onClick={() => { setDraft(null); set({ shareBy: 'free', ...(!all && { people: list.map(p => ({ ...p, share: 1 })) }) }) }}>Whoever is free instead</Button>
        </>}
    </div>
  )
}

const PRIORITY = { 1: 'First', 2: 'As usual', 3: 'Last' } as const
/** The rest of it, under More options. */
export function WithMore(props: Props) {
  const { t, set } = use(props), { team, me, by, callIt } = usePeople(), role = useMe()?.role
  if (!team.length || (role === 'member' && !withOnly(props.type, me.id))) return null
  const shared = t.mode === 'shared', tick = (key: 'assignedFirst' | 'assignContact' | 'keepPerson' | 'guestPicks', label: string, text: string) => <Line label={label} text={text}><Switch aria-label={label} checked={t[key]} onCheckedChange={on => set({ [key]: on })} /></Line>
  const change = (id: string, patch: { priority?: 1 | 2 | 3; place?: string }) => { if (t.people !== 'everyone') set({ people: t.people.map(p => (p.id === id ? { ...p, ...patch } : p)) }) }
  return (
    <>
      <div className="flex flex-col divide-y rounded-lg border">
        {shared && tick('assignedFirst', 'Their own teammate first', 'Whoever has the contact already gets it, if they are free then.')}
        {tick('assignContact', 'The contact becomes theirs', 'Only when nobody has the contact yet.')}
        {shared && tick('keepPerson', 'Stays with the same teammate', 'When a guest moves it, only the times of that teammate are open.')}
        {shared && tick('guestPicks', 'Guests may choose the teammate', 'Shows their names on the booking page.')}
      </div>
      {t.mode !== 'one' && t.people !== 'everyone' && t.people.length > 1 && (
        <div className="flex flex-col divide-y rounded-lg border">
          {t.people.filter(p => by(p.id)).map(p => (
            <div key={p.id} className="flex flex-wrap items-center gap-2 px-3.5 py-2">
              <PersonName id={p.id} className="min-w-28 flex-1" />
              {shared && t.shareBy === 'free' && <Select value={String(p.priority ?? 2)} onValueChange={v => change(p.id, { priority: Number(v) as 1 | 2 | 3 })}><SelectTrigger size="sm" className="w-28" aria-label={`When ${callIt(p.id)} is asked`}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(PRIORITY).map(([k, text]) => <SelectItem key={k} value={k}>{text}</SelectItem>)}</SelectContent></Select>}
              {shared && <Input key={p.place} defaultValue={p.place ?? ''} aria-label={`Place or link of ${callIt(p.id)}`} placeholder="Own place or link" className="h-8 w-44 max-sm:w-full" onKeyDown={blurOnEnter} onBlur={e => { const place = e.target.value.trim(); if (place !== (p.place ?? '')) change(p.id, { place }) }} />}
            </div>
          ))}
        </div>
      )}
      <Missing type={props.type} />
    </>
  )
}

/** "Why is this time missing?", teammate by teammate. */
function Missing({ type }: { type: Calendar }) {
  const [at, setAt] = useState<number | null>(null), { callIt } = usePeople()
  const { data } = useQuery({ queryKey: ['appointments', 'why', type.id, at], queryFn: () => api.get<{ memberId: string; why: string | null }[]>(`/calendars/${type.id}/why?at=${at}`), enabled: at !== null })
  return (
    <div className="flex flex-col gap-2">
      <Stack label="Why is a time missing?">{() => <DateTimePicker value={at} onChange={setAt} placeholder="Pick the time" />}</Stack>
      {at !== null && data && <ul className="flex flex-col gap-1.5 text-[13px]">{data.length ? data.map(d => <li key={d.memberId} className="flex items-start gap-2"><PersonAvatar id={d.memberId} /><span className="min-w-0"><b className="font-medium">{callIt(d.memberId)}</b> <span className="text-muted-foreground">{d.why ?? (callIt(d.memberId) === 'You' ? 'are free then' : 'is free then')}</span></span></li>) : <li className="text-muted-foreground">Nobody it is with can be booked right now.</li>}</ul>}
    </div>
  )
}
