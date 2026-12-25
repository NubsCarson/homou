import { set } from 'date-fns'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import { approve, deny, requestApproval } from '../server/ai/approvals.ts'
import { agents, db, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { bookAppointment, listCalendars, updateAppointment } from '../server/services/calendars.ts'
import { createContact } from '../server/services/contacts.ts'
import { remind } from '../server/services/reminders.ts'
import { createTask, updateTask } from '../server/services/tasks.ts'

const MIN = 60_000, noon = set(Date.now() + 2 * 86_400_000, { hours: 12, minutes: 0, seconds: 0, milliseconds: 0 }).getTime()
const bell = () => db.select().from(notifications).all()
beforeAll(() => { seed(); remind(noon) })
beforeEach(() => { db.delete(notifications).run() })

it('tells you once when a task is due, and not about whole days or finished ones', () => {
  const t = createTask({ title: 'Call Maya', dueAt: noon + 5 * MIN })
  createTask({ title: 'Some time that day', dueAt: set(noon, { hours: 23, minutes: 59 }).getTime() })
  updateTask(createTask({ title: 'Done already', dueAt: noon + 5 * MIN }).id, { completedAt: noon })
  remind(noon + 4 * MIN)
  expect(bell()).toHaveLength(0)
  remind(noon + 5 * MIN); remind(noon + 6 * MIN)
  expect(bell()).toMatchObject([{ title: 'Due now: Call Maya', link: `/tasks?open=${t.id}` }])
  remind(set(noon, { hours: 23, minutes: 59, seconds: 30 }).getTime())
  expect(bell()).toHaveLength(1)
})
it('tells you ten minutes before an appointment with someone, unless it was cancelled', () => {
  const at = noon + 86_400_000, [{ id: calendarId }] = listCalendars(), maya = createContact({ name: 'Maya Chen', email: 'maya@remind.test' })
  remind(at - 60 * MIN)
  const a = bookAppointment({ calendarId, contactId: maya.id, title: 'Demo', startAt: at })
  bookAppointment({ calendarId, title: 'Lunch', startAt: at })
  updateAppointment(bookAppointment({ calendarId, contactId: maya.id, title: 'Off', startAt: at }).id, { status: 'cancelled' })
  remind(at - 11 * MIN)
  expect(bell()).toHaveLength(0)
  remind(at - 10 * MIN); remind(at - 9 * MIN); remind(at)
  expect(bell()).toMatchObject([{ title: expect.stringMatching(/^Demo starts at \d+:\d\d [AP]M$/), link: `/calendar?appointment=${a.id}` }])
})
it('puts what waits for your OK in the bell, once for a batch, and clears it when all is decided', async () => {
  const agentId = db.insert(agents).values({ name: 'Helper', instructions: 'Help', tools: [], trigger: { type: 'manual' } }).returning().get().id
  const ask = (more: object) => requestApproval({ tool: 'notify_owner', args: { title: 'Hello' }, title: 'Notify you: Hello', ...more })
  const [a, b] = [ask({ agentId }), ask({})]
  expect(bell()).toMatchObject([{ title: 'Your OK is needed', body: 'Notify you: Hello', link: '/review', readAt: null }])
  await deny(a.id)
  expect(bell()[0].readAt).toBeNull()
  await approve(b.id)
  expect(bell().find(n => n.link === '/review')!.readAt).not.toBeNull()
})
