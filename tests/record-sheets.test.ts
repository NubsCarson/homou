import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { matches } from '../shared/conditions.ts'
import { contactFields, OPERATORS } from '../shared/fields.ts'
import type { Condition, ContactView } from '../shared/types.ts'
import { app } from '../server/app.ts'
import { activities, companies, conversations, customFields, db, tags, withDeleted } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, type CrmEvent } from '../server/lib/bus.ts'
import { createCompany, findExistingCompanies, getCompany, queryCompanies, updateCompany } from '../server/services/companies.ts'
import { changeType, findDuplicates } from '../server/services/contact-bulk.ts'
import { eraseContacts, allContacts, contactRecord, contactStats, countCold, createContact, findExisting, getContact, listContacts } from '../server/services/contacts.ts'
import { createField } from '../server/services/fields.ts'
import { countOpportunities, createOpportunity, createPipeline, listOpportunities, listPipelines, lostReasons } from '../server/services/opportunities.ts'
import { fold, hasWords, search } from '../server/services/search.ts'
import { todayView } from '../server/services/reports.ts'

const store = new Map<string, string>()
vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
const said = vi.hoisted(() => [] as string[])
vi.mock('sonner', () => ({ toast: Object.assign((text: string) => { said.push(text) }, { dismiss: () => {} }) }))

