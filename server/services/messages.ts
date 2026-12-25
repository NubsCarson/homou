import { and, desc, eq, inArray, lte, ne, not, notInArray, sql } from 'drizzle-orm'
import type { Call, ContactView, FileRow, Message, MessageView } from '../../shared/types.ts'
import { isConfirmation } from '../../shared/widget.ts'
import { activities, approvals, calls, contacts, conversations, db, files, forgotten, messages, workflowRuns } from '../db/index.ts'
import { changed, currentActor, emit, runAs } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { AppError } from '../lib/errors.ts'
import { doneBefore, heldMessages } from '../lib/hold.ts'
import { missingTags, render } from '../lib/merge.ts'
import { normalizeEmail, normalizePhone } from '../lib/phone.ts'
import { opensAt, zonesOf } from '../lib/their-time.ts'
import { MAIN } from '../providers/google-auth.ts'
import { TwilioError } from '../providers/twilio-api.ts'
import { checkFirst, triedAt } from '../providers/twilio.ts'
import { emailProvider, everyday, mailSender, providerFor, smsProvider, type MessageProvider, type SendResult } from '../providers/index.ts'
import { logActivity, notify } from './activity.ts'
import { listAppointments } from './calendars.ts'
import { wrongNumbers, wrongNumberText } from './call-list.ts'
import { findByAddress, getContact, setDnd, touchContact } from './contacts.ts'
import { heldBack, noteConsent, textNumberOf } from './consent.ts'
import { buildContext, inWords } from './context.ts'
import { ensureConversation, getMessage, wakeSnoozed } from './conversations.ts'
import { dress, undress } from './email-dress.ts'
import { forgetUnsent, noteAnswer, noteReply, noteSent, rememberOrigin, takeBackAnswer, type EmailOrigin } from './email-log.ts'
import { attachFile, getFile, onItsWay, updateFile } from './files.ts'
import { BLOCKED, neverEmail } from './never-email.ts'
import { agentNumbers, numberFor } from './phone-numbers.ts'
import { assertCarriersTake, confirmFirst } from './registration.ts'
import { addStranger, letStrangersGo, staysOut } from './strangers.ts'

export type SendInput = {
  /** Made by the sender. Sending the same id again returns the first message instead of a second one. */
  id?: string
  contactId: string
  channel: 'sms' | 'email' | 'comment'
  body: string
  subject?: string
  html?: string
  to?: string
  cc?: string
  bcc?: string
  /** Continue this Gmail thread. Defaults to the latest one with the same subject. */
  threadId?: string
  fileIds?: string[]
  scheduledAt?: number
  /** The connected mailbox to send from. Left out, it is the one they know: where this thread is, or else where they last wrote to. Someone new gets it from the one for everyday email. */
  mailboxId?: string
  /** Your numbers a text may go out from: one, or several that take turns. Left out, it is the one they know, and the default for someone new. */
  fromNumbers?: string[]
  /** A text that offers something, and is no reminder or answer. By itself it only goes to people who said yes to marketing. */
  offer?: boolean
  /** Which automation and step wrote this email, and how to watch it. */
  origin?: EmailOrigin
  /** Only an automation in practice sets this: keep it here, whatever is connected. */
  practice?: boolean
}

