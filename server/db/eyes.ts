import type { Eyes } from '../../shared/team.ts'

/** Their contacts. Everything about a contact comes with it. */
const MINE = (e: Eyes) => `select id from main.contacts where assigned_id = '${e.id}'${e.sees === 'open' ? ' or assigned_id is null' : ''} union all select contact_id from main.contact_followers where member_id = '${e.id}'`
const nobodys = (e: Eyes, also = '') => (e.sees === 'open' ? ` or (assigned_id is null${also})` : '')
const theirs = (e: Eyes) => `contact_id in (${MINE(e)})`
/** Hardly any company is assigned, so an unassigned one only counts as nobody's while it has no contacts. Else it goes by them, and by a deal or task that is theirs. */
const COMPANY = (e: Eyes) => `assigned_id = '${e.id}' or id in (select company_id from main.contacts where id in (${MINE(e)})) or id in (select company_id from main.opportunities where assigned_id = '${e.id}') or id in (select company_id from main.tasks where assigned_id = '${e.id}')${nobodys(e, ' and id not in (select company_id from main.contacts where company_id is not null)')}`
const DEAL = (e: Eyes) => `assigned_id = '${e.id}' or ${theirs(e)}${nobodys(e, ' and contact_id is null')}`
const onDeal = (e: Eyes) => `opportunity_id in (select id from main.opportunities where ${DEAL(e)})`
/** A note, a file or a line of the timeline: with its contact, or else with its deal, or else with its company, or their own. One about a deal does not come with the company, or that would tell of a colleague's deal. */
const linked = (e: Eyes) => `${theirs(e)} or (contact_id is null and (member_id = '${e.id}' or ${onDeal(e)} or (opportunity_id is null and company_id in (select id from main.companies where ${COMPANY(e)}))))`
/** A task or a meeting of nobody. One on a colleague's contact or deal is not free to take. */
const free = (e: Eyes) => nobodys(e, ` and contact_id is null and (opportunity_id is null or ${onDeal(e)})`)
/** Personal: also hidden from people who see everything, and from whoever looks at it as them. Rows from before there was a team are the first person's. */
const personal = (e: Eyes) => (e.guest ? '0' : `coalesce(member_id, 'owner') = '${e.id}'`)
const theirsOrShared = (e: Eyes) => (e.guest ? 'member_id is null' : `(member_id is null or member_id = '${e.id}')`)
/** A question to Ask AI, also one that was asked again and so left its chat, and what the CRM asked about a chat: its title, its summary. Those have no thread and no contact. */
const CHAT = "(kind = 'assistant' or (agent_id is null and contact_id is null and kind <> 'workflow'))"
/** What they asked AI themselves. About a contact only as long as they see that one, because an agent goes on after the contact was given away. Their own chat stays whole. */
const asked = (e: Eyes) => `member_id = '${e.id}' and (contact_id is null or kind = 'assistant')`
const limited = (rule: (e: Eyes) => string) => (e: Eyes) => (e.sees === 'all' ? null : rule(e))
const both = (always: (e: Eyes) => string, rule: (e: Eyes) => string) => (e: Eyes) => `(${always(e)})${e.sees === 'all' ? '' : ` and (${rule(e)})`}`