const events: CrmEvent[] = []
let n = 0
const phone = () => `+1415555${String(4000 + ++n)}`
const where = (...conditions: Condition[]) => ({ match: 'all' as const, conditions })
const req = async (method: string, path: string, body?: unknown) => { const r = await app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' }); return { status: r.status, json: await r.json() as any } }
beforeAll(() => { seed(); onEvent(e => { events.push(e) }) })
beforeEach(async () => { eraseContacts(withDeleted(allContacts).map(c => c.id)); db.delete(companies).run(); await eventsSettled(); events.length = 0 })

describe('the contact list, read from the database', () => {
  let s = 11
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff), pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], some = <T,>(v: T) => (rnd() < 0.35 ? undefined : v)
  /** What it was before: every person read in full and compared one by one. */
  function slowly(q: { search?: string; filters?: ReturnType<typeof where> }) {
    const stats = contactStats(), none = { lastInboundAt: null, lastOutboundAt: null, openOpportunities: 0 }, needle = q.search?.trim(), digits = needle && !/\p{L}/u.test(needle) ? needle.replace(/\D/g, '') : ''
    return allContacts().filter(c => (!needle || hasWords(`${c.name} ${c.email ?? ''} ${c.additionalEmails.join(' ')} ${c.companyName ?? ''}`, needle) || (digits.length >= 3 && [c.phone, ...c.additionalPhones].some(p => p?.includes(digits)))) && matches({ contact: contactRecord(c, stats.get(c.id) ?? none) }, q.filters)).map(c => c.id).sort()
  }
  function crowd() {
    for (const [name, type, options] of [['Budget', 'money', []], ['Seats', 'number', []], ['Renewal', 'date', []], ['Plan', 'select', ['Free', 'Pro']], ['Colors', 'multiselect', ['Red', 'Blue']], ['Vip', 'checkbox', []], ['Mobile', 'phone', []]] as const) if (!db.select().from(customFields).all().some(f => f.name === name)) createField({ object: 'contact', name, type, options: [...options] })
    const all = db.select().from(tags).all().slice(0, 3), day = 86_400_000
    for (let i = 0; i < 70; i++) {
      const c = createContact({
        firstName: pick(['Ana', 'ana', 'Élodie', 'Bob', 'José', '']), lastName: pick(['Smith', "O'Neil", 'Müller', '']), email: `p${i}@example${i % 7}.com`, phone: some(phone()), additionalEmails: rnd() < 0.2 ? [`other${i}@mail.test`] : [], additionalPhones: rnd() < 0.2 ? [phone()] : [], companyName: some(pick(['Acme', 'Ümlaut GmbH', 'Café 10'])),
        city: some(pick(['Paris', 'Zürich', 'New York'])), source: some(pick(['Google', 'google ads', '2024'])), type: pick(['lead', 'customer', 'cold', 'other']), dateOfBirth: some('1984-06-02'), address1: some('1 Main St'), dnd: pick([{}, { all: true }, { sms: true }, { email: false }]), tags: all.filter(() => rnd() < 0.4).map(t => t.name),
        custom: { budget: some(Math.floor(rnd() * 500)), seats: some(pick([1, 5, 10.5])), renewal: some('2026-03-04'), plan: some(pick(['Free', 'Pro'])), colors: some(pick([['Red'], ['Red', 'Blue'], []])), vip: some(rnd() < 0.5), mobile: some(pick(['(415) 555-0000', '+44 20 7946 0958'])) },
      })
      if (rnd() < 0.6) db.insert(conversations).values({ contactId: c.id, lastInboundAt: Date.now() - Math.floor(rnd() * 40) * day, lastOutboundAt: some(Date.now() - Math.floor(rnd() * 40) * day) }).run()
      if (rnd() < 0.4) createOpportunity({ contactId: c.id, status: pick(['open', 'won']) })
    }
  }
  it('finds exactly who a search or a filter found before, whatever is asked', () => {
    crowd()
    const all = new Map(allContacts().map(c => [c.id, c])), fields = contactFields({ customFields: db.select().from(customFields).all(), tags: db.select().from(tags).all(), pipelines: [] }).filter(f => !f.mergeOnly)
    const texts = ['ana', 'ÉLODIE', 'jose', "o'neil", 'zurich', 'paris', 'google', '2024', 'acme', '4155554', '(415) 555', '020 7946 0958', '10', '[', 'x']
    let found = 0
    const check = (q: { search?: string; filters?: ReturnType<typeof where> }) => {
      const now = listContacts({ ...q, limit: 500 }), was = slowly(q), asked = q.filters?.conditions.some(c => c.field === 'contact.type'), cold = asked ? [] : was.filter(id => all.get(id)!.type === 'cold')
      expect({ q, ids: now.ids.toSorted(), cold: now.cold }).toEqual({ q, ids: was.filter(id => !cold.includes(id)), cold: cold.length })
      expect(now.rows).toEqual(now.ids.map(id => all.get(id)))
      if (now.total) found++
    }
    for (const search of texts) check({ search })
    for (const f of fields) for (const op of OPERATORS[f.kind]) for (let i = 0; i < 2; i++)
      check({ filters: where({ field: f.path, op, value: f.options?.length ? [pick(f.options).value] : f.kind === 'number' || f.kind === 'money' ? pick([0, 1, 5, 250]) : f.kind === 'date' ? (op.endsWith('_days') ? pick([0, 7, 30]) : '2026-03-01') : pick(texts) }) })
    check({ filters: where({ field: 'contact.full_address', op: 'contains', value: 'main st, paris' }) })
    check({ filters: where({ field: 'contact.tags', op: 'contains', value: 'ticket' }), search: 'ana' })
    expect(found).toBeGreaterThan(100)
    // Hundreds of questions, which take a busy computer longer than the usual five seconds.
  }, 30_000)
  it('sorts the way people do and hands out a page at a time', () => {
    for (const [name, companyName, score] of [['Zed 10', 'b', 3], ['zed 2', undefined, 20], ['Émile', 'A', undefined], ['emil', 'a', 100]] as const) createContact({ name, companyName, custom: score ? { seats: score } : {}, tags: score === 20 ? ['zz'] : score === 3 ? ['aa'] : [] })
    const names = (sort: string, dir?: 'asc' | 'desc', page = {}) => listContacts({ sort, dir, ...page }).rows.map(c => c.name)
    expect(names('name')).toEqual(['emil', 'Émile', 'zed 2', 'Zed 10'])
    expect(names('name', 'desc')).toEqual(['Zed 10', 'zed 2', 'Émile', 'emil'])
    expect(names('custom.seats', 'desc')).toEqual(['emil', 'zed 2', 'Zed 10', 'Émile'])
    expect(names('tags').slice(0, 2)).toEqual(['Zed 10', 'zed 2'])
    expect(names('companyName').at(-1)).toBe('zed 2')
    expect(names('name', 'asc', { offset: 1, limit: 2 })).toEqual(['Émile', 'zed 2'])
    expect(listContacts({ sort: 'something', limit: 1 })).toMatchObject({ total: 4, rows: { length: 1 } })
  })
  it('folds letters the same with and without the shortcut for plain ones', () => {
    for (const t of ['Ana', 'ÉLODIE', 'İstanbul', 'straße', 'Ångström', '']) expect(fold(t)).toBe(t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase())
  })
})