/** Outside email comes through here, so no pattern may take longer than one pass over it. */
export const htmlToText = (html: string) => html.replace(/<(style|script)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^<>]+>/g, '')
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => { const n = parseInt(code, hex ? 16 : 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '' })
  .replace(/&nbsp;|\u00a0/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
const preview = (m: Pick<Message, 'channel' | 'body' | 'subject' | 'provider'>) => (m.channel === 'email' && m.subject && m.provider !== 'widget' ? `${m.subject}: ${m.body}` : m.body).replace(/\s+/g, ' ').trim().slice(0, 160) || 'Attachment'

/** Texts that turn texts off. Whoever sends only that has not answered. */
export const STOP = /^[\s.!]*(stop|stopall|unsubscribe|cancel|end|quit|revoke|opt[ -]?out)[\s.!]*$/i
const START = /^[\s.!]*(start|unstop|yes)[\s.!]*$/i
/** The same in their own words, which counts just as much. Only what can mean nothing else: "Don't text me before nine" is no such thing. */
const NO_TEXTS = /\b(stop|quit) (texting|txting|messaging|contacting|spamming|bothering) (me|us|this number)\b|\bstop sending (me |us )?(any |more |these |your )*(texts?|sms|messages)\b|\b(do not|don'?t|never) (text|txt|message|contact) (me|us|this number)( again| any ?more| ever| please)*\s*([.!,;]|$)|\bno more (texts?|text messages|sms)\b|\b(take|remove) (me|us|my number|this number) (off|from) (your|the|this) (?!wait|guest)(\w+ )?list( please| now)?\s*([.!,;]|$)/i
export const saysNoTexts = (text: string) => STOP.test(text) || (text.length < 300 && NO_TEXTS.test(text.replace(/[’‘]/g, "'")))
/** `history` is old mail being filed: it never reopens or wakes a conversation. Nobody waits for an answer to an automatic one. `written`: when you wrote it, which can be long before it goes out. */
function bumpConversation(m: Message, history = false, automatic = false, written = m.createdAt) {
  const inbound = m.direction === 'in'
  // Automated sends do not push a chat to the top of the inbox. A person still needs to see replies first.
  const automated = !inbound && (m.source === 'workflow' || m.source === 'agent' || m.source === 'campaign')
  const [conv] = db.select().from(conversations).where(eq(conversations.id, m.conversationId)).all()
  const newest = m.createdAt >= (conv.lastMessageAt ?? 0)
  db.update(conversations).set({
    ...(newest && m.channel !== 'comment' ? { lastPreview: preview(m), lastChannel: m.channel, lastDirection: m.direction } : {}),
    // Thousands of people who never answered would bury the inbox, so an email from the sender alone puts nobody in it.
    ...(newest && (!automated || (!conv.lastMessageAt && m.source !== 'campaign')) ? { lastMessageAt: m.createdAt } : {}),
    // Nobody waits for an answer to STOP, and by then none may be sent.
    ...(inbound && !automatic && !(m.channel === 'sms' && STOP.test(m.body)) ? { lastInboundAt: Math.max(conv.lastInboundAt ?? 0, m.createdAt) } : {}),
    ...(inbound && !history ? { status: 'open' as const, snoozedUntil: null } : {}),
    // Answering from here or from a phone means it has been read. So does saying yes to an answer. Not when they wrote again after it was planned or drafted, and what goes to many answers nobody.
    ...(newest && !isMany(m) && (m.source === 'sync' || (conv.lastInboundAt ?? 0) <= (m.source === 'me' ? written : db.select({ at: approvals.createdAt }).from(approvals).where(eq(approvals.id, m.id)).get()?.at ?? -1)) && m.channel !== 'comment' ? { unread: 0 } : {}),
    ...(!inbound && m.channel !== 'comment' ? { lastOutboundAt: Math.max(conv.lastOutboundAt ?? 0, m.createdAt) } : {}),
  }).where(eq(conversations.id, m.conversationId)).run()
  touchContact(m.contactId, m.createdAt)
  // A draft that waits for a yes warns when something was said since.
  changed('conversations', 'messages', 'contacts', 'dashboard', 'approvals')
}

/** One of the messages to many people at once. They share an id, and services/many.ts lets them out one after the other. */
export const isMany = (m: Pick<Message, 'runId'>) => !!m.runId?.startsWith('many:')
export const MANY = sql`(coalesce(${messages.runId}, '') like 'many:%')`
/** One of them that was handed to Twilio, and nobody heard yet what became of it. */
export const ON_ITS_WAY = sql`(${MANY} and ${messages.status} = 'sending' and ${messages.provider} = 'twilio' and ${messages.providerId} is null)`
/** It did not go out, or the next try looks for a first copy, and the reason has nothing to do with this one person. The rest of a list would fail one by one for the same thing. */
const comesBack = (err: unknown) => (err instanceof TwilioError && !err.unsure && ([0, 401, 429].includes(err.twilioStatus) || err.twilioStatus >= 500)) || (err instanceof AppError && ['not_connected', 'not_registered', 'unsure'].includes(err.code))

export function assertCanContact(contactId: string, channel: 'sms' | 'email' | 'call') {
  const { dnd, name } = getContact(contactId)
  if (dnd.all || dnd[channel]) throw new AppError(`${name} asked not to get ${{ sms: 'texts', email: 'emails', call: 'calls' }[channel]}`, { status: 409, code: 'dnd' })
}

const addresses = (list: string | null | undefined) => (list ?? '').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(a => (/<([^<>]+)>/.exec(a)?.[1] ?? a).trim().toLowerCase()).filter(Boolean)
const FORWARD = /^\s*fwd?\s*:/i
/** Do not disturb belongs to whoever is at the address, so forwarding to a colleague checks the colleague. */
function assertReachable(contact: ContactView, channel: 'sms' | 'email', to: string, m: { subject?: string | null; cc?: string | null; bcc?: string | null }) {
  for (const address of addresses(to)) {
    const person = findByAddress({ [channel === 'sms' ? 'phone' : 'email']: address }) ?? (FORWARD.test(m.subject ?? '') ? null : contact)
    if (person) assertCanContact(person.id, channel)
  }
  if (channel === 'email') for (const email of addresses([m.cc, m.bcc].join(','))) {
    const person = findByAddress({ email })
    if (person) assertCanContact(person.id, channel)
  }
}

/** What the owner wrote or said yes to. */
const byOwner = (source: Message['source'], id?: string) => source === 'me' || !!(id && db.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.id, id), eq(approvals.status, 'approved'))).get())
/** Nothing automatic texts somebody who did not agree to that kind of text, or emails an address on the never-email list. What the owner writes or said yes to is up to them. */
function assertWanted(contactId: string, channel: 'sms' | 'email', to: string, m: { cc?: string | null; bcc?: string | null; offer?: boolean }, source: Message['source'], id?: string) {
  if (byOwner(source, id)) return
  if (channel === 'sms') {
    const why = heldBack(contactId, to, { offer: m.offer })
    if (why) throw new AppError(why, { status: 409, code: 'no_consent' })
  // Sending one again is a click of yours, whoever wrote it.
  } else if (currentActor().actor !== 'me') for (const address of addresses([to, m.cc, m.bcc].join(','))) {
    const no = neverEmail(contactId, address)
    if (no) throw new AppError(`${address}: ${BLOCKED[no].toLowerCase()}, so nothing automatic writes there. You can still do it yourself`, { status: 409, code: 'never_email' })
  }
}

