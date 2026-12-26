import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { TaskView } from '../shared/types.ts'
import { app } from '../server/app.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent } from '../server/lib/bus.ts'
import { createCompany, updateCompany } from '../server/services/companies.ts'
import { createContact, updateContact } from '../server/services/contacts.ts'
import { createTask, listTasks } from '../server/services/tasks.ts'
import { GROUPS, groupByDue, groupOf, sortTasks, startDue, type GroupKey } from '../web/src/features/tasks/groups.ts'
import { dueLabel, endOfDay, named, readDue, understand } from '../web/src/features/tasks/parse.ts'

const req = async (method: string, path: string, body?: unknown) => { const r = await app.request(`http://localhost:4747/api${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' }); return { status: r.status, json: await r.json() as any } }
// Thursday
const now = new Date(2026, 11, 24, 10, 30)
const at = (month: number, date: number, h?: number, m = 0, year = 2026) => (h === undefined ? endOfDay(new Date(year, month - 1, date)) : new Date(year, month - 1, date, h, m).getTime())
const task = (title: string, rest: Partial<TaskView> = {}) => ({ id: title, title, dueAt: null, type: 'todo', priority: 'none', contactName: null, companyName: null, opportunityName: null, description: null, ...rest }) as TaskView

describe('the headings of the list', () => {
  it('puts a new task under the heading it was added to, on any day of the week', () => {
    for (let day = 0; day < 7; day++) {
      const then = new Date(2026, 11, 21 + day, 15).getTime()
      for (const group of ['today', 'tomorrow', 'later', 'none'] as GroupKey[]) expect([day, groupOf(startDue(group, then), then)]).toEqual([day, group])
      // From Saturday on there is no other day left in the week, so that heading is never there.
      if (day < 5) expect([day, groupOf(startDue('week', then), then)]).toEqual([day, 'week'])
    }
  })
  it('keeps every heading in its place and sorts inside it, blank ones last', () => {
    const rows = [task('b', { dueAt: at(12, 24, 15), priority: 'low' }), task('a', { dueAt: at(12, 24, 18), priority: 'high', contactName: 'Zoe' }), task('c', { dueAt: at(12, 24), contactName: 'ann' }), task('late', { dueAt: at(12, 23) }), task('some day')]
    const names = (by: string, dir: 'asc' | 'desc') => groupByDue(rows, now.getTime(), { by, dir }).map(g => g.tasks.map(t => t.title).join(' '))
    expect(groupByDue(rows, now.getTime(), { by: 'dueAt', dir: 'asc' }).map(g => g.label)).toEqual(Object.values(GROUPS))
    expect(names('dueAt', 'asc')).toEqual(['late', 'b a c', '', '', '', 'some day'])
    expect(names('dueAt', 'desc')[1]).toBe('c a b')
    expect(names('title', 'asc')[1]).toBe('a b c')
    expect(names('priority', 'desc')[1]).toBe('a b c')
    expect(names('contact', 'asc')[1]).toBe('c a b')
    expect(names('contact', 'desc')[1]).toBe('a c b')
    expect(sortTasks(rows, { by: 'gone', dir: 'asc' }).map(t => t.title)).toEqual(['late', 'b', 'a', 'c', 'some day'])
  })
})

describe('typing a date', () => {
  it.each([['tomorrow 3pm', at(12, 25, 15)], ['friday', at(12, 25)], ['on jan 5 at 9:30am', at(1, 5, 9, 30, 2027)], ['1/5', at(1, 5, undefined, 0, 2027)], ['noon', at(12, 24, 12)], ['in 2 weeks', at(1, 7, undefined, 0, 2027)]])('reads "%s"', (text, due) => { expect(readDue(text, now)).toEqual({ dueAt: due, repeat: null }) })
  it('reads a repeat, and what it writes itself', () => {
    vi.useFakeTimers({ toFake: ['Date'], now })
    expect(readDue('every friday 2pm', now)).toEqual({ dueAt: at(12, 25, 14), repeat: { every: 'week', n: 1 } })
    // What it writes goes by the clock, and here it is still Thursday.
    vi.useFakeTimers({ now, toFake: ['Date'] })
    for (const due of [at(12, 24), at(12, 24, 15), at(12, 25, 9, 30), at(12, 28, 15), at(12, 28), at(1, 5, 9, 30, 2027), at(3, 1, undefined, 0, 2027)]) expect(readDue(dueLabel(due, now.getTime()).replace(/^Dec 24/, 'Today').replace(/^Dec 25/, 'Tomorrow'), now)?.dueAt).toBe(due)
    vi.useRealTimers()
  })
  it('takes nothing it only half understands', () => { for (const text of ['tomorow 3pm', 'x', 'soon', 'call friday', '13/45', '']) expect([text, readDue(text, now)]).toEqual([text, null]) })
})

describe('a new row that fills itself in', () => {
  const read = (text: string, hand = {}, start = {}) => understand(text, hand, start, now)
  it('takes the date, kind, priority and name out of a sentence', () => {
    expect(read('call Maya tomorrow 3pm !high')).toMatchObject({ title: 'Call Maya', type: 'call', dueAt: at(12, 25, 15), priority: 'high', who: 'Maya', repeat: null })
    expect(read('')).toMatchObject({ title: '', type: 'todo', dueAt: null, priority: 'none', who: null })
  })
  it('leaves alone what was filled in by hand', () => {
    expect(read('call Maya tomorrow 3pm', { dueAt: at(12, 28), type: 'sms', priority: 'low' })).toMatchObject({ title: 'Call Maya', dueAt: at(12, 28), type: 'sms', priority: 'low' })
    expect(read('call Maya', { contactId: 'tom', contactName: 'Tom' })).toMatchObject({ contactId: 'tom', contactName: 'Tom', who: null })
    expect(read('call Maya', { contactId: null }).who).toBeNull()
    expect(read('call Maya', { typed: 'Maya Someone' }).who).toBeNull()
  })
  it('puts the words back when what they meant is taken away', () => {
    expect(read('Watch Tomorrow Never Dies')).toMatchObject({ dueAt: at(12, 25) })
    expect(read('Watch Tomorrow Never Dies', { dueAt: null })).toMatchObject({ title: 'Watch Tomorrow Never Dies', dueAt: null })
    expect(read('urgent invoice', { priority: 'none' })).toMatchObject({ title: 'Urgent invoice', priority: 'none' })
  })
  it('starts with what the place it was added in says, until the words say otherwise', () => {
    const start = { dueAt: at(12, 24), type: 'call' as const, contactId: 'sofia' }
    expect(read('water plants', {}, start)).toMatchObject({ dueAt: at(12, 24), type: 'call', contactId: 'sofia' })
    expect(read('text Maya monday', {}, start)).toMatchObject({ dueAt: at(12, 28), type: 'sms', contactId: 'sofia', who: null })
    expect(read('water plants', { dueAt: null }, start).dueAt).toBeNull()
  })
  it('only takes a whole name for a person', () => {
    const people = [{ name: 'Maya Chen' }, { name: 'Maya Cole' }, { name: 'Banks Miller' }]
    expect([named(people, 'maya').length, named(people, 'Maya Chen').length, named(people, 'maya c').length, named(people, 'bank').length]).toEqual([2, 1, 2, 0])
  })
})

describe('tasks on the server', () => {
  beforeAll(() => { seed() })
  it('says which company a task belongs to, and hears of it when that changes', () => {
    const acme = createCompany({ name: 'Acme' }), other = createCompany({ name: 'Other' }), ana = createContact({ firstName: 'Ana', companyId: acme.id })
    const forAna = createTask({ title: 'Ask Ana', contactId: ana.id }), forOther = createTask({ title: 'Look up', companyId: other.id }), both = createTask({ title: 'Both', contactId: ana.id, companyId: other.id }), nobody = createTask({ title: 'Sweep' })
    expect([forAna, forOther, both, nobody].map(t => [t.contactName, t.companyName])).toEqual([['Ana', 'Acme'], [null, 'Other'], ['Ana', 'Other'], [null, null]])
    updateCompany(acme.id, { name: 'Acme Inc' })
    expect(listTasks({ contactId: ana.id }).find(t => t.id === forAna.id)!.companyName).toBe('Acme Inc')
    updateContact(ana.id, { companyId: null })
    expect(listTasks({ contactId: ana.id }).find(t => t.id === forAna.id)!.companyName).toBeNull()
  })
  it('changes several at once, each to its own value, and skips one that is gone', async () => {
    const done: string[] = []
    onEvent(e => { if (e.type === 'task.completed') done.push(e.data.title) })
    const a = createTask({ title: 'One', dueAt: at(12, 28) }), b = createTask({ title: 'Two', repeat: { every: 'day', n: 1 }, dueAt: Date.now() + 60_000 })
    const changed = await req('POST', '/tasks/many', { changes: [{ id: a.id, dueAt: at(12, 29) }, { id: 'gone', dueAt: null }, { id: b.id, dueAt: null, priority: 'high' }] })
    expect(changed.json.map((t: TaskView) => [t.title, t.dueAt, t.priority])).toEqual([['One', at(12, 29), 'none'], ['Two', null, 'high']])
    await req('POST', '/tasks/many', { changes: [{ id: a.id, completedAt: 5 }, { id: b.id, completedAt: 5 }] })
    await eventsSettled()
    expect(done.sort()).toEqual(['One', 'Two'])
    expect(listTasks({ done: false }).filter(t => t.title === 'Two')).toHaveLength(1)
    // Undo takes back the next one that ticking it off had made.
    await req('POST', '/tasks/many', { changes: [{ id: a.id, completedAt: null }, { id: b.id, completedAt: null }] })
    expect(listTasks({ done: false }).filter(t => ['One', 'Two'].includes(t.title)).map(t => t.id).sort()).toEqual([a.id, b.id].sort())
  })
  it('changes none of them when one is refused', async () => {
    const a = createTask({ title: 'Stays' }), b = createTask({ title: 'Stays too' })
    expect((await req('POST', '/tasks/many', { changes: [{ id: a.id, title: 'Changed' }, { id: b.id, title: ' ' }] })).status).toBe(400)
    expect(listTasks().filter(t => t.title.startsWith('Stays'))).toHaveLength(2)
    expect((await req('POST', '/tasks/many', { changes: [] })).status).toBe(400)
  })
  it('deletes several at once', async () => {
    const all = ['x1', 'x2', 'x3'].map(title => createTask({ title }))
    await req('POST', '/tasks/delete', { ids: all.slice(0, 2).map(t => t.id) })
    expect(listTasks().filter(t => /^x\d$/.test(t.title)).map(t => t.title)).toEqual(['x3'])
  })
})

describe('changes that show before the server answers', () => {
  const calls: { method: string; path: string; body: any }[] = []
  const toasts: { message: string; opts: any }[] = []
  it('lays many changes over the list, takes them back when refused, and deletes only after Undo is gone', async () => {
    vi.stubGlobal('window', { addEventListener: () => {} })
    vi.doMock('sonner', () => ({ toast: Object.assign((message: string, opts: any) => { toasts.push({ message, opts }) }, { error: (message: string) => { toasts.push({ message, opts: {} }) } }) }))
    let refuse = false
    vi.stubGlobal('fetch', async (path: string, init: any) => { calls.push({ method: init.method, path, body: init.body && JSON.parse(init.body) }); return { ok: !refuse, json: async () => (refuse ? { error: 'No' } : path.endsWith('/many') ? JSON.parse(init.body).changes : {}) } })
    vi.stubGlobal('document', { querySelector: () => null })
    const { optimistic } = await import('../web/src/features/tasks/optimistic.ts'), { queryClient } = await import('../web/src/lib/queries.ts')
    queryClient.setQueryData(['tasks', 'list', {}], [task('a'), task('b'), task('c')])
    const store = optimistic<TaskView>('tasks'), list = () => queryClient.getQueryData<TaskView[]>(['tasks', 'list', {}])!.map(t => t.priority)
    await store.patchMany([{ id: 'a', priority: 'high' }, { id: 'c', priority: 'low' }])
    expect([list(), calls.at(-1)]).toEqual([['high', 'none', 'low'], { method: 'POST', path: '/api/tasks/many', body: { changes: [{ id: 'a', priority: 'high' }, { id: 'c', priority: 'low' }] } }])
    refuse = true
    expect(await store.patchMany([{ id: 'b', priority: 'high' }])).toBeNull()
    expect([list(), toasts.at(-1)!.message]).toEqual([['high', 'none', 'low'], 'No'])
    refuse = false
    const before = calls.length
    store.remove(['a', 'b'], '2 tasks deleted')
    toasts.at(-1)!.opts.action.onClick(); toasts.at(-1)!.opts.onDismiss()
    expect(calls).toHaveLength(before)
    store.remove(['a', 'b'], '2 tasks deleted'); toasts.at(-1)!.opts.onAutoClose()
    store.remove('c', 'Task deleted'); toasts.at(-1)!.opts.onAutoClose()
    expect(calls.slice(before)).toEqual([{ method: 'POST', path: '/api/tasks/delete', body: { ids: ['a', 'b'] } }, { method: 'DELETE', path: '/api/tasks/c', body: undefined }])
  })
})