describe('cold leads', () => {
  const make = () => ({ ana: createContact({ name: 'Ana Rivers', email: 'ana@rivers.test' }), cold: createContact({ name: 'Ana Banks', email: 'ana@banks.test', type: 'cold', companyName: 'Banks Ltd' }), other: createContact({ name: 'Bo Banks', type: 'cold' }) })
  it('stay out of lists and counts until they are asked for', async () => {
    const { ana, cold, other } = make()
    expect(listContacts()).toMatchObject({ total: 1, ids: [ana.id], cold: 2 })
    expect(listContacts({ search: 'banks' })).toMatchObject({ total: 0, cold: 2 })
    expect(listContacts({ cold: 'only' }).ids.toSorted()).toEqual([cold.id, other.id].sort())
    expect(listContacts({ filters: where({ field: 'contact.type', op: 'includes_any', value: ['cold'] }) })).toMatchObject({ total: 2, cold: 0 })
    expect(countCold()).toBe(2)
    expect(todayView().counts.newContacts7d).toBe(1)
    expect((await req('POST', '/contacts/query', { cold: 'only' })).json.total).toBe(2)
  })
  it('come last in a search and are named, and pickers wait for a name', async () => {
    const { ana, cold } = make()
    expect(search('ana').filter(h => h.type === 'contact').map(h => [h.id, h.subtitle.startsWith('Cold lead')])).toEqual([[ana.id, false], [cold.id, true]])
    expect((await req('GET', '/contacts')).json).toMatchObject({ total: 1, rows: [{ id: ana.id }] })
    const typed = (await req('GET', '/contacts?search=ana')).json
    expect(typed.rows.map((c: ContactView) => c.id)).toEqual([ana.id, cold.id])
    expect(typed.ids).toBeUndefined()
    expect(listContacts({ companyId: cold.companyId! }).ids).toEqual([cold.id])
  })
  it('move to leads, and only they do', async () => {
    const { ana, cold, other } = make(), customer = createContact({ name: 'Cy Customer', type: 'customer' })
    await eventsSettled(); events.length = 0
    expect(changeType([ana.id, cold.id, customer.id, 'gone'], 'cold', 'lead')).toEqual([cold.id])
    expect([ana, cold, other, customer].map(c => getContact(c.id).type)).toEqual(['lead', 'lead', 'cold', 'customer'])
    await eventsSettled()
    expect(events).toMatchObject([{ type: 'contact.updated', contactId: cold.id, data: { fields: ['contact.type'] } }])
    expect(db.select().from(activities).where(eq(activities.contactId, cold.id)).all().at(-1)?.meta).toEqual({ changes: { type: { from: 'cold', to: 'lead' } } })
    expect((await req('POST', '/contacts/type', { ids: [cold.id], from: 'lead', to: 'cold' })).json).toEqual({ changed: [cold.id] })
    expect((await req('POST', '/contacts/type', { ids: [cold.id], from: 'lead', to: 'boss' })).status).toBe(400)
  })
  it('do not fill the companies either, and two of one name are not called duplicates', () => {
    const { cold, other } = make(), firm = cold.companyId!, mine = createCompany({ name: 'Mine Inc' })
    createContact({ name: 'Bo Banks', type: 'cold' })
    expect(queryCompanies()).toMatchObject({ total: 1, ids: [mine.id], cold: 1 })
    expect(queryCompanies({ cold: true }).ids).toEqual([firm])
    expect(findDuplicates()).toEqual([])
    createContact({ name: 'Bo Banks' })
    expect(findDuplicates().map(d => d.contacts.length)).toEqual([3])
    createOpportunity({ name: 'Real now', contactId: cold.id })
    expect(queryCompanies().ids).toContain(firm)
    expect(getContact(other.id).type).toBe('cold')
  })
})

