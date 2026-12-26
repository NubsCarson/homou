import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { eq } from 'drizzle-orm'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../server/app.ts'
import { db, messages, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { runAs } from '../server/lib/bus.ts'
import { removeSetting, setAccount, setSecret, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { timing as cloudTiming } from '../server/providers/cloud-setup.ts'
import { pace } from '../server/providers/twilio-a2p.ts'
import { timing, useFakeTwilio } from '../server/providers/twilio-api.ts'
import { syncNow } from '../server/providers/twilio-sync.ts'
import type { WebReply } from '../server/providers/web.ts'
import { bookAppointment, listCalendars } from '../server/services/calendars.ts'
import { buildContext } from '../server/services/context.ts'
import { noteConsent } from '../server/services/consent.ts'
import { createContact } from '../server/services/contacts.ts'
import { listMessages } from '../server/services/conversations.ts'
import { deliverDue, sendMessage } from '../server/services/messages.ts'
import * as reg from '../server/services/registration.ts'
import { saveWidget, widgetPreview } from '../server/services/widget.ts'
import { deleteContacts } from '../server/services/trash.ts'
import { NUMBER_SAYS, type RegistrationForm, type RegistrationView } from '../shared/registration.ts'
import type { Call, ContactView, MessageView } from '../shared/types.ts'
import type { PhoneStatus } from '../shared/views.ts'
import { consentTexts, readConsent, type WidgetView } from '../shared/widget.ts'
import { SID, startFakeTwilio, TOKEN } from './fake-twilio.ts'

/** Websites that only exist here. */
const web = vi.hoisted(() => { (globalThis as any).window ??= globalThis; (globalThis as any).addEventListener ??= () => {}; return { pages: new Map<string, string>(), over: {} as Record<string, { answered: boolean; sec: number }> } })
vi.mock('../server/providers/web.ts', async original => {
  const real = await original<typeof import('../server/providers/web.ts')>()
  return { ...real, getWeb: async (address: string | URL): Promise<WebReply> => { const url = real.webAddress(String(address)), body = web.pages.get(url.href); return { status: body ? 200 : 404, url, type: 'text/html; charset=utf-8', headers: {}, body: Buffer.from(body ?? '') } } }
})
// The email parts need a browser as soon as they load, and nothing here shows an email.
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (html: string) => html }) }))
vi.mock('../web/src/features/conversations/email-body', () => ({ EmailBody: () => null, Linkify: ({ text }: { text: string }) => text }))
vi.mock('../web/src/features/conversations/composer', () => ({ focusComposer: () => {} }))
vi.mock('../web/src/features/phone/phone-provider', () => ({ usePhone: () => ({ call: () => {}, openDialer: () => {}, over: web.over }) }))

let fake: Awaited<ReturnType<typeof startFakeTwilio>>
const PAGE = 'https://chat.northwind.example', SITE = 'https://northwind.example', LOCAL = '+14155550101', SECOND = '+14155550102', US = '+13125550147'
const ask = async (method: string, path: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, { door: 'home' }); return { status: res.status, ...(await res.json() as any) } }
const call = (method: string, path = '', body?: unknown): Promise<RegistrationView & { status: number; error?: string; code?: string; data?: any }> => ask(method, `/phone/registration${path}`, body)
const lines = async () => ((await ask('GET', '/phone/status')) as PhoneStatus).lines
const widget = async () => (await ask('GET', '/widget')) as WidgetView
const sent = () => fake.messages.filter(m => m.direction === 'outbound-api').reverse()
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
const minute = async (n = 1) => { for (let i = 0; i < n; i++) { later(61_000); await reg.tick() } }
const ABOUT: Partial<RegistrationForm> = {
  country: 'US', hasTaxId: 'yes', taxIdSeen: true, legalName: 'Northwind Studio LLC', tradeName: 'Northwind', businessType: 'Limited Liability Corporation', industry: 'CONSTRUCTION', idType: 'EIN', email: 'hello@northwind.example',
  addressCountry: 'US', street: '12 Main St', suite: 'Suite 4', city: 'Austin', state: 'TX', postal: '78701', firstName: 'Robin', lastName: 'Park', personEmail: 'robin@northwind.example', personPhone: '+15125550100', position: 'CEO', title: 'Owner',
  volume: 'low', setup: 'chat', about: 'both', service: 'kitchen remodeling', website: SITE, onlyForm: true, ticks: ['no_affiliates'],
}
const checked = async () => {
  await call('PATCH', '', ABOUT)
  web.pages.set(`${SITE}/`, `<html><head><title>Northwind Studio LLC</title></head><body><h1>Northwind Studio LLC</h1><p>${'We design and build kitchens in Austin and the towns around it. '.repeat(8)}</p><p>Call (512) 555-0100 or write to hello@northwind.example, 12 Main St, Austin</p><a href="${PAGE}/privacy">Privacy policy</a> <a href="${PAGE}/terms">Terms</a><script src="${PAGE}/w.js" async></script></body></html>`)
  for (const show of ['join', 'privacy', 'terms'] as const) web.pages.set(`${PAGE}/${show}`, widgetPreview(show, false, 'n'))
  return call('POST', '/check')
}
/** Sent, and the business is approved, so the campaign is with the reviewers. */
const inReview = async () => { fake.addProfile(); await checked(); const v = await call('POST', '/send', { price: 1950 }); expect(v.error).toBeUndefined(); fake.decideBrand('APPROVED'); await minute(2) }
const approve = async () => { fake.decideCampaign('VERIFIED'); later(31 * 60_000); await reg.tick() }

