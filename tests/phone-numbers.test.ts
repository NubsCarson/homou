import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PhoneStatus } from '../shared/views.ts'
import { saveAgent, startAgent, getAgent } from '../server/ai/agents.ts'
import { approve, editApproval, listApprovals } from '../server/ai/approvals.ts'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { toolInfo } from '../server/ai/all-tools.ts'
import { app } from '../server/app.ts'
import { calls, contacts, db, messages, notifications, workflowRuns } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { duty } from '../server/lib/duty.ts'
import { removeSetting, setSecret, setSetting } from '../server/lib/settings.ts'
import { connectionStatus } from '../server/providers/index.ts'
import { changeState, getState, readyLines, timing, useFakeTwilio } from '../server/providers/twilio-api.ts'
import { VOICE_FUNCTION } from '../server/providers/twilio-function.ts'
import { syncNow, tick } from '../server/providers/twilio-sync.ts'
import { messageMany } from '../server/services/contact-bulk.ts'
import { noteConsent } from '../server/services/consent.ts'
import { createContact, findByAddress } from '../server/services/contacts.ts'
import { listConversations, listMessages } from '../server/services/conversations.ts'
import { deliverDue, retryMessage, sendMessage } from '../server/services/messages.ts'
import { workflowsSettled } from '../server/workflows/engine.ts'
import { enroll } from './enroll.ts'
import { getRun, logsOf } from '../server/workflows/runs.ts'
import { createWorkflow, publish, testWorkflow } from '../server/workflows/store.ts'
import { SID, TOKEN, startFakeTwilio } from './fake-twilio.ts'

/** These are about other things, so they send whatever the time is. */
const ANY_HOUR = { window: null }

