import type { googleCalendars } from '../server/db/schema.ts'
import type { Booked, SlotRules, Turn, WorkHours } from './slots.ts'
import type { CalendarTeam } from './team.ts'
import type { GoogleEvent } from './types.ts'
import type { Agreed, ConsentTexts } from './widget.ts'
import type { Duration } from './workflows.ts'

/** One question on the booking page. `saveTo` is a field path such as contact.phone. Name and email are always asked. */
export type BookingField = { id: string; label: string; type: 'text' | 'longtext' | 'phone' | 'select' | 'checkbox'; required: boolean; options?: string[]; saveTo?: string }
export type BookingSettings = {
  /** The link works. */
  on: boolean
  headline?: string
  fields: BookingField[]
  /** Shown once it is booked. */
  thanks?: string
  /** Goes here instead of showing the thank-you text. */
  redirectUrl?: string
  allowReschedule: boolean
  allowCancel: boolean
  tagIds: string[]
  /** Adds an opportunity here for everyone who books. */
  opportunity?: { pipelineId: string; stageId: string } | null
}
export const DEFAULT_BOOKING: BookingSettings = { on: false, fields: [{ id: 'phone', label: 'Phone number', type: 'phone', required: false, saveTo: 'contact.phone' }, { id: 'notes', label: 'Anything we should know?', type: 'longtext', required: false }], allowReschedule: true, allowCancel: true, tagIds: [] }

/** A type that is with one teammate. The rest is how it starts for several: whoever is free gets it, the contact's own person first, and they stay together. */
export const teamOfOne = (id: string): CalendarTeam => ({ mode: 'one', people: [{ id, share: 1 }], shareBy: 'free', assignedFirst: true, assignContact: true, keepPerson: true, guestPicks: false })

export const REMINDER_CHANNELS = ['email', 'sms', 'both'] as const
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number]
/** "Remind people before". `changed`: the workflow was rewritten by hand, so these switches no longer say what it does. */
export type BookingReminders = { on: boolean; workflow: { id: string; name: string } | null; changed: boolean; channel: ReminderChannel; before: Duration[]; /** Other workflows that remind the same people. */ others: { id: string; name: string }[] }
/** What the person would be told when the owner moves or cancels their appointment. `also`: a workflow that writes to them about it too. */
export type AppointmentNews = { channel: 'email' | 'sms'; subject: string | null; body: string; also: string | null; /** It would only be saved here, not sent. */ practice: boolean }

export type GoogleCalendar = typeof googleCalendars.$inferSelect
/** `account` is the address it belongs to. New appointments go to `home` unless their type says otherwise. `mine` is false for one of the team's, which counts for nobody by itself. */
export type GoogleCalendarView = GoogleCalendar & { account: string; home: boolean; mine: boolean }
/** An event with whose calendar it is in. Null: the team's, or there is no team. */
export type GoogleEventView = GoogleEvent & { memberId: string | null }
/** The small free page on the internet that booking links, open tracking and unsubscribe links run on. */
export type CloudStatus = {
  connected: boolean
  /** "https://..." without a slash at the end. */
  url: string | null
  lastSyncAt: number | null
  problem: string | null
  /** The problem is only solved with a new token. */
  needsToken?: boolean
  /** It is online, but a brand-new address takes a few minutes until it answers. Nothing uses it until then. */
  starting?: boolean
  /** A newer version of the page ships with this CRM and goes out by itself. */
  version: string | null
  /** Opens Cloudflare with the right permissions already filled in. */
  tokenUrl: string
  /** Booking pages look at Google Calendar themselves, so times are right while the Mac is off. */
  calendarLive: boolean
}

// ---- What goes to the public page and what comes back ----