beforeAll(async () => {
  const real = globalThis.fetch
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => (new URL(input instanceof Request ? input.url : String(input)).hostname === '127.0.0.1' ? real(input, init) : Promise.reject(new TypeError('blocked'))))
  seed()
  fake = await startFakeTwilio()
  useFakeTwilio(fake.url)
  Object.assign(cloudTiming, { push: 2_000_000_000 })
  Object.assign(timing, { lookups: [1, 1], retry: 1, buildPoll: 1 }); Object.assign(pace, { between: 0, settle: 0 }); Object.assign(reg.waits, { look: 1, test: 200 })
  reg.startRegistration()
})
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T15:00:00Z') })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  web.pages.clear()
  for (const key of ['registration', 'phone', 'phone_texting', 'phone_sync', 'widget_check', 'widget']) removeSetting(key)
  db.delete(notifications).run()
  Object.assign(fake, { requests: [], numbers: [], messages: [], messaging: [], profiles: [], products: [], brands: [], charged: [], trouble: [], canEdit: false, practice: 'APPROVED', registered: false, ends: 'delivered', tollFree: [] })
  reg.resetRegistration()
  setAccount({ businessName: 'Northwind Studio LLC', ownerName: 'Robin Park', ownerEmail: 'hello@northwind.example', ownerPhone: '(512) 555-0100', address: '12 Main St, Suite 4, Austin, TX 78701', website: 'northwind.example', timezone: 'America/Chicago' })
  setSetting('practice_mode', false)
  setSecret('cloud', { url: PAGE, liveAt: 1, accountId: 'a', databaseId: 'd', scriptName: 's', token: 't', syncKey: 'k' })
  saveWidget({ on: true })
  fake.addNumber(LOCAL); fake.addNumber(SECOND)
  await ask('POST', '/phone/connect', { accountSid: SID, authToken: TOKEN })
  await ask('POST', '/phone/use', { sid: fake.numbers[0].sid })
})
afterEach(() => { for (const m of db.select().from(messages).all()) deleteContacts([m.contactId]); vi.useRealTimers() })
afterAll(async () => { stopAll(); await fake.close() })