const [ONE, TWO, THREE] = ['+14155550101', '+14155550102', '+14155550103']
const USD = (amount: number) => ({ amount, currency: 'USD' })
let fake: Awaited<ReturnType<typeof startFakeTwilio>>
let n = 0
/** Somebody who agreed to get texts. */
const person = (more = {}) => { const c = createContact({ name: 'Maya Chen', phone: `+1628555${String(3000 + ++n)}`, ...more }); noteConsent(c.id, { how: 'you', phone: c.phone!, info: true, marketing: true }); return c }
const req = async (method: string, path: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api/phone${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' }); return { status: res.status, ...(await res.json() as any) } }
const list = async (path: string) => (await (await app.request(`http://localhost:4747/api/phone${path}`, { headers: { host: 'localhost:4747' } }, { door: 'home' })).json()) as any
const status = () => req('GET', '/status') as Promise<PhoneStatus & { status: number }>
const asked = (re: RegExp) => fake.requests.filter(r => re.test(`${r.method} ${r.path}`))
const lineOf = (number: string) => getState()!.lines.find(l => l.number === number)!
const text = (contactId: string, body = 'Hello', more = {}) => sendMessage({ contactId, channel: 'sms', body, ...more })
const from = async (contactId: string, more = {}) => { const m = await text(contactId, `Hi ${++n}`, more); expect(m).toMatchObject({ status: 'sent', error: null }); expect(fake.messages[0]).toMatchObject({ from: m.fromAddress, body: m.body }); return m.fromAddress }
const variables = () => Object.fromEntries([...fake.services.values()][0].variables.map((v: any) => [v.key, v.value]))
const ago = (ms: number) => ({ date_created: new Date(Date.now() - ms).toUTCString() })

beforeAll(() => { seed(); Object.assign(timing, { buildPoll: 1, lookups: [5, 5], sendTimeout: 300, retry: 1 }) })
beforeEach(async () => {
  await fake?.close()
  for (const key of ['phone', 'phone_pictures', 'phone_sync', 'phone_texting', 'phone_settings', 'practice_mode']) removeSetting(key)
  fake = await startFakeTwilio()
  useFakeTwilio(fake.url)
  await eventsSettled()
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => fake.close())

/** Tells US carriers to take the texts of every number there is. */
const register = () => { fake.messaging = [{ sid: 'MGregistered', numbers: fake.numbers.map(x => x.sid), campaign: 'VERIFIED' }] }
/** Numbers that have been working here for ten minutes, the first one as the default. */
async function online(...numbers: (string | [string, object])[]) {
  if (!getState()) await req('POST', '/connect', { accountSid: SID, authToken: TOKEN })
  const rows = []
  for (const n of numbers) {
    const row = fake.addNumber(...([n].flat() as [string, object]))
    expect(await req('POST', '/use', { sid: row.sid, takeOver: true })).toMatchObject({ status: 200, connected: true })
    rows.push(row)
  }
  changeState(s => { for (const l of s.lines) l.readyAt = Date.now() - 600_000 })
  register()
  await syncNow()
  fake.requests.length = 0
  return rows
}

describe('a data folder from when there was one number', () => {
  /** Exactly what the CRM saved until now. */
  async function older() {
    const row = fake.addNumber(ONE), before = { ...row }
    await online()
    const { lines: _lines, defaultSid: _default, script: _script, ...rest } = await (async () => { await req('POST', '/use', { sid: row.sid }); return getState()! })()
    fake.services.values().next().value!.files = []
    setSecret('phone', { ...rest, numberSid: row.sid, number: ONE, original: before, readyAt: Date.now() - 600_000 })
    setSetting('phone_texting', { ready: true, message: 'Your number is registered.', link: null })
    setSetting('phone_sync', { lastFull: Date.now() - 60_000 })
    register()
    setSetting('phone_settings', { voicemailGreeting: 'Hi, this is Robin.' })
    return row
  }
  it('goes on working, keeps its settings, and can still be put back', async () => {
    const row = await older(), stranger = `+1628555${String(3000 + ++n)}`
    expect(await status()).toMatchObject({ connected: true, number: ONE, voicemailGreeting: 'Hi, this is Robin.', lines: [{ number: ONE, isDefault: true, sms: true, voice: true, problem: null }] })
    fake.text(stranger, ONE, 'Are you open?')
    fake.call(stranger, ONE, 12)
    await syncNow()
    const c = findByAddress({ phone: stranger })!
    expect(listMessages({ contactId: c.id }).map(m => m.channel).sort()).toEqual(['call', 'sms'])
    expect(await from(c.id)).toBe(ONE)
    expect(await req('POST', '/disconnect', {})).toMatchObject({ connected: false, accountName: null })
    expect(row).toMatchObject({ voice_url: 'https://demo.twilio.com/welcome/voice/', sms_url: 'https://demo.twilio.com/welcome/sms/reply/' })
    expect([fake.services.size, fake.apps.size, fake.numbers.length]).toEqual([0, 0, 1])
  })
  it('gets the newer script with the second number, at the same address', async () => {
    const row = await older(), address = row.voice_url
    const second = fake.addNumber(TWO)
    expect(await req('POST', '/use', { sid: second.sid })).toMatchObject({ status: 200, number: ONE, lines: [{ number: ONE, isDefault: true }, { number: TWO, isDefault: false }] })
    expect([row.voice_url, second.voice_url, fake.services.size, fake.apps.size]).toEqual([address, address, 1, 1])
    const [service] = fake.services.values()
    // The one that answers, and the one Twilio asks when it does not.
    expect(service.files).toHaveLength(2)
    expect(service.files[0]).toContain('event.CallFrom')
    // Once is enough.
    await req('POST', '/use', { sid: fake.addNumber(THREE).sid })
    expect(service.files).toHaveLength(2)
  })
  it('finishes putting a number back that an older setup left halfway', async () => {
    const row = await older(), { lines, ...rest } = getState()!
    setSecret('phone', { ...rest, numberSid: row.sid, number: ONE, original: lines[0].original })
    await tick(Date.now() + 10 * 60_000)
    expect(row.voice_url).toBe('https://demo.twilio.com/welcome/voice/')
    expect([fake.services.size, getState()!.lines]).toEqual([0, []])
  })
})

describe('looking for a number', () => {
  const search = (q: string) => list(`/available?${q}`)
  const last = () => Object.fromEntries(fake.requests.filter(r => r.path.includes('/AvailablePhoneNumbers/')).at(-1)!.query)
  it('takes an area code, a city, a state, digits or a word, with the price Twilio asks for today', async () => {
    await online()
    fake.prices.US.local = '1.35'
    expect(await search('areaCode=628')).toMatchObject([{ phoneNumber: '+16285550142', monthly: USD(1.35) }, {}, {}])
    expect(last()).toMatchObject({ AreaCode: '628', SmsEnabled: 'true', VoiceEnabled: 'true' })
    expect((await search('place=Austin')).map((n: any) => n.label)).toEqual(['Austin, TX', 'Austin, TX', 'Austin, TX'])
    expect(last()).toMatchObject({ InLocality: 'Austin' })
    for (const place of ['Texas', 'tx']) { expect(new Set((await search(`place=${place}`)).map((n: any) => n.label))).toEqual(new Set(['Austin, TX', 'Dallas, TX'])); expect(last()).toMatchObject({ InRegion: 'TX' }) }
    await search('place=Dallas, TX'); expect(last()).toMatchObject({ InLocality: 'Dallas', InRegion: 'TX' })
    // The city, not Albany.
    expect((await search('place=New York'))[0].label).toBe('New York, NY')
    await search('contains=(CALL) 4-2'); expect(last()).toMatchObject({ Contains: 'CALL42' })
    expect(await search('place=Nowhere')).toEqual([])
  })
  it('knows toll-free numbers and other countries, each with their own price', async () => {
    await online()
    expect(await search('kind=toll_free&contains=2255')).toMatchObject([{ phoneNumber: '+18335552255', label: 'Toll-free', monthly: USD(2.15) }])
    expect(fake.requests.at(-1)!.path).toMatch(/US\/TollFree\.json$/)
    expect(await search('country=GB&kind=mobile')).toMatchObject([{ monthly: USD(1.3) }, {}, {}])
    expect(await list('/countries')).toEqual([{ code: 'CA', name: 'Canada', kinds: ['local'] }, { code: 'GB', name: 'United Kingdom', kinds: ['mobile'] }, { code: 'US', name: 'United States', kinds: ['local', 'toll_free'] }])
  })
  it('explains what cannot be searched, and offers nothing without a price', async () => {
    await online()
    expect((await search('areaCode=12')).error).toMatch(/3 digits/)
    expect((await search('contains=a!')).error).toMatch(/2 to 16 digits or letters/)
    fake.prices.CA = {}
    expect((await search('country=CA')).error).toMatch(/no price/)
    fake.break(/pricing/, 'fail', 9)
    expect((await search('country=GB&kind=mobile')).error).toMatch(/did not tell its prices/)
  })
})

describe('buying and giving back', () => {
  it('buys as many as wanted, each one a click with its own number and price', async () => {
    await online(ONE)
    await list('/available?areaCode=628')
    for (const [i, phoneNumber] of ['+16285550142', '+16285550177', '+16285550188'].entries()) expect((await req('POST', '/buy', { phoneNumber, monthly: USD(1.15) })).lines).toHaveLength(i + 2)
    expect(asked(/POST .*IncomingPhoneNumbers\.json/).map(r => r.form.get('PhoneNumber'))).toEqual(['+16285550142', '+16285550177', '+16285550188'])
    // One script answers them all, and the default stays the default.
    expect([fake.services.size, (await status()).number]).toEqual([1, ONE])
    expect(new Set(fake.numbers.map(x => x.voice_url)).size).toBe(1)
    expect((await status()).lines.map(l => l.monthly)).toEqual(Array(4).fill(USD(1.15)))
  })
  it('never buys what was not shown with its price', async () => {
    await online(ONE)
    expect(await req('POST', '/buy', { phoneNumber: '+16285550142', monthly: USD(1.15) })).toMatchObject({ status: 409, code: 'search_again' })
    expect((await req('POST', '/buy', { phoneNumber: '+16285550142' })).status).toBe(400)
    await list('/available?areaCode=628')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 40 * 60_000)
    expect(await req('POST', '/buy', { phoneNumber: '+16285550142', monthly: USD(1.15) })).toMatchObject({ status: 409, code: 'search_again' })
    expect(asked(/POST .*IncomingPhoneNumbers\.json/)).toHaveLength(0)
  })
  it('asks Twilio once, whatever comes back', async () => {
    await online(ONE)
    await list('/available?areaCode=628')
    const buy = () => req('POST', '/buy', { phoneNumber: '+16285550142', monthly: USD(1.15) }), orders = () => asked(/POST .*IncomingPhoneNumbers\.json/).length
    fake.taken.add('+16285550142')
    expect(await buy()).toMatchObject({ error: expect.stringMatching(/Somebody else just took/), code: 'taken' })
    fake.break(/POST .*IncomingPhoneNumbers\.json/, 'fail')
    fake.break(/GET .*IncomingPhoneNumbers\.json/, 'fail', 0)
    expect((await buy()).error).toMatch(/not on your account, so it was not bought/)
    expect(orders()).toBe(2)
    fake.taken.clear()
    // It was bought, and nobody can say so: looking comes first the next time.
    fake.break(/POST .*IncomingPhoneNumbers\.json/, 'lose')
    const real = globalThis.fetch
    let ordered = false
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => { const buys = init?.method === 'POST' && /IncomingPhoneNumbers\.json$/.test(String(url)); if (ordered && !buys) throw new TypeError('offline'); if (buys) ordered = true; return real(url, init) })
    expect((await buy()).error).toMatch(/not clear whether .* was bought.*cannot pay twice/)
    vi.restoreAllMocks()
    expect(fake.numbers).toHaveLength(2)
    expect(await buy()).toMatchObject({ status: 200, lines: [{ number: ONE }, { number: '+16285550142' }] })
    expect([orders(), fake.numbers.length]).toEqual([3, 2])
  })
  it('is nothing an AI or an automation can do', async () => {
    expect(toolInfo().map(t => t.name).filter(name => /number|phone|buy/.test(name))).toEqual([])
  })
  it('says what still uses a number, gives it back once, and lets the next one take over', async () => {
    await online(ONE, TWO)
    const [caller, writer] = [person(), person()], { people } = await req('GET', `/lines/${lineOf(ONE).sid}/uses`)
    fake.call(caller.phone!, ONE, 20); fake.text(writer.phone!, ONE, 'Hi'); await syncNow()
    const w = createWorkflow({ name: 'Welcome', settings: ANY_HOUR, graph: { triggers: [], steps: [{ id: 'send_sms_1', type: 'send_sms', config: { body: 'Hi', fromNumbers: [ONE] } }] } })
    const a = saveAgent(null, { name: 'Bot', scope: { fromNumbers: [TWO, ONE] } })
    const later = await text(writer.id, 'Later', { scheduledAt: Date.now() + 5 })
    expect(await req('GET', `/lines/${lineOf(ONE).sid}/uses`)).toMatchObject({ planned: 1, people: people + 2, nextDefault: TWO, usedBy: [{ kind: 'automation', name: 'Welcome', link: `/workflows/${w.id}` }, { kind: 'agent', name: 'Bot', link: `/agents/${a.id}` }] })
    const { sid } = lineOf(ONE)
    expect((await req('POST', `/lines/${sid}/give-back`, { number: TWO })).status).toBe(400)
    fake.break(/DELETE .*IncomingPhoneNumbers/, 'drop')
    expect((await req('POST', `/lines/${sid}/give-back`, { number: ONE })).error).toMatch(/still yours/)
    expect((await status()).lines).toHaveLength(2)
    fake.break(/DELETE .*IncomingPhoneNumbers/, 'lose')
    expect(await req('POST', `/lines/${sid}/give-back`, { number: ONE })).toMatchObject({ status: 200, number: TWO, lines: [{ number: TWO, isDefault: true }] })
    expect(fake.numbers.map(x => x.phone_number)).toEqual([TWO])
    expect(variables().CRM_NUMBER).toBe(TWO)
    // What was written for it does not quietly go out from the other one.
    await new Promise(r => setTimeout(r, 10)); await deliverDue()
    expect(listMessages({ contactId: writer.id }).find(m => m.id === later.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/\(415\) 555-0101 is not one of your numbers any more/) })
    expect((await retryMessage(later.id)).status).toBe('failed')
    expect(fake.messages.filter(m => m.direction !== 'inbound')).toHaveLength(0)
    // From now on they hear from the default.
    expect(await from(writer.id)).toBe(TWO)
  })
  it('takes everything it made at Twilio away with the last number', async () => {
    await online(ONE)
    expect(await req('POST', `/lines/${lineOf(ONE).sid}/give-back`, { number: ONE })).toMatchObject({ connected: false, accountName: 'Robin Studio', number: null, lines: [], numbers: [] })
    expect([fake.numbers.length, fake.services.size, fake.apps.size]).toEqual([0, 0, 0])
  })
  it('stops using one number and leaves the others alone', async () => {
    const [one, two] = await online([ONE, { voice_url: 'https://old.example.com/voice' }], TWO)
    fake.break(/POST .*IncomingPhoneNumbers\/PN/, 'fail', 3)
    expect(await req('POST', `/lines/${one.sid}/leave`)).toMatchObject({ status: 502, code: 'cannot_restore' })
    fake.trouble.length = 0
    expect(await req('POST', `/lines/${one.sid}/leave`)).toMatchObject({ number: TWO, lines: [{ number: TWO }] })
    expect([one.voice_url, two.voice_url]).toEqual(['https://old.example.com/voice', `https://${getState()!.domain}/voice`])
    expect(await list('/owned')).toEqual([{ sid: one.sid, phoneNumber: ONE, sms: true, voice: true, usedBy: 'old.example.com' }])
  })
  it('rolls back only the number whose setup broke', async () => {
    const [one] = await online(ONE), two = fake.addNumber(TWO), before = { ...two }
    fake.break(/POST .*IncomingPhoneNumbers\/PN/, 'lose')
    expect((await req('POST', '/use', { sid: two.sid })).status).toBe(502)
    expect(two).toEqual({ ...before })
    expect([one.voice_url, readyLines().map(l => l.number), fake.services.size]).toEqual([`https://${getState()!.domain}/voice`, [ONE], 1])
  })
})

