import { and, eq, sql } from 'drizzle-orm'
import type { Tag } from '../../shared/types.ts'
import { contacts, contactTags, db, smartLists, tags, workflows } from '../db/index.ts'
import { changed, emit } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { byHundreds } from '../lib/parts.ts'
import { logActivity, logMany } from './activity.ts'
import { RULES } from './fields.ts'
import { inOrder } from './search.ts'

export const listTags = () =>
  db.select({ id: tags.id, name: tags.name, color: tags.color, description: tags.description, createdAt: tags.createdAt, contactCount: sql<number>`count(${contactTags.contactId})`,
    /** How many workflows and lists mention it, so deleting one that they rely on is never a surprise. */
    workflowCount: sql<number>`(select count(*) from ${workflows} where instr(${workflows.draft}, ${tags.id}) > 0)`,
    listCount: sql<number>`(select count(*) from ${smartLists} where instr(${smartLists.filters}, ${tags.id}) > 0)` })
    .from(tags).leftJoin(contactTags, eq(contactTags.tagId, tags.id)).groupBy(tags.id).orderBy(inOrder(tags.name)).all()

/** Finds a tag by id or name, creating it when a new name is given. */
export function resolveTag(idOrName: string): Tag {
  const value = idOrName.trim()
  if (!value) throw new AppError('Tag name is empty')
  const found = db.select().from(tags).where(sql`${tags.id} = ${value} or lower(${tags.name}) = lower(${value})`).get()
  if (found) return found
  changed('tags')
  return db.insert(tags).values({ name: value }).returning().get()
}
export function updateTag(id: string, patch: Partial<Pick<Tag, 'name' | 'color' | 'description'>>) {
  if (patch.name !== undefined) {
    patch = { ...patch, name: patch.name.trim() }
    if (!patch.name) throw new AppError('Tag name is empty')
    const other = db.select().from(tags).where(sql`lower(${tags.name}) = lower(${patch.name}) and ${tags.id} <> ${id}`).get()
    if (other) throw new AppError(`There is already a tag called "${other.name}"`, { status: 409, code: 'tag_exists', data: { tagId: other.id } })
  }
  const row = db.update(tags).set(patch).where(eq(tags.id, id)).returning().get()
  if (!row) throw notFound('Tag')
  changed('tags', 'contacts')
  return row
}
export function deleteTag(id: string) {
  db.delete(tags).where(eq(tags.id, id)).run()
  changed('tags', 'contacts')
}

/** Everyone with tag `id` gets `intoId` instead. Lists, workflows and agents that used the old tag follow along. */
export function mergeTag(id: string, intoId: string) {
  if (id === intoId) throw new AppError('Pick two different tags')
  if (!db.select().from(tags).where(eq(tags.id, intoId)).get()) throw notFound('Tag')
  db.transaction(tx => {
    tx.run(sql`insert or ignore into contact_tags (contact_id, tag_id) select contact_id, ${intoId} from contact_tags where tag_id = ${id}`)
    for (const { table, column } of RULES) tx.run(sql`update ${table} set ${column} = replace(${column}, ${id}, ${intoId}) where instr(${column}, ${id}) > 0`)
    tx.delete(tags).where(eq(tags.id, id)).run()
  })
  changed('tags', 'contacts', 'lists', 'workflows', 'agents')
}
/** Adds or removes one tag for many people. Returns who actually changed, so it can be undone exactly. */
export function tagMany(ids: string[], idOrName: string, on: boolean): string[] {
  const tag = resolveTag(idOrName)
  // Somebody who was deleted meanwhile is left out, instead of stopping it for everybody else.
  const has = new Map(db.all<{ id: string; has: number }>(sql`select c.id, exists (select 1 from ${contactTags} t where t.contact_id = c.id and t.tag_id = ${tag.id}) has from ${contacts} c where c.id in (select value from json_each(${JSON.stringify(ids)}))`).map(r => [r.id, !!r.has]))
  const touched = [...new Set(ids)].filter(id => has.get(id) === !on)
  if (!touched.length) return touched
  db.transaction(tx => {
    if (on) byHundreds(touched, some => tx.insert(contactTags).values(some.map(contactId => ({ contactId, tagId: tag.id }))).run())
    else tx.run(sql`delete from ${contactTags} where tag_id = ${tag.id} and contact_id in (select value from json_each(${JSON.stringify(touched)}))`)
    logMany(touched.map(contactId => ({ type: on ? 'tag_added' : 'tag_removed', title: `Tag ${on ? 'added' : 'removed'}: ${tag.name}`, contactId, meta: { tagId: tag.id } })))
  })
  for (const contactId of touched) emit(on ? 'contact.tag_added' : 'contact.tag_removed', { contactId, data: { tagId: tag.id, tagName: tag.name } })
  changed('contacts', 'tags')
  return touched
}

export function addTag(contactId: string, idOrName: string) {
  const tag = resolveTag(idOrName)
  if (!db.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, contactId)).get()) throw notFound('Contact')
  const { changes } = db.insert(contactTags).values({ contactId, tagId: tag.id }).onConflictDoNothing().run()
  if (!changes) return tag
  logActivity({ type: 'tag_added', title: `Tag added: ${tag.name}`, contactId, meta: { tagId: tag.id } })
  emit('contact.tag_added', { contactId, data: { tagId: tag.id, tagName: tag.name } })
  changed('contacts', 'tags')
  return tag
}
export function removeTag(contactId: string, idOrName: string) {
  const tag = db.select().from(tags).where(sql`${tags.id} = ${idOrName} or lower(${tags.name}) = lower(${idOrName})`).get()
  if (!tag) return
  const { changes } = db.delete(contactTags).where(and(eq(contactTags.contactId, contactId), eq(contactTags.tagId, tag.id))).run()
  if (!changes) return
  logActivity({ type: 'tag_removed', title: `Tag removed: ${tag.name}`, contactId, meta: { tagId: tag.id } })
  emit('contact.tag_removed', { contactId, data: { tagId: tag.id, tagName: tag.name } })
  changed('contacts', 'tags')
}
