import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, lte, notInArray, or, sql } from 'drizzle-orm'
import type { Channel, Conversation, ConversationView, MessageView } from '../../shared/types.ts'
import { agents, aiRuns, calls, conversations, db, files, messages, workflowPeople, workflowRuns, workflows } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { notFound } from '../lib/errors.ts'
import { markSeen, notify } from './activity.ts'
import { inAccount, isConnected, MAIN, patchState, state } from '../providers/google-auth.ts'
import { contactsById, findByAddress, getContact } from './contacts.ts'
import { foundIn } from './search.ts'
import { isStranger, leavingIds } from './strangers.ts'

export function ensureConversation(contactId: string): Conversation {
  const found = db.select().from(conversations).where(eq(conversations.contactId, contactId)).get()
  if (found) return found
  getContact(contactId)
  return db.insert(conversations).values({ contactId }).returning().get()
}

/** When you or an AI agent last answered. A workflow's automatic reply does not count unless you said yes to it, and neither does a call nobody picked up or what went to many at once. */
const answeredAt = sql`coalesce((select max(m.created_at) from messages m left join calls c on c.message_id = m.id where m.conversation_id = conversations.id
  and (c.status = 'completed' or (m.direction = 'out' and m.channel in ('sms', 'email') and (m.source <> 'workflow' or m.id in (select id from approvals)) and coalesce(m.run_id, '') not like 'many:%' and m.status in ('sending', 'sent', 'delivered')))), 0)`