describe('texts and calls of every number', () => {
  it('come in and go to the right one', async () => {
    await online(ONE, TWO)
    const [a, b, v] = [1, 2, 3].map(() => `+1628555${String(3000 + ++n)}`)
    fake.text(a, ONE, 'To the first'); fake.text(b, TWO, 'To the second')
    fake.call(b, TWO, 33)
    fake.record(fake.call(v, TWO, 'no-answer'), 'RecordVerb', 9, 'Call me')
    await syncNow(); await syncNow()
    const of = (p: string) => findByAddress({ phone: p })!
    expect(listMessages({ contactId: of(a).id })).toMatchObject([{ body: 'To the first', toAddress: ONE }])
    expect(listMessages({ contactId: of(b).id }).map(m => m.call?.toNumber ?? m.toAddress)).toEqual([TWO, TWO])
    expect(db.select().from(calls).where(eq(calls.contactId, of(v).id)).all()).toMatchObject([{ status: 'voicemail', transcript: 'Call me', toNumber: TWO }])
    const withTwo = listConversations({ view: 'all', number: TWO }).map(c => c.contactId)
    expect([a, b, v].map(p => withTwo.includes(of(p).id))).toEqual([false, true, true])
  })
  it('make strangers people of the type "other", so nothing greets them like a new lead', async () => {
    await online(ONE)
    const [texter, caller] = [1, 2].map(() => `+1628555${String(3000 + ++n)}`)
    fake.text(texter, ONE, 'Hi'); fake.call(caller, ONE, 5)
    await syncNow()
    expect(findByAddress({ phone: texter })).toMatchObject({ type: 'other', source: 'Text message' })
    expect(findByAddress({ phone: caller })).toMatchObject({ type: 'other', source: 'Call' })
  })
  it('bring in what people in the CRM wrote to a number before it was added', async () => {
    await online(ONE)
    const friend = person()
    fake.text(friend.phone!, TWO, 'Last week', ago(7 * 86_400_000))
    await req('POST', '/use', { sid: fake.addNumber(TWO).sid })
    await syncNow()
    expect(listMessages({ contactId: friend.id })).toMatchObject([{ body: 'Last week', toAddress: TWO }])
  })
  it('one number that fails does not hold up the others', async () => {
    await online(ONE, TWO)
    const who = person()
    fake.text(who.phone!, TWO, 'Still here')
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => (decodeURIComponent(String(url)).includes(`To=${ONE}`) ? Promise.reject(new TypeError('gone')) : real(url, init)))
    await expect(syncNow()).rejects.toThrow()
    expect(listMessages({ contactId: who.id })).toMatchObject([{ body: 'Still here' }])
  })
  it('know which number a call goes out from', async () => {
    await online(ONE, TWO)
    const c = person()
    expect(await req('POST', '/dial', { phone: c.phone, contactId: c.id })).toMatchObject({ connected: true, from: ONE })
    expect(await req('GET', '/blocked')).toMatchObject({ why: expect.stringMatching(/That is free/) })
    const profile = fake.addProfile('in-review'); expect(await req('GET', '/blocked')).toMatchObject({ why: expect.stringMatching(/checking that now/) })
    profile.status = 'twilio-approved'; expect(await req('GET', '/blocked')).toMatchObject({ why: null })
    expect(await req('POST', '/dial', { phone: c.phone, contactId: c.id, from: TWO })).toMatchObject({ from: TWO })
    expect(await req('POST', '/dial', { phone: c.phone, contactId: c.id, from: THREE })).toMatchObject({ status: 409, error: expect.stringMatching(/not one of your numbers/) })
    const live = fake.call(`client:${getState()!.identity}`, '', 41, { dialed: c.phone, line: TWO })
    await req('POST', '/calls', { phone: c.phone, contactId: c.id, direction: 'out', sid: live.sid, line: TWO })
    // Made in a tab that was closed, so only Twilio knows about it.
    fake.call(`client:${getState()!.identity}`, '', 7, { dialed: c.phone, line: TWO })
    await syncNow()
    expect(db.select().from(calls).where(eq(calls.contactId, c.id)).all().map(x => [x.status, x.fromNumber])).toEqual([['completed', TWO], ['completed', TWO]])
    // They know that one now.
    expect(await req('POST', '/dial', { phone: c.phone, contactId: c.id })).toMatchObject({ from: TWO })
    expect(await from(c.id)).toBe(TWO)
  })
  it('notice a number that was removed at Twilio, say so once, and never use another one instead', async () => {
    await online(ONE, TWO)
    const [knows, fresh] = [person(), person()]
    fake.text(knows.phone!, TWO, 'Hi'); await syncNow()
    const [two] = fake.numbers.splice(1, 1)
    await syncNow(); await syncNow()
    expect((await status()).lines).toMatchObject([{ number: ONE, gone: false }, { number: TWO, gone: true, problem: expect.stringMatching(/not on your Twilio account/) }])
    expect(db.select().from(notifications).all().filter(x => x.title.startsWith('(415) 555-0102 is not on'))).toHaveLength(1)
    await expect(text(knows.id)).rejects.toThrow(/\(415\) 555-0102 is not on your Twilio account any more.*Choose another one/)
    await expect(text(fresh.id, 'x', { fromNumbers: [TWO] })).rejects.toThrow(/not on your Twilio account/)
    expect(await from(fresh.id)).toBe(ONE)
    expect(connectionStatus().phone.numbers.map(x => [x.number, !!x.problem])).toEqual([[ONE, false], [TWO, true]])
    // Bought back, it has another id and is the same number.
    fake.numbers.push({ ...two, sid: `PN${'9'.repeat(32)}`, voice_url: '' })
    register()
    await syncNow()
    expect((await status()).lines[1]).toMatchObject({ gone: false, elsewhere: 'nothing' })
    expect((await req('POST', `/lines/PN${'9'.repeat(32)}/repair`)).lines[1]).toMatchObject({ elsewhere: null })
    expect(fake.numbers[1].voice_url).toBe(`https://${getState()!.domain}/voice`)
    expect(await from(knows.id)).toBe(TWO)
    // Taken off the list, everybody gets the default.
    fake.numbers.splice(1, 1)
    await syncNow()
    expect((await req('POST', `/lines/PN${'9'.repeat(32)}/leave`)).lines).toHaveLength(1)
    expect(await from(knows.id)).toBe(ONE)
  })
  it('go on quietly when the only number was removed at Twilio', async () => {
    await online(ONE)
    fake.numbers.length = 0
    const now = Date.now()
    await tick(now + 3_600_000) // A full look, which notices.
    await tick(now + 3_600_000 + 31_000)
    expect(await status()).toMatchObject({ problem: null, lines: [{ gone: true }] })
    await expect(text(person().id)).rejects.toThrow(/not on your Twilio account any more/)
    expect(await req('POST', `/lines/${lineOf(ONE).sid}/leave`)).toMatchObject({ connected: false, accountName: 'Robin Studio', lines: [] })
    expect([fake.services.size, fake.apps.size]).toEqual([0, 0])
  })
  it('notice when the calls of a number were sent somewhere else', async () => {
    const [one] = await online(ONE)
    one.voice_url = 'https://other.example.com/voice'
    await syncNow()
    expect((await status()).lines[0]).toMatchObject({ elsewhere: 'other.example.com', problem: null })
  })
  it('make the script again when somebody deleted it, and point every number at the new one', async () => {
    const [one, two] = await online(ONE, TWO), old = getState()!.domain
    fake.services.clear()
    expect((await req('POST', `/lines/${one.sid}/repair`)).status).toBe(200)
    expect(getState()!.domain).not.toBe(old)
    expect([one.voice_url, two.voice_url]).toEqual(Array(2).fill(`https://${getState()!.domain}/voice`))
  })
})

