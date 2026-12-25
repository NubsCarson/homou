import { useCalendarController, type EventInput } from '@fullcalendar/react'
import { format, isSameDay, isSameMonth, isSameYear } from 'date-fns'
import { CalendarCog, CalendarX, ChevronLeft, ChevronRight, Plus, SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { AppointmentView, GoogleEvent } from '@shared/types'
import { MultiSelect, type MultiOption } from '@/components/app/multi-select'
import { EmptyState, Page } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Calendar as MonthPicker } from '@/components/ui/calendar'
import { Checkbox } from '@/components/ui/checkbox'
import { Kbd } from '@/components/ui/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BookDialog } from '@/features/calendar/book-dialog'
import { BookingLinks, useGoogleCalendars } from '@/features/calendar/booking-links'
import { useAppointment, useAppointmentActions, useAppointments, useBookingRules, useGoogleEvents } from '@/features/calendar/data'
import { EventCard } from '@/features/calendar/event-card'
import { clashOf, closedHours, isLive, openHours } from '@/features/calendar/hours'
import { Schedule } from '@/features/calendar/schedule'
import { useIsMobile } from '@/hooks/use-mobile'
import { useSearchParams } from '@/hooks/use-search-params'
import { useWide } from '@/hooks/use-wide'
import { showError } from '@/lib/api'
import { useAccount, useCalendars, useConnections, usePref } from '@/lib/queries'
import { windowRoom } from '@/lib/window-room'

const VIEWS = [
  { id: 'timeGridDay', label: 'Day', key: 'd' }, { id: 'timeGridWeek', label: 'Week', key: 'w' }, { id: 'dayGridMonth', label: 'Month', key: 'm' }, { id: 'agenda', label: 'Agenda', key: 'a' },
]
const CANCELLED = 'cancelled', MINUTE = 60_000
/** Each Google calendar can be hidden on its own. The main one carries no id. */
const googleKey = (id: string | null) => (!id || id === 'main/primary' ? 'google' : `google:${id}`)
type Booking = { open: boolean; startAt?: number; endAt?: number; day?: number; appointmentId?: string }

/** "December 2026", "Dec 20 to 26", "Dec 27 to Jan 2, 2027" */
function rangeTitle(view: string, start: Date, end: Date, isMobile: boolean) {
  if (view === 'dayGridMonth') return format(start, isMobile ? 'MMM yyyy' : 'MMMM yyyy')
  if (view === 'timeGridDay') return format(start, isMobile ? 'EEE, MMM d' : 'EEE, MMM d, yyyy')
  return `${format(start, 'MMM d')} to ${format(end, (isSameMonth(start, end) ? 'd' : 'MMM d') + (isMobile || isSameYear(end, Date.now()) ? '' : ', yyyy'))}`
}

export default function CalendarPage() {
  const isMobile = useIsMobile()
  const [view, setView, loading] = usePref(isMobile ? 'calendar_view_small' : 'calendar_view', isMobile ? 'timeGridDay' : 'timeGridWeek')
  const { data: account, isError, refetch } = useAccount()
  const { data: calendars, isError: noTypes, refetch: refetchTypes } = useCalendars()
  if (isError || noTypes) return <Page title="Calendar"><EmptyState icon={CalendarX} title="Your calendar did not load"><Button variant="outline" onClick={() => { void refetch(); void refetchTypes() }}>Try again</Button></EmptyState></Page>
  if (loading || !account || !calendars) return <Page title="Calendar">{null}</Page>
  return <CalendarScreen key={isMobile ? 'small' : 'wide'} isMobile={isMobile} savedView={view} onView={setView} />
}

