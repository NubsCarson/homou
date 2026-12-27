import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { Message } from '../../shared/types.ts'
import { db, mailboxes, messages } from '../db/index.ts'
import { getAccount } from '../lib/settings.ts'
import type { Outgoing } from '../services/email-dress.ts'
import { filePath } from '../services/files.ts'
import { memberOf } from '../services/members.ts'
import { inAccount, MAIN, state } from './google-auth.ts'

/** Our own copy of the Message-ID, because providers like Google may replace the real one. */
export const TRACK_HEADER = 'X-CRM-ID'

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const asHtml = (s: string) => escapeHtml(s).replace(/\r?\n/g, '<br>')
export const asText = (s: string) => s.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim()
export const plainSubject = (s: string | null) => (s ?? '').replace(/^(\s*(re|fwd?|aw)\s*:)+/i, '').trim().toLowerCase()

/** Emails of a given mailbox. Messages leave mailboxId null for the main one. */
export const inMailbox = (mailboxId: string) => sql`coalesce(${messages.mailboxId}, ${MAIN}) = ${mailboxId}`

/**
 * The email thread this belongs to across any real email provider: the one asked for, or the latest in this mailbox
 * with the same subject. Oldest message first.
 */
export function threadOf(m: Message, mailboxId: string) {
  const mail = and(eq(messages.contactId, m.contactId), eq(messages.channel, 'email'), ne(messages.provider, 'practice'), ne(messages.id, m.id), ne(messages.status, 'failed'))
  const subject = plainSubject(m.subject)
  const wanted = m.threadId === '' ? null : m.threadId
  const threadId = wanted ?? (subject === '(no subject)' ? null : db.select().from(messages).where(and(mail, inMailbox(mailboxId))).orderBy(desc(messages.createdAt)).limit(200).all().find(o => o.threadId && plainSubject(o.subject) === subject)?.threadId)
  if (!threadId) return null
  const earlier = db.select().from(messages).where(and(mail, eq(messages.threadId, threadId))).orderBy(asc(messages.createdAt)).all()
  // In Gmail, sending from another mailbox starts a thread of its own there. The references still keep it together for the recipient.
  const here = earlier.some(e => (e.mailboxId ?? MAIN) === mailboxId)
  return earlier.length ? { threadId: here ? threadId : undefined, allThreadId: threadId, references: earlier.map(e => e.rfcMessageId).filter(r => r != null) } : null
}

/**
 * The name and signature people see. `memberId`: whose words it is, or else whoever the mailbox belongs to. What is set on a mailbox comes first, but only for its own person
 * and on the team's: nobody signs with a colleague's name. Null for the mailbox: only what the person has.
 */
export function senderOf(mailboxId: string | null, memberId?: string | null) {
  const box = mailboxId ? db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get() : undefined, account = getAccount(), person = memberOf(memberId ?? box?.memberId)
  // Nothing goes out in the name of somebody who left, also not one of theirs that is sent again.
  if (person?.status === 'left' || person?.status === 'leaving') return { name: account.businessName || account.ownerName, replyTo: box?.replyTo ?? undefined, signature: '' }
  const own = !box?.memberId || box.memberId === person?.id ? box : undefined
  const signature = inAccount(MAIN, state).signatureFromCrm ? (person ? person.signature ?? '' : account.emailSignature) : ''
  return { name: own?.name.trim() || (person ? person.name || account.businessName : account.ownerName), replyTo: box?.replyTo ?? undefined, signature: (own?.signature ?? signature).trim() }
}

export type InlinePicture = { cid: string; contentType: string; content: Buffer }
export type PreparedEmail = {
  from: { name: string; address: string }
  replyTo?: string
  to: string
  cc?: string
  bcc?: string
  subject: string
  text: string
  html?: string
  messageId: string
  inReplyTo?: string
  references: string[]
  headers: Record<string, string>
  files: { filename: string; contentType: string; path: string }[]
  pictures: InlinePicture[]
}

/** Builds a provider-neutral outgoing email with sender identity, signature, inline images, and threading headers. */
export function prepareOutgoing(m: Outgoing, mailboxId: string, fromAddress: string, messageId: string, references: string[]): PreparedEmail {
  // News for a teammate comes from the CRM and not from a person.
  const { name, signature, replyTo } = m.headers?.['Auto-Submitted'] ? { name: getAccount().businessName || 'Homou', signature: '', replyTo: undefined } : senderOf(mailboxId, m.memberId)
  // Mail apps show no picture that stands in the text itself. So a logo under the signature goes along as a file, and the text names it.
  const pictures: InlinePicture[] = []
  const htmlSignature = !/<[a-z][^>]*>/i.test(signature) ? asHtml(signature) : signature.replace(/ src="data:(image\/[\w.+-]+);base64,([^"]+)"/g, (_, contentType: string, data: string) => ` src="cid:${pictures[pictures.push({ cid: `picture-${pictures.length}.${messageId.slice(1, -1)}`, contentType, content: Buffer.from(data, 'base64') }) - 1].cid}"`)
  const refs = references.slice(-20)
  return {
    from: { name, address: fromAddress },
    replyTo,
    to: m.toAddress!,
    cc: m.cc ?? undefined,
    bcc: m.bcc ?? undefined,
    subject: m.subject ?? '',
    text: [m.body, signature && asText(signature), m.footer?.text].filter(Boolean).join('\n\n'),
    html: m.textOnly ? undefined : `${m.html ?? `<div>${asHtml(m.body)}</div>`}${signature && `<br><div>${htmlSignature}</div>`}${m.footer?.html ?? ''}`,
    messageId,
    inReplyTo: refs.at(-1),
    references: refs,
    headers: { ...m.headers, [TRACK_HEADER]: messageId },
    files: m.files.map(f => ({ filename: f.name, contentType: f.mime, path: filePath(f) })),
    pictures,
  }
}

/** Compiles a prepared outgoing email into raw RFC 5322 bytes using MailComposer (safe on Node and Cloudflare). */
export async function composeMime(p: PreparedEmail): Promise<Buffer> {
  const mail = new MailComposer({
    from: p.from,
    replyTo: p.replyTo,
    to: p.to,
    cc: p.cc,
    bcc: p.bcc,
    subject: p.subject,
    text: p.text,
    html: p.html,
    messageId: p.messageId,
    inReplyTo: p.inReplyTo,
    references: p.references,
    headers: p.headers,
    attachments: [...p.files, ...p.pictures],
  }).compile()
  mail.keepBcc = true
  return mail.build()
}

export function formatFromHeader(from: { name: string; address: string }): string {
  const clean = from.name.replace(/[\r\n"]/g, '').trim()
  return clean ? `"${clean}" <${from.address}>` : from.address
}
