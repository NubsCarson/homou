import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../server/app.ts'
import { db, notifications, settings } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { removeSetting, setAccount, setSecret, setSetting } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { timing as cloudTiming } from '../server/providers/cloud-setup.ts'
import { timing, useFakeTwilio } from '../server/providers/twilio-api.ts'
import { pace } from '../server/providers/twilio-a2p.ts'
import type { WebReply } from '../server/providers/web.ts'
import * as reg from '../server/services/registration.ts'
import { saveWidget, widgetPreview } from '../server/services/widget.ts'
import { EXCHANGES, problemsIn, reasonFor, type RegistrationForm, type RegistrationView } from '../shared/registration.ts'
import { SID, startFakeTwilio, TOKEN } from './fake-twilio.ts'

/** What the registration sends to Twilio, held against Twilio's own pages: the order, what goes along, what it costs and what comes back. */

const web = vi.hoisted(() => ({ pages: new Map<string, string>() }))
vi.mock('../server/providers/web.ts', async original => {
  const real = await original<typeof import('../server/providers/web.ts')>()
  return { ...real, getWeb: async (address: string | URL): Promise<WebReply> => { const url = real.webAddress(String(address)), found = web.pages.get(url.href); return { status: found ? 200 : 404, url, type: 'text/html; charset=utf-8', headers: {}, body: Buffer.from(found ?? '') } } }
})

let fake: Awaited<ReturnType<typeof startFakeTwilio>>
const PAGE = 'https://chat.northwind.example', SITE = 'https://northwind.example'
const http = async (path: string, method: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api/phone${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, { door: 'home' }); return { status: res.status, ...(await res.json() as RegistrationView & { error?: string; code?: string }) } }
const call = (method: string, path = '', body?: unknown) => http(`/registration${path}`, method, body)
const paid = () => fake.charged.map(c => `${c.what} ${c.cents}`)
const asked = (re: RegExp) => fake.requests.filter(r => re.test(`${r.method} ${r.path}`))
const short = (path: string) => path.replace(/^\/(trusthub|messaging|api)\/(v1|2010-04-01)/, '').replace(/\b(BU|IT|MG|BN|RD|AD|AC|RN)[\da-z]{10,}/g, '$1')
const minute = async (n = 1) => { for (let i = 0; i < n; i++) { vi.setSystemTime(Date.now() + 61_000); await reg.tick() } }
const part = (type: string) => [...fake.parts.values()].filter(p => p.type === type).at(-1)!.attributes
const byHand = (more = {}) => { fake.brands.push({ sid: `BN${'7'.repeat(32)}`, status: 'APPROVED', identity_status: 'VERIFIED', brand_type: 'STANDARD', errors: [], mock: false, skip_automatic_sec_vet: true, a2p_profile_bundle_sid: `BU${'7'.repeat(32)}`, tcr_id: 'BXXXXXX', date_created: new Date().toISOString(), ...more }) }

const ABOUT: Partial<RegistrationForm> = {
  country: 'US', hasTaxId: 'yes', taxIdSeen: true, legalName: 'Northwind Studio LLC', tradeName: 'Northwind', businessType: 'Limited Liability Corporation', industry: 'CONSTRUCTION', idType: 'EIN', email: 'hello@northwind.example',
  addressCountry: 'US', street: '12 Main St', suite: 'Suite 4', city: 'Austin', state: 'TX', postal: '78701', firstName: 'Robin', lastName: 'Park', personEmail: 'robin@northwind.example', personPhone: '+15125550100', position: 'CEO', title: 'Owner',
  volume: 'low', setup: 'chat', about: 'both', service: 'kitchen remodeling', website: SITE, onlyForm: true, ticks: ['no_affiliates'],
}
const SOLE: Partial<RegistrationForm> = { ...ABOUT, hasTaxId: 'no', soleName: 'Robin Park', soleIndustry: 'CONSTRUCTION', mobile: '+15125550188', tradeName: '' }
const LISTED: Partial<RegistrationForm> = { ...ABOUT, listed: true, exchange: 'NYSE', ticker: 'nwnd', listedEmail: 'ir@northwind.example' }
function online(name = 'Northwind Studio LLC') {
  const s = `<script src="${PAGE}/w.js" async></script>`
  web.pages.set(`${SITE}/`, `<html><head><title>${name}</title></head><body><h1>${name}</h1><p>${'We design and build kitchens in Austin and the towns around it. '.repeat(8)}</p><p>Northwind is run by Robin Park. Call (512) 555-0100 or write to hello@northwind.example, 12 Main St, Austin</p><a href="${PAGE}/privacy">Privacy policy</a> <a href="${PAGE}/terms">Terms</a>${s}</body></html>`)
  for (const show of ['join', 'privacy', 'terms'] as const) web.pages.set(`${PAGE}/${show}`, widgetPreview(show, false, 'n'))
}
async function check(name?: string) { online(name); const v = await call('POST', '/check'); expect(v.checks!.list.filter(c => c.state === 'fix')).toEqual([]); return v }
/** Filled in, verified, rehearsed and checked. Only the priced click is missing. */
async function ready(form: Partial<RegistrationForm> = ABOUT) { fake.addProfile(); await call('PATCH', '', form); await check(); await minute(2); return call('GET') }