describe('which number it goes out from', () => {
  it('is the default for new people, and the one they last wrote to or called for everyone else', async () => {
    await online(ONE, TWO, THREE)
    const [fresh, writer, caller] = [person(), person(), person()]
    fake.text(writer.phone!, TWO, 'Hi'); fake.call(caller.phone!, THREE, 'no-answer'); await syncNow()
    expect([await from(fresh.id), await from(writer.id), await from(caller.id)]).toEqual([ONE, TWO, THREE])
    expect(await list(`/from?contactId=${writer.id}`)).toEqual({ number: TWO, problem: null })
    // A new default is for new people. Who knows a number keeps hearing from it.
    expect(await req('PATCH', `/lines/${lineOf(TWO).sid}`, { isDefault: true })).toMatchObject({ number: TWO })
    expect([await from(fresh.id), await from(person().id)]).toEqual([ONE, TWO])
    expect(connectionStatus().phone).toMatchObject({ number: TWO, numbers: [{ number: TWO }, { number: ONE }, { number: THREE }] })
  })
  it('stays the one you picked, until they write to another one', async () => {
    await online(ONE, TWO)
    const c = person()
    fake.text(c.phone!, ONE, 'Hi', ago(60_000)); await syncNow()
    expect(await from(c.id, { fromNumbers: [TWO] })).toBe(TWO)
    expect(await from(c.id)).toBe(TWO)
    await new Promise(r => setTimeout(r, 1100)) // Twilio counts in seconds.
    fake.text(c.phone!, ONE, 'Hi again'); await syncNow()
    expect(await from(c.id)).toBe(ONE)
  })
  it('is never one that cannot text', async () => {
    await online(ONE, [TWO, { capabilities: { voice: true, sms: false } }])
    const c = person()
    fake.call(c.phone!, TWO, 10); await syncNow()
    expect(await req('POST', '/dial', { phone: c.phone, contactId: c.id })).toMatchObject({ from: TWO })
    expect(await from(c.id)).toBe(ONE)
    await expect(text(c.id, 'x', { fromNumbers: [TWO] })).rejects.toThrow(/for calls only/)
    await req('PATCH', `/lines/${lineOf(TWO).sid}`, { isDefault: true })
    await expect(text(person().id)).rejects.toThrow(/for calls only/)
    expect(fake.messages.filter(m => m.direction !== 'inbound')).toHaveLength(1)
  })
  it('takes turns between several, and one person always hears from the same one', async () => {
    await online(ONE, TWO, THREE)
    const people = Array.from({ length: 6 }, () => person()), fromNumbers = [TWO, THREE]
    const first = []; for (const p of people) first.push(await from(p.id, { fromNumbers }))
    expect(first.filter(x => x === TWO)).toHaveLength(3)
    expect(first.filter(x => x === THREE)).toHaveLength(3)
    const second = []; for (const p of people.toReversed()) second.unshift(await from(p.id, { fromNumbers }))
    expect(second).toEqual(first)
    // Someone who knows one of them from before gets that one.
    const c = person(); fake.text(c.phone!, THREE, 'Hi'); await syncNow()
    expect([await from(c.id, { fromNumbers }), await from(c.id, { fromNumbers })]).toEqual([THREE, THREE])
  })
  it('works the same for a message to many', async () => {
    await online(ONE, TWO, THREE)
    const people = Array.from({ length: 4 }, () => person())
    const { messageIds } = await messageMany({ ids: people.map(p => p.id), channel: 'sms', body: 'News', fromNumbers: [TWO, THREE] })
    const sent = messageIds.map(id => db.select().from(messages).where(eq(messages.id, id)).get()!.fromAddress)
    expect(sent.toSorted()).toEqual([TWO, TWO, THREE, THREE])
    await expect(messageMany({ ids: [person().id], channel: 'sms', body: 'News', fromNumbers: ['+14155550999'] })).rejects.toThrow(/not one of your numbers/)
  })
  it('is known on a computer where another one does the sending', async () => {
    await online(ONE)
    vi.spyOn(duty, 'mine').mockReturnValue(false)
    vi.spyOn(duty, 'reach').mockReturnValue({ phone: TWO, phones: [TWO, THREE].map(number => ({ number, label: null, sms: true, voice: true, problem: null })), mail: {}, everyday: 'main', page: null, claude: false })
    expect(await text(person().id, 'x', { fromNumbers: [THREE] })).toMatchObject({ status: 'scheduled', fromAddress: THREE })
    await expect(text(person().id, 'x', { fromNumbers: [ONE] })).rejects.toThrow(/not one of your numbers/)
    vi.spyOn(duty, 'reach').mockReturnValue({ phone: TWO, mail: {}, everyday: 'main', page: null, claude: false })
    expect((await text(person().id)).fromAddress).toBe(TWO)
  })
})

