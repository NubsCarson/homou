import { asc, eq } from 'drizzle-orm'
import type { ListSort, SmartList, SmartListView, Template } from '../../shared/types.ts'
import { db, smartLists, templates } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { getSetting, setSetting } from '../lib/settings.ts'
import { inOrder } from './search.ts'

const sorts = () => getSetting<Record<string, ListSort>>('list_sorts') ?? {}
export function listSmartLists(object?: SmartList['object']): SmartListView[] {
  const saved = sorts()
  return db.select().from(smartLists).where(object ? eq(smartLists.object, object) : undefined).orderBy(asc(smartLists.position), asc(smartLists.createdAt)).all().map(l => ({ ...l, sort: saved[l.id] ?? null }))
}
export function saveSmartList(input: Partial<SmartListView> & { id?: string }): SmartListView {
  const { sort, id, ...values } = input
  if (!id && !values.name?.trim()) throw new AppError('List needs a name')
  // An unknown id with everything in it is a deleted list coming back through Undo, so workflows that run on it still find it.
  const back = !!id && !!values.name && !!values.filters && !db.select({ id: smartLists.id }).from(smartLists).where(eq(smartLists.id, id)).get()
  const row = !id || back
    ? db.insert(smartLists).values({ position: listSmartLists().length, ...values, ...(back && { id }), name: values.name!, filters: values.filters ?? { match: 'all', conditions: [] } }).returning().get()
    : Object.keys(values).length ? db.update(smartLists).set(values).where(eq(smartLists.id, id)).returning().get() : db.select().from(smartLists).where(eq(smartLists.id, id)).get()
  if (!row) throw notFound('List')
  if (sort !== undefined) { const { [row.id]: _old, ...rest } = sorts(); setSetting('list_sorts', sort ? { ...rest, [row.id]: sort } : rest) }
  changed('lists', 'tags')
  return { ...row, sort: sorts()[row.id] ?? null }
}
export function orderSmartLists(ids: string[]) {
  db.transaction(tx => ids.forEach((id, position) => tx.update(smartLists).set({ position }).where(eq(smartLists.id, id)).run()))
  changed('lists')
}
export function deleteSmartList(id: string) {
  db.delete(smartLists).where(eq(smartLists.id, id)).run()
  const { [id]: _gone, ...rest } = sorts()
  setSetting('list_sorts', rest)
  changed('lists', 'tags')
}

export const listTemplates = (channel?: Template['channel']) => db.select().from(templates).where(channel ? eq(templates.channel, channel) : undefined).orderBy(inOrder(templates.name)).all()
export function saveTemplate(input: Partial<Template> & { id?: string }) {
  if (!input.id && (!input.name?.trim() || !input.channel)) throw new AppError('Template needs a name')
  const row = input.id
    ? db.update(templates).set(input).where(eq(templates.id, input.id)).returning().get()
    : db.insert(templates).values({ ...input, name: input.name!, channel: input.channel! }).returning().get()
  if (!row) throw notFound('Template')
  changed('templates')
  return row
}
export function deleteTemplate(id: string) { db.delete(templates).where(eq(templates.id, id)).run(); changed('templates') }
