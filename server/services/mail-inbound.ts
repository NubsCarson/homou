import { and, desc, eq, gt, inArray, like, lt, ne, or, sql } from 'drizzle-orm'
import type { ContactView, FileRow, Message } from '../../shared/types.ts'
import { contacts, db, emailSends, mailboxes, messages, withDeleted } from '../db/index.ts'
import { inMailbox, TRACK_HEADER } from '../providers/email-compose.ts'
import { accountIds, inAccount, MAIN, state } from '../providers/google-auth.ts'
import { decodeWords, domainOf, header, isAutomatic, isBulk, isFreeMail, isMachine, notAPerson, personName, warmupCodes, type Mail, type Part, type Person } from '../providers/mail-kind.ts'
import { notify } from './activity.ts'
import { findByAddress, findContact } from './contacts.ts'
import { noteEvent } from './email-log.ts'
import { deleteFile, saveFile } from './files.ts'
import { mailRules } from './mailboxes.ts'
import { alone, team } from './members.ts'
import { CAME_BACK, failMessage, htmlToText, receiveMessage, tellAlso, toWriter } from './messages.ts'
import { isWarmupCode, saidPerson, staysOut } from './strangers.ts'

const DAY = 86_400_000
const MAX_ATTACHMENT = 20 * 1024 * 1024
const MAX_INLINE_IMAGE = 500 * 1024

export const idsIn = (value: string | undefined) => value?.match(/<[^<>\s]+>/g) ?? []

/** Gmail ignores dots and anything after a plus, so those are the same inbox. */
export function inboxAddress(address: string) {
  const [name, domain] = address.toLowerCase().split('@')
  if (!domain) return address.toLowerCase()
  return /^(gmail|googlemail)\.com$/.test(domain) ? `${name.split('+')[0].replaceAll('.', '')}@gmail.com` : `${name}@${domain}`
}

/** Drops the copy of earlier emails that mail apps put under a reply. */
export function withoutQuote(text: string) {
  const at = text.search(/^(On .{5,200}?\s?wrote:|-{2,}\s?Original Message\s?-{2,}|_{20,}\r?\nFrom:|From: [^\n]+\nSent: [^\n]+)\s*$/ms)
  const kept = at > 0 ? text.slice(0, at).trim() : ''
  return kept || text.trim()
}

/** What the other side said, whether another try could work, in the order they are looked for. */
export const BOUNCE_REASONS: [pattern: RegExp, reason: string, hard: boolean][] = [
  [/\b5\.1\.[0136]\b|does ?n.t exist|does not exist|address not found|no such (user|recipient|mailbox)|user unknown|unknown (user|recipient)|invalid (recipient|mailbox)|couldn.t be found|recipient (address )?rejected: (access|user|undeliverable)/i, 'That email address does not exist.', true],
  [/\b5\.(1\.2|4\.4)\b|domain (name )?(not found|does ?n.t exist)|host (or domain name )?not found|no mx/i, 'Nothing takes email at that domain.', true],
  [/\b[45]\.2\.2\b|mailbox (is )?full|over ?quota|quota exceeded|out of storage/i, 'Their mailbox is full.', false],
  [/\b5\.7\.|blocked|spam|policy|refused|rejected/i, 'Their mail server refused it.', false],
  [/\b4\.\d+\.\d+/, 'Their mail server did not take it.', false],
]
export const DAEMON = /^(mailer-daemon|postmaster)@/
export const BOUNCE_SUBJECT = /^\s*(undeliver(ed|able)|delivery status notification \(failure\)|mail delivery (failed|failure|subsystem)|delivery (failed|failure|has failed)|returned mail|failure notice|message not delivered|unzustellbar|non remis|no se (pudo|puede) entregar|mancata consegna|onbestelbaar|não entregue)/i