const escapeHtml = (v: unknown): unknown => typeof v === 'string' ? v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br>')
  : Array.isArray(v) ? v.map(escapeHtml) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, escapeHtml(x)])) : v
/** Fills merge tags for one person and lists the tags that came out blank. */
export function fillTags(contactId: string | undefined, texts: string[], html = false) {
  // {{appointment...}} in a message to somebody is about their next one.
  const ctx = inWords(buildContext({ contactId, appointmentId: contactId && listAppointments({ contactId, upcoming: true })[0]?.id }))
  const safe = html ? escapeHtml(ctx) as Record<string, any> : ctx
  // Someone can have a tag for a name. A template is filled when it is picked and again when it is sent, so no value may look like one.
  return { texts: texts.map(t => render(t, safe).replace(/\{(?=\{)/g, '{ ')), missing: [...new Set(texts.flatMap(t => missingTags(t, ctx)))] }
}

/** An automation writes from many mailboxes. Whoever answers one of them must not hear back from another. Someone new gets it from the one for everyday email. */
function mailboxFor(contact: ContactView, threadId?: string) {
  if (contact.sample) return MAIN
  const box = sql<string>`coalesce(${messages.mailboxId}, 'main')`
  const last = (inThread?: string) => db.select({ box }).from(messages).where(and(eq(messages.contactId, contact.id), eq(messages.channel, 'email'), eq(messages.provider, 'gmail'), inThread ? eq(messages.threadId, inThread) : undefined))
    .orderBy(sql`${messages.direction} = 'in' desc`, desc(messages.createdAt)).limit(1).get()?.box
  const id = (threadId && last(threadId)) || last()
  return id && mailSender(id).connected() ? id : everyday()
}

/** The one way anything leaves the CRM: you, workflows and AI agents all come through here. */
export async function sendMessage(input: SendInput): Promise<MessageView> {
  if (input.id && db.select({ id: messages.id }).from(messages).where(eq(messages.id, input.id)).get()) return getMessage(input.id)
  const contact = getContact(input.contactId)
  const { channel } = input
  const body = (input.html && !input.body ? htmlToText(input.html) : input.body).trim()
  if (!body && !input.fileIds?.length) throw new AppError('Message is empty')
  for (const id of input.fileIds ?? []) getFile(id)
  const actor = currentActor()
  const conversation = ensureConversation(contact.id)
  // Everything a step sends is known by its automation and step, also what you said yes to first.
  const run = actor.runId && (actor.actor === 'workflow' || actor.actor === 'campaign') ? db.select().from(workflowRuns).where(eq(workflowRuns.id, actor.runId)).get() : undefined
  const common = { id: input.id, conversationId: conversation.id, contactId: contact.id, channel, direction: 'out' as const, body, source: actor.actor, runId: actor.runId, workflowId: run?.workflowId ?? input.origin?.workflowId, stepId: run?.stepId ?? input.origin?.stepId }

  if (channel === 'comment') {
    const row = db.insert(messages).values({ ...common, status: 'sent' }).returning().get()
    changed('messages')
    return getMessage(row.id)
  }

  const to = channel === 'sms' ? normalizePhone(input.to ?? textNumberOf(contact.id)) : normalizeEmail(input.to ?? contact.email)
  if (!to) throw new AppError(input.to && channel === 'sms' ? `"${input.to}" is not a valid phone number` : `${contact.name} has no ${channel === 'sms' ? 'phone number' : 'email address'}`)
  if (channel === 'email') for (const a of addresses([to, input.cc, input.bcc].join(','))) if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a)) throw new AppError(`"${a}" is not an email address`)
  assertReachable(contact, channel, to, input)
  assertWanted(contact.id, channel, to, input, actor.actor, input.id)
  const from = channel === 'sms' ? MAIN : input.mailboxId ?? mailboxFor(contact, input.threadId), mailboxId = from === MAIN ? undefined : from
  const whose = input.practice ? { sample: true } : contact, provider = channel === 'sms' ? smsProvider(whose) : emailProvider(whose, from)
  if (input.scheduledAt && input.scheduledAt < Date.now() - 60_000) throw new AppError('Pick a time in the future')
  const number = provider.name === 'twilio' ? numberFor(contact.id, 'sms', input.fromNumbers ?? agentNumbers()) : provider.from()
  // US carriers stop texts from numbers that are not registered, and Twilio charges for those too. One planned for later is looked at again when it is due.
  if (provider.name === 'twilio' && (input.scheduledAt ?? 0) < Date.now() + 3_600_000 && duty.mine()) {
    await assertCarriersTake(number, to)
    if (input.id && db.select({ id: messages.id }).from(messages).where(eq(messages.id, input.id)).get()) return getMessage(input.id)
  }
  const row = db.insert(messages).values({
    ...common, status: input.scheduledAt ? 'scheduled' : 'queued', scheduledAt: input.scheduledAt, toAddress: to, fromAddress: number, provider: provider.name,
    ...(channel === 'sms' ? { offer: input.offer } : { subject: input.subject?.trim() || '(no subject)', html: input.html, cc: input.cc?.trim() || undefined, bcc: input.bcc?.trim() || undefined, threadId: input.threadId, mailboxId }),
  }).returning().get()
  if (channel === 'email') rememberOrigin(row, input.origin)
  for (const id of input.fileIds ?? []) attachFile(id, { messageId: row.id, contactId: contact.id })
  if (input.scheduledAt) { changed('messages', 'conversations'); return getMessage(row.id) }
  return deliver(row.id)
}