describe('companies', () => {
  it('are sorted, searched and paged on the server, with nobody and no deals at the bottom', async () => {
    const [b, a, c] = [createCompany({ name: 'Beta 10', industry: 'Law' }), createCompany({ name: 'alpha' }), createCompany({ name: 'Beta 9', website: 'https://nine.test', custom: { plan: 'Pro' } })]
    createContact({ name: 'One', companyId: b.id }); createContact({ name: 'Two', companyId: b.id }); const who = createContact({ name: 'Three', companyId: c.id })
    createOpportunity({ name: 'Via the person', contactId: who.id, valueCents: 500 }); createOpportunity({ name: 'Direct', companyId: a.id, valueCents: 900 }); createOpportunity({ name: 'Won', companyId: b.id, valueCents: 9900, status: 'won' })
    expect(queryCompanies().ids).toEqual([a.id, c.id, b.id])
    expect(queryCompanies({ sort: 'contactCount', dir: 'desc' }).rows.map(r => [r.id, r.contactCount])).toEqual([[b.id, 2], [c.id, 1], [a.id, 0]])
    expect(queryCompanies({ sort: 'openValueCents', dir: 'asc' }).rows.map(r => [r.id, r.openValueCents])).toEqual([[c.id, 500], [a.id, 900], [b.id, 0]])
    expect(queryCompanies({ sort: 'custom.plan' }).ids[0]).toBe(c.id)
    expect(queryCompanies({ search: 'nine.test' }).ids).toEqual([c.id])
    expect(getCompany(c.id)).toMatchObject({ contactCount: 1, openValueCents: 500, custom: { plan: 'Pro' } })
    const page = (await req('POST', '/companies/query', { offset: 1, limit: 1 })).json
    expect([page.rows.map((r: { id: string }) => r.id), page.total, page.ids]).toEqual([[c.id], 3, undefined])
    expect(() => getCompany('gone')).toThrow(/not found/)
  })
  it('that may be here already are found by name or website', () => {
    const a = createCompany({ name: 'Café Uno', website: 'https://www.uno.test/about' })
    expect(findExistingCompanies({ name: 'cafe  uno' }).map(c => c.id)).toEqual([a.id])
    expect(findExistingCompanies({ website: 'uno.test' }).map(c => c.id)).toEqual([a.id])
    expect(findExistingCompanies({ name: 'Uno', website: '' })).toEqual([])
    updateCompany(a.id, { website: null })
    expect(findExistingCompanies({ website: 'uno.test' })).toEqual([])
  })
})

