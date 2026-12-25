import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { bookingHtml } from '../../cloud/booking-page.ts'
import { bookingFields, guestText, phoneQuestion, type AppointmentNews, type BookingDoc, type BookingEvent, type LiveGoogle, type PublicCalendar } from '../../shared/booking.ts'
import { eventIdFor, joinBusy, openSlots } from '../../shared/slots.ts'
import { ANY_VALUE } from '../../shared/workflows.ts'
import type { Appointment, AppointmentView, Calendar, ContactView, WorkflowRun } from '../../shared/types.ts'
import { db, googleEvents, workflows, workflowVersions } from '../db/index.ts'
import { onEvent, onTopics, runAs } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { AppError, needs, notConnected } from '../lib/errors.ts'
import { render } from '../lib/merge.ts'
import { formatPhone, normalizePhone } from '../lib/phone.ts'
import { getAccount, getSetting, setSecret, setSetting } from '../lib/settings.ts'
import { liveCalendar, onPulled, onPush } from '../providers/cloud-hooks.ts'
import { cloudReady, cloudUrl, hasWorkerSecret, queuePush, setWorkerSecret } from '../providers/cloud.ts'
import { accountIds, calendarAccounts, call, GoogleError, inAccount, isConnected, MAIN, mainAccount, signInLink, state, urls } from '../providers/google-auth.ts'
import { homeCalendar } from '../providers/google-calendar.ts'
import { emailProvider, smsProvider } from '../providers/index.ts'
import { testProvider } from '../providers/test.ts'
import { setFields } from '../workflows/fields.ts'
import { notify } from './activity.ts'
import { appointmentRecord, bookAppointment, bookedTimes, bookingOf, busyEvents, conflictsOf, findAppointment, freeSlots, getAppointment, listCalendars, listGoogleCalendars, MAIN_CALENDAR, manageTokenOf, slotRules, updateAppointment, zoneName } from './calendars.ts'
import { noteAsked } from './consent.ts'
import { createContact, findByAddress, findContact, updateContact } from './contacts.ts'
import { buildContext, inWords } from './context.ts'
import { sendMessage } from './messages.ts'
import { createOpportunity, listOpportunities } from './opportunities.ts'
import { addTag, listTags } from './tags.ts'
import { bookingConsent, consentLinks } from './widget.ts'

const DAY = 86_400_000
const DEAD: Appointment['status'][] = ['cancelled', 'invalid']

// ---- Links ----

const KEY = 'booking_key'
function linkKey() {
  const saved = getSetting<string>(KEY)
  if (saved) return Buffer.from(saved, 'base64')
  const key = randomBytes(32)
  setSecret(KEY, key.toString('base64'))
  return key
}
/** Who a link is for, so the form is filled in already. Nobody can read or change it, and the same person always gets the same one. */
export function personalPart(c: Pick<ContactView, 'id' | 'firstName' | 'lastName' | 'email'>) {
  const name = `${c.firstName} ${c.lastName}`.trim().slice(0, 80)
  // The email is enough to find them again. Leaving out the id keeps the link short enough for a text.
  const plain = Buffer.from([name, c.email ?? '', ...(c.email ? [] : [c.id])].join('\n')), key = linkKey()
  const start = createHmac('sha256', key).update(plain).digest().subarray(0, 8)
  const cipher = createCipheriv('aes-256-gcm', key, Buffer.concat([start, Buffer.alloc(4)]), { authTagLength: 8 })
  return Buffer.concat([start, cipher.update(plain), cipher.final(), cipher.getAuthTag()]).toString('base64url')
}
type Person = Parameters<typeof personalPart>[0]
export function bookingLink(cal: Calendar, contact?: Person | null): { url: string | null; reason?: 'off' | 'not_connected' } {
  if (!cal.active || !bookingOf(cal).on) return { url: null, reason: 'off' }
  if (!cloudUrl()) return { url: null, reason: 'not_connected' }
  return { url: `${cloudUrl()}/b/${cal.slug}${contact && duty.mine() ? `?c=${personalPart(contact)}` : ''}` }
}
/** For {{booking.<slug>}}. Blank while nobody can open it. */
export const bookingLinks = (contact?: Person | null): Record<string, string> =>
  cloudUrl() ? Object.fromEntries(listCalendars().flatMap(c => { const { url } = bookingLink(c, contact); return url ? [[c.slug, url]] : [] })) : {}