const outside: string[] = []
beforeAll(async () => {
  const real = globalThis.fetch
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => { const url = new URL(input instanceof Request ? input.url : String(input)); if (url.hostname === '127.0.0.1') return real(input, init); outside.push(url.host); return Promise.reject(new TypeError('blocked')) })
  seed()
  fake = await startFakeTwilio()
  useFakeTwilio(fake.url)
  Object.assign(cloudTiming, { push: 2_000_000_000 })
  Object.assign(timing, { lookups: [1, 1], retry: 1, buildPoll: 1 }); Object.assign(pace, { between: 0, settle: 0 })
})
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-24T15:00:00Z') })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  web.pages.clear()
  for (const key of ['registration', 'phone', 'phone_texting', 'phone_sync', 'widget_check', 'widget']) removeSetting(key)
  db.delete(notifications).run()
  Object.assign(fake, { requests: [], numbers: [], messages: [], messaging: [], profiles: [], products: [], parts: new Map(), documents: new Map(), addresses: new Map(), brands: [], charged: [], trouble: [], canEdit: false, practice: 'APPROVED', registered: false, ends: 'delivered', tollFree: [] })
  reg.resetRegistration()
  setAccount({ businessName: 'Northwind Studio LLC', ownerName: 'Robin Park', ownerEmail: 'hello@northwind.example', ownerPhone: '(512) 555-0100', address: '12 Main St, Suite 4, Austin, TX 78701', website: 'northwind.example', timezone: 'America/Chicago' })
  setSetting('practice_mode', false)
  setSecret('cloud', { url: PAGE, liveAt: 1, accountId: 'a', databaseId: 'd', scriptName: 's', token: 't', syncKey: 'k' })
  saveWidget({ on: true })
  fake.addNumber('+14155550101')
  await http('/connect', 'POST', { accountSid: SID, authToken: TOKEN })
  await http('/use', 'POST', { sid: fake.numbers[0].sid })
})
afterEach(() => { vi.useRealTimers() })
afterAll(async () => { expect(outside).toEqual([]); stopAll(); await fake.close() })

describe('the order Twilio describes', () => {
  it('hands the registration in before anything is registered with it, also the practice one', async () => {
    await ready()
    const posts = asked(/^POST \/(trusthub|messaging)/).map(r => short(r.path))
    expect(posts).toEqual(['/TrustProducts', '/EndUsers', '/TrustProducts/BU/EntityAssignments', '/TrustProducts/BU/EntityAssignments', '/TrustProducts/BU/Evaluations', '/TrustProducts/BU', '/a2p/BrandRegistrations', '/Services', '/Services/MG/Compliance/Usa2p'])
    expect(paid()).toEqual([])
  })
  it('finishes a container it was stopped in the middle of', async () => {
    fake.break(/POST .*TrustProducts\/\w+\/EntityAssignments$/, 'drop')
    fake.addProfile()
    await call('PATCH', '', ABOUT)
    await check()
    await minute(3)
    expect(fake.products).toHaveLength(1)
    expect(fake.products[0].objects.map((o: string) => o.slice(0, 2)).sort()).toEqual(['BU', 'IT'])
    expect((await call('GET')).way.kind).toBe('automatic')
  })
  it('finds a registration that stands on the second page', async () => {
    for (let i = 0; i < 60; i++) byHand({ sid: `BN${String(i).padStart(32, '0')}`, status: 'DELETION_PENDING' })
    byHand()
    expect(await ready()).toMatchObject({ business: { stage: 'approved' }, price: { once: 1500 } })
  })
})

