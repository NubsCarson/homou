import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { FIRST_ID } from '../../shared/team.ts'
import type { ContactView } from '../../shared/types.ts'
import { inCurrency } from '../lib/merge.ts'
import { formatPhone } from '../lib/phone.ts'
import { getAccount } from '../lib/settings.ts'
import { bookingLinkOf, bookingLinks, manageUrl } from './booking.ts'
import { appointmentRecord, findAppointment } from './calendars.ts'
import { companyRecord, findCompany } from './companies.ts'
import { contactRecord, findContact } from './contacts.ts'
import { getMessage } from './conversations.ts'
import { listFields, listValues } from './fields.ts'
import { alone, memberOf, type Person } from './members.ts'
import { mailboxOf } from './mailboxes.ts'
import { htmlToText } from './messages.ts'
import { findOpportunity, opportunityRecord } from './opportunities.ts'
import { numberOf } from './phone-numbers.ts'

export type ContextIds = { contactId?: string | null; opportunityId?: string | null; appointmentId?: string | null; messageId?: string | null }

/** What {{assigned.x}} and {{host.x}} can say about a teammate. Without one they are blank. */
export function personRecord(p: Person | null): Record<string, any> {
  if (!p) return {}
  const number = numberOf(p.id)
  return {
    id: p.id, name: p.name, first_name: p.name.split(' ')[0], email: mailboxOf(p.id)?.email ?? p.email, phone: formatPhone(p.phone) || p.phone, title: p.title, signature: htmlToText(p.signature ?? ''),
    number: number && formatPhone(number), booking_link: bookingLinkOf(p.id),
  }
}
/**
 * Everything merge tags, filters and AI prompts can read. The keys match the field catalog in shared/fields.ts. `writer`: the teammate whose words it is, for
 * {{user.x}}. Left out, it is the first person.
 */
export function buildContext(ids: ContextIds = {}, writer?: string | null): Record<string, any> {
  const account = getAccount()
  const now = new TZDate(Date.now(), account.timezone)
  const appointment = findAppointment(ids.appointmentId)
  const opportunity = findOpportunity(ids.opportunityId ?? appointment?.opportunityId)
  const contact: ContactView | null = findContact(ids.contactId ?? opportunity?.contactId ?? appointment?.contactId)
  const company = findCompany(opportunity?.companyId ?? contact?.companyId)
  let message: Record<string, any> = {}
  if (ids.messageId) try { const m = getMessage(ids.messageId); message = { id: m.id, body: m.body, subject: m.subject, channel: m.channel } } catch { /* deleted since */ }
  return {
    contact: contact ? contactRecord(contact) : {},
    company: company ? companyRecord(company) : {},
    opportunity: opportunity ? opportunityRecord(opportunity) : {},
    appointment: appointment ? { ...appointmentRecord(appointment), manage_link: manageUrl(appointment) } : {},
    calendar: appointment ? { name: appointment.calendarName } : {},
    message,
    booking: bookingLinks(contact),
    user: writer && writer !== FIRST_ID ? personRecord(memberOf(writer)) : { name: account.ownerName, first_name: account.ownerName.split(' ')[0], email: account.ownerEmail, phone: formatPhone(account.ownerPhone) || account.ownerPhone },
    ...(!alone() && { assigned: personRecord(memberOf(contact?.assignedId)), host: personRecord(memberOf(appointment?.assignedId)) }),
    location: { name: account.businessName, website: account.website, address: account.address },
    right_now: { day_of_week: format(now, 'EEEE'), date: format(now, 'MMMM d, yyyy'), time: format(now, 'h:mm a'), clock: format(now, 'HH:mm'), weekday: format(now, 'EEE').toLowerCase() },
    custom_values: Object.fromEntries(listValues().map(v => [v.key, v.value])),
    steps: {},
  }
}

/** For what a person will read: a budget as "$1,200" and a day as "March 3, 2027". Filters and steps keep the plain values. */
export function inWords(ctx: Record<string, any>): Record<string, any> {
  const out = { ...ctx }
  for (const { object, key, type } of [...listFields(), { object: 'contact', key: 'date_of_birth', type: 'date' }]) {
    const value = ctx[object]?.[key]
    const words = type === 'money' && typeof value === 'number' ? inCurrency(value) : type === 'date' && /^\d{4}-\d\d-\d\d$/.test(value) ? format(new Date(`${value}T00:00`), 'MMMM d, yyyy') : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : null
    if (words) out[object] = { ...out[object], [key]: words }
  }
  return out
}
