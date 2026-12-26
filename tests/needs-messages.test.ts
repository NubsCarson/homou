import { beforeAll, describe, expect, it } from 'vitest'
import { seed } from '../server/db/seed.ts'
import { setAccount, setSetting } from '../server/lib/settings.ts'
import { bookingDoc, newsFor, publicCalendar } from '../server/services/booking.ts'
import { bookAppointment, getCalendar, listCalendars, updateCalendar } from '../server/services/calendars.ts'
import { createContact } from '../server/services/contacts.ts'
import { fillTags } from '../server/services/messages.ts'
import { needStates } from '../server/services/needs.ts'
import { listFields } from '../server/services/fields.ts'
import { accountFields, appointmentFields, contactFields } from '../shared/fields.ts'
import { lookUp, needOfTag, tagsIn } from '../shared/needs.ts'

const HOUR = 3_600_000
beforeAll(() => { seed(); setSetting('practice_mode', true) })

describe('a {{tag}} that comes out blank', () => {
  it('says what it waits for when that is something of yours, and never blames the person', () => {
    expect(lookUp(needOfTag('booking.intro-call'))).toMatchObject({ key: 'cloud', title: 'Booking links need Cloudflare' })
    expect(lookUp(needOfTag('appointment.manage_link'))).toMatchObject({ key: 'cloud', title: 'Links to move or cancel need Cloudflare' })
    expect(lookUp(needOfTag('location.name'))).toMatchObject({ key: 'business_name', to: '/settings/business#businessName' })
    for (const path of ['contact.last_name', 'opportunity.value', 'appointment.notes', 'constructor']) expect(needOfTag(path), path).toBeNull()
    for (const f of contactFields({ customFields: listFields(), tags: [], pipelines: [] })) expect(needOfTag(f.path), f.path).toBeNull()
  })
  it('knows the need of every detail about you that can go in a message', () => {
    for (const f of accountFields.filter(x => !x.path.startsWith('right_now.'))) expect(lookUp(needOfTag(f.path))?.to, f.path).toMatch(f.path.startsWith('user.') ? /^\/settings\/profile#/ : /^\/settings\/business#/)
    expect(appointmentFields({ customFields: [], tags: [], pipelines: [] }).some(f => f.path === 'appointment.manage_link')).toBe(true)
  })
  it('has nothing to wait for once the detail is there', () => {
    const c = createContact({ firstName: 'Ida', phone: '(415) 555-0123' })
    expect(needStates()).toMatchObject({ your_name: 'off', business_name: 'off', website: 'off' })
    expect(fillTags(c.id, ["it's {{user.first_name}} from {{location.name}}"]).missing).toEqual(['user.first_name', 'location.name'])
    setAccount({ ownerName: 'Sam Reed', businessName: 'Harbor Books' })
    expect(needStates()).toMatchObject({ your_name: 'on', business_name: 'on', website: 'off' })
    expect(fillTags(c.id, ["it's {{user.first_name}} from {{location.name}}"])).toEqual({ texts: ["it's Sam from Harbor Books"], missing: [] })
  })
  it('is not waited for when it has something to fall back on', () => {
    expect(tagsIn('{{location.name}} {{ booking.intro-call }} {{user.name | me}} {{location.name}} {not}')).toEqual(['location.name', 'booking.intro-call'])
  })
})

describe('appointments without Google Calendar', () => {
  it('goes into a message about their next one', () => {
    const c = createContact({ firstName: 'Omar', phone: '(415) 555-0144' }), cal = listCalendars().find(x => x.active)!
    expect(fillTags(c.id, ['{{appointment.title}}']).missing).toEqual(['appointment.title'])
    bookAppointment({ calendarId: cal.id, contactId: c.id, startAt: Date.now() + 72 * HOUR, title: 'Later' })
    bookAppointment({ calendarId: cal.id, contactId: c.id, startAt: Date.now() + 24 * HOUR, title: 'Sooner' })
    bookAppointment({ calendarId: cal.id, contactId: c.id, startAt: Date.now() - 24 * HOUR, title: 'Over' })
    expect(fillTags(c.id, ['{{appointment.title}}'])).toEqual({ texts: ['Sooner'], missing: [] })
  })
  it('does not promise a Meet link on the booking page that nobody would get', () => {
    const { id } = listCalendars().find(c => c.active)!
    updateCalendar(id, { locationType: 'google_meet' })
    expect(needStates().google_calendar).toBe('off')
    expect(publicCalendar(getCalendar(id))).toMatchObject({ place: 'custom', placeText: '' })
    expect(bookingDoc().calendars.find(c => c.slug === getCalendar(id).slug)).toMatchObject({ place: 'custom', placeText: '' })
    updateCalendar(id, { locationType: 'phone' })
    expect(publicCalendar(getCalendar(id)).place).toBe('phone')
  })
  it('says beforehand that telling them is only practice', () => {
    const cal = listCalendars().find(c => c.active)!, c = createContact({ firstName: 'Lea', email: 'lea@example.com' })
    const a = bookAppointment({ calendarId: cal.id, contactId: c.id, startAt: Date.now() + 48 * HOUR })
    expect(newsFor(a.id, { cancelled: true })).toMatchObject({ channel: 'email', practice: true })
    setSetting('practice_mode', false)
    expect(newsFor(a.id, { cancelled: true })).toBeNull()
    setSetting('practice_mode', true)
  })
})
