import { addBusinessDays, addDays, addMonths, addWeeks, addYears, set } from 'date-fns'
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm'
import type { Note, NoteView, Task, TaskRepeat, TaskView } from '../../shared/types.ts'
import { companies, contacts, db, notes, opportunities, tasks, workflowRuns } from '../db/index.ts'
import { changed, currentActor, emit } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { getSetting, setSetting } from '../lib/settings.ts'
import { forgetActivity, logActivity } from './activity.ts'
import { touchContact } from './contacts.ts'

const source = () => { const { actor } = currentActor(); return actor === 'workflow' || actor === 'agent' ? actor : 'me' as const }
const nameOf = (c: { firstName: string; lastName: string; email: string | null } | null) => (c ? `${c.firstName} ${c.lastName}`.trim() || c.email : null)

// ---- Repeating tasks ----
/** `nextId` is the task that ticking this one off created, so un-ticking can take it back. */
type Rule = TaskRepeat & { nextId?: string }
const rules = () => getSetting<Record<string, Rule>>('task_repeats') ?? {}
function setRules(patch: Record<string, Rule | null | undefined>) {
  const all = { ...rules(), ...patch }
  const known = new Set(db.select({ id: tasks.id }).from(tasks).all().map(t => t.id))
  setSetting('task_repeats', Object.fromEntries(Object.entries(all).filter(([id, rule]) => rule && known.has(id))))
}
const STEP = { day: addDays, weekday: addBusinessDays, week: addWeeks, month: addMonths, year: addYears }
/** The next date after now, counted from the first one so "monthly on the 31st" does not drift. */
export function nextDue(rule: TaskRepeat, from: number, now = Date.now()) {
  for (let k = 1; ; k++) { const next = STEP[rule.every](from, k * rule.n).getTime(); if (next > now) return next }
}
/** A due date without a time is stored as 11:59 pm, so it only becomes overdue once the day is over. */
const endOfToday = () => set(Date.now(), { hours: 23, minutes: 59, seconds: 0, milliseconds: 0 }).getTime()

export type TaskInput = Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'source'>> & { repeat?: TaskRepeat | null }
export type TaskQuery = { contactId?: string; companyId?: string; opportunityId?: string; done?: boolean }
function query(where?: SQL, newestDone = false): TaskView[] {
  const repeats = rules()
  return db.select({ task: tasks, contact: { firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email }, company: companies.name, opp: opportunities.name }).from(tasks)
    .leftJoin(contacts, eq(contacts.id, tasks.contactId)).leftJoin(companies, eq(companies.id, sql`coalesce(${tasks.companyId}, ${contacts.companyId})`)).leftJoin(opportunities, eq(opportunities.id, tasks.opportunityId))
    .where(where).orderBy(newestDone ? desc(tasks.completedAt) : asc(isNull(tasks.dueAt)), asc(tasks.dueAt), desc(tasks.createdAt)).all()
    .map(r => ({ ...r.task, contactName: nameOf(r.contact), companyName: r.company, opportunityName: r.opp, repeat: repeats[r.task.id] ? { every: repeats[r.task.id].every, n: repeats[r.task.id].n } : null }))
}
export const listTasks = (q: TaskQuery = {}) => query(and(q.contactId ? eq(tasks.contactId, q.contactId) : undefined, q.companyId ? eq(tasks.companyId, q.companyId) : undefined, q.opportunityId ? eq(tasks.opportunityId, q.opportunityId) : undefined,
  q.done === undefined ? undefined : q.done ? isNotNull(tasks.completedAt) : isNull(tasks.completedAt)), q.done)