describe('how a number stands', () => {
  /** The same in the list of numbers and on the card. */
  const both = async (i = 0) => { const line = (await lines())[i], n = (await call('GET')).numbers.find(x => x.sid === line.sid)!; expect(line.texting.message).toBe(`${n.says}.`); return [line.texting.state, n.state, n.says.split('.')[0]] }
  it('is only "Registered for texts" once a text arrived, in the same words everywhere', async () => {
    await inReview()
    expect(await both()).toEqual(['waiting', 'waiting', 'Registration in review'])
    await approve()
    expect(await both()).toEqual(['setting_up', 'getting_ready', 'Carriers are setting it up'])
    expect(NUMBER_SAYS.ready).toBe('Registered for texts')
    const maya = createContact({ name: 'Maya Chen', phone: US }), text = await sendMessage({ contactId: maya.id, channel: 'sms', body: 'Hello' })
    // On its way is not there yet.
    await syncNow()
    expect((await both())[0]).toBe('setting_up')
    Object.assign(fake.messages.find(m => m.sid === text.providerId)!, { status: 'delivered' })
    await syncNow()
    expect(await both()).toEqual(['registered', 'ready', 'Registered for texts'])
    // Another number is not in it.
    await ask('POST', '/phone/use', { sid: fake.numbers[1].sid })
    expect(await both(1)).toEqual(['missing', 'out', 'Not registered for texts'])
  })
  it('counts one that is registered in another messaging service too, once a text from it arrived', async () => {
    const [mine, other] = fake.numbers.map(n => n.sid)
    await ask('POST', '/phone/use', { sid: other })
    const record = { mock: false, us_app_to_person_usecase: 'LOW_VOLUME', description: 'd', message_flow: 'f', message_samples: ['a', 'b'] }
    fake.messaging.push({ sid: `MG${'5'.repeat(32)}`, name: 'Texts', numbers: [mine], campaign: 'VERIFIED', record }, { sid: `MG${'6'.repeat(32)}`, name: 'Shop', numbers: [other], campaign: 'VERIFIED', record })
    await call('POST', '/look')
    expect((await both(1)).slice(0, 2)).toEqual(['setting_up', 'getting_ready'])
    fake.text(SECOND, US, 'Hi', { direction: 'outbound-api', status: 'delivered' })
    await call('POST', '/look')
    expect((await both(1)).slice(0, 2)).toEqual(['registered', 'ready'])
    // It stays that way at the next look.
    await call('POST', '/look')
    expect((await both(1))[1]).toBe('ready')
  })
})

describe('the confirmation', () => {
  const agree = (contactId: string, phone: string) => noteConsent(contactId, { how: 'website', phone, info: true, marketing: false })
  const automatic = (contactId: string, more = {}) => runAs({ actor: 'workflow', depth: 0 }, () => sendMessage({ contactId, channel: 'sms', body: 'Your appointment is tomorrow.', ...more }))
  const to = (phone: string) => sent().filter(m => m.to === phone).map(m => (/signed up for texts/.test(m.body) ? 'confirmation' : 'text'))

  it('waits for the approval, and then comes right before the first automatic text to that person', async () => {
    await inReview()
    const [ana, ben, cy] = ['+13125550161', '+13125550162', '+13125550163'].map(phone => createContact({ name: 'Lee', phone }))
    for (const p of [ana, ben]) agree(p.id, p.phone!)
    noteConsent(cy.id, { how: 'you', phone: cy.phone!, info: true, marketing: false, note: 'On paper at the fair' })
    await approve()
    // No wave: nobody hears anything because of the approval.
    await minute(3)
    expect(sent()).toEqual([])
    // What you write yourself needs none.
    await sendMessage({ contactId: ana.id, channel: 'sms', body: 'Hi Ana' })
    expect(to(ana.phone!)).toEqual(['text'])
    await automatic(ana.id)
    expect(to(ana.phone!)).toEqual(['text', 'confirmation', 'text'])
    expect(sent()[1]).toMatchObject({ from: LOCAL, body: (await call('GET')).registered!.confirmation })
    // Once is enough.
    await automatic(ana.id, { body: 'See you in an hour.' })
    expect(to(ana.phone!)).toEqual(['text', 'confirmation', 'text', 'text'])
    // Planned while it was waiting, due now.
    await automatic(ben.id, { scheduledAt: Date.now() + 2 * 3_600_000 })
    expect(to(ben.phone!)).toEqual([])
    later(2 * 3_600_000 + 5_000)
    await deliverDue()
    expect(to(ben.phone!)).toEqual(['confirmation', 'text'])
    // Cy never filled in the form that was registered.
    await automatic(cy.id)
    expect(to(cy.phone!)).toEqual(['text'])
  })
  it('does not come late, when automatic texts went out before the CRM did this', async () => {
    await inReview()
    const dee = createContact({ name: 'Dee Ruiz', phone: '+13125550165' })
    agree(dee.id, dee.phone!)
    await approve()
    await automatic(dee.id)
    db.delete(messages).where(eq(messages.id, listMessages({ contactId: dee.id })[0].id)).run()
    await automatic(dee.id, { body: 'See you in an hour.' })
    expect(to(dee.phone!)).toEqual(['confirmation', 'text', 'text'])
  })
  it('says what it is, and not that an automation sent it', async () => {
    const { MessageItem } = await import('../web/src/features/conversations/message-item')
    await inReview(); await approve()
    const eva = createContact({ name: 'Eva Holm', phone: '+13125550166' })
    agree(eva.id, eva.phone!)
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    const html = show(createElement(MessageItem, { message: listMessages({ contactId: eva.id })[0], contact: eva, first: true, last: true, onToggle: () => {} }))
    expect(html).toContain('Confirms that they agreed to texts')
    expect(html).not.toContain('Sent by an automation')
    const other = await automatic(eva.id)
    expect(show(createElement(MessageItem, { message: other, contact: eva, first: true, last: true, onToggle: () => {} }))).toContain('Sent by an automation')
  })
})