describe('automations and agents', () => {
  const flow = (config: object) => { const w = createWorkflow({ name: 'Texts', settings: ANY_HOUR, graph: { triggers: [{ id: 't1', type: 'manual', config: {} }], steps: [{ id: 'send_sms_1', type: 'send_sms', config: { body: 'Hi there', ...config } }] } }); publish(w.id); return w }
  const through = async (w: { id: string }, contactId: string) => { const r = enroll(w.id, { contactId })!; await workflowsSettled(); return getRun(r.id) }
  it('send from the number that was picked in the step', async () => {
    await online(ONE, TWO, THREE)
    const c = person()
    fake.text(c.phone!, ONE, 'Hi'); await syncNow()
    await through(flow({}), c.id); expect(fake.messages[0]).toMatchObject({ from: ONE })
    await through(flow({ fromNumbers: [THREE] }), c.id); expect(fake.messages[0]).toMatchObject({ from: THREE })
    const turns = flow({ fromNumbers: [TWO, THREE] }), [a, b] = [person(), person()]
    await through(turns, a.id); await through(turns, b.id)
    expect(new Set(fake.messages.slice(0, 2).map(m => m.from))).toEqual(new Set([TWO, THREE]))
  })
  it('say so when the number is gone, and send nothing', async () => {
    await online(ONE, TWO)
    const w = flow({ fromNumbers: [TWO] }), c = person()
    await req('POST', `/lines/${lineOf(TWO).sid}/give-back`, { number: TWO })
    const r = (await through(w, c.id))!
    expect(logsOf(r.id).map(l => l.detail).join()).toMatch(/\(415\) 555-0102 is not one of your numbers any more/)
    expect(db.select().from(workflowRuns).where(eq(workflowRuns.id, r.id)).get()!.status).toBe('failed')
    expect(fake.messages).toHaveLength(0)
    expect(JSON.stringify(await testWorkflow(w.id, c.id))).toMatch(/not one of your numbers any more/)
  })
  it('keep the number while a text waits for a yes, also when it is reworded', async () => {
    await online(ONE, TWO)
    const c = person()
    await through(flow({ fromNumbers: [TWO], approve: true }), c.id)
    const [asks] = listApprovals('pending').filter(a => a.contactId === c.id)
    editApproval(asks.id, { body: 'Hi, reworded' })
    await approve(asks.id)
    expect(fake.messages[0]).toMatchObject({ from: TWO, body: 'Hi, reworded' })
  })
  it('let an agent text from its own number', async () => {
    await online(ONE, TWO)
    saveAiSettings({ mode: 'signin', paused: false, monthlyCapUsd: 20, disclosure: '', problem: null })
    const c = person()
    useFakeModel(async r => { const t = r.tools!.find(x => x.name === 'send_sms')!; await t.run({ contactId: c.id, body: 'From the agent' }); return { text: 'Done', sessionId: null, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 } } as any })
    const bot = (fromNumbers?: string[]) => getAgent(saveAgent(null, { name: 'Bot', instructions: 'Help.', tools: [{ name: 'send_sms', mode: 'auto' }], ...(fromNumbers && { scope: { fromNumbers } }) }).id)
    const run = (a: ReturnType<typeof bot>) => startAgent(a, { contactId: c.id, why: 'Test.', outside: false, byHand: true, depth: 0 }).finished
    await run(bot()); expect(fake.messages[0]).toMatchObject({ from: ONE })
    await run(bot([TWO])); expect(fake.messages[0]).toMatchObject({ from: TWO })
  })
})