describe('adding from the sheet', () => {
  it('adds the new person and company of an opportunity together with it, or none of them', async () => {
    const stage = listPipelines()[0].stages[1]
    const { json: o } = await req('POST', '/opportunities', { name: '', stageId: stage.id, contactName: 'Nadia Quick', companyName: 'Quick & Co', valueCents: 1200 })
    expect(o).toMatchObject({ name: 'Nadia Quick', contactName: 'Nadia Quick', companyName: 'Quick & Co', stageId: stage.id })
    expect(getContact(o.contactId)).toMatchObject({ firstName: 'Nadia', companyName: 'Quick & Co' })
    expect(createOpportunity({ contactName: 'nadia@else.test', companyName: 'quick & co' })).toMatchObject({ contactEmail: 'nadia@else.test', companyId: o.companyId })
    const before = [listContacts().total, queryCompanies().total]
    expect((await req('POST', '/opportunities', { name: ' ', companyName: 'Never' })).status).toBe(400)
    expect((await req('POST', '/opportunities', { name: 'x', stageId: 'gone', contactName: 'Never' })).status).toBeGreaterThanOrEqual(400)
    expect((await req('POST', '/opportunities', { name: 'x', contactName: 'nadia@else.test' })).json).toMatchObject({ code: 'duplicate' })
    expect([listContacts().total, queryCompanies().total]).toEqual(before)
  })
  it('takes tags by id and by name, and a company by name', async () => {
    const known = db.select().from(tags).all()[0], { json: c } = await req('POST', '/contacts', { name: 'Rosa Delgado', companyName: 'Delgado', tags: [known.id, 'spring-fair'], custom: { seats: 4 } })
    expect(c).toMatchObject({ firstName: 'Rosa', companyName: 'Delgado', custom: { seats: 4 } })
    expect(c.tags.map((t: { name: string }) => t.name).sort()).toEqual([known.name, 'spring-fair'].sort())
    expect(findExisting({ name: 'rosa  delgado' })).toMatchObject([{ match: 'name' }])
  })
  it('counts deals per pipeline and knows why they were lost', () => {
    const [p] = listPipelines(), q = createPipeline({ name: 'Other' }), who = createContact({ name: 'Lost Cause' })
    const before = countOpportunities({ status: 'lost' })
    for (const lostReason of ['Price', 'Timing', 'Price', null]) createOpportunity({ contactId: who.id, stageId: p.stages[0].id, status: 'lost', lostReason })
    createOpportunity({ contactId: who.id, stageId: q.stages[0].id, status: 'lost' })
    expect(countOpportunities({ status: 'lost' })).toEqual({ ...before, [p.id]: (before[p.id] ?? 0) + 4, [q.id]: (before[q.id] ?? 0) + 1 })
    expect(lostReasons().slice(0, 2)).toEqual(['Price', 'Timing'])
    expect(Object.values(countOpportunities({})).reduce((a, b) => a + b, 0)).toBe(listOpportunities().length)
  })
})

describe('a draft', () => {
  it('is kept only when something was typed, and comes back under what is known the next time', async () => {
    const { begin, leave, forget } = await import('../web/src/features/records/draft.ts'), now = () => JSON.parse(store.get('crm-new-contact') ?? 'null'), type = (values: object) => store.set('crm-new-contact', JSON.stringify({ ...now(), values: { ...now().values, ...values } }))
    begin('contact', { companyId: 'a', companyName: 'Acme' }); leave('contact')
    expect([now(), said]).toEqual([null, []])
    begin('contact', { companyId: 'a', companyName: 'Acme' }); type({ name: 'Rosa', custom: { plan: null }, tags: [] }); leave('contact')
    expect(said).toEqual(['Your draft is kept'])
    begin('contact', { companyId: 'b', companyName: 'Beta' })
    expect(now()).toMatchObject({ kept: true, start: { companyId: 'b' }, values: { name: 'Rosa', companyId: 'b', companyName: 'Beta' } })
    type({ name: '' }); leave('contact')
    expect(now()).toBeNull()
    begin('deal'); forget('deal')
    expect(store.size).toBe(0)
  })
  it('keeps the sheet the same one when it becomes a record', async () => {
    const { becomes, begin, sheetKey } = await import('../web/src/features/records/draft.ts')
    begin('contact')
    const key = sheetKey('contact', 'new')
    becomes('contact', 'c1')
    expect([sheetKey('contact', 'c1') === key, sheetKey('contact', 'c2') === key, sheetKey('company', 'c1') === key]).toEqual([true, false, false])
    begin('contact')
    expect([sheetKey('contact', 'new') === key, sheetKey('contact', 'c1') === sheetKey('contact', 'new')]).toEqual([false, false])
  })
})