describe('what goes along', () => {
  it('is what stands in the form now, not what stood there at the rehearsal', async () => {
    await ready(SOLE)
    await call('PATCH', '', { street: '77 Oak Ave', suite: '', personEmail: 'park@northwind.example', mobile: '+15125550177' })
    await check()
    await call('POST', '/send', { price: 1950 })
    expect(paid()).toEqual(['business 450'])
    expect([...fake.addresses.values()].at(-1)).toMatchObject({ street: '77 Oak Ave', street_secondary: '' })
    expect(part('starter_customer_profile_information').email).toBe('park@northwind.example')
    expect(part('sole_proprietor_information').mobile_phone_number).toBe('+15125550177')
  })
  it('can move to the other country', async () => {
    await ready(SOLE)
    await call('PATCH', '', { addressCountry: 'CA', state: 'ON', city: 'Toronto', postal: 'M5V 2T6' })
    await check()
    await call('POST', '/send', { price: 1950 })
    const doc = [...fake.documents.values()].filter(d => d.type === 'customer_profile_address').at(-1)!
    expect(fake.addresses.get(doc.attributes.address_sids)).toMatchObject({ iso_country: 'CA', city: 'Toronto' })
  })
  it('sends the stock details of a listed company, and new ones after a change', async () => {
    await ready(LISTED)
    expect(part('us_a2p_messaging_profile_information')).toEqual({ company_type: 'public', stock_exchange: 'NYSE', stock_ticker: 'NWND', brand_contact_email: 'ir@northwind.example' })
    await call('PATCH', '', { ticker: 'NWD', exchange: 'SGX' })
    await check()
    await call('POST', '/send', { price: 1950 })
    expect(part('us_a2p_messaging_profile_information')).toMatchObject({ stock_exchange: 'SGX', stock_ticker: 'NWD' })
    expect(EXCHANGES).toContain('SGX')
  })
  it('names the business the way Twilio verified it, also after a correction there', async () => {
    const profile = fake.addProfile('twilio-approved', { business_name: 'Northwind Design LLC' })
    await call('PATCH', '', ABOUT)
    await call('POST', '/look')
    expect((await call('GET')).texts.description).toMatch(/^Northwind Design LLC,/)
    // The owner corrects it there, and Twilio looks at it again.
    profile.status = 'in-review'
    await call('POST', '/look')
    fake.parts.get(profile.objects[0])!.attributes.business_name = 'Northwind Kitchens LLC'
    profile.status = 'twilio-approved'
    await call('POST', '/look')
    const v = await call('GET')
    expect(v.twilioBusiness!.legalName).toBe('Northwind Kitchens LLC')
    expect(v.texts.description).toMatch(/^Northwind Kitchens LLC,/)
  })
  it('starts from nothing when the tax ID turns up after the rehearsal', async () => {
    await ready(SOLE)
    await call('PATCH', '', ABOUT); await check(); await minute(2)
    expect((await call('GET')).way.kind).toBe('automatic')
    await call('POST', '/send', { price: 1950 })
    const f = asked(/POST .*BrandRegistrations$/).at(-1)!.form, product = fake.products.find(p => p.sid === f.get('A2PProfileBundleSid'))!
    expect(Object.fromEntries(f)).toEqual({ CustomerProfileBundleSid: fake.profiles[0].sid, A2PProfileBundleSid: product.sid, BrandType: 'STANDARD', SkipAutomaticSecVet: 'true' })
    expect(product.policy_sid).toBe('RNb0d4771c2c98518d916a3d4cd70a8f8b')
    expect(product.objects.map((o: string) => fake.parts.get(o)?.type).filter(Boolean)).toEqual(['us_a2p_messaging_profile_information'])
  })
  it('has all three links in the one text that Twilio\'s site has a field for', async () => {
    const flow = 'People fill in the contact form on our website and tick an empty, optional box for texts.', urls = { formUrl: `${SITE}/contact`, privacyUrl: `${SITE}/privacy`, termsUrl: `${SITE}/terms` }
    const v = await call('PATCH', '', { ...ABOUT, setup: 'manual', flow, ...urls })
    expect(v.copy.campaign.rows.find(r => r.label === 'Message flow')!.value).toBe(`${flow} The form can be seen at ${urls.formUrl}. Privacy policy: ${urls.privacyUrl}. Terms: ${urls.termsUrl}`)
    expect((await call('PATCH', '', { flow: 'x'.repeat(2040) })).texts.flow).toHaveLength(2040)
  })
  it('waits for the stock details of a listed company', async () => {
    fake.addProfile(); online()
    await call('PATCH', '', { ...ABOUT, listed: true })
    const v = await call('POST', '/check')
    expect(v.checks!.list.find(c => c.key === 'complete')).toMatchObject({ state: 'fix', place: { step: 'business', field: 'exchange' } })
    await minute(2)
    expect(await call('GET')).toMatchObject({ way: { kind: null } })
    expect(fake.products).toEqual([])
  })
  it('takes only words made of letters and digits for joining', () => {
    const f = { ways: ['keyword'], keyword: 'JOIN!', setup: 'manual' } as RegistrationForm
    const why = (keyword: string) => problemsIn({ ...call0, ...f, keyword }, 'wording').keyword
    expect(why('JOIN!')).toMatch(/letters and digits/)
    expect(why('JOIN, START')).toBeUndefined()
  })
})
const call0 = { ticks: [], samples: [], formUrl: '', flow: '', confirmation: '', privacyUrl: '', termsUrl: '' } as unknown as RegistrationForm

