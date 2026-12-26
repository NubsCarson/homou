import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../server/app.ts'
import { addSampleData, removeSampleData } from '../server/db/sample.ts'
import { seed } from '../server/db/seed.ts'
import { contacts, db, messages, sqlite } from '../server/db/index.ts'
import { backupNow, finishPutBack, listBackups, putBack } from '../server/lib/backup.ts'
import { eventsSettled, onEvent, type CrmEvent } from '../server/lib/bus.ts'
import { render } from '../server/lib/merge.ts'
import { BACKUP_DIR, DATA_DIR, DB_FILE } from '../server/lib/paths.ts'
import { getSetting, setAccount, setSecret } from '../server/lib/settings.ts'
import { bookAppointment, createCalendar, freeSlots } from '../server/services/calendars.ts'
import { buildContext } from '../server/services/context.ts'
import { createContact, getContact, listContacts, mergeContacts, updateContact } from '../server/services/contacts.ts'
import { getConversation, listConversations, listMessages } from '../server/services/conversations.ts'
import { cancelScheduled, deliver, deliverDue, receiveMessage, saveCall, sendMessage } from '../server/services/messages.ts'
import { createOpportunity, createPipeline, listPipelines, savePipeline, updateOpportunity } from '../server/services/opportunities.ts'

const events: CrmEvent[] = []
let n = 0
const phone = () => `+1415555${String(2000 + ++n)}`
beforeAll(() => { seed(); setAccount({ ownerName: 'Robin Reed', businessName: 'Acme' }); onEvent(e => { events.push(e) }) })
beforeEach(async () => { await eventsSettled(); events.length = 0 })

