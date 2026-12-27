import fs from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { parseAddresses, parseMime, type MimeHeader } from '../../shared/mime.ts'
import { db, mailboxes, messages, withDeleted } from '../db/index.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { otherKey } from '../lib/keys.ts'
import { getSetting, removeSetting, setSecret } from '../lib/settings.ts'
import { notify } from '../services/activity.ts'
import { findContact } from '../services/contacts.ts'
import type { Outgoing } from '../services/email-dress.ts'
import { noteEvent } from '../services/email-log.ts'
import { ingestInboundEmail, type IngestResult } from '../services/mail-inbound.ts'
import { CAME_BACK, failMessage, setDeliveryStatus, toWriter } from '../services/messages.ts'
import { formatFromHeader, prepareOutgoing, threadOf } from './email-compose.ts'
import type { SendResult } from './index.ts'
import { domainOf } from './mail-kind.ts'

export type MailboxSecret = {
  apiKey?: string
  webhookSecret?: string
  smtpPass?: string
  imapPass?: string
}

export const mailboxSecretKey = (id: string) => `mailbox_secret_${id}`
export const getMailboxSecret = (id: string): MailboxSecret | null => getSetting<MailboxSecret>(mailboxSecretKey(id))
export const setMailboxSecret = (id: string, secret: MailboxSecret) => setSecret(mailboxSecretKey(id), secret)
export const removeMailboxSecret = (id: string) => removeSetting(mailboxSecretKey(id))

/** Configurable API base for tests; defaults to live Resend API. */
export const resendUrls = { api: 'https://api.resend.com' }

type ResendDomain = { id: string; name: string; status: string }
type ResendErrorBody = { statusCode?: number; name?: string; message?: string }

const TIMEOUT_MS = 30_000
const SVIX_TOLERANCE_SEC = 300

function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength || a.byteLength === 0) return false
  return timingSafeEqual(a, b)
}

function splitRecipients(value: string | undefined): string[] | undefined {
  if (!value?.trim()) return undefined
  const list = value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(s => s.trim()).filter(Boolean)
  return list.length ? list : undefined
}

