import { sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'
import { byName, fold, hasWords } from '../../shared/words.ts'
import { db, sqlite } from '../db/index.ts'
import { formatPhone } from '../lib/phone.ts'

export type SearchHit = {
  type: 'contact' | 'company' | 'opportunity' | 'conversation' | 'task' | 'note' | 'message' | 'file' | 'workflow' | 'agent' | 'dashboard' | 'booking' | 'knowledge'
  id: string
  title: string
  subtitle: string
  link: string
  /** When it was sent or written, for messages, conversations and notes. */
  at?: number
}
export { fold, hasWords }
sqlite.function('fold', { deterministic: true }, text => (text == null ? null : fold(String(text))))
sqlite.function('name_order', { deterministic: true }, name => (name == null ? null : fold(String(name)).replace(/\d+/g, n => n.replace(/^0+(?=\d)/, '').padStart(15, '0'))))
sqlite.function('phone_text', { deterministic: true }, phone => formatPhone(phone as string | null) || null)
/** The same as hasWords, asked of the database. */
export const foundIn = (text: SQL, typed: string) => sql.join(fold(typed).trim().split(/\s+/).map(word => sql`instr(fold(${text}), ${word}) > 0`), sql` and `)

/** Sorts by `v` the way people do: 2 before 10, and capitals and accents make no difference. Blanks stay at the bottom either way round. */
export function arrange<T extends { v?: unknown }>(rows: T[], dir: 'asc' | 'desc' = 'asc'): T[] {
  const sign = dir === 'desc' ? -1 : 1, blank = (v: unknown) => v == null || v === ''
  return rows.toSorted(({ v: a }, { v: b }) => (blank(a) || blank(b) ? Number(blank(a)) - Number(blank(b)) : (typeof a === 'number' && typeof b === 'number' ? a - b : byName(String(a), String(b))) * sign))
}
/** `byName`, asked of the database. */
export const inOrder = (name: SQLiteColumn) => sql`name_order(${name})`
const clean = (parts: unknown[]) => parts.filter(Boolean).join(' · ')
const person = sql.raw(`coalesce(nullif(trim(c.first_name || ' ' || c.last_name), ''), c.email, c.phone, 'Unnamed')`)

/** The dates come from the index, so large emails are never read just to sort them. What is deleted drops out right after that. Where every row that is read is counted, it would count twice. */
const BY_INDEX = process.env.CRM_HOST !== 'cloudflare'
/** Everything that contains all the typed words, best matches first. Plain SQL, so it keeps up with typing. */
export function search(query: string, limit = 6): SearchHit[] {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []
  const like = (text: string) => `%${text.slice(0, 40)}%`
  const has = (column: string, text = q) => sql`instr(lower(${sql.raw(column)}), ${text}) > 0`
  const words = (column: string) => sql.join(fold(q).split(/\s+/).map(word => has(`fold(${column})`, word)), sql` and `)
  const starts = (column: string) => sql`(substr(fold(${sql.raw(column)}), 1, ${sql.raw(String([...fold(q)].length))}) = ${fold(q)}) desc`
  const all = <T = Record<string, any>>(query: SQL) => db.all<T & Record<string, any>>(query)
  const digits = q.replace(/\D/g, '')
  const byPhone = digits.length >= 3 && !/[a-z]/.test(q) ? sql` or c.phone like ${like(digits)} or c.additional_phones like ${like(digits)}` : sql``
  const personText = `(c.first_name || ' ' || c.last_name || ' ' || coalesce(c.email, '') || ' ' || c.additional_emails || ' ' || coalesce(co.name, ''))`
  const people = sql`contacts c left join companies co on co.id = c.company_id`
  const around = (text: string) => { const flat = text.replace(/\s+/g, ' '), i = Math.max(0, flat.toLowerCase().indexOf(q) - 30); return (i ? '…' : '') + flat.slice(i, i + 110) }

  return [
    ...all(sql`select c.id, ${person} name, c.email, c.phone, c.type, co.name company from ${people} where (${words(personText)})${byPhone}
        order by c.type = 'cold', ${starts(`(c.first_name || ' ' || c.last_name)`)}, ${starts('c.last_name')}, c.last_activity_at desc limit ${limit}`)
      .map((r): SearchHit => ({ type: 'contact', id: r.id, title: r.name, subtitle: clean([r.type === 'cold' && 'Cold lead', r.company, r.email ?? formatPhone(r.phone)]), link: `/contacts/${r.id}` })),
    ...all(sql`select id, name, industry, website, (select count(*) from contacts where company_id = companies.id) n from companies where ${words(`(name || ' ' || coalesce(website, '') || ' ' || coalesce(industry, ''))`)} order by ${starts('name')}, name limit ${limit}`)
      .map((r): SearchHit => ({ type: 'company', id: r.id, title: r.name, subtitle: clean([r.industry, `${r.n} ${r.n === 1 ? 'contact' : 'contacts'}`]), link: `/companies/${r.id}` })),
    ...all(sql`select o.id, o.name, o.status, s.name stage, p.name pipeline, ${person} person, o.contact_id contactId from opportunities o join stages s on s.id = o.stage_id join pipelines p on p.id = o.pipeline_id
        left join contacts c on c.id = o.contact_id left join companies co on co.id = coalesce(o.company_id, c.company_id) where ${words(`(o.name || ' ' || coalesce(c.first_name || ' ' || c.last_name, '') || ' ' || coalesce(co.name, ''))`)}
        order by o.status = 'open' desc, ${starts('o.name')}, o.updated_at desc limit ${limit}`)
      .map((r): SearchHit => ({ type: 'opportunity', id: r.id, title: r.name, subtitle: clean([r.contactId && r.person !== r.name && r.person, r.pipeline, r.status === 'open' ? r.stage : r.status[0].toUpperCase() + r.status.slice(1)]), link: `/opportunities?deal=${r.id}` })),
    ...all(sql`select v.id, ${person} name, v.last_preview preview, v.last_message_at at from conversations v join contacts c on c.id = v.contact_id where v.last_message_at is not null and ${words(`(c.first_name || ' ' || c.last_name || ' ' || coalesce(c.email, ''))`)} order by v.last_message_at desc limit 3`)
      .map((r): SearchHit => ({ type: 'conversation', id: r.id, title: r.name, subtitle: r.preview ?? '', link: `/conversations/${r.id}`, at: r.at })),
    ...all(sql`select id, title, completed_at done from tasks where ${words(`(title || ' ' || coalesce(description, ''))`)} order by completed_at is null desc, due_at limit ${limit}`)
      .map((r): SearchHit => ({ type: 'task', id: r.id, title: r.title, subtitle: r.done ? 'Done' : 'To do', link: `/tasks?open=${r.id}` })),
    ...all(sql`select f.id, f.name, f.folder, ${person} person, f.contact_id contactId from files f left join contacts c on c.id = f.contact_id where ${words('f.name')} order by f.created_at desc limit ${limit}`)
      .map((r): SearchHit => ({ type: 'file', id: r.id, title: r.name, subtitle: clean([r.folder, r.contactId && r.person]) || 'File', link: `/files?open=${r.id}` })),
    ...all(sql`select id, name, status, version_id version from workflows where ${words(`(name || ' ' || coalesce(description, ''))`)} order by updated_at desc limit ${limit}`)
      .map((r): SearchHit => ({ type: 'workflow', id: r.id, title: r.name, subtitle: r.status === 'published' ? 'On' : r.status === 'paused' ? 'Paused' : r.version ? 'Off' : 'Draft', link: `/workflows/${r.id}` })),
    ...all(sql`select id, name, description, enabled from agents where ${words(`(name || ' ' || coalesce(description, ''))`)} order by ${starts('name')}, name limit ${limit}`)
      .map((r): SearchHit => ({ type: 'agent', id: r.id, title: r.name, subtitle: clean([r.enabled ? 'On' : 'Off', r.description]), link: `/agents/${r.id}` })),
    ...all(sql`select id, name, description from dashboards where ${words(`(name || ' ' || coalesce(description, ''))`)} order by ${starts('name')}, position limit ${limit}`)
      .map((r): SearchHit => ({ type: 'dashboard', id: r.id, title: r.name, subtitle: r.description ?? 'Dashboard', link: `/reports/${r.id}` })),
    ...all(sql`select id, name, duration_min minutes, json_extract(booking, '$.on') is 1 and active live from calendars where ${words(`(name || ' booking link page ' || coalesce(json_extract(booking, '$.headline'), '') || ' ' || slug)`)} order by ${starts('name')}, name limit ${limit}`)
      .map((r): SearchHit => ({ type: 'booking', id: r.id, title: r.name, subtitle: clean([`${r.minutes} min`, r.live ? 'People can book it' : 'No page yet']), link: `/settings/calendars?type=${r.id}&tab=booking` })),
    // An empty list of agents is one that was removed and can still be brought back.
    ...all(sql`select id, title, kind, json_extract(agent_ids, '$[0]') agentId, (select name from agents a where a.id = json_extract(k.agent_ids, '$[0]')) agent from knowledge k where (agent_ids is null or json_array_length(agent_ids) > 0) and ${words(`(title || ' ' || substr(body, 1, 5000))`)} order by ${starts('title')}, title limit ${limit}`)
      .map((r): SearchHit => ({ type: 'knowledge', id: r.id, title: r.title, subtitle: clean([{ note: 'Note', link: 'Link', file: 'File', repo: 'Code' }[r.kind as string], r.agentId ? r.agent : 'For every agent']), link: r.agentId ? `/agents/${r.agentId}?tab=setup&section=knowledge&source=${r.id}` : `/settings/knowledge?source=${r.id}` })),
    ...all(sql`select m.id, m.body, m.subject, m.channel, m.direction, ${BY_INDEX ? sql`i.conversation_id` : sql`m.conversation_id`} conversationId, ${BY_INDEX ? sql`i.created_at` : sql`m.created_at`} at, ${person} person
        from ${BY_INDEX ? sql`(select rowid r, conversation_id, created_at from all_messages indexed by messages_conversation where conversation_id > '') i cross join messages m on m.rowid = i.r` : sql`messages m`} join contacts c on c.id = m.contact_id
        where ${BY_INDEX ? sql`` : sql`m.conversation_id > '' and `}m.channel != 'call' and (${has('m.body')} or ${has('m.subject')}) order by at desc limit ${limit}`)
      .map((r): SearchHit => ({ type: 'message', id: r.id, title: around(r.body.toLowerCase().includes(q) || !r.subject ? r.body : r.subject), subtitle: r.channel === 'comment' ? `Your comment about ${r.person}` : `${r.channel === 'sms' ? 'Text' : 'Email'} ${r.direction === 'in' ? 'from' : 'to'} ${r.person}`, link: `/conversations/${r.conversationId}`, at: r.at })),
    ...all(sql`select n.id, n.body, n.contact_id contactId, n.company_id companyId, n.opportunity_id opportunityId, n.created_at at, ${person} person from notes n left join contacts c on c.id = n.contact_id where ${has('n.body')} order by n.created_at desc limit ${limit}`)
      .map((r): SearchHit => ({ type: 'note', id: r.id, title: around(r.body), subtitle: r.contactId ? `Note about ${r.person}` : 'Note', at: r.at, link: r.contactId ? `/contacts/${r.contactId}` : r.companyId ? `/companies/${r.companyId}` : r.opportunityId ? `/opportunities?deal=${r.opportunityId}` : '/contacts' })),
  ]
}
