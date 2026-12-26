import Sqlite from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { JSDOM } from 'jsdom'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TABLES as BOOKING_TABLES } from '../cloud/booking.ts'
import { TABLES, type Env } from '../cloud/store.ts'
import page from '../cloud/worker.ts'
import { requestApproval, approve } from '../server/ai/approvals.ts'
import { app } from '../server/app.ts'
import { activities, contacts, conversations, db, messages, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, runAs, type CrmEvent } from '../server/lib/bus.ts'
import { setAccount, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import * as cloud from '../server/providers/cloud.ts'
import { timing, useFakeCloudflare } from '../server/providers/cloud-setup.ts'
import type { WebReply } from '../server/providers/web.ts'
import { consentFor, consentOf, heldBack, noteConsent } from '../server/services/consent.ts'
import { checkMany } from '../server/services/contact-bulk.ts'
import { createContact, findByAddress, getContact, listContacts, mergeContacts, setDnd, updateContact } from '../server/services/contacts.ts'
import { getMessage, listMessages } from '../server/services/conversations.ts'
import { practiceReply, receiveMessage, sendMessage } from '../server/services/messages.ts'
import { checkSite } from '../server/services/site-check.ts'
import { optInFacts, saveWidget, startWidget, takeWidget, widgetDoc, widgetView } from '../server/services/widget.ts'
import { workflowsSettled } from '../server/workflows/engine.ts'
import { startWorkflows } from '../server/workflows/index.ts'
import { enroll } from './enroll.ts'
import { listRuns, runWithLogs } from '../server/workflows/runs.ts'
import { createWorkflow, publish } from '../server/workflows/store.ts'
import { consentTexts, inkOn, refusedBecause, type WidgetDoc, type WidgetEvent } from '../shared/widget.ts'
import { fakeD1, FakeCloudflare } from './cloud-fake.ts'

/** Websites that only exist here. The part that takes pages apart is the real one. */
const web = vi.hoisted(() => ({ pages: new Map<string, { status?: number; type?: string; body: string }>(), asked: [] as string[] }))
vi.mock('../server/providers/web.ts', async original => {
  const real = await original<typeof import('../server/providers/web.ts')>()
  return { ...real, getWeb: async (address: string | URL): Promise<WebReply> => {
    const url = real.webAddress(String(address)), found = web.pages.get(url.href)
    web.asked.push(url.href)
    return { status: found?.status ?? (found ? 200 : 404), url, type: found?.type ?? 'text/html; charset=utf-8', headers: {}, body: Buffer.from(found?.body ?? '') }
  } }
})

const ORIGIN = 'https://acme.test'
/** The page on its own, with what the CRM leaves there. */
function site(doc: WidgetDoc | null = widgetDoc()) {
  const d1 = fakeD1(new Sqlite(':memory:'))
  for (const sql of [...TABLES, ...BOOKING_TABLES]) d1.sqlite.exec(sql)
  if (doc) d1.sqlite.prepare('insert into docs values (?, ?)').run('widget', JSON.stringify(doc))
  const env = { DB: d1, SYNC_KEY: 'sync', SIGN_KEY: 'sign' } as Env
  const visit = (path: string, init: { method?: string; body?: unknown; ip?: string; headers?: Record<string, string> } = {}) =>
    page.fetch(new Request(`${ORIGIN}${path}`, { method: init.method ?? (init.body === undefined ? 'GET' : 'POST'), headers: { 'cf-connecting-ip': init.ip ?? `10.1.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, 'user-agent': 'Browser/1.0', origin: 'https://shop.test', 'content-type': 'text/plain', ...init.headers }, body: typeof init.body === 'string' ? init.body : init.body === undefined ? undefined : JSON.stringify(init.body) }), env, { waitUntil() {} })
  /** What the script on the website was given. */
  const given = async () => JSON.parse(/\)\((\{.*?\}),function formOf/s.exec(await (await visit('/w.js')).text())![1])
  const send = async (more: Record<string, unknown> = {}, init: { path?: string; ip?: string; headers?: Record<string, string>; wait?: number } = {}) => {
    const { seal, texts, links } = await given(), { ticket } = await (await visit('/w/start')).json() as { ticket: string }
    vi.setSystemTime(Date.now() + (init.wait ?? 5_000))
    const res = await visit(init.path ?? '/w', { ...init, body: { id: crypto.randomUUID(), name: 'Anna Lee', phone: '', email: 'anna@client.test', message: 'What does it cost?', extra: '', ticket, seal, said: JSON.stringify([texts, links]), page: 'https://shop.test/pricing?email=anna@client.test#top', timezone: 'Europe/Berlin', ...more } })
    return { status: res.status, headers: res.headers, ...await res.json() as any }
  }
  const events = () => d1.sqlite.prepare("select data from events where kind = 'widget' order by n").all().map((r: any) => JSON.parse(r.data) as WidgetEvent)
  return { d1, visit, send, events, given }
}
const api = async (method: string, path: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api/widget${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, { door: 'home' }); return { status: res.status, body: await res.json() as any } }

let made = 0
const phone = () => `+1415555${String(1000 + ++made)}`
const TEXTS = { info: 'Info sentence. See our [Privacy policy] and [Terms].', marketing: 'Marketing sentence. See our [Privacy policy] and [Terms].' }, LINKS = { privacy: `${ORIGIN}/privacy`, terms: `${ORIGIN}/terms` }
const wrote = (more: Partial<WidgetEvent> & { info?: boolean; marketing?: boolean } = {}): WidgetEvent => {
  const { info = false, marketing = false, ...rest } = more, number = rest.phone ?? phone()
  return { id: crypto.randomUUID(), name: 'Anna Lee', phone: number, email: `anna${++made}@client.test`, message: 'What does it cost?', page: 'https://www.shop.test/pricing', own: false, timezone: 'Europe/Berlin', agreed: number ? { info, marketing, texts: TEXTS, links: LINKS, ip: '198.51.100.7', browser: 'Browser/1.0' } : null, ...rest }
}
const take = (e: WidgetEvent) => { takeWidget(e, Date.now()); return findByAddress({ phone: e.phone }) ?? findByAddress({ email: e.email })! }
const heard: CrmEvent[] = []

beforeAll(() => {
  seed()
  setAccount({ businessName: 'Acme <Söhne> LLC', ownerName: 'Kim Berg', ownerEmail: 'hello@acme.test', ownerPhone: '(415) 555-0100', address: '1 Main St, Springfield', website: 'shop.test', timezone: 'America/New_York' })
  setSetting('practice_mode', true)
  onEvent(e => { heard.push(e) })
  startWorkflows()
  startWidget()
})
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T15:00:00Z') }); vi.spyOn(console, 'error').mockImplementation(() => {}); web.pages.clear(); web.asked = []; heard.length = 0 })
afterEach(() => { vi.useRealTimers() })
afterAll(() => stopAll())

describe('settings', () => {
  it('put nothing on the internet before it is turned on, and keep the legal pages afterwards', async () => {
    expect(widgetDoc()).toBeNull()
    saveWidget({ color: '#ff8800' })
    expect(widgetDoc()).toBeNull()
    saveWidget({ on: true })
    expect(widgetDoc()).toMatchObject({ on: true, legal: 'Acme <Söhne> LLC', color: '#ff8800', contact: { email: 'hello@acme.test', phone: '(415) 555-0100', address: '1 Main St, Springfield', website: 'https://shop.test' } })
    saveWidget({ on: false })
    const s = site()
    expect(await (await s.visit('/w.js')).text()).toBe('/* The chat is switched off. */')
    expect((await s.visit('/join')).status).toBe(404)
    expect((await s.visit('/privacy')).status).toBe(200)
    expect((await s.visit('/terms')).status).toBe(200)
    expect((await s.visit('/')).status).toBe(200)
    expect((await site(null).visit('/privacy')).status).toBe(404)
    saveWidget({ on: true, showAddress: false, showPhone: false })
    expect(widgetDoc()!.contact).toMatchObject({ phone: '', address: '' })
    saveWidget({ showAddress: true, showPhone: true })
  })
  it('need a business name and a way to be reached', () => {
    setAccount({ businessName: '' })
    expect(() => saveWidget({ on: true })).toThrow(/name of your business/)
    setAccount({ businessName: 'Acme <Söhne> LLC', ownerEmail: '', ownerPhone: '' })
    expect(() => saveWidget({ on: true })).toThrow(/how people reach you/)
    setAccount({ ownerEmail: 'hello@acme.test', ownerPhone: '(415) 555-0100' })
    expect(() => saveWidget({ phone: 'off', email: 'off' })).toThrow(/phone number or an email/)
  })
  it('let the wording grow, but not into something carriers refuse', async () => {
    const base = consentTexts({ legal: 'Acme LLC', topics: '', offers: '', extra: '' })
    for (const text of [base.info, base.marketing]) for (const part of [/^By checking this box, I agree to receive/, /from Acme LLC/, /may be automated/, /Message frequency varies/, /Message and data rates may apply/, /not a condition of purchase/, /Reply HELP for help or STOP to unsubscribe/, /\[Privacy policy\] and \[Terms\]/]) expect(text).toMatch(part)
    expect(base.info).toMatch(/informational and transactional/)
    expect(base.marketing).toMatch(/marketing and promotional/)
    const longer = consentTexts({ legal: 'Acme LLC', topics: 'pickup times.', offers: 'spring deals', extra: 'We text between 9 and 5' })
    expect(longer.info).toContain('such as pickup times, at the phone number I gave.')
    expect(longer.info).toContain('STOP to unsubscribe. We text between 9 and 5. See our')
    for (const bad of ['We share your number with our partners', 'You must agree to buy', 'casino bonuses', 'more at https://x.test', 'By sending this you agree']) {
      expect(refusedBecause(bad), bad).toBeTruthy()
      expect((await api('PATCH', '', { extra: bad })).status, bad).toBe(400)
    }
    for (const fine of ['answers to my questions, appointment reminders and updates about my orders', 'offers, promotions and news', 'class schedules and pickup times', 'We text between 9 and 5']) expect(refusedBecause(fine), fine).toBeNull()
    expect((await api('PATCH', '', { picture: 'data:image/svg+xml;base64,PHN2Zz4=' })).status).toBe(400)
    expect((await api('PATCH', '', { privacyUrl: 'shop.test/privacy' })).body.settings.privacyUrl).toBe('https://shop.test/privacy')
    await api('PATCH', '', { privacyUrl: '' })
  })
  it('keep words readable on every colour', () => {
    expect([inkOn('#ffffff'), inkOn('#ffe600'), inkOn('#000000'), inkOn('#2563eb')]).toEqual(['#000000', '#000000', '#ffffff', '#ffffff'])
  })
  it('date the privacy policy by its last change', () => {
    saveWidget({ on: true })
    const before = widgetDoc()!.legalAt
    vi.setSystemTime(Date.now() + 86_400_000)
    saveWidget({ greeting: 'Hello there' })
    expect(widgetDoc()!.legalAt).toBe(before)
    saveWidget({ topics: 'pickup times' })
    expect(widgetDoc()!.legalAt).toBe(Date.now())
    saveWidget({ topics: 'answers to my questions', greeting: 'Hi, how can we help?' })
  })
  it('show the same pages in the preview, with nothing that can be sent', async () => {
    for (const show of ['closed', 'open', 'done', 'join', 'privacy', 'terms']) {
      const res = await app.request(`http://localhost:4747/api/widget/preview?show=${show}`, { headers: { host: 'localhost:4747' } }, { door: 'home' }), html = await res.text()
      expect(res.status, show).toBe(200)
      expect(res.headers.get('content-security-policy')).toMatch(/^sandbox allow-scripts allow-popups allow-forms; default-src 'none'/)
      expect(html).not.toContain('<Söhne>')
      if (['closed', 'open', 'done', 'join'].includes(show)) expect(html).toContain('"preview":true')
    }
  })
})

describe('the chat on a website', () => {
  beforeEach(() => { saveWidget({ on: true, phone: 'optional', email: 'required' }) })
  it('is one script any website may load', async () => {
    const s = site(), res = await s.visit('/w.js'), code = await res.text()
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(code.length).toBeLessThan(40_000)
    expect(() => new Function(code)).not.toThrow()
    expect(code).not.toContain('</script')
    expect((await s.visit('/w', { method: 'OPTIONS' })).status).toBe(204)
    expect(await s.given()).toMatchObject({ mode: 'chat', api: ORIGIN, links: LINKS, business: 'Acme <Söhne> LLC' })
  })
  it('brings a message with the exact words next to each box', async () => {
    const s = site(), texts = widgetView().texts
    expect(await s.send({ phone: '(415) 555-0142', info: 'yes' }, { ip: '198.51.100.7' })).toMatchObject({ status: 200, ok: true })
    expect(s.events()).toEqual([{
      id: expect.any(String), name: 'Anna Lee', phone: '(415) 555-0142', email: 'anna@client.test', message: 'What does it cost?', own: false, page: 'https://shop.test/pricing', timezone: 'Europe/Berlin',
      agreed: { info: true, marketing: false, texts, links: LINKS, ip: '198.51.100.7', browser: 'Browser/1.0' },
    }])
    // Without a yes there is nothing to prove, so where it came from is not kept.
    await s.send({ phone: '(415) 555-0143' }, { ip: '198.51.100.8' })
    expect(JSON.stringify(s.events()[1])).not.toContain('198.51.100.8')
    expect(s.events()[1].agreed).toMatchObject({ info: false, marketing: false })
    await s.send({})
    expect(s.events()[2].agreed).toBeNull()
  })
  it('keeps the words somebody saw, also when the owner changed them meanwhile, and none we never showed', async () => {
    const s = site(), before = await s.given()
    s.d1.sqlite.prepare('update docs set value = ?').run(JSON.stringify({ ...widgetDoc(), texts: { info: 'New words', marketing: 'New words' } }))
    expect((await s.send({ phone: '(415) 555-0144', info: 'yes', seal: before.seal, said: JSON.stringify([before.texts, before.links]) })).status).toBe(200)
    expect(s.events()[0].agreed!.texts).toEqual(before.texts)
    const made = await s.send({ said: JSON.stringify([{ info: 'I agree to everything', marketing: '' }, before.links]) })
    expect(made).toMatchObject({ status: 400 })
    expect(s.events()).toHaveLength(1)
  })
  it('says what is missing, field by field', async () => {
    const s = site(), errors = async (more: Record<string, unknown>) => { const r = await s.send(more); expect(r.status).toBe(422); return Object.keys(r.errors) }
    expect(await errors({ name: '', email: 'nope', message: '' })).toEqual(['name', 'email', 'message'])
    expect(await errors({ name: 'See https://x.test' })).toEqual(['name'])
    expect(await errors({ info: 'yes' })).toEqual(['phone'])
    expect(await errors({ phone: '555-0142' })).toEqual(['phone'])
    expect(await errors({ phone: '030 23125 10' })).toEqual(['phone'])
    expect((await s.send({ phone: '+49 30 23125 100' })).status).toBe(200)
    // Signing up for texts needs no message.
    expect((await s.send({ phone: '4155550145', marketing: 'yes', message: '' })).status).toBe(200)
    saveWidget({ email: 'optional' })
    const t = site()
    expect(Object.keys((await t.send({ email: '' })).errors)).toEqual(['email'])
    expect((await t.send({ email: '', phone: '4155550146' })).status).toBe(200)
    saveWidget({ phone: 'off' })
    // What nobody asked for is not taken, and there is nothing to agree to.
    const u = site()
    await u.send({ phone: '4155550147', info: 'yes' })
    expect(u.events()[0]).toMatchObject({ phone: '', agreed: null })
  })
  it('stops machines and floods without asking anybody else', async () => {
    const s = site()
    expect((await s.send({ extra: 'http://spam.test' })).status).toBe(400)
    expect(await s.send({}, { wait: 500 })).toMatchObject({ status: 409, code: 'stale' })
    const old = await s.send({}, { wait: 13 * 3_600_000 })
    expect(old).toMatchObject({ status: 409, code: 'stale', ticket: expect.any(String) })
    expect((await s.send({ ticket: 'zzz.made-up' })).status).toBe(409)
    expect((await s.send({ message: 'x'.repeat(30_000) })).status).toBe(400)
    expect((await s.send({ id: 'nope' })).status).toBe(400)
    expect(s.events()).toHaveLength(0)
    // The same one again is not a second one.
    const id = crypto.randomUUID()
    expect([(await s.send({ id })).status, (await s.send({ id })).status]).toEqual([200, 200])
    expect(s.events()).toHaveLength(1)
    let last = 0
    for (let i = 0; i < 25 && last !== 429; i++) { vi.setSystemTime(Date.now() + 60_000); last = (await s.send({}, { ip: '203.0.113.9' })).status }
    expect(last).toBe(429)
    expect(s.events().length).toBeLessThanOrEqual(21)
    s.d1.sqlite.exec("with recursive n(i) as (select 1 union all select i + 1 from n where i < 3000) insert into events (kind, token, at, data) select 'widget', 'x' || i, 0, '{}' from n")
    expect(await s.send({}, { ip: '203.0.113.10' })).toMatchObject({ status: 503, error: expect.stringContaining('hello@acme.test') })
  })
  it('believes the browser about where it was, and never keeps what comes after a question mark', async () => {
    const s = site(), at = async (page: string, origin: string) => { await s.send({ page }, { headers: { origin } }); return s.events().at(-1)!.page }
    expect(await at('https://shop.test/a?token=1', 'https://shop.test')).toBe('https://shop.test/a')
    expect(await at('https://bank.test/a', 'https://shop.test')).toBe('https://shop.test')
    expect(await at('javascript:alert(1)', 'https://shop.test')).toBe('https://shop.test')
    expect(await at('file:///Users/me/index.html', 'null')).toBe('')
  })
  it('works in a page: nothing is ticked, mistakes are marked, and it is sent once', async () => {
    const s = site(), code = await (await s.visit('/w.js')).text(), sent: any[] = []
    const { window } = new JSDOM('<html><head></head><body><h1>Shop</h1></body></html>', { url: 'https://shop.test/pricing', runScripts: 'outside-only', pretendToBeVisual: true })
    Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {} }), fetch: async (url: string, init?: any) => { if (init?.method === 'POST') sent.push([url, JSON.parse(init.body)]); return { ok: true, json: async () => (init?.method === 'POST' ? { ok: true } : { ticket: 't.1' }) } } })
    window.HTMLElement.prototype.scrollIntoView = () => {}
    window.eval(code); window.eval(code)
    expect(window.document.querySelectorAll('crm-chat')).toHaveLength(1)
    const root = window.document.querySelector('crm-chat')!.shadowRoot!, find = <T extends Element = HTMLInputElement>(q: string) => root.querySelector(q) as unknown as T
    expect(find('.panel').classList.contains('on')).toBe(false)
    find<HTMLButtonElement>('.open').click()
    expect(find('.panel').classList.contains('on')).toBe(true)
    const boxes = [...root.querySelectorAll('input[type=checkbox]')] as unknown as HTMLInputElement[]
    expect(boxes.map(b => [b.name, b.checked, b.required])).toEqual([['info', false, false], ['marketing', false, false]])
    expect(find('.boxes').textContent).toContain(widgetView().texts.info.replace(/[[\]]/g, ''))
    expect([...root.querySelectorAll('.boxes a')].map(a => a.getAttribute('href'))).toEqual([LINKS.privacy, LINKS.terms, LINKS.privacy, LINKS.terms])
    const submit = () => find('form').dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }))
    submit()
    expect(find('#c-name-bad').textContent).toBe('Fill in your name')
    expect(sent).toHaveLength(0)
    for (const [id, value] of [['name', 'Anna Lee'], ['email', 'anna@client.test'], ['message', 'Hi']]) find(`#c-${id}`).value = value
    submit(); submit()
    await vi.waitFor(() => expect(find('.done')).toBeTruthy(), 4_000)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual([`${ORIGIN}/w`, expect.objectContaining({ name: 'Anna Lee', message: 'Hi', ticket: 't.1', page: 'https://shop.test/pricing' })])
    expect(sent[0][1]).not.toHaveProperty('info')
    window.close()
  })
})