function show(node: ReactNode, numbers: object[] = []) {
  const client = new QueryClient()
  client.setQueryData(['connections'], { phone: { connected: true, numbers }, google: { connected: false } })
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, node)))
}

describe('a call that is over', () => {
  const contact = { id: 'c1', name: 'Maya Chen', phone: US, additionalPhones: [], dnd: {}, custom: {}, tags: [] } as unknown as ContactView
  const card = async (status: Call['status'], more: Partial<Call> = {}, numbers?: object[]) => {
    const { MessageItem } = await import('../web/src/features/conversations/message-item')
    const message = { id: 'm1', contactId: 'c1', channel: 'call', direction: 'out', status: 'sent', source: 'me', body: 'Outgoing call', files: [], createdAt: 1, call: { id: 'k1', providerSid: 'CA1', status, durationSec: 0, toNumber: US, fromNumber: LOCAL, ...more } } as unknown as MessageView
    return show(createElement(MessageItem, { message, contact, first: true, last: true, onToggle: () => {} }), numbers)
  }
  afterEach(() => { delete web.over.CA1 })
  it('says that its recording is on its way, on a number that is recorded', async () => {
    const now = { startedAt: Date.now() - 60_000, durationSec: 40 }, coming = expect.stringContaining('The recording is on its way')
    expect([await card('completed', now, [{ number: LOCAL, recorded: true }]), await card('completed', now, [{ number: LOCAL }])]).toEqual([coming, expect.not.stringContaining('on its way')])
  })
  it('stops saying "Calling" at once, and says what Twilio found when that is there', async () => {
    expect(await card('ringing')).toContain('>Calling<')
    web.over.CA1 = { answered: false, sec: 0 }
    expect(await card('ringing')).toMatch(/>Call ended</)
    expect(await card('ringing')).not.toContain('>Calling<')
    expect(await card('busy')).toContain('>Line was busy<')
    web.over.CA1 = { answered: true, sec: 75 }
    expect(await card('in_progress')).toMatch(/>Outgoing call<.*1:15/)
    expect(await card('in_progress')).not.toContain('On a call now')
    expect(await card('completed', { durationSec: 71 })).toMatch(/>Outgoing call<.*1:11/)
  })
})

describe('the time of an appointment', () => {
  const at = Date.parse('2027-01-15T21:00:00Z')
  const time = (contact: Partial<Parameters<typeof createContact>[0]>, guestTimezone?: string) => {
    const c = createContact({ name: 'Maya Chen', ...contact }), a = bookAppointment({ calendarId: listCalendars()[0].id, contactId: c.id, startAt: at, guestTimezone })
    const { guest_date, guest_time } = buildContext({ contactId: c.id, appointmentId: a.id }).appointment as Record<string, string>
    deleteContacts([c.id])
    return `${guest_date} at ${guest_time}`
  }
  it('names the time zone when theirs is another one, or when nobody knows it', () => {
    // Booked on the page, where the browser says it.
    expect(time({}, 'America/Chicago')).toBe('Friday, January 15 at 3:00 PM')
    expect(time({}, 'America/New_York')).toBe('Friday, January 15 at 4:00 PM (Eastern Time)')
    // Booked by you: what is known about the person counts.
    expect(time({ timezone: 'America/Chicago' })).toBe('Friday, January 15 at 3:00 PM')
    expect(time({ timezone: 'Asia/Tokyo' })).toBe('Saturday, January 16 at 6:00 AM (Japan Standard Time)')
    expect(time({})).toBe('Friday, January 15 at 3:00 PM (Central Time)')
    expect(time({ timezone: 'Somewhere' })).toBe('Friday, January 15 at 3:00 PM (Central Time)')
  })
})