/** They wrote last. Asking not to be emailed again waits for no answer, just as STOP by text does not. */
const waits = sql`(${conversations.lastInboundAt} > ${answeredAt} and not exists (select 1 from messages m join email_events e on e.ref = 'unsubscribe:' || m.id where m.conversation_id = conversations.id and m.created_at = ${conversations.lastInboundAt}))`
const VIEWS = ['open', 'unread', 'needs_reply', 'starred', 'snoozed', 'closed', 'all'] as const
export type ConversationViewName = (typeof VIEWS)[number]
function inView(view: ConversationViewName) {
  const now = Date.now()
  const open = and(eq(conversations.status, 'open'), or(isNull(conversations.snoozedUntil), lte(conversations.snoozedUntil, now)))
  return {
    open, unread: and(sql`${conversations.unread} > 0`, open), needs_reply: and(open, waits), starred: eq(conversations.starred, true),
    snoozed: and(eq(conversations.status, 'open'), sql`${conversations.snoozedUntil} > ${now}`), closed: eq(conversations.status, 'closed'), all: sql`1 = 1`,
  }[view]
}
/** People of an automation that emails a list. */
const ofLists = sql`json_type(${workflows.settings}, '$.sending') = 'object'`
/** The email campaign each of these people answered last. */
function answeredCampaigns(contactIds: string[]) {
  const rows = contactIds.length ? db.select({ contactId: workflowPeople.contactId, personId: workflowPeople.id, interest: workflowPeople.interest, id: workflows.id, name: workflows.name }).from(workflowPeople).innerJoin(workflows, eq(workflows.id, workflowPeople.workflowId)).where(and(inArray(workflowPeople.contactId, contactIds), isNotNull(workflowPeople.lastAnswerAt), ofLists)).orderBy(asc(workflowPeople.lastAnswerAt)).all() : []
  return new Map(rows.map(({ contactId, ...campaign }) => [contactId, campaign]))
}
/** The channel `campaign` is everyone who answered an email campaign. */
export type ConversationQuery = { view?: ConversationViewName; channel?: Channel | 'campaign'; /** Only people who texted or called with this one of your phone numbers. */ number?: string; /** The connected mailbox its emails came in to or went out from. */ mailbox?: string; search?: string; limit?: number }
/** People the owner just said are not contacts are only here until Undo is over. */
const staying = () => { const ids = leavingIds(); return ids.length ? notInArray(conversations.contactId, ids) : undefined }
const through = (mailbox: string) => exists(db.select({ one: sql`1` }).from(messages).where(and(eq(messages.conversationId, conversations.id), eq(messages.provider, 'gmail'), eq(sql`coalesce(${messages.mailboxId}, ${MAIN})`, mailbox))))
const withNumber = (number: string) => sql`${conversations.id} in (select conversation_id from ${messages} where channel = 'sms' and provider = 'twilio' and ${number} in (from_address, to_address) union select m.conversation_id from ${calls} c join ${messages} m on m.id = c.message_id where ${number} in (c.from_number, c.to_number))`
/** What was said in it, or who it is with: name, company, address or number, also as people write it. */
function mentions(typed: string) {
  const text = typed.toLowerCase(), digits = /^[\d\s()+.-]+$/.test(text) ? text.replace(/\D/g, '') : ''
  return sql`(${conversations.id} in (select conversation_id from messages where instr(lower(body), ${text}) > 0 or instr(lower(coalesce(subject, '')), ${text}) > 0)
    or ${conversations.contactId} in (select c.id from contacts c left join companies co on co.id = c.company_id where ${foundIn(sql`c.first_name || ' ' || c.last_name || ' ' || coalesce(c.email, '') || ' ' || c.additional_emails || ' ' || coalesce(c.phone, '') || ' ' || coalesce(co.name, '')`, text)}
      ${digits.length >= 3 ? sql`or instr(coalesce(c.phone, '') || ' ' || c.additional_phones, ${digits}) > 0` : sql``}))`
}
export function listConversations(q: ConversationQuery = {}): ConversationView[] {
  const lastFailed = sql<number>`coalesce((select m.status = 'failed' from messages m where m.conversation_id = conversations.id and m.channel <> 'comment' and m.status <> 'scheduled' order by m.created_at desc, m.rowid desc limit 1), 0)`
  const typed = q.search?.trim()
  const rows = db.select({ conversation: conversations, lastFailed }).from(conversations).where(and(inView(q.view ?? 'open'), isNotNull(conversations.lastMessageAt), q.channel === 'campaign' ? inArray(conversations.contactId, db.select({ id: workflowPeople.contactId }).from(workflowPeople).innerJoin(workflows, eq(workflows.id, workflowPeople.workflowId)).where(and(isNotNull(workflowPeople.lastAnswerAt), ofLists))) : q.channel ? eq(conversations.lastChannel, q.channel) : undefined, q.number ? withNumber(q.number) : undefined, q.mailbox ? through(q.mailbox) : undefined, typed ? mentions(typed) : undefined, staying())).orderBy(desc(conversations.lastMessageAt)).limit(q.limit ?? 200).all()
  const people = contactsById(rows.map(r => r.conversation.contactId)), answered = answeredCampaigns([...people.keys()])
  return rows.map(({ conversation: c, lastFailed }) => ({ ...c, lastFailed: !!lastFailed, contact: people.get(c.contactId)!, campaign: answered.get(c.contactId) }))
}
export function getConversation(id: string): ConversationView {
  const row = db.select({ conversation: conversations, waiting: sql<number>`coalesce(${waits}, 0)` }).from(conversations).where(eq(conversations.id, id)).get()
  if (!row) throw notFound('Conversation')
  const contact = getContact(row.conversation.contactId)
  return { ...row.conversation, waiting: !!row.waiting, contact, campaign: answeredCampaigns([contact.id]).get(contact.id), stranger: isStranger(contact) }
}
/** How many conversations each inbox view holds. */
export function countConversations(): Record<ConversationViewName, number> {
  const columns = Object.fromEntries(VIEWS.map(v => [v, sql<number>`coalesce(sum(${inView(v)}), 0)`])) as Record<ConversationViewName, ReturnType<typeof sql<number>>>
  return db.select(columns).from(conversations).where(and(isNotNull(conversations.lastMessageAt), staying())).get()!
}
export const unreadCount = () => db.select({ n: sql<number>`count(*)` }).from(conversations).where(and(inView('unread'), staying())).get()!.n