/**
 * Another computer does the sending, or a file for it is still on its way here. Then it stays planned and goes out from there, or
 * from here, within seconds. Practice never leaves the CRM, so that needs nobody.
 */
function leaveIt(id: string) {
  const m = db.select().from(messages).where(eq(messages.id, id)).get()
  if (!m || m.provider === 'practice' || (m.status !== 'queued' && m.status !== 'scheduled')) return false
  if (duty.mine() && !db.select().from(files).where(eq(files.messageId, id)).all().some(onItsWay)) return false
  if (m.status === 'queued') { db.update(messages).set({ status: 'scheduled', scheduledAt: Date.now() }).where(eq(messages.id, id)).run(); changed('messages', 'conversations') }
  return true
}
/** Claims the row before calling the provider, so a restart or a double click can never send it twice. */
export async function deliver(id: string): Promise<MessageView> {
  if (leaveIt(id)) return getMessage(id)
  const next = db.select().from(messages).where(and(eq(messages.id, id), eq(messages.channel, 'sms'), eq(messages.provider, 'twilio'), inArray(messages.status, ['queued', 'scheduled']))).get()
  if (next && !byOwner(next.source, id)) await confirmFirst(next)
  const written = db.select({ at: messages.createdAt }).from(messages).where(eq(messages.id, id)).get()?.at
  const claimed = db.update(messages).set({ status: 'sending', createdAt: Date.now(), error: null }).where(and(eq(messages.id, id), inArray(messages.status, ['queued', 'scheduled']))).returning().get()
  if (!claimed) return getMessage(id)
  bumpConversation(claimed, false, false, written)
  const message = getMessage(id)
  let provider: MessageProvider, result: SendResult
  try {
    if (claimed.channel === 'comment' || claimed.channel === 'call') throw new Error('Not a deliverable message')
    const contact = getContact(claimed.contactId)
    assertReachable(contact, claimed.channel, claimed.toAddress ?? '', claimed)
    assertWanted(contact.id, claimed.channel, claimed.toAddress ?? '', claimed, claimed.source, id)
    // It can turn out while the others are still waiting for their morning.
    if (isMany(claimed) && wrongNumbers(contact.id).has(`${contact.id} ${claimed.toAddress}`)) throw new AppError(wrongNumberText(claimed.toAddress!, contact.name), { status: 409, code: 'wrong_number' })
    provider = providerFor(claimed, contact)
    if (provider.name === 'twilio') await assertCarriersTake(claimed.fromAddress, claimed.toAddress ?? '')
    result = await provider.send(claimed.channel === 'email' ? dress(message) : message)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    if (isMany(claimed) && comesBack(err)) { db.update(messages).set({ status: 'scheduled', error: why }).where(eq(messages.id, id)).run(); notReached(claimed.conversationId); changed('messages') }
    // A message sent just now shows its own error on screen. A scheduled one may fail with nobody watching. For a list, one line at its end says it for everybody.
    else failMessage(id, why, !!claimed.scheduledAt && !isMany(claimed))
    return getMessage(id)
  }
  db.transaction(() => {
    // Syncing can spot the sent message before the provider has answered us. Ours is the one to keep.
    db.delete(messages).where(and(eq(messages.provider, provider.name), eq(messages.providerId, result.providerId), ne(messages.id, id))).run()
    db.update(messages).set({ status: 'sent', provider: provider.name, fromAddress: claimed.channel === 'sms' ? claimed.fromAddress : provider.from(), ...result }).where(eq(messages.id, id)).run()
    if (claimed.channel === 'email') noteSent(id, !!result.simulated)
  })
  logActivity({ type: `${claimed.channel}_sent`, title: isConfirmation(id) ? 'Text sent to confirm that they agreed to texts' : claimed.channel === 'sms' ? 'Text sent' : `Email sent: ${claimed.subject}`, contactId: claimed.contactId, meta: { messageId: id, preview: preview(claimed) } })
  emit('message.sent', { contactId: claimed.contactId, messageId: id, data: { channel: claimed.channel } })
  changed('messages', 'conversations')
  return getMessage(id)
}