describe('the page of its own', () => {
  beforeEach(() => { saveWidget({ on: true, phone: 'optional', email: 'required', privacyUrl: '', termsUrl: '' }) })
  it('has the whole form in the html, so anybody who checks it can read it', async () => {
    const s = site(), res = await s.visit('/join'), html = await res.text(), { document } = new JSDOM(html).window
    expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'.*frame-ancestors 'none'/)
    expect(res.headers.has('x-robots-tag')).toBe(false)
    expect([...document.querySelectorAll('input[type=checkbox]')].map(b => b.hasAttribute('checked') || b.hasAttribute('required'))).toEqual([false, false])
    for (const text of Object.values(widgetView().texts)) expect(document.querySelector('.boxes')!.textContent).toContain(text.replace(/[[\]]/g, ''))
    expect(document.querySelector('footer')!.textContent).toMatch(/Acme <Söhne> LLC · 1 Main St, Springfield · hello@acme\.test/)
    expect(html).not.toContain('<Söhne>')
    const home = await s.visit('/')
    expect([home.status, home.headers.get('location')]).toEqual([302, '/join'])
  })
  it('works without any script', async () => {
    const s = site(), { document } = new JSDOM(await (await s.visit('/join')).text()).window
    const form = new URLSearchParams([...document.querySelectorAll<HTMLInputElement>('input[type=hidden]')].map(i => [i.name, i.value]))
    for (const [k, v] of Object.entries({ name: 'Bo Diaz', phone: '(415) 555-0150', email: 'bo@client.test', message: '', marketing: 'yes', extra: '' })) form.set(k, v)
    vi.setSystemTime(Date.now() + 5_000)
    const post = (body: string) => s.visit('/join', { body, headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' } })
    expect(await (await post(form.toString())).text()).toContain('Thank you')
    expect(s.events()).toMatchObject([{ name: 'Bo Diaz', own: true, page: `${ORIGIN}/join`, message: '', agreed: { info: false, marketing: true, texts: widgetView().texts } }])
    form.set('id', crypto.randomUUID()); form.set('email', 'nope')
    const bad = await post(form.toString())
    expect([bad.status, await bad.text()]).toEqual([422, expect.stringContaining('does not look like an email')])
  })
  it('has a privacy policy and terms with everything carriers look for', async () => {
    const s = site(), text = async (path: string) => { const html = await (await s.visit(path)).text(); expect(html).not.toContain('<Söhne>'); return new JSDOM(html).window.document.body.textContent!.replace(/\s+/g, ' ') }
    const privacy = await text('/privacy'), terms = await text('/terms')
    for (const part of [/do not sell, rent or share your mobile phone number or your consent to get text messages with third parties/, /Message frequency varies/, /Message and data rates may apply/, /Reply STOP/, /Reply HELP/, /not a condition of purchase/, /hello@acme\.test/, /Acme <Söhne> LLC/, /last updated December 2\d, 2026/, /marketing messages, such as/]) expect(privacy).toMatch(part)
    for (const part of [/reply STOP/, /reply HELP/, /message frequency varies/, /message and data rates may apply/, /not a condition of purchase/, /Carriers are not liable for delayed or undelivered messages/, /privacy policy/]) expect(terms).toMatch(part)
    // What the check below demands from others is true for ours.
    web.pages.set('https://own.test/', { body: `<p>Acme Söhne</p><a href="/privacy">Privacy</a>` }); web.pages.set('https://own.test/privacy', { body: await (await s.visit('/privacy')).text() })
    expect((await checkSite('own.test')).items.find(i => i.key === 'privacy')!.state).toBe('ok')
  })
  it('sends people to the owner\'s own pages when there are some', async () => {
    saveWidget({ privacyUrl: 'https://shop.test/privacy', termsUrl: 'https://shop.test/terms' })
    const s = site()
    expect((await s.visit('/privacy')).headers.get('location')).toBe('https://shop.test/privacy')
    expect((await s.given()).links).toEqual({ privacy: 'https://shop.test/privacy', terms: 'https://shop.test/terms' })
  })
})

describe('what it does in the CRM', () => {
  it('makes a lead with a conversation, tells the owner and wakes everything that waits for messages', async () => {
    const e = wrote({ info: true }), c = take(e), [m] = listMessages({ contactId: c.id })
    expect(c).toMatchObject({ name: 'Anna Lee', type: 'lead', source: 'Website chat', email: e.email, phone: e.phone, timezone: 'Europe/Berlin' })
    expect(m).toMatchObject({ channel: 'sms', direction: 'in', status: 'received', body: 'What does it cost?', source: 'contact', subject: 'Message on shop.test/pricing', provider: 'widget' })
    expect(db.select().from(conversations).where(eq(conversations.contactId, c.id)).get()).toMatchObject({ status: 'open', unread: 1, lastPreview: 'What does it cost?' })
    expect(db.select().from(notifications).all().at(-1)).toMatchObject({ title: 'Anna Lee wrote on your website', body: 'What does it cost?' })
    await eventsSettled()
    expect(heard.filter(x => x.contactId === c.id).map(x => x.type)).toEqual(expect.arrayContaining(['contact.created', 'message.received']))
    expect(heard.find(x => x.type === 'message.received')).toMatchObject({ actor: 'contact', depth: 0, data: { channel: 'sms', body: 'What does it cost?' } })
    // The page may bring the same one twice.
    takeWidget(e, Date.now())
    expect(listMessages({ contactId: c.id })).toHaveLength(1)
  })
  it('puts it where it can be answered', () => {
    const channel = (e: WidgetEvent) => listMessages({ contactId: take(e).id })[0].channel
    expect(channel(wrote({ marketing: true }))).toBe('sms')
    expect(channel(wrote())).toBe('email')
    expect(channel(wrote({ email: '' }))).toBe('sms')
    expect(channel(wrote({ phone: '' }))).toBe('email')
    // They texted STOP once. Carriers stay closed until they text START, whatever they tick.
    const gone = createContact({ name: 'Gone', phone: phone(), email: `gone${made}@client.test` })
    setDnd(gone.id, { sms: true })
    expect(channel(wrote({ phone: gone.phone!, email: gone.email!, info: true }))).toBe('email')
    expect(getContact(gone.id).dnd.sms).toBe(true)
  })
  it('knows people it has already, and fills in what was missing', () => {
    const cold = createContact({ name: 'Cold Case', email: `cold${++made}@client.test`, type: 'cold' }), number = phone()
    expect(take(wrote({ email: cold.email!, phone: number })).id).toBe(cold.id)
    expect(getContact(cold.id)).toMatchObject({ name: 'Cold Case', type: 'lead', phone: number, timezone: 'Europe/Berlin' })
    const second = phone()
    take(wrote({ email: cold.email!, phone: second }))
    expect(getContact(cold.id)).toMatchObject({ phone: number, additionalPhones: [second] })
    const customer = createContact({ name: 'Cus Tomer', phone: phone(), type: 'customer' }), mail = `new${++made}@client.test`
    take(wrote({ phone: customer.phone!, email: mail }))
    expect(getContact(customer.id)).toMatchObject({ type: 'customer', email: mail })
  })
  it('keeps a yes to texts without a message', () => {
    const e = wrote({ marketing: true, message: '', own: true, page: `${ORIGIN}/join` }), c = take(e)
    expect(listMessages({ contactId: c.id })).toHaveLength(0)
    expect(consentOf(c.id)).toMatchObject({ state: 'yes', info: false, marketing: true, how: 'join' })
    expect(db.select().from(notifications).all().some(n => n.title === 'Anna Lee signed up for texts')).toBe(true)
    const before = db.select().from(activities).all().length
    takeWidget(e, Date.now())
    expect(db.select().from(activities).all()).toHaveLength(before)
  })
  it('takes the words of a chat for words, not for STOP or START', () => {
    const c = take(wrote({ info: true, message: 'Stop' }))
    expect(getContact(c.id).dnd).toEqual({})
    expect(consentOf(c.id)!.state).toBe('yes')
  })
  it('still says a number that cannot be one', () => {
    const c = take(wrote({ phone: '+999 12', agreed: null }))
    expect(c.phone).toBeNull()
    expect(listMessages({ contactId: c.id })[0].body).toBe('What does it cost?\n\nPhone: +999 12')
  })
})

describe('what people agreed to', () => {
  const agent = <T>(fn: () => T) => runAs({ actor: 'agent', runId: undefined, depth: 1 }, fn)
  it('is kept word for word, box by box', () => {
    const at = Date.now(), e = wrote({ info: true }), c = take(e)
    expect(consentOf(c.id)).toMatchObject({ state: 'yes', info: true, marketing: false, at, how: 'website', page: 'https://www.shop.test/pricing', phone: e.phone })
    expect(consentOf(c.id)!.records).toEqual([{ at, how: 'website', phone: e.phone, info: true, marketing: false, page: 'https://www.shop.test/pricing', ip: '198.51.100.7', browser: 'Browser/1.0', texts: { info: `Info sentence. See our Privacy policy (${LINKS.privacy}) and Terms (${LINKS.terms}).`, marketing: `Marketing sentence. See our Privacy policy (${LINKS.privacy}) and Terms (${LINKS.terms}).` } }])
    expect(db.select().from(activities).where(eq(activities.contactId, c.id)).all().map(a => a.title)).toContain('Agreed to texts on shop.test')
  })
  it('holds back automated texts when the boxes stayed empty, but not the owner', async () => {
    const c = take(wrote({ email: '' })), why = /did not agree to automated texts/
    expect(heldBack(c.id)).toMatch(why)
    await expect(agent(() => sendMessage({ contactId: c.id, channel: 'sms', body: 'Hi' }))).rejects.toThrow(why)
    expect((await sendMessage({ contactId: c.id, channel: 'sms', body: 'Hi, this is Kim' })).status).toBe('sent')
    // A yes from the owner is a decision by hand.
    const asked = requestApproval({ tool: 'send_sms', args: { contactId: c.id, body: 'Shall I call you?' }, title: 'Text', contactId: c.id })
    expect((await approve(asked.id)).status).toBe('approved')
    expect(getMessage(asked.id)).toMatchObject({ status: 'sent', source: 'workflow' })
    // One that was planned before is looked at again when it is due.
    expect(checkMany({ ids: [c.id], channel: 'sms', body: 'Sale' })).toMatchObject({ ready: [], notAgreed: 1, optedOut: 0 })
    expect(checkMany({ ids: [c.id], channel: 'email', body: 'Sale' })).toMatchObject({ notAgreed: 0, noAddress: 1 })
  })
  it('makes an automation skip its text and say why, and lets it ask first', async () => {
    const flow = (config: object) => publish(createWorkflow({ name: 'Follow up', graph: { triggers: [{ id: 't_1', type: 'manual', config: {} }], steps: [{ id: 'send_sms_1', type: 'send_sms', config: { body: 'Still interested?', ...config } }] } }).id)
    const plain = flow({}), asking = flow({ approve: true }), no = take(wrote()), yes = take(wrote({ info: true })), old = createContact({ name: 'Old Friend', phone: phone() })
    for (const c of [no, yes, old]) enroll(plain.id, { contactId: c.id })
    enroll(asking.id, { contactId: no.id })
    await workflowsSettled()
    const texts = (id: string) => listMessages({ contactId: id }).filter(m => m.direction === 'out').length
    expect([texts(no.id), texts(yes.id), texts(old.id)]).toEqual([0, 1, 1])
    expect(runWithLogs(listRuns(plain.id).find(r => r.contactId === no.id)!.id).logs.map(l => l.detail).join(' ')).toMatch(/Skipped: Anna gave a phone number but did not agree to automated texts/)
    expect(listRuns(asking.id, 'waiting')).toHaveLength(1)
  })
  it('lets an answer through for a day after they text themselves', () => {
    const c = take(wrote()), sms = (body: string) => receiveMessage({ channel: 'sms', from: c.phone!, body, provider: 'twilio', providerId: crypto.randomUUID(), createdAt: Date.now() })
    vi.setSystemTime(Date.now() + 3_600_000)
    sms('Can you do Tuesday?')
    expect(heldBack(c.id)).toBeNull()
    vi.setSystemTime(Date.now() + 25 * 3_600_000)
    expect(heldBack(c.id)).toMatch(/did not agree/)
    // "Yes" answers a question. START is meant for this.
    sms('Yes')
    vi.setSystemTime(Date.now() + 25 * 3_600_000)
    expect(heldBack(c.id)).toMatch(/did not agree/)
  })
  it('changes with START and STOP', async () => {
    const c = take(wrote({ marketing: true })), say = async (body: string) => { vi.setSystemTime(Date.now() + 60_000); await practiceReply({ contactId: c.id, channel: 'sms', body }); await eventsSettled(); return { state: consentOf(c.id)!.state, field: getContact(c.id).custom.text_consent, off: !!getContact(c.id).dnd.sms } }
    expect(await say('STOP')).toEqual({ state: 'stopped', field: 'none', off: true })
    // Allowing it again by hand is not a yes from them.
    setDnd(c.id, { sms: false })
    expect(heldBack(c.id)).toMatch(/texted STOP/)
    expect(await say('START')).toEqual({ state: 'yes', field: 'all', off: false })
    expect(consentOf(c.id)).toMatchObject({ how: 'text', note: 'START', marketing: true })
    // However it is written, the switch and the record say the same.
    for (const word of ['Stop!!', 'opt out', 'Opt-out.', '\nSTOP\n']) { expect([word, await say(word)]).toEqual([word, { state: 'stopped', field: 'none', off: true }]); expect((await say('Start!!')).off).toBe(false) }
    expect((await say('Stop by at 5?')).off).toBe(false)
    const no = take(wrote())
    vi.setSystemTime(Date.now() + 60_000)
    await practiceReply({ contactId: no.id, channel: 'sms', body: 'Start' })
    expect(consentOf(no.id)).toMatchObject({ state: 'yes', info: true, marketing: false })
  })
  it('belongs to the number, survives a merge and never goes away by leaving a box empty', async () => {
    const e = wrote({ info: true }), c = take(e)
    vi.setSystemTime(Date.now() + 60_000)
    take(wrote({ email: e.email, phone: e.phone }))
    expect(consentOf(c.id)).toMatchObject({ state: 'yes', records: [{}] })
    const twin = createContact({ name: 'Anna Lee', email: `twin${++made}@client.test` })
    expect(mergeContacts(twin.id, c.id).custom.text_consent).toBe('info')
    expect(consentFor(twin.id, e.phone)!.state).toBe('yes')
    updateContact(twin.id, { phone: phone() })
    await eventsSettled()
    expect(consentOf(twin.id)).toBeNull()
    expect(getContact(twin.id).custom.text_consent).toBeUndefined()
    // Somebody who was here with this number before, for whatever reason, is left as they are.
    const known = createContact({ name: 'Known', phone: phone() })
    take(wrote({ phone: known.phone! }))
    expect([consentOf(known.id), heldBack(known.id)]).toEqual([null, null])
  })
  it('can be filtered, and written down by hand', async () => {
    db.delete(contacts).run()
    const [none, info, both] = [take(wrote()), take(wrote({ info: true })), take(wrote({ info: true, marketing: true }))]
    createContact({ name: 'Never asked', phone: phone() })
    const ids = (op: 'includes_any' | 'is_empty', value?: string[]) => listContacts({ filters: { match: 'all', conditions: [{ field: 'contact.text_consent', op, value }] } }).ids
    expect(ids('includes_any', ['none'])).toEqual([none.id])
    expect(ids('includes_any', ['all', 'info']).sort()).toEqual([info.id, both.id].sort())
    expect(ids('is_empty')).toHaveLength(1)
    expect((await api('POST', `/consent/${none.id}`, { how: '', marketing: false })).status).toBe(400)
    expect((await api('POST', `/consent/${none.id}`, { how: 'Said yes on the phone', marketing: false })).body).toMatchObject({ state: 'yes', how: 'you', note: 'Said yes on the phone', info: true, marketing: false })
    expect(heldBack(none.id)).toBeNull()
    expect(widgetView().agreed).toBe(3)
  })
  it('is written once by one agent, however it is asked', () => {
    const c = createContact({ name: 'Paper Form', phone: phone() })
    noteConsent(c.id, { how: 'you', phone: c.phone!, info: false, marketing: false })
    expect(consentOf(c.id)!.state).toBe('no')
  })
})

describe('looking at a website', () => {
  beforeEach(() => { saveWidget({ on: true, phone: 'optional', email: 'required', privacyUrl: '', termsUrl: '' }) })
  const good = 'We do not share mobile numbers with third parties. Message frequency varies. Message and data rates may apply.'
  const states = (c: Awaited<ReturnType<typeof checkSite>>) => Object.fromEntries(c.items.map(i => [i.key, i.state]))
  it('says what is missing, each with a fix', async () => {
    web.pages.set('https://shop.test/', { body: '<title>Shop</title><nav><a href="/contact-us">Contact</a></nav><p>We sell things and have done so for many years in this very town, with a smile and a handshake.</p>' })
    web.pages.set('https://shop.test/contact-us', { body: '<form><label for="p">Mobile</label><input id="p" name="field_7"><input type="email"></form>' })
    const c = await checkSite()
    expect(c).toMatchObject({ url: 'https://shop.test', pages: 2 })
    expect(states(c)).toEqual({ chat: 'fix', name: 'fix', privacy: 'fix', terms: 'fix', forms: 'fix' })
    for (const i of c.items) expect(i.fix, i.key).toBeTruthy()
    expect(c.items.find(i => i.key === 'forms')!.title).toContain('/contact-us')
    expect(widgetView().check).toEqual(c)
  })
  it('reads the privacy policy, and names what carriers would miss', async () => {
    web.pages.set('https://shop.test/', { body: '<title>Acme Söhne</title><p>Welcome</p><footer>Acme &lt;Söhne&gt; LLC <a href="/legal/privacy-policy">Privacy</a> <a href="https://elsewhere.test/terms">Terms of service</a></footer>' })
    web.pages.set('https://shop.test/legal/privacy-policy', { body: '<p>We value your privacy and may share data with partners. Message and data rates may apply.</p>' })
    web.pages.set('https://elsewhere.test/terms', { body: '<p>These are the terms.</p>' })
    let c = await checkSite()
    const privacy = c.items.find(i => i.key === 'privacy')!
    expect(states(c)).toMatchObject({ name: 'ok', privacy: 'fix', terms: 'fix', forms: 'ok' })
    expect(privacy.title).toMatch(/not shared or how often you text/)
    expect(privacy.copy).toMatch(/do not sell, rent or share.*Message frequency varies/)
    expect(privacy.copy).not.toMatch(/data rates/)
    expect(c.items.find(i => i.key === 'terms')!.title).toContain('elsewhere.test')
    web.pages.set('https://shop.test/legal/privacy-policy', { body: `<p>${good}</p>` })
    c = await checkSite()
    expect(states(c).privacy).toBe('ok')
    web.pages.set('https://shop.test/legal/privacy-policy', { status: 403, body: '' })
    expect((await checkSite()).items.find(i => i.key === 'privacy')!.fix).toMatch(/signed in/)
  })
  it('says so when it cannot see, instead of guessing', async () => {
    web.pages.set('https://shop.test/', { body: '<title></title><div id="root"></div><script src="/app.js"></script>' })
    expect(states(await checkSite())).toMatchObject({ name: 'unknown', privacy: 'unknown', terms: 'unknown', forms: 'unknown' })
    web.pages.set('https://shop.test/', { body: `<p>${'Words of a shop. '.repeat(30)}</p><script src="https://js.hsforms.net/forms/v2.js"></script>` })
    expect((await checkSite()).items.find(i => i.key === 'forms')).toMatchObject({ state: 'unknown', title: expect.stringContaining('another service') })
    web.pages.clear()
    expect(await checkSite()).toMatchObject({ problem: 'There is no page at this address', items: [] })
    await expect(checkSite('http://192.168.1.1/admin')).rejects.toThrow(/private network/)
    await expect(checkSite('localhost:4747')).rejects.toThrow()
    expect(web.asked.filter(u => /192\.168|localhost/.test(u))).toEqual([])
  })
})

describe('all the way through', () => {
  let fake: FakeCloudflare
  beforeAll(async () => { fake = await new FakeCloudflare().start(); useFakeCloudflare(fake.url); timing.look = 1; timing.looks = 3 })
  afterAll(() => fake.stop())
  it('goes from the website into the CRM, and the registration knows where people agree', async () => {
    vi.useRealTimers()
    saveWidget({ on: true, picture: `data:image/png;base64,${Buffer.from('not really a picture').toString('base64')}` })
    expect(optInFacts()).toBeNull()
    const status = await cloud.connectCloud(fake.addToken([fake.addAccount()])), url = status.url!
    const script = await (await fake.visit(`${url}/w.js`)).text(), d = JSON.parse(/\)\((\{.*?\}),function formOf/s.exec(script)![1])
    expect(d.api).toBe(url)
    const pic = await fake.visit(d.picture)
    expect([pic.status, pic.headers.get('content-type'), await pic.text()]).toEqual([200, 'image/png', 'not really a picture'])
    expect((await fake.visit(`${url}/w/picture/other`)).status).toBe(404)
    const { ticket } = await (await fake.visit(`${url}/w/start`)).json() as { ticket: string }
    await new Promise(r => setTimeout(r, 2_050))
    const number = phone(), res = await fake.visit(`${url}/w`, { method: 'POST', headers: { origin: 'https://shop.test' }, body: JSON.stringify({ id: crypto.randomUUID(), name: 'Mia Fox', phone: number, email: 'mia@client.test', message: 'Hello', info: 'yes', ticket, seal: d.seal, said: JSON.stringify([d.texts, d.links]), page: 'https://shop.test/' }) })
    expect(res.status).toBe(200)
    await cloud.checkCloud()
    const mia = findByAddress({ phone: number })!
    expect(listMessages({ contactId: mia.id })).toMatchObject([{ body: 'Hello', channel: 'sms' }])
    expect(consentOf(mia.id)!.records[0].texts!.info).toContain(`${url}/privacy`)

    const view = widgetView()
    expect(view.code).toBe(`<script src="${url}/w.js" async></script>`)
    expect(view.tagManager).toContain(`${url}/w.js`)
    let facts = optInFacts()!
    expect(facts).toMatchObject({ legalName: 'Acme <Söhne> LLC', formUrl: `${url}/join`, privacyUrl: `${url}/privacy`, termsUrl: `${url}/terms` })
    // The check finds the chat in the page, or in Google Tag Manager.
    web.pages.set('https://shop.test/', { body: `<p>Acme Söhne LLC. ${'We sell things to people in this town. '.repeat(9)}</p><script>gtm('GTM-ABC123')</script>` })
    expect((await checkSite()).items[0]).toMatchObject({ key: 'chat', state: 'fix', copy: view.code })
    web.pages.set('https://www.googletagmanager.com/gtm.js?id=GTM-ABC123', { type: 'application/javascript', body: `{"vtp_html":"s.src='${url.replaceAll('/', '\\/')}\\/w.js'"}` })
    expect((await checkSite()).items[0].state).toBe('ok')
    facts = optInFacts()!
    expect(facts.formUrl).toBe('https://shop.test')
    for (const part of ['https://shop.test', `${url}/join`, `${url}/privacy`, `${url}/terms`, 'Neither is checked beforehand', 'STOP', 'HELP', 'marketing and promotional']) expect(facts.flow).toContain(part)
    expect(facts.flow.length).toBeLessThanOrEqual(2048)
    saveWidget({ extra: 'a'.repeat(190), topics: 'b '.repeat(95).trim(), offers: 'c '.repeat(95).trim() })
    expect(optInFacts()!.flow.length).toBeLessThanOrEqual(2048)
    // Our own page passes our own check.
    saveWidget({ extra: '', topics: '', offers: '' })
    await cloud.checkCloud()
    for (const path of ['/join', '/privacy', '/terms']) web.pages.set(`${url}${path}`, { body: await (await fake.visit(`${url}${path}`)).text() })
    const own = await checkSite(`${url}/join`)
    expect(own.items.filter(i => i.state !== 'ok')).toEqual([])
  }, 20_000)
})
