import { z } from 'zod'
import { AppError, needs } from '../lib/errors.ts'
import { bookingLink } from '../services/booking.ts'
import { bookingOf, getCalendar, listCalendars } from '../services/calendars.ts'
import { getContact } from '../services/contacts.ts'
import { add, contactId, id, lines, short } from './registry.ts'
import { inline } from './voice.ts'

/** The appointment types with a page that opens. */
const open = () => listCalendars().filter(c => bookingLink(c).url)
const available = () => open().length > 0

add({
  name: 'list_booking_pages', label: 'See what people can book', group: 'Look up', risk: 'read', available, description: 'The appointment types people can book themselves on a page, with how long each one is and where it happens.',
  input: z.object({}), title: () => 'See what people can book',
  run: () => lines(open().map(c => `${inline(bookingOf(c).headline || c.name)}, ${c.durationMin} min, ${c.locationType === 'google_meet' ? 'on Google Meet' : c.locationType === 'phone' ? 'by phone' : inline(c.locationValue || 'place not set')}${c.description ? `: ${short(inline(c.description, 400), 200)}` : ''} (calendarId ${c.id})`), 'Nothing can be booked online yet.'),
})
add({
  name: 'get_booking_link', label: 'Get a booking link', group: 'Look up', risk: 'read', /** The owner gets to hear why there is none. */ available: agentId => !agentId || available(),
  description: 'A link where someone picks an open time themselves. Put it in your message when they want to meet, instead of going back and forth. Give contactId, so their name and email are filled in. Without calendarId it is the first one that can be booked. Copy the link exactly.',
  input: z.object({ calendarId: id.optional().describe('From list_booking_pages'), contactId: contactId.optional() }),
  title: a => `Get the booking link${a.calendarId ? ` for ${getCalendar(a.calendarId).name}` : ''}`,
  run: (a, { agentId }) => {
    const c = a.calendarId ? getCalendar(a.calendarId) : open()[0] ?? listCalendars().find(x => x.active && bookingOf(x).on), { url, reason } = c ? bookingLink(c, a.contactId ? getContact(a.contactId) : null) : { url: null }
    if (!url && !agentId) throw reason === 'not_connected' ? needs('booking_links') : !c && !listCalendars().some(x => x.active) ? needs('booking') : new AppError(`${c?.name ?? 'Nothing'} ${c ? 'cannot' : 'can'} be booked online yet, because ${c ? 'its page is' : 'every booking page is still'} off. The owner turns one on in the [Calendar](/calendar), under Booking links`)
    if (!url) throw new AppError(c ? `${c.name} cannot be booked online. list_booking_pages shows what can.` : 'Nothing can be booked online yet.')
    return `${c.name}: ${url}`
  },
})