function CalendarScreen({ isMobile, savedView, onView }: { isMobile: boolean; savedView: string; onView: (view: string) => void }) {
  const controller = useCalendarController()
  const [params, setParams] = useSearchParams()
  const { data: account } = useAccount()
  const { data: calendars = [] } = useCalendars()
  const { data: connections } = useConnections()
  const { data: rules } = useBookingRules()
  const [hidden, setHidden] = usePref<string[]>('calendar_hidden', [CANCELLED])
  const [range, setRange] = useState<{ from: number; to: number } | null>(null)
  const [booking, setBooking] = useState<Booking>({ open: false })
  const { data: appointments, isError, refetch } = useAppointments(range ?? {}, !!range)
  const { data: google } = useGoogleEvents(range ?? { from: 0, to: 0 }, !!range)
  const { move } = useAppointmentActions()
  const view = controller.view
  const viewId = view?.type ?? savedView

  const setParam = (values: Record<string, string | null>) => {
    const now = new URLSearchParams(location.search)
    if (Object.entries(values).every(([k, v]) => now.get(k) === v)) return
    setParams(prev => {
      const next = new URLSearchParams(prev)
      for (const [k, v] of Object.entries(values)) if (v) next.set(k, v); else next.delete(k)
      return next
    }, { replace: true })
  }

  const openId = params.get('appointment')
  const opened = useAppointment(openId?.startsWith('g:') ? null : openId)
  const openAppt = openId ? appointments?.find(a => a.id === openId) ?? opened.data : undefined
  const openGoogle = openId ? google?.find(g => `g:${g.id}` === openId) : undefined
  // An old link, for example from the notifications. One that was here a moment ago has just been deleted, which is no error.
  useEffect(() => { if (opened.error) { if (!opened.data) showError(opened.error); setParam({ appointment: null }) } }, [opened.error])
  // A link to one appointment goes to its day first, so its card has something to sit next to.
  const [initialDate] = useState(() => params.get('date') ?? undefined)
  const jumped = useRef(!openId || !!params.get('date'))
  useEffect(() => {
    if (jumped.current || !opened.data) return
    jumped.current = true
    controller.gotoDate(opened.data.startAt)
    const wait = setTimeout(() => document.querySelector(`[data-event-id="${CSS.escape(opened.data.id)}"]`)?.scrollIntoView({ block: 'center' }), 100)
    return () => clearTimeout(wait)
  }, [opened.data, controller])

  const shown = useMemo(() => calendars.filter(c => !hidden.includes(c.id)), [calendars, hidden])
  const events = useMemo(() => {
    const list: EventInput[] = []
    if (range && account && rules && viewId.startsWith('timeGrid')) {
      const open = openHours(shown.filter(c => c.active), rules.daysOff, range.from, range.to, account.timezone)
      for (const [start, end] of closedHours(open, range.from, range.to)) list.push({ id: `closed-${start}`, start, end, display: 'background' })
    }
    for (const a of appointments ?? []) if (a.id === openId || (!hidden.includes(a.calendarId) && (isLive(a.status) || !hidden.includes(CANCELLED)))) list.push({ id: a.id, title: a.contactName ?? a.title, start: a.startAt, end: a.endAt, color: a.calendarColor, editable: isLive(a.status), extendedProps: { appt: a, clash: clashOf(a, appointments, google, calendars)?.title } })
    for (const g of google ?? []) if (!hidden.includes(googleKey(g.calendarId))) list.push({ id: `g:${g.id}`, title: g.title, start: g.startAt, end: g.endAt, allDay: g.allDay, editable: false, extendedProps: { google: g } })
    return list
  }, [appointments, google, hidden, shown, range, account, rules, viewId, openId, calendars])

  const newBooking = (when: Omit<Booking, 'open'> = {}) => setBooking({ open: true, ...when })
  const bookHere = () => { const date = controller.getDate(); newBooking(viewId === 'timeGridDay' && date && date.getTime() > Date.now() ? { day: date.getTime() } : {}) }
  const closedAt = useRef(0)
  const closeCard = () => { closedAt.current = Date.now(); setParam({ appointment: null }) }
  const drop = ({ event, revert }: { event: { extendedProps: Record<string, any>; start: Date | null; end: Date | null }; revert: () => void }) => { if (event.start && event.end) void move(event.extendedProps.appt as AppointmentView, event.start.getTime(), event.end.getTime(), { appointments, google }).then(moved => { if (!moved) revert() }) }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = e => {
    if (e.metaKey || e.ctrlKey || e.altKey || booking.open || document.querySelector('[role=dialog], [role=menu], [role=alertdialog]')) return
    const key = e.key.toLowerCase(), next = VIEWS.find(v => v.key === key), on = e.target as HTMLElement
    // In the month and on the view buttons, the arrows move between those.
    if (on.closest('input, textarea, select, [contenteditable=true]') || (key.startsWith('arrow') && on.closest('[data-slot=calendar], [data-slot=toggle-group]'))) return
    if (next) controller.changeView(next.id)
    else if (key === 't') controller.today()
    else if (key === 'arrowleft') controller.prev()
    else if (key === 'arrowright') controller.next()
    else if (key === 'c') bookHere()
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Start a little above the working day, or above an earlier appointment so it is not missed.
  const hours = [...shown.flatMap(c => Object.values(c.availability).flat().map(r => Number(r.start.slice(0, 2)))), ...(appointments ?? []).filter(a => isLive(a.status)).map(a => new Date(a.startAt).getHours())]
  const scrollTime = { minutes: Math.max(0, Math.min(8, ...hours) * 60 - 75) }
  const scrolled = useRef(false)
  useEffect(() => {
    if (scrolled.current || !appointments) return
    scrolled.current = true
    view?.calendar.scrollToTime(scrollTime)
  }, [appointments])
  const title = view ? rangeTitle(viewId, view.currentStart, new Date(view.currentEnd.getTime() - 1), isMobile) : 'Calendar'
  const showsToday = !!view && view.currentStart <= new Date() && new Date() < view.currentEnd
  const side = (
    <SidePanel date={controller.getDate() ?? new Date()} onDate={d => controller.gotoDate(d)} hidden={hidden} onHidden={setHidden} withGoogle={!!connections?.google.calendar || !!google?.length} timezone={account!.timezone} />
  )
  const navigate = (
    <div className="flex items-center gap-1 max-sm:gap-0">
      <Hint label="Today" shortcut="T">{isMobile
        // The date of today, so that the title beside it has room.
        ? <Button variant="outline" size="icon-sm" className="text-[13px] tabular-nums" aria-label="Today" onClick={() => controller.today()} aria-current={showsToday || undefined}>{new Date().getDate()}</Button>
        : <Button variant="outline" size="sm" onClick={() => controller.today()} aria-current={showsToday || undefined}>Today</Button>}</Hint>
      <Hint label="Earlier" shortcut="←"><Button variant="ghost" size="icon-sm" aria-label="Earlier" onClick={() => controller.prev()}><ChevronLeft /></Button></Hint>
      <Hint label="Later" shortcut="→"><Button variant="ghost" size="icon-sm" aria-label="Later" onClick={() => controller.next()}><ChevronRight /></Button></Hint>
    </div>
  )
  const views = (
    <ToggleGroup type="single" variant="outline" size="sm" value={viewId} onValueChange={v => { if (v) controller.changeView(v) }} aria-label="View">
      {VIEWS.map(v => <ToggleGroupItem key={v.id} value={v.id} title={`${v.label} (${v.key.toUpperCase()})`} className="font-normal data-[state=on]:font-medium">{v.label}</ToggleGroupItem>)}
    </ToggleGroup>
  )
  // What does not fit into the top bar has a line of its own.
  const [room] = useState(() => windowRoom('right')), box = useRef<HTMLDivElement>(null), tight = !useWide(box, 628 + room) || isMobile
  const filter = <Popover><PopoverTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Choose a date and what to show"><SlidersHorizontal /></Button></PopoverTrigger><PopoverContent align="end" className="w-auto p-0">{side}</PopoverContent></Popover>
  return (
    <Page flush columns title={title} toolbar={tight ? <>{views}<div className="ml-auto flex items-center gap-0.5"><BookingLinks compact />{filter}</div></> : undefined}
      actions={<>{navigate}{!tight && <>{views}<BookingLinks /><div className="@4xl:hidden">{filter}</div></>}<Hint label="Book an appointment" shortcut="C"><Button size="sm" onClick={bookHere} aria-label="Book an appointment"><Plus /><span className="@max-2xl:hidden">Book</span></Button></Hint></>}>
      <div ref={box} className="@container flex h-full min-h-0">
        <aside className="glass-pane hidden w-64 shrink-0 overflow-y-auto border-r @4xl:block">{side}</aside>
        <div className="glass-work flex min-w-0 flex-1 flex-col overflow-clip">
          {isError && <div role="alert" className="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-destructive">Your appointments could not be loaded.<Button variant="outline" size="xs" onClick={() => refetch()}>Try again</Button></div>}
          <div className="min-h-0 flex-1"><Schedule
            controller={controller} initialView={savedView} initialDate={initialDate} events={events} scrollTime={scrollTime}
            allDaySlot={viewId.startsWith('timeGrid') && !!google?.some(g => g.allDay && !hidden.includes(googleKey(g.calendarId)))}
            datesSet={({ view: v }) => {
              setRange({ from: v.activeStart.getTime(), to: v.activeEnd.getTime() })
              if (v.type !== savedView) onView(v.type)
              const day = v.calendar.getDate()
              setParam({ date: isSameDay(day, Date.now()) ? null : format(day, 'yyyy-MM-dd') })
            }}
            select={({ start, end, allDay, view: v }) => {
              v.calendar.unselect()
              // A click that only closed the open card should not start a booking.
              if (Date.now() - closedAt.current < 250) return
              if (allDay) return newBooking({ day: start.getTime() })
              newBooking({ startAt: start.getTime(), endAt: end.getTime() - start.getTime() > 30 * MINUTE ? end.getTime() : undefined })
            }}
            eventClick={({ event, jsEvent }) => { jsEvent.preventDefault(); if (event.display !== 'background') setParam({ appointment: event.id }) }}
            eventDrop={drop} eventResize={drop}
            noEventsContent={() => <div className="flex flex-col items-center gap-3 p-8 text-center"><p className="text-muted-foreground">Nothing booked in these 30 days.</p><Button variant="outline" size="sm" onClick={() => newBooking()}><Plus />Book an appointment</Button></div>}
          /></div>
        </div>
      </div>
      <EventCard eventId={openId} appt={openAppt} clash={openAppt && clashOf(openAppt, appointments, google, calendars)?.title} google={openGoogle as GoogleEvent | undefined} onClose={closeCard} onEdit={id => { closeCard(); setBooking({ open: true, appointmentId: id }) }} />
      <BookDialog {...booking} onOpenChange={open => setBooking(b => ({ ...b, open }))} />
    </Page>
  )
}

const Hint = ({ label, shortcut, children }: { label: string; shortcut: string; children: React.ReactNode }) => <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent className="flex items-center gap-1.5">{label}<Kbd>{shortcut}</Kbd></TooltipContent></Tooltip>

const zoneName = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'long' }).formatToParts().find(p => p.type === 'timeZoneName')!.value
/** Jump to a date, and choose what the calendar shows. */
function SidePanel({ date, onDate, hidden, onHidden, withGoogle, timezone }: { date: Date; onDate: (date: Date) => void; hidden: string[]; onHidden: (hidden: string[]) => void; withGoogle: boolean; timezone: string }) {
  const { data: calendars = [] } = useCalendars()
  const { data: googles = [] } = useGoogleCalendars()
  const [month, setMonth] = useState(date)
  useEffect(() => setMonth(date), [date.getFullYear(), date.getMonth()])
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const own = googles.filter(g => g.on), several = withGoogle && own.length > 1
  const rows: MultiOption[] = [
    ...calendars.map(c => ({ value: c.id, label: c.name, color: c.color, hint: c.active ? undefined : 'Off', group: several ? 'Appointment types' : undefined })),
    ...(withGoogle ? (several ? own.map(g => ({ value: googleKey(g.id), label: g.name, color: 'var(--muted-foreground)', group: 'Google Calendar' })) : [{ value: own[0] ? googleKey(own[0].id) : 'google', label: 'Google Calendar', color: 'var(--muted-foreground)' }]) : []),
  ]
  const ids = rows.map(r => r.value)
  return (
    <div className="flex flex-col gap-4 p-3">
      <MonthPicker mode="single" required selected={date} onSelect={onDate} month={month} onMonthChange={setMonth} className="w-full p-0 [--cell-size:--spacing(7.5)]" classNames={{ week: 'mt-0.5 flex w-full', month: 'flex w-full flex-col gap-2' }} />
      <div className="flex flex-col gap-1">
        <MultiSelect aria-label="Calendars to show" options={rows} value={ids.filter(id => !hidden.includes(id))} onChange={on => onHidden([...hidden.filter(h => !ids.includes(h)), ...ids.filter(id => !on.includes(id))])} all={ids.length > 1 ? { label: 'All calendars', value: ids } : undefined} placeholder="No calendars" className="h-8" />
        <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent">
          <Checkbox checked={!hidden.includes(CANCELLED)} onCheckedChange={v => onHidden(v === true ? hidden.filter(h => h !== CANCELLED) : [...hidden, CANCELLED])} />Cancelled appointments
        </label>
      </div>
      <Button variant="ghost" size="sm" className="justify-start px-2 font-normal text-muted-foreground" asChild><Link to="/settings/calendars"><CalendarCog />Hours and appointment types</Link></Button>
      {here !== timezone && <p className="px-2 text-xs text-muted-foreground">Times are shown in {zoneName(here)}, like this computer. Your hours are set in {zoneName(timezone)}.</p>}
    </div>
  )
}