const can = (a: Pick<Appointment, 'calendarId'>) => bookingOf(listCalendars().find(c => c.id === a.calendarId) ?? { booking: {} })
/** Where the person moves or cancels their appointment themselves. Null when that is not possible. */
export function manageUrl(a: Pick<Appointment, 'id' | 'calendarId' | 'contactId' | 'manageToken'>) {
  const { allowReschedule, allowCancel } = can(a)
  return cloudUrl() && a.contactId && (allowReschedule || allowCancel) ? `${cloudUrl()}/m/${manageTokenOf(a)}` : null
}
/** What the invitation says, for the person who is invited. */
export function guestNote(a: Parameters<typeof manageUrl>[0]) { const url = manageUrl(a); return url ? guestText(url, can(a)) : '' }
/** Someone may book with another address than the one we have for them. The invitation goes to the one they typed. */
export const guestEmail = (a: Pick<Appointment, 'source' | 'answers'>) => (a.source === 'booking' ? a.answers?.find(x => x.label === 'Email')?.value : undefined)

// ---- What the public page knows ----

const SEEN = 'booking_seen'
type Seen = Record<string, { rev: number; until: number }>
const seen = () => getSetting<Seen>(SEEN) ?? {}
const markSeen = (id: string, rev: number, until: number) => setSetting(SEEN, { ...Object.fromEntries(Object.entries(seen()).filter(([, s]) => s.until > Date.now() - 7 * DAY)), [id]: { rev, until } })

/** Whether Google knows about appointments, and so sends the invitations. */
const googleTells = () => calendarAccounts().length > 0
/** Nothing is promised while Google waits for the owner to sign in again. */
const signedIn = (id: string) => !inAccount(id, state).problem
const confirms = (): BookingDoc['confirms'] => (googleTells() ? (liveCalendar.on() || signedIn(homeCalendar()!.accountId) ? 'google' : null) : accountIds().length && signedIn(mainAccount()) ? 'email' : null)

const CONTACT_TAG = /(\{\{\s*contact\.(?:name|first_name|last_name|email|phone)\s*(?:\|[^}]*)?\}\})/
export function publicCalendar(cal: Calendar): PublicCalendar {
  const b = bookingOf(cal), ctx = { ...inWords(buildContext()), calendar: { name: cal.name } }
  const followed = listGoogleCalendars().filter(g => g.on).map(g => g.id)
  return {
    slug: cal.slug, on: b.on && cal.active, name: b.headline?.trim() || cal.name, description: cal.description ?? '', rules: slotRules(cal),
    // Without Google Calendar there is no Meet link, so the page does not promise one.
    place: cal.locationType === 'google_meet' && !googleTells() ? 'custom' : cal.locationType, placeText: cal.locationType === 'custom' ? cal.locationValue ?? '' : '', fields: bookingFields(b.fields, cal.locationType),
    thanks: b.thanks ?? '', redirectUrl: b.redirectUrl ?? '',
    // A type that was turned off offers no times, but what is booked stays and can be cancelled.
    allowReschedule: b.allowReschedule && cal.active, allowCancel: b.allowCancel, autoConfirm: cal.autoConfirm,
    title: cal.titleTemplate.split(CONTACT_TAG).map((part, i) => (i % 2 ? part : render(part, ctx))).join('').trim() || cal.name,
    conflicts: conflictsOf(cal) ?? followed, home: googleTells() ? cal.googleCalendarId ?? homeCalendar()!.id : null,
  }
}
/** The page as visitors see it, with today's open times, for looking at in settings. */
export function bookingPreview(cal: Calendar, show: string | undefined, nonce: string) {
  const p = publicCalendar(cal), { businessName, ownerName, timezone } = getAccount(), now = Date.now(), consent = bookingConsent(), asked = phoneQuestion(p.fields)
  return bookingHtml({
    mode: 'preview', api: '', show: show === 'form' || show === 'done' ? show : 'pick', business: businessName || ownerName, timezone, confirms: confirms(), minutes: cal.durationMin,
    name: p.name, description: p.description, place: p.place, placeText: p.placeText, fields: p.fields, thanks: p.thanks, redirectUrl: '', autoConfirm: p.autoConfirm,
    times: { slots: freeSlots(cal.id, now, now + cal.maxDaysAhead * DAY), from: now, until: Number.MAX_SAFE_INTEGER }, ...(consent && asked && { consent: { phone: asked.id, legal: consent.legal, texts: consent.texts, links: consentLinks(), seal: '' } }),
  }, nonce)
}
/**
 * "Test it" in the settings books through the real page, on a calendar that is only there while the test runs. It is open around the
 * clock, a year from now, goes into no other calendar, and what is booked on it is never an appointment here.
 */