/** Something never reached them, so it does not count as the last time they were contacted. */
export const notReached = (conversationId: string) => { db.update(conversations).set({ lastOutboundAt: sql`(select max(${messages.createdAt}) from ${messages} where ${messages.conversationId} = ${conversationId} and ${messages.direction} = 'out' and ${messages.channel} <> 'comment' and ${messages.status} in ('sent', 'delivered'))` }).where(eq(conversations.id, conversationId)).run() }
export function failMessage(id: string, error: string, alert = true) {
  const row = db.update(messages).set({ status: 'failed', error }).where(eq(messages.id, id)).returning().get()
  if (!row) return
  notReached(row.conversationId)
  if (alert && (row.source === 'me' || (row.source === 'agent' && row.scheduledAt))) notify(`${row.source === 'me' ? 'Your' : 'The planned'} ${row.channel === 'sms' ? 'text' : 'email'} to ${getContact(row.contactId).name} was not sent`, { body: error, link: `/conversations/${row.conversationId}` })
  emit('message.failed', { contactId: row.contactId, messageId: id, data: { channel: row.channel, error } })
  changed('messages', 'conversations')
}
/** How the error of an email that was returned to us starts. */
export const CAME_BACK = 'This email came back.'
export async function retryMessage(id: string) {
  const was = db.select().from(messages).where(eq(messages.id, id)).get()
  // Without its old ID an email that came back is really sent again. With it, the copy in Sent would count as this one.
  const { changes } = db.update(messages).set({ status: 'queued', providerId: null, rfcMessageId: sql`iif(${messages.error} like ${`${CAME_BACK}%`}, null, ${messages.rfcMessageId})` }).where(and(eq(messages.id, id), eq(messages.status, 'failed'))).run()
  if (!changes) throw new AppError('Only failed messages can be sent again')
  // Twilio may have it all the same, also when the CRM was closed since and forgot that it tried.
  if (was?.provider === 'twilio' && !was.providerId && !triedAt(id)) checkFirst(id, was.createdAt)
  return deliver(id)
}
/** Attachments are kept with the person, so undoing a send never loses a file. */
export function cancelScheduled(id: string) {
  db.transaction(tx => {
    if (!tx.select({ id: messages.id }).from(messages).where(and(eq(messages.id, id), eq(messages.status, 'scheduled'))).get()) throw new AppError('That message is no longer scheduled')
    tx.update(files).set({ messageId: null }).where(eq(files.messageId, id)).run()
    tx.delete(messages).where(eq(messages.id, id)).run()
  })
  forgetUnsent([id])
  changed('messages', 'conversations', 'files')
}
/** Changes a message that is still waiting. A time that has passed sends it now. */
export async function updateScheduled(id: string, patch: Partial<Pick<SendInput, 'body' | 'subject' | 'html' | 'cc' | 'bcc' | 'fileIds' | 'scheduledAt'>>): Promise<MessageView> {
  const { fileIds, scheduledAt, ...rest } = patch
  if (rest.body !== undefined && !rest.body.trim() && !fileIds?.length) throw new AppError('Message is empty')
  for (const f of fileIds ?? []) getFile(f)
  const row = db.update(messages).set({ ...rest, scheduledAt: scheduledAt ?? sql`${messages.scheduledAt}` }).where(and(eq(messages.id, id), eq(messages.status, 'scheduled'))).returning().get()
  if (!row) throw new AppError('That message is no longer scheduled')
  if (fileIds) {
    db.update(files).set({ messageId: null }).where(and(eq(files.messageId, id), notInArray(files.id, fileIds))).run()
    for (const f of fileIds) if (getFile(f).messageId !== id) attachFile(f, { messageId: id, contactId: row.contactId })
  }
  changed('messages')
  return row.scheduledAt! <= Date.now() ? deliver(id) : getMessage(id)
}
const TOO_LATE = 3 * 3_600_000, A_WHILE = 10 * 60_000
/** An agent planned it for later, and since then they wrote or got something else. */
const overtaken = sql<number>`messages.source = 'agent' and exists (select 1 from ai_runs r where r.id = messages.run_id and r.agent_id is not null) and exists (
  select 1 from messages o where o.contact_id = messages.contact_id and o.channel in ('sms', 'email') and o.status in ('sent', 'delivered', 'received') and o.created_at > messages.created_at and o.run_id is not messages.run_id)`