describe('the words next to the boxes, once they are registered', () => {
  it('can be read back out of the sentences', () => {
    for (const w of [{ legal: 'Northwind, Inc', topics: 'reminders, answers and news', offers: 'offers', extra: '' }, { legal: 'Robin Park', topics: 'a', offers: 'b, such as c', extra: 'We text between 9 and 5' }]) {
      const texts = consentTexts(w), extra = w.extra && `${w.extra}.`
      expect([readConsent(texts.info), readConsent(texts.marketing)]).toEqual([{ legal: w.legal, about: w.topics, extra }, { legal: w.legal, about: w.offers, extra }])
    }
    expect(readConsent('I agree to everything')).toBeNull()
  })
  it('warn when they are changed, with the way back', async () => {
    fake.addProfile(); await checked()
    saveWidget({ topics: 'appointment reminders' })
    expect((await widget()).registered).toBeNull()
    await checked()
    const before = (await widget()).texts
    // The business is on its way, and the campaign goes out with these words.
    await call('POST', '/send', { price: 1950 })
    expect((await widget()).registered).toBeNull()
    fake.decideBrand('APPROVED'); await minute(2)
    const changed = await ask('PATCH', '/widget', { topics: 'recipes', extra: 'We text on weekdays.' }) as WidgetView
    expect(changed.registered).toMatchObject({ approved: false, info: before.info.replace(/[[\]]/g, ''), back: { topics: 'appointment reminders', extra: '' } })
    await approve()
    expect((await widget()).registered).toMatchObject({ approved: true })
    expect((await ask('PATCH', '/widget', changed.registered!.back) as WidgetView)).toMatchObject({ registered: null, texts: before })
    // The name of the business is in them too.
    setAccount({ businessName: 'Northwind Kitchens LLC' }); saveWidget({ legalName: '' })
    expect((await widget()).registered).toMatchObject({ back: { legalName: 'Northwind Studio LLC' } })
  })
  it('do not when it was turned down, because the next try takes the new ones', async () => {
    await inReview()
    fake.decideCampaign('FAILED', [30886]); await minute(31)
    saveWidget({ topics: 'recipes' })
    expect((await widget()).registered).toBeNull()
  })
})

describe('starting over', () => {
  /** Turned down for a reason that needs the business registered again. */
  const overAgain = async () => {
    await inReview()
    fake.decideCampaign('FAILED', [30903]); await minute(31)
    await call('POST', '/start-over')
    fake.brands.length = 0
    expect((await checked()).checks!.passed).toBe(true)
    await minute(3)
  }
  it('moves the numbers to the new messaging service, after asking and before the new campaign goes out', async () => {
    await overAgain()
    const sid = fake.numbers[0].sid, old = fake.messaging.find(m => m.numbers.includes(sid))!, paid = fake.charged.length
    expect((await call('GET')).leftBehind).toEqual([LOCAL])
    expect(await call('POST', '/send', { price: 1950 })).toMatchObject({ status: 409, code: 'move', error: expect.stringContaining('(415) 555-0101') })
    expect([fake.charged.length, old.numbers]).toEqual([paid, [sid]])
    expect((await call('POST', '/send', { price: 1950, move: true })).error).toBeUndefined()
    // Only when the campaign goes out.
    expect(old.numbers).toEqual([sid])
    fake.requests.length = 0
    fake.decideBrand('APPROVED'); await minute(2)
    const fresh = fake.messaging.find(m => m.numbers.includes(sid))!
    expect([fresh.sid === old.sid, fresh.campaign, old.numbers]).toEqual([false, 'PENDING', []])
    const order = fake.requests.map(r => `${r.method} ${r.path}`).filter(r => /^(POST|DELETE) .*(PhoneNumbers|Usa2p)/.test(r)).map(r => r.replace(/.*Services\/(\w+)\/(\w+).*/, (_, service, what) => `${service === old.sid ? 'old' : 'new'} ${what}`))
    expect(order).toEqual(['old PhoneNumbers', 'new PhoneNumbers', 'new Compliance'])
    expect((await call('GET')).leftBehind).toEqual([])
  })
  it('takes them out first when it is sent on Twilio\'s site', async () => {
    await overAgain()
    const old = fake.messaging.find(m => m.numbers.length)!
    expect(await call('POST', '/numbers/release')).toMatchObject({ leftBehind: [] })
    expect(old.numbers).toEqual([])
    // What was turned down is behind it.
    expect((await lines())[0].texting.state).toBe('missing')
  })
})
