import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import type { GoogleCalendarView } from '@shared/booking'
import type { Calendar } from '@shared/types'
import { GoogleLogo } from '@/components/app/brand-logo'
import { MultiSelect } from '@/components/app/multi-select'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useGoogleCalendars } from '@/features/calendar/booking-links'
import { useGo } from '@/features/needs/use-need'
import { api, showError } from '@/lib/api'
import { useMailboxes } from '@/lib/queries'
import { Heading, Stack } from './calendar-rows'
import { patchMailbox } from './google-account'
import { openGoogle, SignInStatus, useGoogle } from './google-sign-in'

/** Which of the owner's Google calendars count, from every account that shares its calendar. */
export function GoogleCalendars() {
  const qc = useQueryClient(), go = useGo()
  const { data: google } = useGoogle(), { data: accounts } = useMailboxes(), { data: list } = useGoogleCalendars()
  const { data: access } = useQuery({ queryKey: ['calendars', 'google', 'access'], queryFn: () => api.get<{ connected: boolean; all: boolean; ask?: string }>('/calendars/google/access') })
  const flip = async (g: GoogleCalendarView, on: boolean) => {
    qc.setQueryData<GoogleCalendarView[]>(['calendars', 'google'], old => old?.map(x => (x.id === g.id ? { ...x, on } : x)))
    try { await api.patch(`/calendars/google/${encodeURIComponent(g.id)}`, { on }) } catch (err) { showError(err); void qc.invalidateQueries({ queryKey: ['calendars', 'google'] }) }
  }
  const share = (id: string, email: string, allowed: boolean) => (allowed ? void patchMailbox(id, { syncCalendar: true }) : openGoogle({ account: id, email, calendar: true }))
  const others = accounts?.filter(m => m.connected && !m.syncCalendar) ?? [], owners = [...new Set(list?.map(g => g.account))], closed = google?.app.personal
  const cut = access?.ask ? accounts?.find(m => m.id === access.ask) : undefined
  return (
    <section className="flex flex-col gap-3">
      <Heading title="Your Google calendars" text="Choose the ones that count. Their events show on your calendar, and nobody can book over them." />
      <SignInStatus />
      {!google || !accounts || !list ? <Skeleton className="h-12" />
        : !accounts.length ? <Note text="Connect Google, and booked times stay clear of everything in your calendar."><Button variant="outline" size="sm" onClick={() => go('google_calendar')}><GoogleLogo className="size-4" />Connect Google</Button></Note>
        : (
          <>
            {list.length > 0 && (
              <MultiSelect aria-label="Your Google calendars" placeholder="None of them" value={list.filter(g => g.on).map(g => g.id)} onChange={ids => { for (const g of list) if (g.on !== ids.includes(g.id)) void flip(g, !g.on) }}
                options={list.map(g => ({ value: g.id, label: g.name, color: g.color ?? 'var(--muted-foreground)', group: owners.length > 1 ? g.account : undefined, hint: g.home && owners.length > 1 ? `${g.primary ? 'Main calendar, gets' : 'Gets'} new appointments` : g.primary ? 'Main calendar' : undefined }))} />
            )}
            {!list.length && others.length === 1 ? <Note text={`The calendar of ${others[0].email} is not used, so your Google events do not block any times.`}><Button variant="outline" size="sm" onClick={() => share(others[0].id, others[0].email, others[0].calendarAllowed)}>Use its calendar</Button></Note>
              : (others.length > 0 || !closed) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {!list.length && <p className="min-w-52 flex-1 text-[13px] text-pretty text-muted-foreground">No account shares its calendar yet, so your Google events do not block any times.</p>}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><Plus />{list.length ? 'Another account' : 'Use a calendar'}</Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="max-h-80 max-w-80">
                      {others.map(m => <DropdownMenuItem key={m.id} onSelect={() => share(m.id, m.email, m.calendarAllowed)}><span className="truncate">{m.email}</span></DropdownMenuItem>)}
                      {others.length > 0 && !closed && <DropdownMenuSeparator />}
                      {!closed && <DropdownMenuItem onSelect={() => openGoogle({ calendar: true })}>One that is not connected yet</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
          </>
        )}
      {cut && <Note text={`Google only shows the CRM the main calendar of ${cut.email} so far. Sign in once more and tick every box to use the others.`}><Button variant="outline" size="sm" onClick={() => openGoogle({ account: cut.id, email: cut.email, calendar: true })}>Show the others</Button></Note>}
    </section>
  )
}
const Note = ({ text, children }: { text: string; children: React.ReactNode }) => <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-lg border border-dashed px-4 py-3"><p className="min-w-52 flex-1 text-[13px] text-pretty text-muted-foreground">{text}</p>{children}</div>

/** Where the appointments of one type go in Google, and what keeps a time from being offered. */
export function GoogleForType({ type, onChange }: { type: Calendar; onChange: (patch: Partial<Calendar>) => void }) {
  const { data: list } = useGoogleCalendars()
  if (!list?.length) return null
  const on = list.filter(g => g.on), writable = list.filter(g => g.canWrite), home = list.find(g => g.home)!.id
  // Two accounts can have a calendar called "Family".
  const several = new Set(list.map(g => g.account)).size > 1, nameOf = (g: GoogleCalendarView) => (several && !g.primary ? `${g.name} (${g.account})` : g.name)
  const known = type.conflictIds?.filter(id => list.some(g => g.id === id))
  const value = !type.conflictIds || (type.conflictIds.length && !known!.length) ? 'all' : known!.length ? 'some' : 'none'
  return (
    <div className="flex flex-col gap-4">
      <Stack label="Add appointments to">{id => (
        <Select value={writable.some(g => g.id === type.googleCalendarId) ? type.googleCalendarId! : home} onValueChange={v => onChange({ googleCalendarId: v === home ? null : v })}>
          <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger><SelectContent>{writable.map(g => <SelectItem key={g.id} value={g.id}>{nameOf(g)}</SelectItem>)}</SelectContent>
        </Select>
      )}</Stack>
      <div className="flex flex-col gap-2">
        <Stack label="Do not book over events in">{id => (
          <Select value={value} onValueChange={v => onChange({ conflictIds: v === 'all' ? null : v === 'none' ? [] : on.slice(0, 1).map(g => g.id) })}>
            <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Every Google calendar that counts</SelectItem>{on.length > 0 && <SelectItem value="some">Only some of them</SelectItem>}<SelectItem value="none">None, ignore Google</SelectItem></SelectContent>
          </Select>
        )}</Stack>
        {value === 'some' && <MultiSelect aria-label="Calendars that keep a time free" options={list.filter(g => g.on || known!.includes(g.id)).map(g => ({ value: g.id, label: nameOf(g), hint: g.on ? undefined : 'Does not count right now', color: g.color ?? 'var(--muted-foreground)' }))} value={known!} onChange={conflictIds => onChange({ conflictIds })} placeholder="Choose calendars" />}
      </div>
    </div>
  )
}