/** Called every few seconds by the ticker. */
export async function deliverDue() {
  wakeSnoozed()
  await letStrangersGo()
  const due = db.select({ id: messages.id, source: messages.source, runId: messages.runId, scheduledAt: messages.scheduledAt, channel: messages.channel, to: messages.toAddress, timezone: contacts.timezone, overtaken }).from(messages).innerJoin(contacts, eq(contacts.id, messages.contactId)).where(and(eq(messages.status, 'scheduled'), lte(messages.scheduledAt, Date.now()), not(MANY), not(heldMessages() ?? sql`0`))).all()
  /** Planned for the evening, and by now it is night where they are. One you planned for the night yourself goes out. */
  const nowNight = (m: (typeof due)[number]) => { const open = (at: number) => opensAt(zonesOf(m.timezone, m.to), at) <= at; return m.channel === 'sms' && open(m.scheduledAt!) && !open(Date.now()) && Date.now() - m.scheduledAt! > A_WHILE }
  const isLate = (m: (typeof due)[number]) => Date.now() - m.scheduledAt! >= TOO_LATE || nowNight(m), late = due.filter(isLate).length
  // Several planned for one morning: one alert says it for all of them.
  if (late > 3) notify(`${late} planned messages were not sent`, { body: 'This computer was asleep or the CRM was closed when they were due. Each one is marked in its conversation, where you can still send it.', link: '/conversations' })
  for (const m of due) await runAs({ actor: m.source, runId: m.runId ?? undefined, depth: 0 }, async () => {
    // A 9 am text must not go out at 11 pm because the Mac was asleep all day.
    const why = isLate(m) ? 'This computer was asleep or the CRM was closed when this was due. Send it now if it still makes sense.' : m.overtaken ? 'They wrote, or heard from you, after an agent planned this, so it was held back. Send it now if it still makes sense.' : null
    if (!why) return void await deliver(m.id)
    if (db.update(messages).set({ status: 'queued', createdAt: Date.now() }).where(and(eq(messages.id, m.id), eq(messages.status, 'scheduled'))).run().changes) failMessage(m.id, why, !(isLate(m) && late > 3))
  })
}
/** A crash mid-send leaves it unknown whether the message went out, so it is flagged rather than sent again. For a text to many, many.ts asks Twilio. */
export function recoverStuck() {
  for (const m of db.select({ id: messages.id }).from(messages).where(and(inArray(messages.status, ['sending', 'queued']), not(ON_ITS_WAY))).all()) failMessage(m.id, 'The CRM closed while this was sending. Check whether it arrived before sending again.')
}