export function updateConversation(id: string, patch: Partial<Pick<Conversation, 'status' | 'starred' | 'snoozedUntil' | 'unread'>>) {
  // Closing something means it is dealt with, and snoozing it means it is not.
  const before = db.select().from(conversations).where(eq(conversations.id, id)).get()
  const extra = patch.status === 'closed' ? { unread: 0, snoozedUntil: null } : patch.snoozedUntil ? { status: 'open' as const } : {}
  const row = db.update(conversations).set({ ...extra, ...patch }).where(eq(conversations.id, id)).returning().get()
  if (!row) throw notFound('Conversation')
  if (!row.unread) markSeen(`/conversations/${id}`)
  else if (!before?.unread) unreadInGmail(id)
  changed('conversations')
  return row
}

/** Marked as unread here, so the last email they sent becomes unread in Gmail too, unless a text or a call came after it. */
function unreadInGmail(id: string) {
  const last = db.select().from(messages).where(and(eq(messages.conversationId, id), eq(messages.direction, 'in'))).orderBy(desc(messages.createdAt), desc(sql`${messages}.rowid`)).limit(1).get()
  if (last?.provider !== 'gmail' || !last.providerId) return
  const gmailId = last.providerId.split('/').at(-1)!
  inAccount(last.mailboxId ?? MAIN, () => { if (isConnected() && !state().unreadIds.includes(gmailId)) patchState({ toUnread: [...new Set([...state().toUnread, gmailId])].slice(-50) }) })
}

/** Brings back conversations whose snooze is over, marked unread so they are noticed. */
export function wakeSnoozed() {
  const due = db.update(conversations).set({ snoozedUntil: null, unread: sql`max(${conversations.unread}, 1)` }).where(lte(conversations.snoozedUntil, Date.now())).returning().all()
  for (const c of due) notify(`${getContact(c.contactId).name} is back in your inbox`, { body: c.lastPreview ?? undefined, link: `/conversations/${c.id}` })
  if (due.length) changed('conversations')
}