export const TRY = { id: 'connection-test', on: false, seen: new Set<BookingEvent['action']>() }
const tryCalendar = (timezone: string): PublicCalendar => ({
  slug: TRY.id, on: true, name: 'Connection test', description: '', place: 'custom', placeText: '', fields: [], thanks: '', redirectUrl: '', allowReschedule: false, allowCancel: true, autoConfirm: true, title: 'Connection test', conflicts: [], home: null,
  rules: { id: TRY.id, timezone, durationMin: 5, intervalMin: 5, bufferBeforeMin: 0, bufferAfterMin: 0, minNoticeMin: 0, maxDaysAhead: 366, perSlot: 1, dailyLimit: null, daysOff: [], availability: Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(d => [d, [{ start: '00:00', end: '23:59' }]])) },
})
export function bookingDoc(): BookingDoc {
  const { businessName, ownerName, timezone } = getAccount(), all = listCalendars()
  const from = Date.now() - 2 * DAY, to = Date.now() + (Math.max(...all.map(c => c.maxDaysAhead)) + 3) * DAY
  const taken: Record<string, { startAt: number; endAt: number }[]> = {}
  for (const e of busyEvents(from, to)) (taken[e.calendarId ?? MAIN_CALENDAR] ??= []).push(e)
  return {
    business: businessName || ownerName, timezone, key: linkKey().toString('base64'), calendars: [...all.map(publicCalendar), ...(TRY.on ? [tryCalendar(timezone)] : [])],
    appointments: bookedTimes(from, to).sort((a, b) => a.startAt - b.startAt).map(({ appt: a, ...times }) => ({
      ...times, id: a.contactId ? a.id : '', token: a.contactId ? manageTokenOf(a) : '', status: a.status === 'unconfirmed' ? 'unconfirmed' : 'confirmed', place: a.contactId ? a.location ?? '' : '',
    })),
    seen: Object.fromEntries(Object.entries(seen()).map(([id, s]) => [id, s.rev])),
    busy: Object.fromEntries(Object.entries(taken).map(([id, times]) => [id, joinBusy(times).map((b): [number, number] => [b.startAt, b.endAt])])),
    google: liveCalendar.on() ? Object.fromEntries(listGoogleCalendars().filter(g => g.accountId === liveAccount()).map(g => [g.id, g.calendarId])) : {},
    confirms: confirms(), consent: bookingConsent(),
  }
}

// ---- What happened there ----