describe('money', () => {
  it('is only spent on the campaign when the business went out from here', async () => {
    await ready()
    fake.break(/POST .*Evaluations$/, 'drop')
    expect((await call('POST', '/send', { price: 1950 })).status).toBe(502)
    // Nothing went out, so nothing was agreed to, and the button is still there.
    expect(await call('GET')).toMatchObject({ agreed: null, sent: { business: false } })
    byHand()
    await minute(32)
    expect(await call('GET')).toMatchObject({ business: { stage: 'approved' }, campaign: { stage: 'none' } })
    expect(paid()).toEqual([])
  })
  it('is not spent by itself when the CRM closed before the business went out', async () => {
    await ready()
    let saved: any
    fake.break(/POST \/messaging\/v1\/a2p\/BrandRegistrations$/, 'drop')
    await call('POST', '/send', { price: 1950 })
    saved = db.select().from(settings).all().find(s => s.key === 'registration')!.value
    expect(saved.lost).toBe('business')
    byHand()
    await minute(32)
    expect(await call('GET')).toMatchObject({ lost: null, business: { stage: 'approved' }, campaign: { stage: 'none' } })
    expect(paid()).toEqual([])
  })
  it('waits with the campaign until the business is verified, not only registered', async () => {
    await ready()
    await call('POST', '/send', { price: 1950 })
    for (const identity of ['UNVERIFIED', 'SELF_DECLARED']) { fake.decideBrand('APPROVED', [], identity); await minute(32) }
    expect(await call('GET')).toMatchObject({ business: { stage: 'waiting' }, campaign: { stage: 'waiting' } })
    expect(paid()).toEqual(['business 450'])
    fake.decideBrand('APPROVED', [], 'VETTED_VERIFIED')
    await minute(32)
    expect(paid()).toEqual(['business 450', 'campaign 1500'])
  })
  it('is not risked on a practice business that is refused a moment later', async () => {
    fake.practice = 'PENDING'
    let v = await ready(SOLE)
    expect(v.way).toMatchObject({ kind: null, running: true })
    expect((await call('POST', '/send', { price: 1950 })).code).toBe('wait')
    Object.assign(fake.brands[0], { status: 'FAILED', errors: [{ error_code: 30734, description: 'Brand Registration Failure: Sole Proprietor brands are not enabled' }] })
    await minute()
    v = await call('GET')
    expect(v.way).toMatchObject({ kind: 'guided', says: expect.stringContaining('doesn\'t take this registration') })
    expect(paid()).toEqual([])
  })
  it('is not spent on a person whose address Twilio turned down', async () => {
    await ready(SOLE)
    await call('PATCH', '', { street: '1 Nowhere St' })
    await check()
    fake.rejects = { match: /1 Nowhere St/, errors: [{ code: 18603, message: 'The address could not be verified' }] }
    expect(await call('POST', '/send', { price: 1950 })).toMatchObject({ status: 409, error: expect.stringMatching(/before anything was charged.*address/i) })
    expect(paid()).toEqual([])
    fake.rejects = null
    await call('PATCH', '', { street: '12 Main St' })
    await check()
    await call('POST', '/send', { price: 1950 })
    expect(paid()).toEqual(['business 450'])
  })
  it('keeps the campaign that was turned down when Twilio has no such kind for the new one', async () => {
    await ready()
    await call('POST', '/send', { price: 1950 })
    fake.decideBrand('APPROVED'); await minute()
    fake.decideCampaign('FAILED', [30900]); await minute(32)
    fake.useCases = ['LOW_VOLUME']
    await call('PATCH', '', { about: 'offers' })
    await check()
    try { expect(await call('POST', '/campaign/new', { price: 1500 })).toMatchObject({ status: 409, code: 'kind' }) } finally { fake.useCases = ['LOW_VOLUME', 'MIXED', 'MARKETING', 'CUSTOMER_CARE', 'ACCOUNT_NOTIFICATION', 'SOLE_PROPRIETOR'] }
    expect(fake.messaging[0].campaign).toBe('FAILED')
    expect(paid()).toEqual(['business 450', 'campaign 1500'])
  })
  it('stays put, and says so, when Twilio does not take a number into the campaign', async () => {
    await ready()
    await call('POST', '/send', { price: 1950 })
    fake.break(/POST .*Services\/MG\w+\/PhoneNumbers$/, 21714)
    fake.decideBrand('APPROVED'); await minute(3)
    expect(await call('GET')).toMatchObject({ agreed: null, trouble: expect.stringContaining('Twilio said'), price: { once: 1500 } })
    expect(paid()).toEqual(['business 450'])
  })
  it('is not spent on a new campaign when the business itself is the problem', async () => {
    await ready(SOLE)
    await call('POST', '/send', { price: 1950 })
    fake.decideBrand('APPROVED'); await minute(32)
    fake.decideCampaign('FAILED', [30915]); await minute(32)
    await check()
    expect((await call('GET')).campaign).toMatchObject({ next: expect.stringContaining('registered again'), reasons: [{ again: 'over' }] })
    expect(await call('POST', '/campaign/new', { price: 1500 })).toMatchObject({ status: 409, code: 'over' })
    expect(fake.messaging[0].campaign).toBe('FAILED')
    expect(paid()).toEqual(['business 450', 'campaign 1500'])
    expect(await call('POST', '/start-over')).toMatchObject({ status: 200, price: { once: 1950 } })
  })
  it('for the email check buys one email to the address that stands here now', async () => {
    await ready(LISTED)
    await call('POST', '/send', { price: 1950 })
    expect(await call('POST', '/business/email', { price: 1250 })).toMatchObject({ status: 409 })
    fake.decideBrand('FAILED', [{ error_code: 21738, description: '2FA Email Undeliverable' }])
    await minute(2)
    await call('PATCH', '', { listedEmail: 'office@northwind.example' })
    expect(await call('POST', '/business/email', { price: 0 })).toMatchObject({ code: 'price_changed' })
    expect(asked(/2fa$/)).toHaveLength(0)
    expect((await call('POST', '/business/email', { price: 1250 })).status).toBe(200)
    expect(part('us_a2p_messaging_profile_information').brand_contact_email).toBe('office@northwind.example')
    expect(asked(/2fa$/)).toHaveLength(1)
    fake.break(/2fa$/, 'lose')
    expect(await call('POST', '/business/email', { price: 1250 })).toMatchObject({ status: 409, error: expect.stringMatching(/look into the inbox/i) })
    expect(asked(/2fa$/)).toHaveLength(2)
  })
})