export type NormalizedInbound = {
  /** Provider-scoped unique ID for deduplication. */
  id: string
  from: Person
  to: Person[]
  cc?: Person[]
  subject: string
  text: string
  html?: string
  messageId?: string
  inReplyTo?: string
  references?: string[]
  threadId?: string
  headers?: { name: string; value: string }[]
  attachments?: { filename?: string; contentType: string; contentId?: string; size: number; data: Uint8Array }[]
  reportText?: string
  copiedHeaders?: string
  date?: number
  sent?: boolean
  quiet?: boolean
}

export type IngestResult =
  | { status: 'stored'; messageId: string; conversationId: string }
  | { status: 'duplicate' | 'bounced' | 'unsubscribed' | 'ignored' }

function allOwnAddresses(): string[] {
  const fromBoxes = db.select({ email: mailboxes.email }).from(mailboxes).all().map(m => m.email)
  const fromGoogle = accountIds().flatMap(id => inAccount(id, state).ownAddresses)
  return [...new Set([...fromBoxes, ...fromGoogle].map(a => a.toLowerCase()))]
}

function findPerson(address: string): ContactView | null {
  const known = findByAddress({ email: address })
  if (known || !/@(gmail|googlemail)\.com$/.test(address)) return known
  const at = sql`instr(${contacts.email}, '@')`
  return findContact(db.select({ id: contacts.id }).from(contacts).where(and(or(like(contacts.email, '%@gmail.com'), like(contacts.email, '%@googlemail.com')), sql`replace(substr(${contacts.email}, 1, ${at} - 1), '.', '') = ${inboxAddress(address).split('@')[0]}`)).get()?.id)
}

const isTeammate = (address: string) => !alone() && team().some(p => p.status !== 'left' && p.email && inboxAddress(p.email) === inboxAddress(address)) && !findPerson(address)
const isMine = (address: string) => allOwnAddresses().some(own => inboxAddress(own) === inboxAddress(address)) || isTeammate(address)
const isOurDomain = (domain: string) => allOwnAddresses().some(own => domainOf(own) === domain && !isFreeMail(own))

const FROM_US = and(eq(messages.channel, 'email'), eq(messages.direction, 'out'), ne(messages.provider, 'practice'))

function buildMailShim(mail: NormalizedInbound): Mail {
  const headers = [...(mail.headers ?? [])]
  const has = (name: string) => headers.some(h => h.name.toLowerCase() === name.toLowerCase())
  if (!has('Subject')) headers.push({ name: 'Subject', value: mail.subject })
  if (!has('From')) headers.push({ name: 'From', value: mail.from.name ? `${mail.from.name} <${mail.from.address}>` : mail.from.address })
  if (mail.inReplyTo && !has('In-Reply-To')) headers.push({ name: 'In-Reply-To', value: mail.inReplyTo })
  if (mail.references?.length && !has('References')) headers.push({ name: 'References', value: mail.references.join(' ') })
  if (mail.messageId && !has('Message-ID')) headers.push({ name: 'Message-ID', value: mail.messageId })
  const payload: Part = {
    mimeType: 'text/plain',
    headers,
    parts: (mail.attachments ?? []).map(a => ({ mimeType: a.contentType, filename: a.filename, headers: a.contentId ? [{ name: 'Content-ID', value: `<${a.contentId}>` }] : [] })),
  }
  return { id: mail.id, threadId: mail.threadId ?? '', labelIds: mail.sent ? ['SENT'] : ['INBOX'], internalDate: String(mail.date ?? Date.now()), payload }
}

function handleUnsubscribe(mailboxId: string, provider: string, mail: NormalizedInbound): boolean {
  const token = /^\s*unsubscribe[\s:]+([\w-]{10,64})\s*$/i.exec(mail.subject)?.[1]
  const send = token && db.select().from(emailSends).where(eq(emailSends.token, token)).get()
  if (send) noteEvent(send.messageId, { type: 'unsubscribe', at: mail.date ?? Date.now(), ref: `unsubscribe:${provider}:${mailboxId}/${mail.id}` })
  return !!send
}