const when = (ms: number, timezone: string) => format(new TZDate(ms, timezone), 'EEEE, MMMM d, h:mm a')
const here = (ms: number) => when(ms, getAccount().timezone)
const knownZone = (timezone: string) => { try { return new Intl.DateTimeFormat('en-US', { timeZone: timezone }).resolvedOptions().timeZone } catch { return getAccount().timezone } }

/** The person who booked: found by email, or by the personal link they came through or their phone number, or new. */
function guestOf(e: BookingEvent & { action: 'booked' }, phone: string | null): ContactView {
  const found = findByAddress({ email: e.email })
  if (found) return found
  const sent = e.known && (e.known.id ? findContact(e.known.id) : findByAddress({ email: e.known.email }))
  // Someone else may use a link that was passed on, or share a phone. The same name with another address is the same person.
  const same = [sent, phone ? findByAddress({ phone }) : null].find(c => c && `${c.firstName} ${c.lastName}`.trim().toLowerCase() === e.name.trim().toLowerCase())
  if (same) return updateContact(same.id, same.email ? { additionalEmails: [...same.additionalEmails, e.email] } : { email: e.email })
  return createContact({ name: e.name, email: e.email, type: 'lead', source: 'Booking page', timezone: knownZone(e.timezone) })
}
/** Answers that belong to a field go there too. One that does not fit stays with the appointment and holds up nothing. */
function saveAnswers(contact: ContactView, cal: Calendar, answers: { id: string; value: string }[]) {
  const fields = new Map(bookingFields(bookingOf(cal).fields, cal.locationType).map(f => [f.id, f]))
  const values: Record<string, string> = {}, save = (v: typeof values) => { setFields({ contactId: contact.id } as WorkflowRun, v) }
  const quietly = (job: () => void) => { try { job(); return true } catch (err) { if (!(err instanceof AppError)) throw err; return false } }
  for (const { id, value } of answers) {
    const path = fields.get(id)?.saveTo
    if (!path?.startsWith('contact.') || !value) continue
    // The number we have stays the first one. The same number written another way is not a second one.
    if (path !== 'contact.phone' || !contact.phone) values[path] = value
    else if (![contact.phone, ...contact.additionalPhones].includes(normalizePhone(value) ?? '')) quietly(() => updateContact(contact.id, { additionalPhones: [...contact.additionalPhones, value] }))
  }
  // Together it is one line in their history. When one of them does not fit, the others still go in.
  if (Object.keys(values).length && !quietly(() => save(values))) for (const [path, value] of Object.entries(values)) quietly(() => save({ [path]: value }))
}
/** What a booking runs into on this computer, in words. The page only knew what it was last told. */
function clashOf(cal: Calendar, a: { id: string; startAt: number; endAt: number }): string | null {
  const { startAt, endAt } = a, own = eventIdFor(a.id), only = conflictsOf(cal)
  const booked = bookedTimes(startAt - 2 * DAY, endAt + 2 * DAY, a.id), busy = busyEvents(startAt - 2 * DAY, endAt + 2 * DAY).filter(e => !e.id.endsWith(own) && (!only || only.includes(e.calendarId ?? MAIN_CALENDAR)))
  const rules = { ...slotRules(cal), minNoticeMin: 0, maxDaysAhead: 9_999, durationMin: Math.round((endAt - startAt) / 60_000) }
  if (openSlots(rules, { booked, busy }, startAt, startAt, startAt).includes(startAt)) return null
  const overlaps = (t: { startAt: number; endAt: number }) => t.startAt < endAt && t.endAt > startAt
  const other = booked.find(overlaps)?.appt.title ?? busy.find(overlaps)?.title
  return other ? `At the same time as ${other}` : 'Outside your open hours now, or too close to something else'
}
const tell = (title: string, a: Pick<AppointmentView, 'id' | 'contactName'>, ...lines: (string | null | false)[]) => notify(title, { body: lines.filter(Boolean).join('. '), link: `/calendar?appointment=${a.id}`, who: a.contactName ?? '', ...(!ACT.test(title) && { group: 'bookings' }) })
/** These want something from the owner, so they never disappear into a sum. */
const ACT = /taken$| asks for | tried to move | did not get | gave the number of /

