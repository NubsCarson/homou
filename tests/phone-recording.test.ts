import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { NOTICE, readSaid } from '../shared/calls.ts'
import { app } from '../server/app.ts'
import { calls, conversations, db, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, runAs } from '../server/lib/bus.ts'
import { getSetting, removeSetting, setSetting } from '../server/lib/settings.ts'
import { changeState, getState, timing, useFakeTwilio } from '../server/providers/twilio-api.ts'
import { VOICE_FUNCTION } from '../server/providers/twilio-function.ts'
import { settingUp } from '../server/providers/twilio-setup.ts'
import { syncNow } from '../server/providers/twilio-sync.ts'
import { watchTranscripts } from '../server/providers/twilio-transcripts.ts'
import { createContact, findByAddress } from '../server/services/contacts.ts'
import { listMessages } from '../server/services/conversations.ts'
import { saveCall } from '../server/services/messages.ts'
import { SID, TOKEN, startFakeTwilio } from './fake-twilio.ts'

const LINE = '+14155550199', OTHER = '+14155550188'
let fake: Awaited<ReturnType<typeof startFakeTwilio>>, n = 0
const person = () => `+1628555${String(6000 + ++n)}`
const req = (method: string, path: string, body?: unknown) => app.request(`http://localhost:4747/api/phone${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' })
const call = async (method: string, path: string, body?: unknown) => { const res = await req(method, path, body); return { status: res.status, ...(await res.json() as any) } }
const log = async (q = '') => await (await req('GET', `/calls${q}`)).json() as any[]
const set = (number: string, patch: unknown) => call('PATCH', `/lines/${encodeURIComponent(number)}`, patch)
const lineOf = async (number: string) => (await call('GET', '/status')).lines.find((l: any) => l.number === number)
const variables = () => Object.fromEntries([...fake.services.values()].flatMap(s => s.variables).map((v: any) => [v.key, v.value]))

beforeAll(() => { seed(); Object.assign(timing, { buildPoll: 1, lookups: [5, 5], sendTimeout: 300, retry: 1 }) })
beforeEach(async () => {
  await fake?.close()
  for (const key of ['phone', 'phone_pictures', 'phone_sync', 'phone_texting', 'phone_settings', 'phone_transcripts']) removeSetting(key)
  fake = await startFakeTwilio(); useFakeTwilio(fake.url)
})
afterAll(() => fake.close())

/** Connected ten minutes ago, so calls can have ended since. */
async function online(...numbers: string[]) {
  await call('POST', '/connect', { accountSid: SID, authToken: TOKEN })
  for (const number of numbers) expect(await call('POST', '/use', { sid: fake.addNumber(number).sid, takeOver: true })).toMatchObject({ connected: true })
  changeState(s => { for (const l of s.lines) l.readyAt = Date.now() - 600_000 })
  await syncNow()
}
/** What the script answers, with the settings it has at Twilio right now, the way Twilio's own library would build it. */
function runScript(event: Record<string, string>, context: Record<string, string> = variables(), code = VOICE_FUNCTION) {
  const out: any[] = []
  const nouns = { number: (...x: any[]) => { out.push(['number', ...x]) }, client: () => ({ identity: (x: string) => { out.push(['client', x]) }, parameter: () => {} }), queue: () => {} }
  class VoiceResponse { say(x: string) { out.push(['say', x]) } play(x: string) { out.push(['play', x]) } hangup() { out.push(['hangup']) } record() { out.push(['record']) } dial(o: any) { out.push(['dial', o.record]); return nouns } }
  const exports: any = {}
  new Function('exports', 'Twilio', code)(exports, { twiml: { VoiceResponse } })
  exports.handler(context, event, () => {})
  return out
}

describe('recording, for each number', () => {
  it('is off until it is switched on, for that number alone, and says so to both sides of the line', async () => {
    await online(LINE, OTHER)
    const me = () => `client:${getState()!.identity}`
    // What they would hear is known before, so the sheet can say it while Twilio is still getting it.
    expect(await lineOf(LINE)).toMatchObject({ record: false, transcripts: false, notice: NOTICE })
    expect(await set(LINE, { record: true })).toMatchObject({ status: 200 })
    expect(await lineOf(LINE)).toMatchObject({ record: true, notice: NOTICE })
    expect(await lineOf(OTHER)).toMatchObject({ record: false })
    // Somebody calls in.
    expect(runScript({ From: '+16285550100', To: LINE, CallSid: 'CA1' }).slice(0, 2)).toEqual([['say', NOTICE], ['dial', 'record-from-answer-dual']])
    expect(runScript({ From: '+16285550100', To: OTHER, CallSid: 'CA1' })[0]).toEqual(['dial', 'do-not-record'])
    // We call from it. Whoever picks up hears the sentence before the two are put together.
    expect(runScript({ From: me(), To: '+16285550100', CallFrom: LINE })).toEqual([['dial', 'record-from-answer-dual'], ['number', { url: `/voice?step=notice&line=${encodeURIComponent(LINE)}` }, '+16285550100']])
    expect(runScript({ step: 'notice', line: LINE, From: LINE, To: '+16285550100' })).toEqual([['say', NOTICE]])
    expect(runScript({ From: me(), To: '+16285550100', CallFrom: OTHER })).toEqual([['dial', 'do-not-record'], ['number', '+16285550100']])
    // In one's own words, or not at all.
    await set(LINE, { notice: 'We record this to learn from it.' })
    expect(runScript({ From: '+16285550100', To: LINE })[0]).toEqual(['say', 'We record this to learn from it.'])
    await set(LINE, { notice: '' })
    expect(runScript({ From: '+16285550100', To: LINE })[0]).toEqual(['dial', 'record-from-answer-dual'])
    await set(LINE, { record: false })
    expect(runScript({ From: '+16285550100', To: LINE })[0]).toEqual(['dial', 'do-not-record'])
    expect((await set(LINE, { notice: 'é'.repeat(300) })).status).toBe(400)
  })
  it('stays on for the numbers from before, without a word more than they said until now, and a new number starts without', async () => {
    setSetting('phone_settings', { record: true })
    await online(LINE)
    // A number and a script from back then, which know nothing of all this.
    changeState(s => { s.script = 2; for (const l of s.lines) delete l.record })
    expect(await lineOf(LINE)).toMatchObject({ record: true, notice: '' })
    expect(await call('PATCH', '/settings', { ringSeconds: 30 })).toMatchObject({ ringSeconds: 30 })
    expect(variables()).toMatchObject({ RECORD_CALLS: 'true', RING_SECONDS: '30' })
    expect(getState()!.script).toBe(2)
    expect(runScript({ From: '+16285550100', To: LINE })[0]).toEqual(['dial', 'record-from-answer-dual'])
    await call('POST', '/use', { sid: fake.addNumber(OTHER).sid, takeOver: true })
    expect(await lineOf(OTHER)).toMatchObject({ record: false })
    expect(await lineOf(LINE)).toMatchObject({ record: true })
    expect([runScript({ From: '+16285550100', To: OTHER })[0], runScript({ From: '+16285550100', To: LINE })[0]]).toEqual([['dial', 'do-not-record'], ['dial', 'record-from-answer-dual']])
    await set(LINE, { record: false })
    expect(runScript({ From: '+16285550100', To: LINE })[0]).toEqual(['dial', 'do-not-record'])
  })
  it('takes a new name while Twilio is still busy with the last change, and keeps both', async () => {
    await online(LINE)
    changeState(s => { s.script = 3 }); timing.buildPoll = 150
    const first = set(LINE, { record: true, notice: 'We record this.' })
    while (!settingUp()) await new Promise(r => setTimeout(r, 1))
    expect(await set(LINE, { label: ' Austin office ' })).toMatchObject({ status: 200, lines: [{ label: 'Austin office', record: false }] })
    expect(settingUp()).toBe(true)
    // Twilio has to hear of this one, so it still says to wait.
    expect(await set(LINE, { greeting: 'Hi' })).toMatchObject({ status: 409, code: 'busy' })
    timing.buildPoll = 1
    expect((await first).lines).toMatchObject([{ label: 'Austin office', record: true, notice: 'We record this.' }])
    expect(await set(LINE, { label: '' })).toMatchObject({ lines: [{ label: null }] })
    expect((await set('+14155550000', { label: 'Nobody' })).status).toBe(404)
  })
  it('shows nothing that Twilio did not take', async () => {
    await online(LINE)
    fake.break(/Variables/, 'fail', 9)
    expect((await set(LINE, { record: true })).status).toBe(502)
    expect(await lineOf(LINE)).toMatchObject({ record: false })
  })
})

describe('writing calls down', () => {
  const callOf = (phone: string) => db.select().from(calls).where(eq(calls.contactId, findByAddress({ phone })!.id)).get()!
  async function recorded(said: [number, number, string][], outgoing = false) {
    const from = person(), row = outgoing ? fake.call(`client:${getState()!.identity}`, '', 30, { dialed: from, line: LINE }) : fake.call(from, LINE, 30), recording = fake.record(row, 'DialVerb', 30)
    fake.writer.said[recording.sid] = said
    await syncNow()
    return { from, recording }
  }
  it('is off until it is switched on, needs recording, and only then costs anything', async () => {
    await online(LINE)
    expect((await set(LINE, { transcripts: true })).error).toMatch(/Switch on recording first/)
    await set(LINE, { record: true })
    const { from } = await recorded([[1, 0, 'Hello']])
    await watchTranscripts(Date.now() + 60_000)
    expect(callOf(from)).toMatchObject({ transcript: null })
    expect([fake.writer.services, fake.writer.made]).toEqual([[], []])
    await set(LINE, { transcripts: true })
    expect(fake.writer.services).toHaveLength(1)
    // Without recording there is nothing to write down.
    expect((await set(LINE, { record: false })).lines[0]).toMatchObject({ record: false, transcripts: false })
  })
  it('arrives by itself, with who said what, for calls in both directions', async () => {
    await online(LINE)
    await set(LINE, { record: true, transcripts: true })
    const { from, recording } = await recorded([[1, 0.4, 'Hi, is this Robin Studio?'], [2, 3.2, 'It is.'], [2, 4.1, 'How can I help?'], [1, 65.9, 'I need\na new logo.']])
    const one = async () => (await log(`?contactId=${findByAddress({ phone: from })!.id}`))[0]
    expect(await one()).toMatchObject({ recordingFileId: expect.any(String), writing: { failed: null }, line: LINE })
    expect(listMessages({ contactId: findByAddress({ phone: from })!.id })[0].call).toMatchObject({ writing: { failed: null } })
    await watchTranscripts(Date.now() + 10_000)
    expect((await one()).written).toBeUndefined()
    await watchTranscripts(Date.now() + 20_000)
    expect(callOf(from).transcript).toBe('[0:00] Them: Hi, is this Robin Studio?\n[0:03] Us: It is. How can I help?\n[1:05] Them: I need a new logo.')
    expect(readSaid(callOf(from).transcript!)).toHaveLength(3)
    expect(await one()).toMatchObject({ written: true })
    expect((await one()).writing).toBeUndefined()
    expect(await call('GET', `/calls/${callOf(from).id}`)).toMatchObject({ transcript: expect.stringMatching(/new logo/) })
    expect(fake.writer.made.map(t => t.source)).toEqual([recording.sid])
    // We called: the first track is ours.
    const out = await recorded([[1, 0, 'Robin here.'], [2, 2, 'Oh, hello!']], true)
    for (const s of [10, 20]) await watchTranscripts(Date.now() + s * 1000)
    expect(callOf(out.from).transcript).toBe('[0:00] Us: Robin here.\n[0:02] Them: Oh, hello!')
  })
  it('waits through trouble without paying twice', async () => {
    await online(LINE)
    await set(LINE, { record: true, transcripts: true })
    const { from } = await recorded([[1, 0, 'Hello']])
    fake.break(/POST \/intelligence\/v2\/Transcripts$/, 'lose')
    for (const s of [10, 20, 30, 40]) await watchTranscripts(Date.now() + s * 1000)
    expect(callOf(from).transcript).toBe('[0:00] Them: Hello')
    expect(fake.writer.made).toHaveLength(1)
  })
  it('says why when it fails, and can be asked again', async () => {
    await online(LINE)
    await set(LINE, { record: true, transcripts: true })
    fake.writer.ends = 'failed'
    const { from } = await recorded([[1, 0, 'Hello again']])
    for (const s of [10, 20]) await watchTranscripts(Date.now() + s * 1000)
    const { id } = callOf(from)
    expect(await call('GET', `/calls/${id}`)).toMatchObject({ transcript: null, writing: { failed: 'Twilio could not write this call down.' } })
    fake.writer.ends = 'completed'
    expect((await call('POST', `/calls/${id}/write`)).status).toBe(200)
    expect((await call('POST', `/calls/${id}/write`)).status).toBe(409)
    expect(await call('GET', `/calls/${id}`)).toMatchObject({ writing: { failed: null } })
    for (const s of [30, 40]) await watchTranscripts(Date.now() + s * 1000)
    expect(callOf(from).transcript).toBe('[0:00] Them: Hello again')
    expect(getSetting('phone_transcripts')).toEqual({})
  })
  it('leads to the terms at Twilio when they are still open, and leaves the switch off', async () => {
    await online(LINE)
    fake.writer.terms = false
    expect(await set(LINE, { record: true, transcripts: true })).toMatchObject({ status: 409, code: 'terms', data: { link: expect.stringContaining('privacy-security-settings') } })
    expect(await lineOf(LINE)).toMatchObject({ transcripts: false })
  })
  it('stops waiting when the last number is taken off meanwhile', async () => {
    await online(LINE, OTHER)
    await set(LINE, { record: true, transcripts: true })
    const { from } = await recorded([[1, 0, 'Still here']]); await watchTranscripts(Date.now() + 10_000)
    const shown = async () => (await log(`?search=${from.slice(2)}`))[0]
    await call('POST', `/lines/${getState()!.lines.find(l => l.number === OTHER)!.sid}/leave`); expect((await shown()).writing).toEqual({ failed: null })
    await call('POST', `/lines/${getState()!.lines[0].sid}/leave`)
    expect([getState()!.lines, (await shown()).writing, !!(await shown()).recordingFileId]).toEqual([[], undefined, true])
  })
  it('goes on with a new writer when somebody deleted the one at Twilio, and leaves nothing behind there', async () => {
    await online(LINE)
    await set(LINE, { record: true, transcripts: true })
    fake.writer.services.length = 0
    const { from } = await recorded([[1, 0, 'Still here']])
    for (const s of [10, 20]) await watchTranscripts(Date.now() + s * 1000)
    expect(callOf(from).transcript).toBe('[0:00] Them: Still here')
    expect(fake.writer.services).toHaveLength(1)
    await call('POST', '/disconnect', {})
    expect(fake.writer.services).toHaveLength(0)
  })
})

describe('the call log', () => {
  it('finds by name, number and what was said, and filters by number and missed', async () => {
    await online(LINE, OTHER)
    const a = createContact({ name: 'Ada Pocket', phone: person() }), b = createContact({ name: 'Ben Cedar', phone: person() }), at = Date.now()
    saveCall({ contactId: a.id, direction: 'in', status: 'completed', providerSid: 'CAlog1', fromNumber: a.phone, toNumber: LINE, startedAt: at - 3000, durationSec: 60, transcript: '[0:00] Them: The marigold order is late' })
    saveCall({ contactId: b.id, direction: 'in', status: 'missed', providerSid: 'CAlog2', fromNumber: b.phone, toNumber: OTHER, startedAt: at - 2000 })
    saveCall({ contactId: b.id, direction: 'out', status: 'completed', providerSid: 'CAlog3', fromNumber: OTHER, toNumber: b.phone, startedAt: at - 1000, notes: 'Wants a calendar' })
    const ids = async (q: string) => (await log(q)).map(c => [c.name, c.direction])
    expect(await ids('?search=marigold')).toEqual([['Ada Pocket', 'in']])
    expect((await log('?search=marigold'))[0].found).toBe('The marigold order is late')
    expect(await ids('?search=calendar')).toEqual([['Ben Cedar', 'out']])
    expect(await ids('?search=ben%20ced')).toEqual([['Ben Cedar', 'out'], ['Ben Cedar', 'in']])
    expect(await ids(`?search=${encodeURIComponent(`(628) 555-${b.phone!.slice(-4)}`)}`)).toHaveLength(2)
    expect(await ids(`?number=${encodeURIComponent(OTHER)}`)).toEqual([['Ben Cedar', 'out'], ['Ben Cedar', 'in']])
    expect((await ids('?missed=1'))[0]).toEqual(['Ben Cedar', 'in'])
    expect((await log('?missed=1')).every(c => c.direction === 'in' && c.status !== 'completed')).toBe(true)
    expect(await log('?limit=2')).toHaveLength(2)
  })
})

describe('a recording that was deleted', () => {
  it('is gone from the call as well, and is not fetched again', async () => {
    await online(LINE)
    const from = person(), row = fake.call(from, LINE, 30); fake.record(row, 'DialVerb', 30); await syncNow()
    const [before] = await log(`?search=${from.slice(2)}`); expect(before.recordingFileId).toBeTruthy()
    expect((await app.request(`http://localhost:4747/api/files/${before.recordingFileId}`, { method: 'DELETE', headers: { host: 'localhost:4747', 'x-crm': '1' } }, { door: 'home' })).status).toBe(200)
    for (const again of [false, true]) {
      if (again) await syncNow()
      expect([(await log(`?search=${from.slice(2)}`))[0].recordingFileId || null, (await req('GET', `/recordings/${before.id}`)).status, fake.requests.filter(r => /Recordings\/RE.*mp3/.test(r.path)).length]).toEqual([null, 404, 1])
    }
  })
})
describe('a long call log', () => {
  it('goes back to the first call, a page at a time, also when several began in the same second', async () => {
    await online(LINE)
    const { id } = createContact({ name: 'Long Story', phone: person() }), at = Date.now() - 86_400_000
    const made = Array.from({ length: 65 }, (_, i) => saveCall({ contactId: id, direction: 'in', status: 'completed', fromNumber: '+16285550100', toNumber: LINE, startedAt: at - Math.floor(i / 4) * 1000 }).id)
    const seen: string[] = []
    for (let page = await log(`?contactId=${id}`); page.length && seen.length < 200; page = await log(`?contactId=${id}&before=${seen.at(-1)}`)) { expect(page.length).toBeLessThanOrEqual(30); seen.push(...page.map(c => c.id)) }
    expect([seen.length, new Set(seen)]).toEqual([65, new Set(made)])
    // What became of the call that was last on the page, nobody knows.
    expect(await log(`?contactId=${id}&before=gone`)).toEqual([])
  })
})
describe('an incoming call', () => {
  const unread = (contactId: string) => db.select().from(conversations).where(eq(conversations.contactId, contactId)).get()!.unread
  it('leaves the conversation unread, answered or not, once it is over', async () => {
    await online(LINE)
    const c = createContact({ name: 'Cleo Ring', phone: person() }), sid = `CA${'7'.repeat(32)}`
    await call('POST', '/calls', { phone: c.phone, contactId: c.id, direction: 'in', sid, line: LINE, answered: true })
    expect(unread(c.id)).toBe(0)
    saveCall({ contactId: c.id, direction: 'in', providerSid: sid, status: 'completed', durationSec: 20 })
    expect(unread(c.id)).toBe(1)
    // What is added to it later is no second call.
    saveCall({ contactId: c.id, direction: 'in', providerSid: sid, durationSec: 21, transcript: '[0:00] Them: Hi' })
    expect(unread(c.id)).toBe(1)
    saveCall({ contactId: c.id, direction: 'in', providerSid: `${sid}b`, status: 'missed' })
    expect(unread(c.id)).toBe(2)
    await eventsSettled()
    // Whoever picked up needs no notice that somebody called.
    expect(db.select().from(notifications).all().filter(x => x.title.includes('Cleo')).map(x => x.title)).toEqual(['Missed call from Cleo Ring'])
  })
  it('a call you made, or took elsewhere and wrote down, does not', async () => {
    const c = createContact({ name: 'Dee Dial', phone: person() })
    runAs({ actor: 'me', depth: 0 }, () => saveCall({ contactId: c.id, direction: 'out', providerSid: 'CAout1', status: 'completed', durationSec: 20 }))
    expect(unread(c.id)).toBe(0)
    await call('POST', '/calls', { phone: c.phone, contactId: c.id, direction: 'in', outcome: 'answered' })
    expect(unread(c.id)).toBe(0)
  })
})