export type ReceiveInput = {
  channel: 'sms' | 'email'
  from: string
  /** What the other side is called, when the email says so. */
  name?: string
  to?: string
  body: string
  subject?: string
  html?: string
  cc?: string
  provider: string
  providerId: string
  threadId?: string
  rfcMessageId?: string
  createdAt?: number
  direction?: 'in' | 'out'
  /** Old mail pulled in while syncing: stored quietly, without unread badges or automations. */
  history?: boolean
  /** Newsletters and other mail to many: shown like any other, but no automation may take it for an answer. */
  bulk?: boolean
  /** Written by the owner in practice mode, to see what would happen. */
  simulated?: boolean
  files?: FileRow[]
  /** Only store it when the sender is already a contact. */
  existingContactsOnly?: boolean
  /** The connected mailbox it came in to. */
  mailboxId?: string
  /** An out-of-office or other automatic answer. */
  automatic?: boolean
  /** Message-IDs of the emails this one says it answers, closest first. */
  answers?: string[]
  /** For senders without a normal address, such as short codes and hidden numbers. */
  contactId?: string
  /** Written in the chat on a website, not sent as a text or an email. `channel` is only how they can be answered. */
  website?: boolean
}
/** What comes in a second time after going back to a backup still stops follow-ups, but it starts nothing. Back then it did. */
const AGAIN = 99
/** Stores a message that arrived from a provider. Returns null when it was already stored or is being ignored. */
export function receiveMessage(input: ReceiveInput): MessageView | null {
  const { channel, provider, providerId } = input
  if (db.select({ id: messages.id }).from(messages).where(and(eq(messages.provider, provider), eq(messages.providerId, providerId))).get()) return null
  const inbound = input.direction !== 'out', again = doneBefore(input.createdAt ?? Date.now())
  const other = inbound ? input.from : input.to ?? ''
  const address = channel === 'sms' ? { phone: other } : { email: other }
  let contact = input.contactId ? getContact(input.contactId) : findByAddress(address)
  if (!contact) {
    if (input.existingContactsOnly) return null
    // Someone writing in for the first time is news. A person who only shows up because old or sent mail was synced is not.
    if (channel === 'sms' && staysOut(normalizePhone(other))) {
      db.insert(forgotten).values({ sid: providerId }).onConflictDoNothing().run()
      return null
    }
    contact = addStranger({ ...address, name: input.name, source: channel === 'sms' ? 'Text message' : 'Email' }, inbound && !input.history && !again)
  }
  const contactId = contact.id
  // All or nothing, so closing the CRM in the middle never leaves an answer that was stored but not counted.
  return runAs({ ...currentActor(), actor: inbound ? 'contact' : 'sync', ...(again && { depth: AGAIN }) }, () => db.transaction(() => {
    const conversation = ensureConversation(contactId)
    const row = db.insert(messages).values({
      conversationId: conversation.id, contactId, channel, direction: inbound ? 'in' : 'out', status: inbound ? 'received' : 'sent', body: undress(input.body || (input.html ? htmlToText(input.html) : '')),
      subject: input.subject, html: input.html && undress(input.html, true), fromAddress: input.from, toAddress: input.to, cc: input.cc, provider, providerId, threadId: input.threadId, rfcMessageId: input.rfcMessageId,
      source: inbound ? 'contact' : 'sync', mailboxId: input.mailboxId, simulated: input.simulated, createdAt: input.createdAt ?? Date.now(),
    }).returning().get()
    for (const f of input.files ?? []) updateFile(f.id, { messageId: row.id, contactId })
    bumpConversation(row, input.history, input.automatic)
    // What people write in the chat on a website is no answer to an email or a text.
    const answered = inbound && channel === 'email' && !input.website ? noteReply(row, !!input.automatic, input.answers, input.bulk, input.history) : undefined
    if (inbound && !input.website && !input.automatic && !(channel === 'sms' && STOP.test(input.body))) noteAnswer(row, answered)
    if (!inbound || input.history) return getMessage(row.id)
    db.update(conversations).set({ unread: sql`${conversations.unread} + 1` }).where(eq(conversations.id, conversation.id)).run()
    logActivity({ type: input.website ? 'website_message' : `${channel}_received`, title: input.website ? input.subject! : channel === 'sms' ? 'Text received' : `Email received: ${input.subject ?? ''}`, contactId, meta: { messageId: row.id, preview: input.website ? row.body.slice(0, 160) : preview(row) } })
    // In a chat these are words like any other. Carriers only listen for them in texts.
    const texted = channel === 'sms' && !input.website
    if (texted && saysNoTexts(input.body)) {
      // The single words are read from the texts themselves. Theirs are written down, so that automations wait for START here too.
      const own = STOP.test(input.body) ? null : row.body.replace(/\s+/g, ' ').trim(), phone = normalizePhone(other)
      if (own && phone) noteConsent(contactId, { at: row.createdAt, how: 'text', phone, info: false, marketing: false, note: `"${own.length > 80 ? `${own.slice(0, 79)}…` : own}"` })
      setDnd(contactId, { sms: true }, own ? 'Texts turned off' : 'Replied STOP. Texts turned off')
    }
    else if (texted && START.test(input.body) && contact.dnd.sms) setDnd(contactId, { sms: false }, 'Replied START. Texts turned back on')
    notify(`${contact.name} ${input.website ? 'wrote on your website' : channel === 'sms' ? 'texted you' : 'emailed you'}`, { body: preview(row), link: `/conversations/${conversation.id}`, group: 'messages', who: contact.name })
    if (!input.bulk) emit('message.received', { contactId, messageId: row.id, data: { channel, body: row.body, subject: row.subject } })
    return getMessage(row.id)
  }))
}
/** Practice mode: the owner answers as the contact, and everything reacts as if it had really come in. */
export async function practiceReply(input: { contactId: string; channel: 'sms' | 'email'; body: string }): Promise<MessageView> {
  const contact = getContact(input.contactId), sms = input.channel === 'sms'
  // What an automation only played can be answered the same way, whatever is connected.
  const played = () => db.select({ simulated: messages.simulated }).from(messages).where(and(eq(messages.contactId, contact.id), eq(messages.channel, input.channel), eq(messages.direction, 'out'))).orderBy(desc(messages.createdAt)).limit(1).get()?.simulated
  if (!played() && (sms ? smsProvider(contact) : emailProvider(contact)).name !== 'practice') throw new AppError('This only works in practice mode or with a sample person')
  // Nobody answers an email that is still waiting for Undo, so that one goes first.
  for (const m of db.select({ id: messages.id }).from(messages).where(and(eq(messages.contactId, contact.id), eq(messages.status, 'scheduled'), eq(messages.source, 'me'), lte(messages.scheduledAt, Date.now() + 10_000))).all()) await deliver(m.id)
  const subject = sms ? undefined : db.select({ subject: messages.subject }).from(messages).where(and(eq(messages.contactId, contact.id), eq(messages.channel, 'email'))).orderBy(desc(messages.createdAt)).get()?.subject ?? 'Hello'
  return receiveMessage({ ...input, subject, from: (sms ? contact.phone : contact.email) ?? '', provider: 'practice', providerId: crypto.randomUUID(), simulated: true, createdAt: Date.now() + 1 })!
}
/** Delivery updates from the provider. */
export function setDeliveryStatus(provider: string, providerId: string, status: 'sent' | 'delivered' | 'failed', error?: string) {
  const row = db.select().from(messages).where(and(eq(messages.provider, provider), eq(messages.providerId, providerId))).get()
  // Updates can arrive out of order, and a finished message never goes back to "sent".
  if (!row || row.status === status || row.status === 'delivered' || (row.status === 'failed' && status === 'sent')) return
  if (status === 'failed') return failMessage(row.id, error ?? 'The carrier did not deliver this text')
  db.update(messages).set({ status, error: null }).where(eq(messages.id, row.id)).run()
  changed('messages')
}