function booked(e: BookingEvent & { action: 'booked' }, at: number) {
  const all = listCalendars(), cal = all.find(c => c.id === e.calendarId) ?? all.find(c => c.id === getSetting('primary_calendar')) ?? all[0]
  const b = bookingOf(cal), timezone = knownZone(e.timezone)
  const asked = phoneQuestion(bookingFields(b.fields, cal.locationType)), phone = normalizePhone(e.agreed?.phone ?? e.answers.find(x => x.id === asked?.id)?.value)
  let contact = guestOf(e, phone)
  // Booking a call is as good as an answer to a cold email.
  if (contact.type === 'cold') contact = updateContact(contact.id, { type: 'lead' })
  if (!contact.timezone) updateContact(contact.id, { timezone })
  const knew = phone ? findByAddress({ phone }) : null
  saveAnswers(contact, cal, e.answers)
  // One that was deleted since would come back as a new tag with its id for a name.
  for (const t of listTags()) if (b.tagIds.includes(t.id)) addTag(contact.id, t.id)
  let opportunityId: string | null = null
  if (b.opportunity) try {
    const open = listOpportunities({ contactId: contact.id, pipelineId: b.opportunity.pipelineId, status: 'open' })[0]
    opportunityId = (open ?? createOpportunity({ contactId: contact.id, ...b.opportunity, source: 'Booking page' })).id
  } catch (err) { if (!(err instanceof AppError)) throw err }
  const clash = clashOf(cal, e), eventId = eventIdFor(e.id)
  // The page may have put it in Google already, and that may have come back here first.
  const inGoogle = db.select({ calendarId: googleEvents.calendarId }).from(googleEvents).where(sql`${googleEvents.id} = ${eventId} or ${googleEvents.id} like ${`%#${eventId}`}`).get()
  const a = bookAppointment({
    id: e.id, calendarId: cal.id, contactId: contact.id, opportunityId, title: e.title, startAt: e.startAt, endAt: e.endAt, source: 'booking', manageToken: e.token, guestTimezone: timezone,
    answers: [{ label: 'Name', value: e.name }, { label: 'Email', value: e.email }, ...e.answers.filter(x => x.value).map(({ label, value }) => ({ label, value }))], ...(inGoogle && { googleEventId: eventId, googleCalendarId: inGoogle.calendarId }),
  })
  if (phone && e.agreed) noteAsked(contact.id, knew?.id, e.agreed, { at, how: 'booking', phone, page: e.agreed.page })
  if (inGoogle) db.delete(googleEvents).where(sql`${googleEvents.id} = ${eventId} or ${googleEvents.id} like ${`%#${eventId}`}`).run()
  // The page writes to Google by itself when it may, and knows nothing about do not disturb.
  const silent = googleTells() && !liveCalendar.on() && !!(contact.dnd.email || contact.dnd.all)
  tell(clash ? `${contact.name} booked a time that is taken` : a.status === 'unconfirmed' ? `${contact.name} asks for ${cal.name}` : `${contact.name} booked ${cal.name}`, a, here(a.startAt), clash, !clash && a.status === 'unconfirmed' && 'Confirm it on the calendar', silent && 'Emails to them are turned off, so they get no invitation')
  if (knew && knew.id !== contact.id) tell(`${contact.name} gave the number of ${knew.name}`, a, `${formatPhone(phone)} stays with ${knew.name}`, 'If they are the same person, merge them')
  return a
}
function moved(e: BookingEvent & { action: 'moved' }, before: AppointmentView) {
  const who = before.contactName ?? 'Someone'
  if (DEAD.includes(before.status)) { tell(`${who} tried to move an appointment you cancelled`, before, `They asked for ${here(e.startAt)}`); return null }
  const cal = listCalendars().find(c => c.id === before.calendarId)!, clash = clashOf(cal, e)
  const a = updateAppointment(e.id, { startAt: e.startAt, endAt: e.endAt, guestTimezone: knownZone(e.timezone) })
  tell(clash ? `${who} moved to a time that is taken` : `${who} moved ${before.calendarName}`, a, `Now ${here(a.startAt)}`, clash)
  return a
}
function cancelled(e: BookingEvent & { action: 'cancelled' }, before: AppointmentView) {
  if (DEAD.includes(before.status)) return
  const reason = e.reason && `Why they cancelled: ${e.reason}`
  updateAppointment(e.id, { status: 'cancelled', ...(reason && { notes: [before.notes, reason].filter(Boolean).join('\n\n') }) })
  tell(`${before.contactName ?? 'Someone'} cancelled ${before.calendarName}`, before, `It was ${here(before.startAt)}`, e.reason && `"${e.reason}"`)
}

/** Takes in one thing that happened on the page. Safe to repeat. What happened runs as the guest, so workflows and agents see who did it. */
export async function takeBooking(e: BookingEvent, at = Date.now()) {
  if (e.calendarId === TRY.id) return void TRY.seen.add(e.action)
  if ((seen()[e.id]?.rev ?? 0) >= e.rev) return
  const before = findAppointment(e.id)
  // The booking itself has not been saved yet, so this waits for it.
  if (!before && e.action !== 'booked' && !seen()[e.id]) throw new AppError('The booking this belongs to is not here yet')
  const a = runAs({ actor: 'contact', depth: 0 }, () => db.transaction(() => {
    const now = e.action === 'booked' ? before ?? booked(e, at) : before && (e.action === 'moved' ? moved(e, before) : cancelled(e, before))
    markSeen(e.id, e.rev, Math.max(Date.now(), e.action === 'cancelled' ? 0 : e.endAt) + 30 * DAY)
    return now
  }))
  queuePush()
  if (a && (e.action === 'moved' || !before) && a.status !== 'unconfirmed') await confirmByEmail(a, e.action === 'moved')
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const asLinkedHtml = (text: string) => text.split('\n\n').map(l => `<p>${escape(l).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u.replace(/"/g, '%22')}">${u}</a>`).replace(/\n/g, '<br>')}</p>`).join('')
/** Only when Google does not send an invitation. */
export async function confirmByEmail(a: AppointmentView, moved = false) {
  if (googleTells() || !a.contactId) return
  const cal = listCalendars().find(c => c.id === a.calendarId)!, page = publicCalendar(cal), { businessName, ownerName } = getAccount(), timezone = a.guestTimezone ?? getAccount().timezone
  const contact = findContact(a.contactId)!, url = manageUrl(a), start = new TZDate(a.startAt, timezone)
  const lines = [
    `Hi ${contact.firstName || contact.name},`, moved ? 'Your appointment has a new time.' : 'You are booked.',
    [`${page.name}${businessName || ownerName ? ` with ${businessName || ownerName}` : ''}`, `${format(start, 'EEEE, MMMM d, yyyy')}, ${format(start, 'h:mm a')} to ${format(new TZDate(a.endAt, timezone), 'h:mm a')} (${zoneName(timezone)})`, a.location].filter(Boolean).join('\n'),
    page.thanks, url && guestText(url, page),
  ].filter(l => !!l) as string[]
  try {
    await runAs({ actor: 'workflow', depth: 1 }, () => sendMessage({
      contactId: a.contactId!, channel: 'email', to: guestEmail(a), subject: `${moved ? 'New time' : 'Booked'}: ${page.name}, ${format(start, 'EEE, MMM d')} at ${format(start, 'h:mm a')}`,
      body: lines.join('\n\n'), html: asLinkedHtml(lines.join('\n\n')),
    }))
  } catch (err) {
    // Without a connection the page already said that no email comes.
    if (!(err instanceof AppError)) throw err
    if (err.code !== 'not_connected') tell(`${contact.name} did not get a confirmation`, a, err.message)
  }
}

// ---- When the owner moves or cancels it ----

/** Live workflows that write to people straight away when their appointment is moved or cancelled. */
function alsoTold(a: AppointmentView, cancelled: boolean) {
  const any = (id: unknown) => !id || id === ANY_VALUE || id === a.calendarId
  return db.select().from(workflows).where(eq(workflows.status, 'published')).all().find(w => {
    const graph = db.select({ graph: workflowVersions.graph }).from(workflowVersions).where(eq(workflowVersions.id, w.versionId ?? '')).get()?.graph
    return graph?.triggers.some(t => any(t.config.calendarId) && (cancelled ? t.type === 'appointment_status' && [ANY_VALUE, 'cancelled'].includes(t.config.status) : t.type === 'appointment_moved')) && ['send_sms', 'send_email'].includes(graph.steps.find(s => !s.disabled)?.type ?? '')
  })?.name ?? null
}
/** What to tell someone whose appointment the owner is about to move or cancel. Null when Google tells them, when it is over, or when nobody can write to them. */
export function newsFor(id: string, change: { startAt?: number; cancelled?: boolean }): AppointmentNews | null {
  const a = findAppointment(id), contact = findContact(a?.contactId), cancelled = !!change.cancelled
  if (!a || !contact || DEAD.includes(a.status) || a.startAt <= Date.now() || (!cancelled && (!change.startAt || change.startAt === a.startAt || change.startAt <= Date.now()))) return null
  // Google writes to whoever booked on the page, and to the others when invitations are on.
  if (a.googleEventId && googleTells() && (a.source === 'booking' || inAccount(MAIN, state).inviteGuests) && !contact.dnd.email && !contact.dnd.all) return null
  const works = (channel: 'email' | 'sms') => { try { if (contact.dnd.all || contact.dnd[channel] || !(channel === 'email' ? guestEmail(a) ?? contact.email : contact.phone)) return false; return !!(channel === 'email' ? emailProvider(contact) : smsProvider(contact)) } catch (err) { if (err instanceof AppError) return false; throw err } }
  const channel = (['email', 'sms'] as const).find(works)
  if (!channel) return null
  const practice = (channel === 'email' ? emailProvider(contact) : smsProvider(contact)).name === 'practice'
  const cal = listCalendars().find(c => c.id === a.calendarId)!, page = publicCalendar(cal), say = (startAt: number) => { const { guest_date, guest_time } = appointmentRecord({ ...a, startAt }); return `${guest_date} at ${guest_time}` }
  const book = cancelled ? bookingLink(cal, contact).url : manageUrl(a), hi = `Hi ${contact.firstName || 'there'},`
  const lines = cancelled
    ? [`${hi}${channel === 'sms' ? ' ' : '\n\n'}our appointment on ${say(a.startAt)} will not take place, sorry about that.`, book && `You can pick another time here: ${book}`]
    : [`${hi}${channel === 'sms' ? ' ' : '\n\n'}our appointment has a new time: ${say(change.startAt!)}. Before, it was ${say(a.startAt)}.`, book && page.allowReschedule ? `If that does not suit you, pick another time here: ${book}` : 'If that does not suit you, just reply.']
  if (channel === 'email') lines[0] = lines[0]!.replace(/\n\no/, '\n\nO')
  return { channel, subject: channel === 'email' ? `${cancelled ? 'Cancelled' : 'New time'}: ${page.name}, ${say(cancelled ? a.startAt : change.startAt!)}` : null, body: lines.filter(Boolean).join(channel === 'sms' ? ' ' : '\n\n'), also: alsoTold(a, cancelled), practice }
}
export const newsInput = z.object({ channel: z.enum(['email', 'sms']), subject: z.string().max(500).nullish(), body: z.string().trim().min(1, 'Write something first').max(10_000) })
/** Sends it, from the owner. */
export async function tellGuest(id: string, { channel, subject, body }: z.infer<typeof newsInput>) {
  const a = getAppointment(id)
  if (!a.contactId) throw new AppError('Nobody is in this appointment')
  const m = await sendMessage({ contactId: a.contactId, channel, body, ...(channel === 'email' ? { to: guestEmail(a), subject: subject || 'Your appointment', html: asLinkedHtml(body) } : {}) })
  if (m.status === 'failed') throw new AppError(`They were not told. ${m.error ?? ''}`.trim())
  return m
}

// ---- The page looking at Google by itself ----

const LIVE = 'GOOGLE_CALENDAR'
const FREEBUSY = 'https://www.googleapis.com/auth/calendar.freebusy', EVENTS = 'https://www.googleapis.com/auth/calendar.events'
/** The page gets one sign-in, so it looks at the calendars of one account. For the others it goes by what the CRM last told it. */
const LIVE_ACCOUNT = 'live_calendar_account', liveAccount = () => getSetting<string>(LIVE_ACCOUNT) ?? MAIN
liveCalendar.on = () => hasWorkerSecret(LIVE) && inAccount(liveAccount(), isConnected)
liveCalendar.signIn = () => {
  const account = homeCalendar()?.accountId
  if (!account) throw notConnected('google')
  if (!cloudReady()) throw needs('cloud')
  const { email } = inAccount(account, state), back = (result: string) => `/settings/connections?calendar=${result}#cloud`
  return signInLink({
    scopes: [EVENTS, FREEBUSY], hint: email, failed: why => back(`error&why=${why}`),
    done: async (t, app) => {
      const granted = (t.scope ?? '').split(' ')
      if (!granted.includes(EVENTS) || !granted.includes(FREEBUSY)) throw new GoogleError('unticked', 'Missing permission')
      if (!t.refresh_token) throw new GoogleError('failed', 'No refresh token')
      // Another account than the one appointments go to is of no use to the page, not even a colleague's that may look into it.
      const wrong = () => new GoogleError('wrong_account', 'Not the account appointments go to')
      const { accessRole } = await call<{ accessRole?: string }>(`${urls.calendars}/${encodeURIComponent(email!)}/events?maxResults=1`, { token: t.access_token }).catch(err => { throw err instanceof GoogleError && err.code === 'gone' ? wrong() : err })
      if (accessRole !== 'owner') throw wrong()
      const secret: LiveGoogle = { tokenUrl: `${urls.oauth}/token`, calendarsUrl: urls.calendars, clientId: app.clientId, clientSecret: app.secret!, refreshToken: t.refresh_token }
      await setWorkerSecret(LIVE, JSON.stringify(secret))
      setSetting(LIVE_ACCOUNT, account)
      queuePush()
      return back('live')
    },
  })
}

onPush('booking', bookingDoc)
onPulled<BookingEvent>('booking', e => takeBooking(e.data, e.at))
/** Google does not let the page in any more. Bookings go on with what the CRM last told it. */
onPulled('calendar_lost', async () => {
  if (!hasWorkerSecret(LIVE)) return
  await setWorkerSecret(LIVE, null)
  queuePush()
  notify('Your booking page cannot look at Google by itself any more', { body: 'Times are right as long as this computer is on. Allow it again in Settings.', link: '/settings/connections#cloud' })
})

export function startBooking() {
  onTopics(topics => { if (topics.includes('calendars') || topics.includes('appointments')) queuePush() })
  onEvent(async e => {
    // Accepting a request is when the person hears that it is on.
    if (e.type !== 'appointment.status_changed' || e.data.from !== 'unconfirmed' || e.data.to !== 'confirmed') return
    const a = findAppointment(e.appointmentId)
    if (a?.source === 'booking' && a.startAt > Date.now()) await confirmByEmail(a)
  })
}