const viewTask = (id: string) => query(eq(tasks.id, id))[0]
export function getTask(id: string) {
  const row = db.select().from(tasks).where(eq(tasks.id, id)).get()
  if (!row) throw notFound('Task')
  return row
}
export function createTask({ repeat, ...input }: TaskInput) {
  if (!input.title?.trim()) throw new AppError('Task needs a title')
  const { actor, runId } = currentActor(), run = actor === 'workflow' && runId ? db.select().from(workflowRuns).where(eq(workflowRuns.id, runId)).get() : undefined
  const row = db.insert(tasks).values({ workflowId: run?.workflowId, stepId: run?.stepId, ...input, dueAt: input.dueAt ?? (repeat ? endOfToday() : null), title: input.title.trim(), source: source() }).returning().get()
  if (repeat) setRules({ [row.id]: repeat })
  logActivity({ type: 'task_created', title: `Task added: ${row.title}`, contactId: row.contactId, companyId: row.companyId, opportunityId: row.opportunityId })
  emit('task.created', { contactId: row.contactId, opportunityId: row.opportunityId, data: { taskId: row.id, title: row.title } })
  changed('tasks')
  return viewTask(row.id)
}
export function updateTask(id: string, { repeat, ...input }: TaskInput) {
  const before = getTask(id)
  if (input.title !== undefined && !input.title.trim()) throw new AppError('Task needs a title')
  if (repeat && !(input.dueAt ?? before.dueAt)) input.dueAt = endOfToday()
  const row = db.update(tasks).set({ ...input, updatedAt: Date.now() }).where(eq(tasks.id, id)).returning().get()
  if (repeat !== undefined) setRules({ [id]: repeat })
  if (!before.completedAt && row.completedAt) {
    logActivity({ type: 'task_completed', title: `Task done: ${row.title}`, contactId: row.contactId, companyId: row.companyId, opportunityId: row.opportunityId })
    emit('task.completed', { contactId: row.contactId, opportunityId: row.opportunityId, data: { taskId: row.id, title: row.title } })
    if (row.contactId) touchContact(row.contactId)
    const rule = rules()[id]
    if (rule) {
      const next = createTask({ title: row.title, description: row.description, type: row.type, priority: row.priority, contactId: row.contactId, companyId: row.companyId, opportunityId: row.opportunityId, dueAt: nextDue(rule, row.dueAt ?? Date.now()), repeat: { every: rule.every, n: rule.n } })
      setRules({ [id]: { ...rule, nextId: next.id } })
    }
  }
  if (before.completedAt && !row.completedAt) {
    const rule = rules()[id]
    const next = rule?.nextId ? db.select().from(tasks).where(eq(tasks.id, rule.nextId)).get() : null
    // Two open copies of one repeating task would double up from here on.
    if (next && !next.completedAt) deleteTask(next.id)
    if (rule?.nextId) setRules({ [id]: next?.completedAt ? null : { every: rule.every, n: rule.n } })
  }
  changed('tasks')
  return viewTask(id)
}
/** All of them or none. One that is gone by now is left out. */
export const updateTasks = (changes: (TaskInput & { id: string })[]) => db.transaction(() => {
  const here = new Set(db.select({ id: tasks.id }).from(tasks).all().map(t => t.id))
  return changes.filter(c => here.has(c.id)).map(({ id, ...input }) => updateTask(id, input))
})
export const deleteTask = (id: string) => deleteTasks([id])
export function deleteTasks(ids: string[]) {
  db.delete(tasks).where(inArray(tasks.id, ids)).run()
  changed('tasks')
}

export type NoteInput = Partial<Pick<Note, 'contactId' | 'companyId' | 'opportunityId' | 'body' | 'pinned'>>
export function listNotes(q: { contactId?: string; companyId?: string; opportunityId?: string } = {}): NoteView[] {
  return db.select({ note: notes, contact: { firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email } }).from(notes).leftJoin(contacts, eq(contacts.id, notes.contactId))
    .where(and(q.contactId ? eq(notes.contactId, q.contactId) : undefined, q.companyId ? eq(notes.companyId, q.companyId) : undefined, q.opportunityId ? eq(notes.opportunityId, q.opportunityId) : undefined))
    .orderBy(desc(notes.pinned), desc(notes.createdAt)).all().map(r => ({ ...r.note, contactName: nameOf(r.contact) }))
}
export function createNote(input: NoteInput) {
  if (!input.body?.trim()) throw new AppError('Note is empty')
  const row = db.insert(notes).values({ ...input, body: input.body.trim(), source: source() }).returning().get()
  logActivity({ type: 'note_created', title: 'Note added', contactId: row.contactId, companyId: row.companyId, opportunityId: row.opportunityId, meta: { noteId: row.id, preview: row.body.replace(/\[([^\]]*)\]\([^)]*\)|[*_`~]+|^\s*(#+|>|[-+] )\s*/gm, '$1').slice(0, 200) } })
  if (row.contactId) touchContact(row.contactId)
  emit('note.created', { contactId: row.contactId, opportunityId: row.opportunityId, data: { noteId: row.id, body: row.body } })
  changed('notes')
  return row
}
export function updateNote(id: string, input: NoteInput) {
  if (input.body !== undefined && !input.body.trim()) throw new AppError('Note is empty')
  const row = db.update(notes).set(input).where(eq(notes.id, id)).returning().get()
  if (!row) throw notFound('Note')
  changed('notes')
  return row
}
export function deleteNote(id: string) {
  db.delete(notes).where(eq(notes.id, id)).run()
  forgetActivity(['note_created'], 'noteId', id)
  changed('notes')
}