export type CallInput = { contactId: string; direction: 'in' | 'out' } & Partial<Omit<Call, 'id' | 'messageId' | 'contactId' | 'direction'>> & { /** Practice: nobody was called. */ simulated?: boolean }
const FINISHED: Call['status'][] = ['completed', 'missed', 'voicemail', 'failed', 'busy', 'no_answer', 'canceled']
/** Creates or updates a call (matched on providerSid) and its line in the conversation. */
export function saveCall(input: CallInput & { id?: string }): Call {
  const { id, contactId, direction, simulated, ...rest } = input
  const existing = id ? db.select().from(calls).where(eq(calls.id, id)).get() : rest.providerSid ? db.select().from(calls).where(eq(calls.providerSid, rest.providerSid)).get() : undefined
  const missed = rest.status === 'missed' || rest.status === 'voicemail'
  let row: Call
  if (existing) {
    const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
    row = Object.keys(patch).length ? db.update(calls).set(patch).where(eq(calls.id, existing.id)).returning().get() : existing
  } else {
    const conversation = ensureConversation(contactId)
    const message = db.insert(messages).values({
      conversationId: conversation.id, contactId, channel: 'call', direction, status: direction === 'in' ? 'received' : 'sent', body: direction === 'in' ? 'Incoming call' : 'Outgoing call',
      source: direction === 'in' ? 'contact' : currentActor().actor, provider: simulated ? 'practice' : 'twilio-call', simulated, providerId: rest.providerSid, createdAt: rest.startedAt ?? Date.now(),
    }).returning().get()
    row = db.insert(calls).values({ status: 'ringing', ...rest, contactId, direction, messageId: message.id }).returning().get()
    bumpConversation(message)
  }
  const wasFinished = existing ? FINISHED.includes(existing.status) : false
  if (FINISHED.includes(row.status) && row.status !== existing?.status) {
    const label = { completed: direction === 'in' ? 'Incoming call' : 'Outgoing call', missed: 'Missed call', voicemail: 'Voicemail', failed: 'Call failed', busy: 'Line was busy', no_answer: 'No answer', canceled: 'Call canceled', ringing: '', in_progress: '' }[row.status]
    const [message] = db.update(messages).set({ body: label }).where(eq(messages.id, row.messageId)).returning().all()
    bumpConversation(message)
    const meta = { callId: row.id, durationSec: row.durationSec, status: row.status, ...(row.outcome && { result: row.outcome }) }
    // It had ended already and only how it went was corrected, so nothing new happened.
    if (wasFinished) {
      db.update(activities).set({ title: label, meta }).where(and(eq(activities.contactId, contactId), eq(activities.type, 'call'), sql`json_extract(${activities.meta}, '$.callId') = ${row.id}`)).run()
      if (direction === 'out') { if (row.status === 'completed') noteAnswer(message, undefined, row); else if (existing!.status === 'completed') takeBackAnswer(row) }
      changed('activities', 'calls', 'messages', 'conversations')
      return row
    }
    logActivity({ type: 'call', title: label, contactId, meta })
    if (direction === 'in' && missed) {
      db.update(conversations).set({ unread: sql`${conversations.unread} + 1` }).where(eq(conversations.id, message.conversationId)).run()
      { const { name } = getContact(contactId); notify(`${label} from ${name}`, { link: `/conversations/${message.conversationId}`, group: 'calls', who: name }) }
    }
    noteAnswer(message, undefined, row)
    runAs({ ...currentActor(), ...(doneBefore(row.startedAt) && { depth: AGAIN }) }, () => emit('call.completed', { contactId, messageId: message.id, data: { callId: row.id, direction, status: row.status, durationSec: row.durationSec } }))
  }
  changed('calls', 'messages', 'conversations')
  return row
}