/** The workflow or agent behind each run, by run id. */
function senders(runIds: string[]) {
  if (!runIds.length) return new Map<string, MessageView['sentBy']>()
  const flows = db.select({ run: workflowRuns.id, id: workflows.id, name: workflows.name }).from(workflowRuns).innerJoin(workflows, eq(workflows.id, workflowRuns.workflowId)).where(inArray(workflowRuns.id, runIds)).all()
  const bots = db.select({ run: aiRuns.id, kind: aiRuns.kind, id: agents.id, name: agents.name }).from(aiRuns).leftJoin(agents, eq(agents.id, aiRuns.agentId)).where(inArray(aiRuns.id, runIds)).all()
  return new Map<string, MessageView['sentBy']>([
    ...flows.map(f => [f.run, { name: f.name, link: `/workflows/${f.id}?tab=people&run=${f.run}` }] as const),
    ...bots.map(b => [b.run, b.name ? { name: b.name, link: `/agents/${b.id}?tab=runs&run=${b.run}` } : b.kind === 'assistant' ? { name: 'Ask AI', link: null } : undefined] as const),
  ])
}
/** `contactId`: whose conversation it is. An email that somebody else wrote, such as a colleague of theirs, says who. */
export function withDetails(rows: (typeof messages.$inferSelect)[], contactId?: string): MessageView[] {
  const ids = rows.map(r => r.id)
  if (!ids.length) return []
  const callRows = new Map(db.select().from(calls).where(inArray(calls.messageId, ids)).all().map(c => [c.messageId, c]))
  const fileRows = db.select().from(files).where(inArray(files.messageId, ids)).all()
  const by = senders(rows.flatMap(r => r.runId ?? []))
  const about = contactId && rows.some(r => r.channel === 'email') ? getContact(contactId) : null, theirs = about && [about.email, ...about.additionalEmails], names = new Map<string, MessageView['writer']>()
  const writer = (m: (typeof rows)[number]) => {
    const other = m.channel === 'email' && (m.direction === 'in' ? m.fromAddress : m.contactId === contactId ? null : m.toAddress)
    if (!theirs || !other || theirs.includes(other)) return
    if (!names.has(other)) { const known = findByAddress({ email: other }); names.set(other, { name: known?.name ?? other, contactId: known?.id ?? null }) }
    return names.get(other)
  }
  return rows.map(m => ({ ...m, call: callRows.get(m.id) ?? null, files: fileRows.filter(f => f.messageId === m.id), sentBy: by.get(m.runId ?? ''), writer: writer(m) }))
}
/** Emails that others here wrote or got in the same threads as this person. Each is kept with one of them, and seen with all. */
function sameThreads(contactId: string) {
  const mail = db.select({ box: messages.mailboxId, thread: messages.threadId, from: messages.fromAddress, to: messages.toAddress, cc: messages.cc }).from(messages).where(and(eq(messages.contactId, contactId), eq(messages.provider, 'gmail'), isNotNull(messages.threadId))).all()
  const addresses = new Set(mail.flatMap(m => [m.from, m.to, ...(m.cc?.split(', ') ?? [])]).filter(a => a != null))
  const others = [...new Set([...addresses].slice(0, 300).map(email => findByAddress({ email })?.id).filter(id => id != null && id !== contactId))] as string[]
  if (!others.length) return []
  const threads = new Set(mail.map(m => `${m.box}/${m.thread}`))
  return db.select({ id: messages.id, box: messages.mailboxId, thread: messages.threadId }).from(messages).where(and(inArray(messages.contactId, others), eq(messages.provider, 'gmail'), isNotNull(messages.threadId))).all().filter(m => threads.has(`${m.box}/${m.thread}`)).map(m => m.id)
}
/** Oldest first. `before` pages back through history. `threads` adds what others wrote in the email threads this person is in, for people to read. AI and automations only go by what this person got and wrote. */
export function listMessages(q: { conversationId?: string; contactId?: string; before?: number; limit?: number; threads?: boolean }): MessageView[] {
  const others = q.threads && q.contactId ? sameThreads(q.contactId) : []
  const rows = db.select().from(messages).where(and(
    q.conversationId ? eq(messages.conversationId, q.conversationId) : undefined, q.contactId ? or(eq(messages.contactId, q.contactId), others.length ? inArray(messages.id, others) : undefined) : undefined,
    q.before ? sql`${messages.createdAt} < ${q.before}` : undefined,
  )).orderBy(desc(messages.createdAt), desc(sql`${messages}.rowid`)).limit(q.limit ?? 60).all()
  // Synced messages can share a timestamp. Keep them on one page, or paging by time would skip some.
  const oldest = rows.at(-1)
  if (oldest && rows.length === (q.limit ?? 60)) rows.push(...db.select().from(messages).where(and(or(eq(messages.conversationId, oldest.conversationId), others.length ? inArray(messages.id, others) : undefined), eq(messages.createdAt, oldest.createdAt), notInArray(messages.id, rows.map(r => r.id)))).orderBy(desc(sql`${messages}.rowid`)).all())
  return withDetails(rows.reverse(), q.contactId)
}
export function getMessage(id: string): MessageView {
  const row = db.select().from(messages).where(eq(messages.id, id)).get()
  if (!row) throw notFound('Message')
  return withDetails([row])[0]
}
/** Messages waiting to go out, soonest first. */
/** Without a contact, messages to many people are left out: those are in listMany (many.ts). */
export function listScheduled(contactId?: string): (MessageView & { contactName: string })[] {
  const rows = withDetails(db.select().from(messages).where(and(eq(messages.status, 'scheduled'), contactId ? eq(messages.contactId, contactId) : sql`coalesce(${messages.runId}, '') not like 'many:%'`)).orderBy(asc(messages.scheduledAt)).all())
  const people = contactsById([...new Set(rows.map(r => r.contactId))])
  return rows.map(r => ({ ...r, contactName: people.get(r.contactId)!.name }))
}