/** Who sees a row, as a condition on its own columns. `open`: the whole team. `closed`: nobody through a request, only the CRM itself. */
export type Rule = 'open' | 'closed' | ((e: Eyes) => string | null)
export const RULES: Record<string, Rule> = {
  contacts: limited(e => `id in (${MINE(e)})`), companies: limited(COMPANY), opportunities: limited(DEAL),
  tasks: limited(e => `assigned_id = '${e.id}' or member_id = '${e.id}' or ${theirs(e)}${free(e)}`),
  appointments: limited(e => `assigned_id = '${e.id}' or member_id = '${e.id}' or ${theirs(e)} or exists (select 1 from json_each(with_ids) where value = '${e.id}')${free(e)}`),
  notes: limited(linked), activities: limited(linked),
  contact_tags: limited(theirs), contact_followers: limited(theirs), conversations: limited(theirs), messages: limited(theirs), message_facts: limited(theirs),
  // Also a call they picked up or made themselves, to write down how it went. Who it was with stays hidden.
  calls: limited(e => `${theirs(e)} or member_id = '${e.id}'`),
  workflow_people: limited(theirs), workflow_runs: limited(theirs), email_sends: limited(theirs),
  workflow_logs: limited(e => `run_id in (select id from main.workflow_runs where ${theirs(e)})`),
  email_events: limited(e => `message_id in (select message_id from main.email_sends where ${theirs(e)})`),
  // What somebody showed Ask AI is theirs. A file without a record is in the library, which is for the team. A list from a lead platform is not: it is full of people.
  files: both(e => `coalesce(folder, '') <> 'Ask AI' or ${personal(e)}`, e => `${linked(e)} or (contact_id is null and company_id is null and opportunity_id is null and message_id is null and coalesce(folder, '') <> 'Lead exports')`),
  ai_threads: personal, notifications: personal, ai_runs: both(e => `not ${CHAT} or ${personal(e)}`, e => `${theirs(e)} or (${asked(e)})`),
  approvals: both(e => `run_id is null or run_id not in (select id from main.ai_runs where ${CHAT} and not (${personal(e)}))`, e => `${theirs(e)} or asked_id = '${e.id}' or run_id in (select id from main.ai_runs where ${asked(e)})`),
  smart_lists: theirsOrShared, dashboards: theirsOrShared, templates: theirsOrShared,
  // Shown as "Busy" when the calendar is somebody else's, see look().
  google_events: 'open',
  settings: 'open', tags: 'open', custom_fields: 'open', custom_values: 'open', pipelines: 'open', stages: 'open', calendars: 'open', google_calendars: 'open', workflows: 'open', workflow_versions: 'open',
  agents: 'open', knowledge: 'open', knowledge_chunks: 'open', mailboxes: 'open', blocklist: 'open', members: 'open', numbers: 'open', turns: 'open',
  member_logins: 'closed', sessions: 'closed', links: 'closed', sign_in_steps: 'closed', sign_in_tries: 'closed', audit: 'closed', assign_log: 'closed',
  forgotten: 'closed', waiting_events: 'closed', sync_log: 'closed', sync_state: 'closed', sync_conflicts: 'closed', sync_files: 'closed',
}
const rule = (table: string, e: Eyes) => { const r = RULES[table]; return r === 'open' ? null : r === 'closed' ? '0' : r(e) }
/** No title, link or guests of an event in a colleague's calendar. Also for people who see everything. */
const EVENTS = (e: Eyes) => {
  const own = `exists (select 1 from main.google_calendars g join main.mailboxes m on m.id = g.account_id where g.id = coalesce(google_events.calendar_id, 'main/primary') and ${e.guest ? 'm.member_id is null' : `coalesce(m.member_id, '${e.id}') = '${e.id}'`})`
  return `select rowid, id, iif(${own}, title, 'Busy') title, start_at, end_at, all_day, busy, iif(${own}, link, null) link, iif(${own}, attendees, '[]') attendees, calendar_id from main.google_events`
}
const NAMES = new RegExp(`\\b(${Object.keys(RULES).join('|')})\\b`, 'gi'), made = new Map<string, string>()
const checked = (e: Eyes) => { if (!/^[\w-]{1,64}$/.test(e.id)) throw new Error('Not the id of a person') }

/** Remarks in front of a question. With them in the way it would not look like one. */
const REMARKS = /^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/
/** The same question, with the names of the tables meaning only what this person sees. Anything that changes something stays as it is. */
export function look(sql: string, e: Eyes): string {
  const text = sql.replace(REMARKS, '')
  if (!/^(select|with)\b/i.test(text)) return sql
  checked(e)
  const key = `${e.id} ${e.sees} ${!!e.guest} ${sql}`, known = made.get(key)
  if (known) return known
  const plain = text.replace(/\s+indexed by \w+/gi, '')
  const parts = [...new Set(plain.match(NAMES)?.map(t => t.toLowerCase()))].flatMap(t => {
    if (t === 'google_events') return [`"${t}" as not materialized (${EVENTS(e)})`]
    const only = rule(t, e)
    return only === null ? [] : [`"${t}" as not materialized (select ${t === 'message_facts' ? '*' : 'rowid, *'} from ${t === 'message_facts' ? 'temp' : 'main'}.${t} where ${only})`]
  })
  const out = !parts.length ? plain : /^with\b/i.test(plain) ? plain.replace(/^with(\s+recursive\b)?/i, start => `${start} ${parts.join(', ')}, `) : `with ${parts.join(', ')} ${plain}`
  if (made.size > 2000) made.clear()
  made.set(key, out)
  return out
}

const NO_ID = ['contact_tags', 'contact_followers', 'email_sends', 'message_facts']
/** Where an id can stand for a row. A chat is known by the thread its questions share: most have no row in ai_threads. A deleted one keeps its id behind a word and the time until Undo is over (ai/chat.ts). */
const KEYED: [table: string, column: string][] = [...Object.keys(RULES).filter(t => typeof RULES[t] === 'function' && !NO_ID.includes(t)).map((t): [string, string] => [t, 'id']), ['ai_runs', "iif(thread_id like 'deleted:%', substr(thread_id, 23), thread_id)"]]
/** Every id in a request or an answer, whatever it is called. An address like /contacts/<id>?tab=files counts, and so does a list like a,b,c. A sentence does not. */
export function idsIn(value: unknown): string[] {
  const out = new Set<string>()
  JSON.stringify(value, (key, v) => {
    if (/^[\w-]{1,64}$/.test(key) && key.length > 20) out.add(key)
    if (typeof v === 'string' && v.length < 4000 && /^\s*([\w-]+\s*(,\s*[\w-]+\s*)*$|https?:\/\/|\/)/.test(v)) for (const part of v.split(/[^\w-]+/)) if (part.length <= 64 && part) out.add(part)
    return v
  })
  return [...out]
}
/** The first of these that exists and that this person does not see. Null: nothing wrong. `ask` is the database without filters. */
export function hidden(ids: string[], e: Eyes, ask: (sql: string, list: string) => unknown): string | null {
  checked(e)
  if (!ids.length) return null
  const list = JSON.stringify(ids)
  for (const [t, col] of KEYED) { const only = rule(t, e); if (only !== null && ask(`select 1 from main.${t} where ${col} in (select value from json_each(?)) and not coalesce((${only}), 0) limit 1`, list)) return t }
  return null
}