/** One appointment type as visitors see it. */
export type PublicCalendar = {
  slug: string
  /** /b/<slug> works. Links to move or cancel work either way. */
  on: boolean
  name: string
  description: string
  rules: SlotRules
  place: 'google_meet' | 'phone' | 'custom'
  /** The address or link of a custom place. */
  placeText: string
  fields: BookingField[]
  thanks: string
  redirectUrl: string
  allowReschedule: boolean
  allowCancel: boolean
  /** Off: a booking is a request until the owner says yes. */
  autoConfirm: boolean
  /** For the owner's calendar. Only tags about the person are left in it. */
  title: string
  /** Which lists in `busy` count. */
  conflicts: string[]
  /** The google_calendars row that new events go to. */
  home: string | null
  /** Who it is with. Left out while one person works alone, and then all of the above is theirs. */
  team?: Pick<CalendarTeam, 'mode' | 'shareBy' | 'assignedFirst' | 'keepPerson' | 'guestPicks'> & { people: PublicHost[]; /** Not in it, but one of its appointments was given to them. */ others?: PublicHost[] }
  /** Who tells the guest, when that is another way than for the page as a whole. */
  confirms?: BookingDoc['confirms']
}
/** A teammate in a type, by their short code. `name`: only when guests may choose. `place`: instead of the one of the type. */
export type PublicHost = Turn & WorkHours & { conflicts: string[]; home: string | null; name?: string; place?: string }
/** `id` is empty for time without a person. `token` opens /m/<token>. */
export type PublicAppointment = Booked & { id: string; token: string; status: 'confirmed' | 'unconfirmed'; place: string; /** The codes of whoever of the team is in it. Left out without a team. */ who?: string[] }
/** Everything the page needs to take bookings while the Mac is off. No names and no titles of anything in the owner's calendar. */
export type BookingDoc = {
  business: string
  timezone: string
  /** Opens the filled-in part of personal links. Base64. */
  key: string
  calendars: PublicCalendar[]
  /** Coming up. What is not in here was cancelled or is over. */
  appointments: PublicAppointment[]
  /** The last change of each booking that the CRM has taken in. A newer one on the page counts more than `appointments`. */
  seen: Record<string, number>
  /** Taken times by google_calendars row, joined up. */
  busy: Record<string, [startAt: number, endAt: number][]>
  /** Google's own id of those calendars, for looking at them live. Empty unless the owner allowed it. */
  google: Record<string, string>
  /** Who tells the guest: Google with an invitation, or an email from the CRM. Null: nobody can yet. */
  confirms: 'google' | 'email' | null
  /** /b lists all types that are on. Left out: nobody finds a type without its own link. */
  list?: true
  /** What stands next to the boxes for texts, the same as in the website chat. Null while nobody is asked. The addresses are empty when the page has its own privacy policy and terms. */
  consent: { legal: string; texts: ConsentTexts; privacyUrl: string; termsUrl: string } | null
}
/** What happened on the page. `id` is the appointment's, chosen there. `rev` counts the changes to it. */
export type BookingEvent = { id: string; rev: number; calendarId: string } & (
  | { action: 'booked'; token: string; startAt: number; endAt: number; timezone: string; name: string; email: string; answers: { id: string; label: string; value: string }[]; /** The appointment's title, the same as in Google. */ title: string; known?: KnownGuest; /** There when they gave a phone number next to the boxes for texts. `page`: where that was. */ agreed?: Agreed & { phone: string; page: string }; /** The code of the teammate it is with, and whether the guest chose them. */ host?: string; chosen?: boolean }
  | { action: 'moved'; startAt: number; endAt: number; timezone: string; /** The teammate it is with now, when that is another one. */ host?: string }
  | { action: 'cancelled'; reason: string })
/** Who a personal link was sent to. `id` only when there is no email to find them by. */
export type KnownGuest = { id?: string; name: string; email: string; /** The code of the teammate who has them. */ host?: string }
/** The Worker secret that lets the page look at Google itself. */
export type LiveGoogle = { tokenUrl: string; calendarsUrl: string; clientId: string; clientSecret: string; refreshToken: string }

/** What stands in the place of an appointment that is on Google Meet until Google has made the link, and of a phone call. */
export const MEET = 'Google Meet', CALL = 'Phone call'
export type Where = PublicCalendar['place'] | 'none'
export const isMeetLink = (place: string | null | undefined) => /^https:\/\/meet\.google\.com\//i.test(place ?? '')
export const whereOf = (place: string | null | undefined): Where => !place ? 'none' : isMeetLink(place) || /^google meet$/i.test(place) ? 'google_meet' : place === CALL ? 'phone' : 'custom'
/** On Google Meet, and the link is not there yet. */
export const waitsForMeet = (place: string | null | undefined) => whereOf(place) === 'google_meet' && !isMeetLink(place)

/** An address people can be sent to once they booked. */
export const isWebLink = (v: string) => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(v)
/** The questions a page really asks. A phone call needs a number to call. */
export function bookingFields(fields: BookingField[], place: PublicCalendar['place']): BookingField[] {
  if (place !== 'phone') return fields
  const phone = fields.find(f => f.type === 'phone')
  return phone ? fields.map(f => (f === phone ? { ...f, required: true } : f)) : [{ id: 'phone', label: 'Phone number', type: 'phone', required: true, saveTo: 'contact.phone' }, ...fields]
}
/** The question whose answer becomes the number of the person. The boxes for texts belong to it. */
export const phoneQuestion = (fields: BookingField[]) => fields.find(f => f.type === 'phone' && f.saveTo === 'contact.phone')
/** What the guest reads in the invitation. */
export const guestText = (manageUrl: string, can: { allowReschedule: boolean; allowCancel: boolean }) =>
  can.allowReschedule || can.allowCancel ? `${can.allowReschedule ? (can.allowCancel ? 'Move or cancel it' : 'Move it') : 'Cancel it'}: ${manageUrl}` : ''