describe('settings of a number', () => {
  it('have a name, a greeting of their own, and can skip the ringing', async () => {
    await online(ONE, TWO)
    const { sid } = lineOf(TWO)
    expect((await req('PATCH', `/lines/${sid}`, { label: ' Sales ' })).lines[1]).toMatchObject({ label: 'Sales' })
    expect(asked(/./)).toHaveLength(0)
    expect((await req('PATCH', `/lines/${sid}`, { greeting: 'Sales here.', toVoicemail: true })).lines).toMatchObject([{ greeting: null, toVoicemail: false }, { greeting: 'Sales here.', toVoicemail: true }])
    expect(JSON.parse(variables()[`LINE_${TWO.slice(1)}`])).toEqual({ greeting: 'Sales here.', voicemail: true })
    fake.break(/Variables/, 'fail', 3)
    expect((await req('PATCH', `/lines/${sid}`, { greeting: 'Never heard' })).status).toBe(502)
    expect((await status()).lines[1].greeting).toBe('Sales here.')
    fake.trouble.length = 0
    expect((await req('PATCH', `/lines/${sid}`, { greeting: 'x'.repeat(449) })).error).toMatch(/too long/)
    await req('PATCH', `/lines/${sid}`, { greeting: null, toVoicemail: false })
    expect(Object.keys(variables()).filter(k => k.startsWith('LINE_'))).toEqual([])
    expect(asked(/Builds/)).toHaveLength(0)
  })
  it('stay within what Twilio has room for', async () => {
    const many = Array.from({ length: 8 }, (_, i) => `+141555501${20 + i}`)
    await online(...many)
    const answers = []; for (const x of many) answers.push(await req('PATCH', `/lines/${lineOf(x).sid}`, { greeting: 'a'.repeat(400) }))
    expect(answers[0].status).toBe(200)
    expect(answers.at(-1).error).toMatch(/no room for that many different greetings/)
    expect(Buffer.byteLength(JSON.stringify(variables()))).toBeLessThan(3000)
  })
  it('keep everything when the account is connected again with a new key', async () => {
    await online(ONE, TWO)
    await req('PATCH', `/lines/${lineOf(TWO).sid}`, { label: 'Sales' })
    fake.keys.clear()
    await expect(syncNow()).rejects.toThrow()
    expect(await status()).toMatchObject({ needsKey: true, problem: expect.stringMatching(/connect it again/) })
    expect(await req('POST', '/connect', { accountSid: `AC${'d'.repeat(32)}`, authToken: TOKEN })).toMatchObject({ status: 409 })
    expect(await req('POST', '/connect', { accountSid: SID, authToken: TOKEN })).toMatchObject({ connected: true, needsKey: false, problem: null, lines: [{ number: ONE }, { number: TWO, label: 'Sales' }] })
    expect(await from(person().id)).toBe(ONE)
  })
  it('say for each number whether its texts get through', async () => {
    const [one, , three] = await online(ONE, [TWO, { capabilities: { voice: true, sms: false } }], '+18335550142', '+447700900123')
    fake.messaging = [{ sid: 'MG1', numbers: [one.sid], campaign: 'VERIFIED' }]
    fake.tollFree.push({ tollfree_phone_number_sid: three.sid, status: 'TWILIO_REJECTED', rejection_reason: 'The website is missing.' })
    await syncNow()
    expect((await status()).lines.map(l => l.texting.state)).toEqual(['setting_up', 'cannot', 'refused', 'not_needed'])
    expect((await status()).lines[2].texting.message).toMatch(/The website is missing/)
    expect((await status()).lines.map(l => l.monthly)).toEqual([USD(1.15), USD(1.15), USD(2.15), null])
  })
})