describe('what comes back', () => {
  const failed = async (error_code: number) => { await ready(); await call('POST', '/send', { price: 1950 }); fake.decideBrand('FAILED', [{ error_code, description: 'No' }]); await minute(2) }
  it('uses no free try while Twilio still checks the correction, and counts one whose answer got lost', async () => {
    await failed(30795)
    fake.profiles[0].status = 'in-review'
    expect(await call('POST', '/business/again')).toMatchObject({ status: 409, error: expect.stringMatching(/still checking/) })
    expect(asked(/POST .*BrandRegistrations\/BN\w+$/)).toHaveLength(0)
    fake.profiles[0].status = 'twilio-approved'
    fake.break(/POST .*BrandRegistrations\/BN\w+$/, 'lose')
    expect(await call('POST', '/business/again')).toMatchObject({ status: 200, business: { stage: 'waiting', triesLeft: 2 } })
  })
  it('takes maintenance at Twilio for a pause, not for a no', async () => {
    fake.break(/POST \/messaging\/v1\/a2p\/BrandRegistrations$/, 21730)
    fake.addProfile(); await call('PATCH', '', ABOUT); await check()
    expect((await call('GET')).way.kind).toBeNull()
    await minute(3)
    expect((await call('GET')).way.kind).toBe('automatic')
  })
  it('shows why something was paused', async () => {
    await ready()
    await call('POST', '/send', { price: 1950 })
    fake.decideBrand('APPROVED'); await minute()
    fake.decideCampaign('SUSPENDED', [30990]); await minute(32)
    expect((await call('GET')).campaign).toMatchObject({ stage: 'suspended', reasons: [{ code: 30990, again: 'wait' }] })
  })
  it('knows the codes Twilio lists for a business and a campaign', () => {
    for (const [code, again] of [[30702, 'wait'], [30758, 'edit'], [30759, 'wait'], [30566, 'no'], [30567, 'no'], [30542, 'new'], [30553, 'edit'], [30554, 'edit'], [30546, 'edit'], [30928, 'new'], [30929, 'new'], [30709, 'edit'], [30510, 'edit'], [30522, 'edit'], [30534, 'edit'], [30990, 'wait']] as const) expect(reasonFor({ code, said: 'x' }), String(code)).toMatchObject({ code, again, means: expect.not.stringMatching(/^x$/) })
  })
  it('hides a tax ID that Twilio repeats in its answer', async () => {
    await ready(); await call('POST', '/send', { price: 1950 })
    fake.decideBrand('FAILED', [{ error_code: 30701, description: 'Invalid EIN 98-7654321 (987654321), call 5125550100' }])
    await minute(2)
    const all = JSON.stringify([db.select().from(settings).all(), await call('GET')])
    for (const secret of ['98-7654321', '987654321']) expect(all).not.toContain(secret)
    expect(all).toContain('call 5125550100')
  })
  it('keeps the confirmation that was registered when the campaign is changed', async () => {
    await ready(); await call('POST', '/send', { price: 1950 })
    fake.decideBrand('APPROVED'); await minute()
    const before = asked(/POST .*Usa2p$/).at(-1)!.form.get('OptInMessage')
    fake.decideCampaign('FAILED', [30886]); await minute(32)
    fake.canEdit = true
    await call('PATCH', '', { tradeName: 'Northwind Kitchens' }); await check()
    expect((await call('POST', '/campaign/again')).status).toBe(200)
    expect(asked(/POST .*Usa2p\/QE/)[0].form.has('OptInMessage')).toBe(false)
    expect((db.select().from(settings).all().find(s => s.key === 'registration')!.value as any).sent.confirmation).toBe(before)
  })
})