/** Validates a Resend API key against Resend's API and checks whether the sending domain is verified. */
export async function verifyResend(email: string, apiKey: string): Promise<{ domainVerified: boolean | null; domainFound: boolean | null }> {
  const key = apiKey.trim()
  if (!key) throw new AppError('Paste your Resend API key')
  const other = otherKey(key, 'a Resend API key')
  if (other) throw new AppError(`${other} Copy a Resend API key instead (starts with re_).`)
  if (!/^re_[\w-]+$/.test(key)) throw new AppError('That does not look like a Resend API key. Resend keys start with re_.')

  let res: Response
  try {
    res = await fetch(`${resendUrls.api}/domains`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new AppError('Could not reach Resend. Check your internet connection and try again.', { status: 502, code: 'resend' })
  }

  if (res.ok) {
    const json = await res.json().catch(() => ({})) as { data?: ResendDomain[] }
    const domains = json.data ?? []
    const domain = domainOf(email)
    const match = domains.find(d => d.name.toLowerCase() === domain || domain.endsWith(`.${d.name.toLowerCase()}`))
    return { domainFound: !!match, domainVerified: match ? match.status === 'verified' : false }
  }

  const errBody = await res.json().catch(() => ({})) as ResendErrorBody
  // Resend supports sending-only keys, which return 401 restricted_api_key on GET /domains.
  if ((res.status === 401 || res.status === 403) && /restricted/i.test(`${errBody.name ?? ''} ${errBody.message ?? ''}`)) {
    return { domainFound: null, domainVerified: null }
  }
  if (res.status === 401 || res.status === 403) {
    throw new AppError('Resend did not accept that API key. Check that you copied all of it.')
  }
  if (res.status === 429) {
    throw new AppError('Resend says too many requests were sent just now. Try again in a moment.', { status: 429, code: 'resend' })
  }
  throw new AppError(`Resend answered with an error (${res.status}). ${errBody.message ?? ''}`.trim(), { status: 502, code: 'resend' })
}

/** Sends one email through Resend's REST API, preserving custom headers, threading, and idempotency. */
export async function sendResend(mailboxId: string, m: Outgoing): Promise<SendResult> {
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()
  const secret = getMailboxSecret(mailboxId)
  if (!box || !secret?.apiKey) {
    throw new Error('This Resend mailbox is not connected any more. Update its API key under Mailboxes.')
  }
  if (m.fromAddress && m.fromAddress.toLowerCase() !== box.email.toLowerCase()) {
    db.update(messages).set({ fromAddress: box.email }).where(eq(messages.id, m.id)).run()
    throw new Error(`This was written to go out from ${m.fromAddress}, which is not the address here any more. Retry to send it from ${box.email}.`)
  }

  const messageId = m.rfcMessageId ?? `<${crypto.randomUUID()}@${domainOf(box.email)}>`
  const thread = threadOf(m, mailboxId)
  const prepared = prepareOutgoing(m, mailboxId, box.email, messageId, thread?.references ?? [])

  const headers: Record<string, string> = {
    ...prepared.headers,
    'Message-ID': messageId,
    ...(prepared.inReplyTo ? { 'In-Reply-To': prepared.inReplyTo } : {}),
    ...(prepared.references.length ? { References: prepared.references.join(' ') } : {}),
  }

  const attachments: { filename: string; content: string; content_type?: string; content_id?: string }[] = [
    ...prepared.files.map(f => ({
      filename: f.filename,
      content: fs.readFileSync(f.path).toString('base64'),
      content_type: f.contentType,
    })),
    ...prepared.pictures.map(p => ({
      filename: `${p.cid}.${p.contentType.split('/')[1] ?? 'png'}`,
      content: p.content.toString('base64'),
      content_type: p.contentType,
      content_id: p.cid,
    })),
  ]

  const payload = {
    from: formatFromHeader(prepared.from),
    to: [prepared.to],
    ...(splitRecipients(prepared.cc) ? { cc: splitRecipients(prepared.cc) } : {}),
    ...(splitRecipients(prepared.bcc) ? { bcc: splitRecipients(prepared.bcc) } : {}),
    ...(prepared.replyTo ? { reply_to: prepared.replyTo } : {}),
    subject: prepared.subject,
    text: prepared.text,
    ...(prepared.html ? { html: prepared.html } : {}),
    headers,
    ...(attachments.length ? { attachments } : {}),
  }

  if (m.id) db.update(messages).set({ rfcMessageId: messageId }).where(eq(messages.id, m.id)).run()

  let res: Response
  try {
    res = await fetch(`${resendUrls.api}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': m.id,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new Error('Could not reach Resend. Try again in a moment.')
  }

  if (!res.ok) {
    // Definite rejection before acceptance: clear rfcMessageId if this was the first try.
    if (!m.rfcMessageId && m.id && res.status >= 400 && res.status < 500) {
      db.update(messages).set({ rfcMessageId: null }).where(eq(messages.id, m.id)).run()
    }
    const errBody = await res.json().catch(() => ({})) as ResendErrorBody
    const msg = errBody.message ?? ''
    if (res.status === 401 || res.status === 403) throw new Error('Resend did not accept the saved API key. Update it under Mailboxes.')
    if (res.status === 429) throw new Error('Resend says too many emails were sent for now. Try again later.')
    if (res.status === 422 && /domain.*not verified|verify.*domain/i.test(msg)) throw new Error('Resend says this domain is not verified yet. Verify it in Resend and try again.')
    if (res.status === 422 && /recipient|email.*invalid|to.*invalid|address/i.test(msg)) throw new Error('Resend did not accept one of the email addresses. Check them and try again.')
    throw new Error(`Resend refused this email: ${msg || `status ${res.status}`}`)
  }

  const data = await res.json().catch(() => ({})) as { id?: string }
  const providerId = data.id || crypto.randomUUID()
  return {
    providerId,
    threadId: thread?.allThreadId ?? messageId,
    rfcMessageId: messageId,
  }
}

// ---- Webhook verification & inbound email handling ----

async function verifySvixSignature(rawBody: string, headers: Headers, secret: string): Promise<boolean> {
  const id = headers.get('svix-id')
  const ts = headers.get('svix-timestamp')
  const sigHeader = headers.get('svix-signature')
  if (!id || !ts || !sigHeader) return false

  const epochSec = Number(ts)
  if (!Number.isFinite(epochSec) || Math.abs(Math.floor(Date.now() / 1000) - epochSec) > SVIX_TOLERANCE_SEC) {
    return false
  }

  const rawKey = secret.startsWith('whsec_') ? Buffer.from(secret.slice(6), 'base64') : Buffer.from(secret, 'utf8')
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${rawBody}`))
  const expected = Buffer.from(Buffer.from(signed).toString('base64'), 'utf8')

  for (const part of sigHeader.split(/\s+/)) {
    const [ver, sig] = part.split(',')
    if (ver !== 'v1' || !sig) continue
    if (safeEqual(Buffer.from(sig, 'utf8'), expected)) return true
  }
  return false
}

/**
 * Verifies inbound webhook authentication using constant-time comparison:
 * supports X-Homou-Webhook-Secret, Authorization: Bearer <secret>, or Svix/Resend HMAC-SHA256 signatures.
 */
export async function verifyInboundAuth(rawBody: string, headers: Headers, secret: string): Promise<boolean> {
  if (!secret) return false
  const expected = Buffer.from(secret, 'utf8')
  const direct = headers.get('x-homou-webhook-secret')
  if (direct && safeEqual(Buffer.from(direct, 'utf8'), expected)) return true

  const auth = headers.get('authorization') ?? ''
  const bearer = /^Bearer\s+(\S+)$/i.exec(auth.trim())?.[1]
  if (bearer && safeEqual(Buffer.from(bearer, 'utf8'), expected)) return true

  if (headers.get('svix-signature')) {
    return verifySvixSignature(rawBody, headers, secret)
  }
  return false
}

function normalizeHeaders(input: unknown): MimeHeader[] {
  if (Array.isArray(input)) {
    return input
      .filter((h): h is { name: string; value: string } => !!h && typeof h === 'object' && typeof (h as { name?: unknown }).name === 'string')
      .map(h => ({ name: h.name, value: String((h as { value?: unknown }).value ?? '') }))
  }
  if (input && typeof input === 'object') {
    return Object.entries(input as Record<string, unknown>).map(([name, value]) => ({ name, value: String(value ?? '') }))
  }
  return []
}

function normalizeAddressList(input: unknown): { name: string; address: string }[] {
  if (typeof input === 'string') return parseAddresses(input)
  if (Array.isArray(input)) {
    return input.flatMap(item => {
      if (typeof item === 'string') return parseAddresses(item)
      if (item && typeof item === 'object' && typeof (item as { address?: unknown }).address === 'string') {
        return [{ name: String((item as { name?: unknown }).name ?? ''), address: String((item as { address: string }).address).toLowerCase() }]
      }
      if (item && typeof item === 'object' && typeof (item as { email?: unknown }).email === 'string') {
        return [{ name: String((item as { name?: unknown }).name ?? ''), address: String((item as { email: string }).email).toLowerCase() }]
      }
      return []
    })
  }
  if (input && typeof input === 'object') {
    const o = input as { name?: unknown; address?: unknown; email?: unknown }
    const addr = typeof o.address === 'string' ? o.address : typeof o.email === 'string' ? o.email : ''
    if (addr) return [{ name: String(o.name ?? ''), address: addr.toLowerCase() }]
  }
  return []
}

function handleResendDeliveryEvent(mailboxId: string, event: { type: string; created_at?: string; data?: Record<string, unknown> }): { ok: true; event: string } {
  const data = event.data ?? {}
  const emailId = String(data.email_id ?? data.id ?? '')
  const at = event.created_at ? (Date.parse(event.created_at) || Date.now()) : Date.now()
  if (!emailId) return { ok: true, event: event.type }

  if (event.type === 'email.delivered') {
    setDeliveryStatus('resend', emailId, 'delivered')
    return { ok: true, event: event.type }
  }

  const original = withDeleted(() => db.select().from(messages).where(and(eq(messages.provider, 'resend'), eq(messages.providerId, emailId))).get())
  if (!original) return { ok: true, event: event.type }

  if (event.type === 'email.bounced') {
    const bounce = (data.bounce ?? {}) as { message?: string; type?: string; subType?: string }
    const detail = bounce.message || 'It could not be delivered.'
    const hard = !/soft|transient|temporary|full|quota/i.test(`${bounce.type ?? ''} ${bounce.subType ?? ''} ${detail}`)
    noteEvent(original.id, { type: 'bounce', at, detail, hard, ref: `bounce:resend:${mailboxId}/${emailId}` })
    if (!original.error?.startsWith(CAME_BACK)) failMessage(original.id, `${CAME_BACK} ${detail}`, false)
    const to = findContact(original.contactId)
    if (original.source !== 'campaign' && to) notify(`Your email to ${to.name} came back`, { body: detail, link: `/conversations/${original.conversationId}`, ...toWriter(original) })
    return { ok: true, event: event.type }
  }

  if (event.type === 'email.complained') {
    noteEvent(original.id, { type: 'unsubscribe', at, detail: 'Marked as spam', ref: `complaint:resend:${mailboxId}/${emailId}` })
    return { ok: true, event: event.type }
  }

  return { ok: true, event: event.type }
}

/**
 * Handles an authenticated inbound email or Resend event POSTed to /api/in/email/:mailboxId.
 * Supports JSON payloads (Cloudflare Email Routing Worker / Resend webhooks) and raw RFC 5322 MIME.
 */
export async function handleInboundWebhook(
  mailboxId: string,
  rawBody: string,
  contentType: string,
  headers: Headers,
): Promise<{ ok: true; status?: IngestResult['status']; event?: string; messageId?: string; conversationId?: string }> {
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()
  if (!box || box.inbound !== 'webhook') throw notFound('Mailbox')

  const secret = getMailboxSecret(mailboxId)?.webhookSecret
  if (!secret) throw new AppError('Webhook secret is not set for this mailbox', { status: 401, code: 'unauthorized' })

  const valid = await verifyInboundAuth(rawBody, headers, secret)
  if (!valid) throw new AppError('Invalid webhook secret or signature', { status: 401, code: 'unauthorized' })

  let json: Record<string, unknown> | null = null
  const isRfc822 = /^message\/rfc822/i.test(contentType)
  if (!isRfc822 && rawBody.trim().startsWith('{')) {
    try { json = JSON.parse(rawBody) as Record<string, unknown> } catch { json = null }
  }

  // Resend webhook event format: { type: 'email.*', data: { ... } }
  if (json && typeof json.type === 'string' && json.type.startsWith('email.')) {
    if (json.type !== 'email.received') {
      return handleResendDeliveryEvent(mailboxId, json as { type: string; created_at?: string; data?: Record<string, unknown> })
    }
    const data = (json.data ?? {}) as Record<string, unknown>
    return ingestFromObject(mailboxId, 'resend', data, headers.get('svix-id') ?? undefined)
  }

  if (json) {
    return ingestFromObject(mailboxId, 'webhook', json, headers.get('svix-id') ?? undefined)
  }

  // Raw RFC 5322 email body
  const parsed = parseMime(rawBody)
  if (!parsed.from.length) throw new AppError('Email has no From address', { status: 400, code: 'bad_request' })
  const id = parsed.messageId ?? crypto.randomUUID()
  const result = ingestInboundEmail(mailboxId, 'webhook', {
    id,
    from: parsed.from[0],
    to: parsed.to.length ? parsed.to : [{ name: box.name, address: box.email }],
    cc: parsed.cc,
    subject: parsed.subject,
    text: parsed.text,
    html: parsed.html,
    messageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
    headers: parsed.headers,
    attachments: parsed.attachments,
    reportText: parsed.reportText,
    copiedHeaders: parsed.copiedHeaders,
    date: parsed.date,
  })
  return { ok: true, ...result }
}

function ingestFromObject(mailboxId: string, provider: 'resend' | 'webhook', data: Record<string, unknown>, fallbackId?: string) {
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()!
  const parsed = typeof data.raw === 'string' && data.raw.trim() ? parseMime(data.raw) : null
  const from = normalizeAddressList(data.from)[0] ?? parsed?.from[0]
  if (!from) throw new AppError('Email payload is missing a valid from address', { status: 400, code: 'bad_request' })

  const to = normalizeAddressList(data.to)
  const cc = normalizeAddressList(data.cc)
  const headers = [...(parsed?.headers ?? []), ...normalizeHeaders(data.headers)]
  const messageId = (typeof data.messageId === 'string' ? data.messageId : typeof data.message_id === 'string' ? data.message_id : undefined) ?? parsed?.messageId
  const inReplyTo = (typeof data.inReplyTo === 'string' ? data.inReplyTo : typeof data.in_reply_to === 'string' ? data.in_reply_to : undefined) ?? parsed?.inReplyTo
  const rawRefs = data.references
  const references = [
    ...(Array.isArray(rawRefs) ? rawRefs.map(String) : typeof rawRefs === 'string' ? (rawRefs.match(/<[^<>\s]+>/g) ?? [rawRefs]) : []),
    ...(parsed?.references ?? []),
  ]
  const id = String(data.email_id ?? data.id ?? messageId ?? fallbackId ?? crypto.randomUUID())
  const dateVal = typeof data.date === 'number' ? data.date : typeof data.date === 'string' ? Date.parse(data.date) : typeof data.created_at === 'string' ? Date.parse(data.created_at) : parsed?.date

  const result = ingestInboundEmail(mailboxId, provider, {
    id,
    from,
    to: to.length ? to : parsed?.to.length ? parsed.to : [{ name: box.name, address: box.email }],
    cc: cc.length ? cc : parsed?.cc,
    subject: typeof data.subject === 'string' ? data.subject : parsed?.subject ?? '',
    text: typeof data.text === 'string' ? data.text : parsed?.text ?? '',
    html: typeof data.html === 'string' ? data.html : parsed?.html,
    messageId,
    inReplyTo,
    references,
    headers,
    attachments: parsed?.attachments,
    reportText: parsed?.reportText,
    copiedHeaders: parsed?.copiedHeaders,
    date: dateVal && Number.isFinite(dateVal) ? dateVal : undefined,
  })
  return { ok: true as const, ...result }
}