describe('the script stored at Twilio', () => {
  function runScript(event: Record<string, string>, context: Record<string, string> = {}) {
    const out: any[] = []
    class VoiceResponse {
      say(text: string) { out.push(['say', text]) }
      hangup() { out.push(['hangup']) }
      record() { out.push(['record']) }
      dial(o: any) { out.push(['dial', o.callerId ?? o.action]); return { number: (x: string) => out.push(['number', x]), client: () => ({ identity: () => {}, parameter: (x: any) => out.push([x.name, x.value]) }) } }
    }
    const exports: any = {}
    new Function('exports', 'Twilio', VOICE_FUNCTION)(exports, { twiml: { VoiceResponse } })
    exports.handler({ CRM_IDENTITY: 'me', CRM_NUMBER: ONE, GREETING: 'All', [`LINE_${TWO.slice(1)}`]: '{"greeting":"Only two"}', [`LINE_${THREE.slice(1)}`]: '{"voicemail":true}', ...context }, event, () => {})
    return out
  }
  it('knows the settings of the number that was called', () => {
    expect(runScript({ From: '+16285550123', To: TWO, CallSid: 'CA1' })).toContainEqual(['line', TWO])
    expect(runScript({ step: 'after', line: TWO, DialCallStatus: 'busy' })).toEqual([['say', 'Only two'], ['record']])
    expect(runScript({ step: 'after', line: ONE, DialCallStatus: 'busy' })).toEqual([['say', 'All'], ['record']])
    expect(runScript({ From: '+16285550123', To: THREE })).toEqual([['say', 'All'], ['record']])
    expect(runScript({ From: '+16285550123', To: ONE }, { [`LINE_${ONE.slice(1)}`]: 'broken' })[0][0]).toBe('dial')
  })
  it('calls from the number the CRM asks for', () => {
    expect(runScript({ From: 'client:me', To: '+16285550123', CallFrom: TWO })).toEqual([['dial', TWO], ['number', '+16285550123']])
    for (const CallFrom of ['', 'client:x', '911']) expect(runScript({ From: 'client:me', To: '+16285550123', CallFrom })[0]).toEqual(['dial', ONE])
  })
})