function handleBounce(mailboxId: string, provider: string, mail: NormalizedInbound, shim: Mail): boolean {
  const { payload } = shim, at = mail.date ?? Date.now()
  const failedHeader = header(payload, 'X-Failed-Recipients') ?? ''
  const told = failedHeader.split(',').map(s => (/<([^<>]+)>/.exec(s)?.[1] ?? s).trim().toLowerCase()).filter(a => a.includes('@'))
  const report = /report-type="?delivery-status/i.test(header(payload, 'Content-Type') ?? '')
  if (!report && !(DAEMON.test(mail.from.address) && (told.length || BOUNCE_SUBJECT.test(mail.subject)))) return false

  const text = [mail.subject, mail.reportText ?? '', mail.text, mail.html ? htmlToText(mail.html) : ''].filter(Boolean).join('\n')
  if (!/^Action:\s*failed/im.test(text) && (/^Action:\s*(delayed|delivered|relayed)/im.test(text) || /\(Delay\)|not yet been delivered/i.test(text))) return true

  const failed = [...new Set([...told, ...[...text.matchAll(/^(?:Final|Original)-Recipient:\s*[\w-]+;\s*<?([^\s<>;@]+@[^\s<>;@]+)>?\s*$/gim)].map(m => m[1].toLowerCase())])]
  const copied = mail.copiedHeaders ?? ''
  const refs = [...new Set([
    ...idsIn(mail.inReplyTo),
    ...(mail.references ?? []).flatMap(r => idsIn(r)),
    ...['In-Reply-To', 'References', 'Message-ID', TRACK_HEADER].flatMap(n => idsIn(header(payload, n))),
    ...[...copied.matchAll(/^(?:Message-ID|X-CRM-ID):\s*(<[^<>\s]+>)/gim)].map(m => m[1]),
  ])].slice(0, 100)

  const last = (where: ReturnType<typeof and>) => db.select().from(messages).where(and(FROM_US, inArray(messages.status, ['sent', 'delivered']), lt(messages.createdAt, at + 60_000), gt(messages.createdAt, at - 7 * DAY), inMailbox(mailboxId), where)).orderBy(desc(messages.createdAt)).limit(1).get()
  const original = withDeleted(() =>
    (refs.length ? db.select().from(messages).where(and(FROM_US, inArray(messages.rfcMessageId, refs))).orderBy(desc(messages.createdAt)).limit(1).get() : undefined)
    ?? (failed.length ? last(inArray(messages.toAddress, failed)) : undefined)
    ?? (mail.threadId ? last(eq(messages.threadId, mail.threadId)) : undefined))

  if (!original || mail.quiet) return true
  const [, reason, hard] = BOUNCE_REASONS.find(([pattern]) => pattern.test(text)) ?? [null, 'It could not be delivered.', true]
  const other = failed.length && !failed.some(a => inboxAddress(a) === inboxAddress(original.toAddress ?? '')) ? failed.join(', ') : null
  if (!other) {
    noteEvent(original.id, { type: 'bounce', at, detail: reason, hard, ref: `bounce:${provider}:${mailboxId}/${mail.id}` })
    if (original.error?.startsWith(CAME_BACK)) return true
    failMessage(original.id, `${CAME_BACK} ${reason}`, false)
  }
  const to = findContact(original.contactId)
  if (original.source !== 'campaign' && to) notify(`Your email to ${other ?? to.name} came back`, { body: reason, link: `/conversations/${original.conversationId}`, ...toWriter(original) })
  return true
}

/**
 * Ingests an inbound email from a non-Google provider (Resend inbound, Cloudflare Email Routing webhook, or IMAP)
 * through Homou's standard threading, bounce, unsubscribe, OOO, STOP, and contact pipeline.
 */