const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`http://localhost:4747${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' })

describe('contacts', () => {
  it('normalizes, tags and blocks duplicates', () => {
    const c = createContact({ name: 'Ada Lovelace', email: ' ADA@Example.com ', phone: '(415) 555-1999', tags: ['warm-lead', 'brand new tag'] })
    expect(c).toMatchObject({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '+14155551999' })
    expect(c.tags.map(t => t.name).sort()).toEqual(['brand new tag', 'warm-lead'])
    expect(() => createContact({ email: 'ada@example.com' })).toThrow(/already has that email/)
  })
  it('only reports fields that really changed', async () => {
    const c = createContact({ name: 'Bo', phone: phone() })
    await eventsSettled(); events.length = 0
    updateContact(c.id, { firstName: 'Bo', city: 'Oakland', custom: { industry: 'Law Firms' } })
    await eventsSettled()
    expect(events.filter(e => e.type === 'contact.updated').map(e => e.data.fields.sort())).toEqual([['contact.city', 'contact.full_address', 'contact.industry']])
  })
  it('filters by tag, custom field and dates', () => {
    const c = createContact({ name: 'Filter Me', email: 'f@example.com', tags: ['cold lead'], custom: { industry: 'Real Estate' } })
    const ids = listContacts({ filters: { match: 'all', conditions: [{ field: 'contact.tag_ids', op: 'includes_any', value: [c.tags[0].id] }, { field: 'contact.industry', op: 'includes_any', value: ['Real Estate'] }, { field: 'contact.created_at', op: 'in_last_days', value: 1 }] } }).ids
    expect(ids).toEqual([c.id])
  })
  it('keeps a do-not-contact flag through a merge', () => {
    const a = createContact({ name: 'Keep', email: 'keep@example.com' }), b = createContact({ name: 'Gone', phone: phone(), dnd: { sms: true } })
    receiveMessage({ channel: 'sms', from: b.phone!, body: 'hi', provider: 't', providerId: crypto.randomUUID() })
    const merged = mergeContacts(a.id, b.id)
    expect(merged).toMatchObject({ email: 'keep@example.com', phone: b.phone, dnd: { sms: true } })
    expect(listMessages({ contactId: a.id })).toHaveLength(1)
    expect(() => getContact(b.id)).toThrow()
  })
})

describe('messages', () => {
  it('sends in practice mode and records it', async () => {
    const c = createContact({ name: 'Sms Person', phone: phone() })
    const m = await sendMessage({ contactId: c.id, channel: 'sms', body: 'Hello' })
    expect(m).toMatchObject({ status: 'sent', simulated: true, direction: 'out' })
    await eventsSettled()
    expect(events.map(e => e.type)).toContain('message.sent')
  })
  it('respects do not disturb and missing addresses', async () => {
    const c = createContact({ name: 'No Texts', phone: phone(), dnd: { sms: true } })
    await expect(sendMessage({ contactId: c.id, channel: 'sms', body: 'x' })).rejects.toThrow(/asked not to get texts/)
    await expect(sendMessage({ contactId: c.id, channel: 'email', body: 'x' })).rejects.toThrow(/no email address/)
  })
  it('never delivers the same message twice', async () => {
    const c = createContact({ name: 'Once', phone: phone() })
    const m = await sendMessage({ contactId: c.id, channel: 'sms', body: 'later', scheduledAt: Date.now() + 5 })
    expect(m.status).toBe('scheduled')
    await new Promise(r => setTimeout(r, 10))
    await Promise.all([deliver(m.id), deliver(m.id), deliverDue()])
    await eventsSettled()
    expect(events.filter(e => e.type === 'message.sent')).toHaveLength(1)
    expect(() => cancelScheduled(m.id)).toThrow()
  })
  it('marks failures', async () => {
    const c = createContact({ name: 'Fails', phone: phone() })
    expect(await sendMessage({ contactId: c.id, channel: 'sms', body: 'x [fail]' })).toMatchObject({ status: 'failed', error: 'Practice failure' })
  })
  it('stores an incoming text once, creates the contact and handles STOP', async () => {
    const from = phone(), id = crypto.randomUUID()
    const first = receiveMessage({ channel: 'sms', from, body: 'Hi there', provider: 'twilio', providerId: id })!
    expect(receiveMessage({ channel: 'sms', from, body: 'Hi there', provider: 'twilio', providerId: id })).toBeNull()
    expect(getConversation(first.conversationId).unread).toBe(1)
    receiveMessage({ channel: 'sms', from, body: 'Stop', provider: 'twilio', providerId: crypto.randomUUID() })
    expect(getContact(first.contactId).dnd.sms).toBe(true)
    await eventsSettled()
    expect(events.filter(e => e.type === 'message.received')).toHaveLength(2)
  })
  it('keeps an old automatic email that comes in behind a newer one', () => {
    const from = 'notes@studio.test', email = (providerId: string, createdAt: number) => receiveMessage({ channel: 'email', from, body: 'Your booking is confirmed', provider: 'gmail', providerId, createdAt, history: true, automatic: true })
    const newer = email('new-one', Date.now() - 60_000)!, older = email('old-one', Date.now() - 86_400_000)!
    expect(older.conversationId).toBe(newer.conversationId)
    expect(getConversation(older.conversationId).lastMessageAt).toBe(newer.createdAt)
  })
  it('ignores unknown email senders when asked, and stores history quietly', async () => {
    expect(receiveMessage({ channel: 'email', from: 'news@letter.test', body: 'x', provider: 'gmail', providerId: '1', existingContactsOnly: true })).toBeNull()
    const c = createContact({ name: 'Old Mail', email: 'old@example.com' })
    const m = receiveMessage({ channel: 'email', from: 'old@example.com', body: 'x', provider: 'gmail', providerId: '2', existingContactsOnly: true, history: true, createdAt: Date.now() - 1e9 })!
    expect(getConversation(m.conversationId).unread).toBe(0)
    await eventsSettled()
    expect(events.filter(e => e.contactId === c.id).map(e => e.type)).toEqual(['contact.created'])
  })
  it('counts a missed call once', async () => {
    const c = createContact({ name: 'Caller', phone: phone() })
    saveCall({ contactId: c.id, direction: 'in', providerSid: 'CA1', status: 'ringing' })
    saveCall({ contactId: c.id, direction: 'in', providerSid: 'CA1', status: 'missed' })
    saveCall({ contactId: c.id, direction: 'in', providerSid: 'CA1', status: 'voicemail', transcript: 'call me' })
    await eventsSettled()
    expect(events.filter(e => e.type === 'call.completed')).toHaveLength(1)
    expect(listMessages({ contactId: c.id })).toHaveLength(1)
  })
})

describe('pipelines', () => {
  it('starts with one', () => {
    expect(listPipelines().map(p => [p.name, p.stages.length])).toEqual([['Sales', 6]])
  })
  it('emits stage and status changes and protects stages in use', async () => {
    const [p] = listPipelines(), other = createPipeline({ name: 'Other' })
    const c = createContact({ name: 'Deal', email: 'deal@example.com' })
    const o = createOpportunity({ contactId: c.id, pipelineId: p.id, valueCents: 1000 })
    updateOpportunity(o.id, { stageId: p.stages[1].id, status: 'won' })
    await eventsSettled()
    expect(events.map(e => e.type)).toEqual(expect.arrayContaining(['opportunity.created', 'opportunity.stage_changed', 'opportunity.status_changed']))
    expect(() => savePipeline(p.id, { stages: p.stages.filter(s => s.id !== p.stages[1].id) })).toThrow(/before deleting/)
    expect(() => updateOpportunity(o.id, { pipelineId: other.id, stageId: p.stages[0].id })).toThrow(/not in this pipeline/)
  })
})

describe('calendar', () => {
  it('offers open times, honors buffers and blocks double booking', () => {
    const cal = createCalendar({ name: 'Test', durationMin: 30, intervalMin: 30, bufferAfterMin: 30, availability: Object.fromEntries(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(d => [d, [{ start: '09:00', end: '12:00' }]])) })
    const from = Date.now() + 2 * 86_400_000
    const slots = freeSlots(cal.id, from, from + 3 * 86_400_000)
    const first = slots.find((s, i) => slots[i + 2] === s + 3_600_000)!
    bookAppointment({ calendarId: cal.id, startAt: first, title: 'x', onlyIfFree: true })
    const after = freeSlots(cal.id, from, from + 3 * 86_400_000)
    expect(after).not.toContain(first)
    expect(after).not.toContain(first + 1_800_000)
    expect(after).toContain(first + 3_600_000)
    expect(() => bookAppointment({ calendarId: cal.id, startAt: first, onlyIfFree: true })).toThrow(/not open/)
  })
})

describe('merge tags', () => {
  it('fills values, dates and fallbacks', () => {
    const c = createContact({ firstName: 'Grace', email: 'g@example.com', custom: { industry: 'Law Firms' } })
    const ctx = { ...buildContext({ contactId: c.id }), steps: { ai_1: { text: 'from AI' } } }
    expect(render('Hi {{contact.first_name}}, {{ contact.industry }} {{contact.last_name | friend}} {{steps.ai_1.text}} {{contact.constructor}}{{nope.x}}', ctx)).toBe('Hi Grace, Law Firms friend from AI ')
    expect(render('{{user.first_name}} at {{location.name}}', ctx)).toBe('Robin at Acme')
  })
})

describe('security', () => {
  it('keeps secrets encrypted', () => {
    setSecret('x', { token: 'super-secret' })
    expect(getSetting<any>('x').token).toBe('super-secret')
    expect(JSON.stringify(db.$client.prepare('select * from settings').all())).not.toContain('super-secret')
  })
  it('refuses other websites', async () => {
    expect((await req('GET', '/api/contacts')).status).toBe(200)
    expect((await req('GET', '/api/contacts', undefined, { host: 'evil.com' })).status).toBe(403)
    expect((await req('GET', '/api/contacts', undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await req('POST', '/api/contacts', { name: 'x' }, { 'x-crm': '' })).status).toBe(403)
    expect((await req('POST', '/api/contacts', { name: 'x' }, { origin: 'https://evil.com' })).status).toBe(403)
  })
  it('gives clear errors', async () => {
    const res = await req('POST', '/api/contacts', { email: 'ada@example.com' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'duplicate' })
    expect(await (await req('POST', '/api/tasks', { title: 5 })).json()).toMatchObject({ code: 'invalid' })
  })
})

describe('sample data', () => {
  it('loads and removes cleanly without touching real records', () => {
    const before = [listContacts().total, db.select().from(messages).all().length]
    addSampleData()
    expect(listContacts().total).toBe(before[0] + 15) // 8 people, and 7 who answered a campaign
    expect(listConversations({ view: 'unread' }).length).toBeGreaterThan(3)
    removeSampleData()
    expect([listContacts().total, db.select().from(messages).all().length]).toEqual(before)
  })
})

describe('backups', () => {
  it('lists the newest first and drops the oldest, whatever they are called', async () => {
    for (let day = 1; day <= 14; day++) {
      const file = path.join(BACKUP_DIR, `crm-2099-01-${String(15 - day).padStart(2, '0')}.db`), at = Date.now() / 1000 - (15 - day) * 86_400
      fs.writeFileSync(file, 'x')
      fs.utimesSync(file, at, at)
    }
    const name = await backupNow(), names = listBackups().map(b => b.name)
    expect(names).toHaveLength(14)
    expect(names[0]).toBe(name)
    expect(names).not.toContain('crm-2099-01-14.db')
  })
  it('goes back to one, and saves how it is now first', async () => {
    for (const b of listBackups()) fs.rmSync(path.join(BACKUP_DIR, b.name))
    const name = await backupNow(), before = db.select().from(contacts).all().length
    fs.renameSync(path.join(BACKUP_DIR, name), path.join(BACKUP_DIR, 'crm-then.db'))
    createContact({ name: 'Added Later' })
    const people = (file: string) => { const d = new Database(file, { readonly: true }); try { return d.prepare('select count(*) from contacts').pluck().get() } finally { d.close() } }
    const start = vi.spyOn(process, 'execve').mockImplementation((() => {}) as never)
    finishPutBack()
    expect(start).not.toHaveBeenCalled()
    await putBack('crm-then.db')
    expect(people(path.join(BACKUP_DIR, listBackups()[0].name))).toBe(before + 1)
    finishPutBack()
    expect(people(DB_FILE)).toBe(before)
    // On Windows it says that you have to start it again yourself.
    expect(start).toHaveBeenCalledTimes(process.platform === 'win32' ? 0 : 1)
    start.mockRestore()
  })
  it('leaves everything alone when a backup is gone, damaged or from a newer version', async () => {
    fs.writeFileSync(path.join(BACKUP_DIR, 'crm-bad.db'), 'not a database at all')
    const newer = await backupNow(), d = new Database(path.join(BACKUP_DIR, newer)), n = listBackups().length
    d.exec('update __drizzle_migrations set created_at = 99999999999999'); d.close()
    await expect(putBack('../crm.db')).rejects.toThrow('not there any more')
    await expect(putBack('crm-bad.db')).rejects.toThrow('damaged')
    await expect(putBack(newer)).rejects.toThrow('newer version')
    expect(listBackups()).toHaveLength(n)
    expect(fs.existsSync(path.join(DATA_DIR, 'crm-next.db'))).toBe(false)
  })
})

describe('a full disk', () => {
  it('is said in plain words', async () => {
    sqlite.pragma(`max_page_count = ${sqlite.pragma('page_count', { simple: true })}`)
    try {
      let res = await req('POST', '/api/contacts', { firstName: 'Full' })
      for (let i = 0; i < 3_000 && res.ok; i++) res = await req('POST', '/api/contacts', { firstName: `Full ${i}`, lastName: 'x'.repeat(200) })
      expect(res.status).toBe(507)
      expect(((await res.json()) as { error: string }).error).toMatch(/disk of this computer is full/)
    } finally { sqlite.pragma('max_page_count = 1073741823') }
    expect((await req('POST', '/api/contacts', { firstName: 'Room again' })).status).toBe(200)
  })
  it('is said for a backup too, where SQLite only cannot open the file', async () => {
    // One made in the same second has the same name, and stays.
    vi.useFakeTimers({ toFake: ['Date'] })
    await req('POST', '/api/backups')
    const n = listBackups().length
    vi.spyOn(sqlite, 'backup').mockRejectedValueOnce(Object.assign(new Error('unable to open database file'), { code: 'SQLITE_CANTOPEN' }))
    vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }) })
    const res = await req('POST', '/api/backups')
    vi.restoreAllMocks(); vi.useRealTimers()
    expect([res.status, ((await res.json()) as { error: string }).error]).toEqual([507, expect.stringMatching(/disk of this computer is full/)])
    expect(listBackups()).toHaveLength(n)
  })
  it('is heard also when only keeping the record fails', () => {
    // The one other thing SQLite says as late as that, after it handed out the record.
    sqlite.exec('create table late (id text primary key, belongs text references contacts(id) deferrable initially deferred)')
    expect(() => sqlite.prepare('insert into late values (?, ?) returning id').get('a', 'nobody')).toThrow(/FOREIGN KEY/)
    expect(sqlite.prepare('select count(*) from late').pluck().get()).toBe(0)
    expect(sqlite.prepare('insert into late values (?, null) returning id').get('b')).toEqual({ id: 'b' })
    expect(sqlite.prepare('insert into late values (?, null) returning id').pluck().get('c')).toBe('c')
    sqlite.exec('drop table late')
  })
})