export function ingestInboundEmail(mailboxId: string, provider: 'resend' | 'webhook' | 'imap', mail: NormalizedInbound): IngestResult {
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()
  if (!box) return { status: 'ignored' }

  const providerId = `${mailboxId}/${mail.id}`
  if (withDeleted(() => db.select({ id: messages.id }).from(messages).where(and(eq(messages.provider, provider), eq(messages.providerId, providerId))).get())) {
    return { status: 'duplicate' }
  }

  const shim = buildMailShim(mail)
  const { payload } = shim
  const at = mail.date ?? Date.now()
  const sent = !!mail.sent
  const from = { name: mail.from.name, address: mail.from.address.toLowerCase() }
  if (!from.address.includes('@')) return { status: 'ignored' }

  if (!sent && handleUnsubscribe(mailboxId, provider, mail)) return { status: 'unsubscribed' }
  if (!sent && handleBounce(mailboxId, provider, mail, shim)) return { status: 'bounced' }

  const rfcMessageId = mail.messageId || header(payload, 'Message-ID') || undefined
  const refs = [...new Set([
    ...idsIn(mail.inReplyTo),
    ...(mail.references ?? []).flatMap(r => idsIn(r)),
    ...idsIn(header(payload, 'In-Reply-To')),
    ...idsIn(header(payload, 'References')).toReversed(),
  ])].slice(0, 100)
  const ids = [rfcMessageId, header(payload, TRACK_HEADER)].filter((v): v is string => !!v)

  const related = withDeleted(() => db.select().from(messages).where(and(
    eq(messages.channel, 'email'),
    ne(messages.provider, 'practice'),
    or(mail.threadId ? eq(messages.threadId, mail.threadId) : undefined, ids.length || refs.length ? inArray(messages.rfcMessageId, [...ids, ...refs]) : undefined),
  )).orderBy(desc(messages.createdAt)).all())

  const inThread = mail.threadId ? related.filter(m => m.threadId === mail.threadId && (m.mailboxId ?? MAIN) === mailboxId) : []
  const original = refs.map(r => related.find(m => m.direction === 'out' && m.rfcMessageId === r)).find(Boolean) ?? inThread.find(m => m.direction === 'out')

  if (!sent && isMine(from.address) && !(original && inboxAddress(original.toAddress ?? '') === inboxAddress(from.address))) {
    return { status: 'ignored' }
  }

  const to = mail.to.map(p => ({ name: p.name, address: p.address.toLowerCase() }))
  const cc = (mail.cc ?? []).map(p => ({ name: p.name, address: p.address.toLowerCase() }))
  const others = sent ? [...to, ...cc].filter(p => !isMine(p.address)) : [from]
  if (!others.length) return { status: 'ignored' }

  const syncMail = box.config?.syncMail ?? true
  if (!syncMail && (sent || !original)) return { status: 'ignored' }

  // Cross-mailbox dedup when the same email reaches two connected mailboxes.
  const twin = rfcMessageId ? related.find(m => m.rfcMessageId === rfcMessageId && m.direction === (sent ? 'out' : 'in') && (m.mailboxId ?? MAIN) !== mailboxId) : undefined
  if (twin) {
    if (original && (original.mailboxId ?? MAIN) === mailboxId && twin.mailboxId !== original.mailboxId) {
      db.update(messages).set({ mailboxId: original.mailboxId }).where(eq(messages.id, twin.id)).run()
    }
    if (!sent && !mail.quiet && !isAutomatic(shim, original?.subject)) tellAlso(twin, mailboxId)
    return { status: 'duplicate' }
  }

  const automatic = !sent && isAutomatic(shim, original?.subject)
  const bulk = automatic || isBulk(payload, isOurDomain) || isMachine(from.address)
  const { everyone, skipWords } = mailRules(mailboxId)
  const known = others.map(p => ({ ...p, contact: findPerson(p.address) })).find(p => p.contact)
  const contact = known?.contact ?? findContact(original?.contactId) ?? (everyone || bulk ? null : findContact(inThread[0]?.contactId))
  const gone = contact || mail.quiet ? null : withDeleted(() => others.map(p => findPerson(p.address)).find(Boolean) ?? findContact(original?.contactId))
  if (!contact && !gone && !everyone) return { status: 'ignored' }

  const rawText = mail.text || (mail.html ? htmlToText(mail.html) : '')
  const person = known ?? others.find(p => !isMachine(p.address)) ?? others[0]

  if (!original || (gone && staysOut(person.address))) {
    if (!saidPerson(person.address)) {
      if (!contact && staysOut(person.address)) return { status: 'ignored' }
      const said = `${mail.subject}\n${rawText}\n${mail.html ?? ''}`.toLowerCase()
      const word = skipWords.find(w => w.trim() && said.includes(w.trim().toLowerCase()))
      if (word && (isWarmupCode(word) || word)) return { status: 'ignored' }
      if (!contact) {
        const codes = warmupCodes(mail.subject, withoutQuote(rawText), person)
        if (codes.sure.length) return { status: 'ignored' }
        if (notAPerson(shim, person, isOurDomain)) return { status: 'ignored' }
      }
    }
  }

  let html = mail.html
  const fileInputs: Parameters<typeof saveFile>[0][] = []
  const leftNotes: string[] = []
  for (const att of mail.attachments ?? []) {
    const inside = !!att.contentId && att.contentType.startsWith('image/') && !!html?.includes(`cid:${att.contentId}`)
    if (inside && att.size <= MAX_INLINE_IMAGE) {
      html = html!.replaceAll(`cid:${att.contentId}`, `data:${att.contentType};base64,${Buffer.from(att.data).toString('base64')}`)
    } else if (att.size > MAX_ATTACHMENT) {
      leftNotes.push(`[${att.filename || 'Attachment'} (${Math.round(att.size / 1048576)} MB) is too big to copy here.]`)
    } else if (att.filename || inside) {
      fileInputs.push({ name: att.filename ? decodeWords(att.filename) : `Picture.${att.contentType.split('/')[1] ?? 'bin'}`, mime: att.contentType, data: Buffer.from(att.data) })
    }
  }

  const bodyClean = withoutQuote(rawText)
  const finalBody = [bodyClean, ...leftNotes].filter(Boolean).join('\n\n')
  const finalHtml = html ?? (bodyClean !== rawText.trim() ? `<pre style="white-space:pre-wrap;font:inherit">${rawText.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>` : undefined)
  const threadId = original?.threadId ?? mail.threadId ?? refs.at(-1) ?? rfcMessageId ?? providerId

  const savedFiles: FileRow[] = []
  let saved: ReturnType<typeof receiveMessage> = null
  try {
    for (const f of fileInputs) savedFiles.push(saveFile(f))
    saved = receiveMessage({
      channel: 'email',
      provider,
      providerId,
      threadId,
      rfcMessageId,
      createdAt: at,
      direction: sent ? 'out' : 'in',
      contactId: contact?.id ?? gone?.id,
      mailboxId: mailboxId === MAIN ? undefined : mailboxId,
      from: from.address,
      name: personName(person.name, person.address),
      to: sent ? person.address : (to[0]?.address ?? box.email),
      subject: mail.subject || '(no subject)',
      cc: [...to, ...cc].map(p => p.address).filter(a => a !== (sent ? person.address : (to[0]?.address ?? box.email))).join(', ') || undefined,
      history: mail.quiet || automatic,
      automatic,
      bulk,
      answers: refs,
      files: savedFiles,
      body: finalBody,
      html: finalHtml,
    })
  } finally {
    if (!saved) for (const f of savedFiles) deleteFile(f.id)
  }

  if (!saved) return { status: 'duplicate' }
  return { status: 'stored', messageId: saved.id, conversationId: saved.conversationId }
}
