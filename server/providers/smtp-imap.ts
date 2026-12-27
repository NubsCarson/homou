import { eq } from 'drizzle-orm'
import type { ImapConfig, MailboxProviderConfig, SmtpConfig } from '../../shared/campaigns.ts'
import { parseMime } from '../../shared/mime.ts'
import { db, mailboxes, messages } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { AppError } from '../lib/errors.ts'
import { every } from '../lib/ticker.ts'
import type { Outgoing } from '../services/email-dress.ts'
import { ingestInboundEmail } from '../services/mail-inbound.ts'
import { composeMime, prepareOutgoing, threadOf } from './email-compose.ts'
import type { SendResult } from './index.ts'
import { domainOf } from './mail-kind.ts'
import { getMailboxSecret } from './resend.ts'
import { pollImap, sendSmtp, SMTP_SUPPORTED, verifyImap, verifySmtp } from './smtp-imap-transport.ts'

export { SMTP_SUPPORTED }

type Live = { lastSyncAt: number | null; mailAt: number; problem: string | null; fix: 'credentials' | null; polling: Promise<void> | null }
const lives = new Map<string, Live>()
const liveOf = (id: string): Live => lives.get(id) ?? lives.set(id, { lastSyncAt: null, mailAt: 0, problem: null, fix: null, polling: null }).get(id)!

export function smtpLive(id: string) { return liveOf(id) }
export function forgetSmtpLive(id: string) { lives.delete(id) }

function splitAddrs(value: string | undefined): string[] {
  if (!value?.trim()) return []
  return value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(a => (/<([^<>]+)>/.exec(a)?.[1] ?? a).trim()).filter(Boolean)
}

function classifySmtpError(err: unknown): string {
  const e = err as { responseCode?: number; code?: string; message?: string }
  const code = e.responseCode ?? 0
  const msg = e.message ?? String(err)
  if (code === 535 || code === 534 || e.code === 'EAUTH' || /auth|invalid login|username and password/i.test(msg)) {
    return 'Your mail server did not accept the saved username or password. Update your login under Mailboxes.'
  }
  if (code === 421 || code === 450 || code === 451 || code === 452 || /too many|rate limit|throttl/i.test(msg)) {
    return 'Your mail server says too many emails were sent for now. Try again later.'
  }
  if (code === 550 || code === 551 || code === 553 || /recipient|mailbox unavailable|user unknown|invalid address/i.test(msg)) {
    return 'Your mail server did not accept one of the email addresses. Check them and try again.'
  }
  if (e.code === 'ECONNREFUSED' || e.code === 'ETIMEDOUT' || e.code === 'ENOTFOUND' || /timeout|connect/i.test(msg)) {
    return 'Could not reach your mail server. Check the server address, port and internet connection.'
  }
  return `Your mail server refused this email: ${msg}`
}

export async function verifySmtpImap(smtp: SmtpConfig, smtpPass: string, imap?: ImapConfig, imapPass?: string): Promise<{ uidValidity?: number; lastUid?: number }> {
  if (!SMTP_SUPPORTED) throw new AppError('SMTP and IMAP mailboxes only work when the CRM runs on your own computer. Use Resend online.', { status: 400, code: 'smtp_unsupported' })
  try {
    await verifySmtp(smtp, smtpPass)
  } catch (err) {
    throw new AppError(classifySmtpError(err), { status: 400, code: 'smtp_error' })
  }
  if (!imap?.host) return {}
  try {
    const info = await verifyImap(imap, imapPass || smtpPass)
    return { uidValidity: info.uidValidity, lastUid: Math.max(0, info.uidNext - 1) }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new AppError(`SMTP works, but IMAP failed: ${msg}`, { status: 400, code: 'imap_error' })
  }
}

export async function sendViaSmtp(mailboxId: string, m: Outgoing): Promise<SendResult> {
  if (!SMTP_SUPPORTED) throw new AppError('SMTP and IMAP mailboxes only work when the CRM runs on your own computer. Use Resend online.', { status: 400, code: 'smtp_unsupported' })
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()
  const smtp = box?.config?.smtp
  const secret = getMailboxSecret(mailboxId)
  if (!box || !smtp || !secret?.smtpPass) {
    throw new Error('This mailbox is not connected any more. Update its SMTP settings under Mailboxes.')
  }
  if (m.fromAddress && m.fromAddress.toLowerCase() !== box.email.toLowerCase()) {
    db.update(messages).set({ fromAddress: box.email }).where(eq(messages.id, m.id)).run()
    throw new Error(`This was written to go out from ${m.fromAddress}, which is not the address here any more. Retry to send it from ${box.email}.`)
  }

  const messageId = m.rfcMessageId ?? `<${crypto.randomUUID()}@${domainOf(box.email)}>`
  const thread = threadOf(m, mailboxId)
  const prepared = prepareOutgoing(m, mailboxId, box.email, messageId, thread?.references ?? [])
  const raw = await composeMime(prepared)

  if (m.id) db.update(messages).set({ rfcMessageId: messageId }).where(eq(messages.id, m.id)).run()
  const recipients = [...new Set([...splitAddrs(prepared.to), ...splitAddrs(prepared.cc), ...splitAddrs(prepared.bcc)])]

  try {
    const sent = await sendSmtp(smtp, secret.smtpPass, { from: box.email, to: recipients, raw })
    const live = liveOf(mailboxId)
    if (live.problem) { live.problem = null; live.fix = null; changed('mailboxes') }
    return {
      providerId: `${mailboxId}/${sent.messageId}`,
      threadId: thread?.allThreadId ?? messageId,
      rfcMessageId: messageId,
    }
  } catch (err) {
    const msg = classifySmtpError(err)
    const e = err as { responseCode?: number; code?: string }
    if (!m.rfcMessageId && m.id && ((e.responseCode ?? 0) >= 400 || e.code === 'EAUTH')) {
      db.update(messages).set({ rfcMessageId: null }).where(eq(messages.id, m.id)).run()
    }
    if (e.responseCode === 535 || e.responseCode === 534 || e.code === 'EAUTH') {
      const live = liveOf(mailboxId)
      live.problem = msg
      live.fix = 'credentials'
      changed('mailboxes')
    }
    throw new Error(msg)
  }
}

async function doPollImap(mailboxId: string): Promise<void> {
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()
  const imap = box?.config?.imap
  const secret = getMailboxSecret(mailboxId)
  const pass = secret?.imapPass || secret?.smtpPass
  if (!box || box.provider !== 'smtp' || box.inbound !== 'imap' || !imap?.host || !pass) return

  const startedAt = Date.now()
  const live = liveOf(mailboxId)
  try {
    const res = await pollImap(imap, pass, { uidValidity: imap.uidValidity, lastUid: imap.lastUid })
    for (const msg of res.messages) {
      if (msg.flags.some(f => /^\\(Deleted|Draft)$/i.test(f))) continue
      const parsed = parseMime(msg.raw)
      if (!parsed.from.length) continue
      ingestInboundEmail(mailboxId, 'imap', {
        id: `uid:${res.uidValidity}:${msg.uid}`,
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
        date: parsed.date ?? msg.date,
      })
    }

    const nextConfig: MailboxProviderConfig = {
      ...box.config,
      imap: { ...imap, uidValidity: res.uidValidity, lastUid: res.lastUid },
      lastSyncAt: Date.now(),
    }
    db.update(mailboxes).set({ config: nextConfig }).where(eq(mailboxes.id, mailboxId)).run()
    live.lastSyncAt = nextConfig.lastSyncAt!
    live.mailAt = startedAt
    if (live.problem) { live.problem = null; live.fix = null; changed('mailboxes') }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const authFail = /NO\b|auth|login|password|credentials/i.test(msg)
    live.problem = authFail ? 'IMAP did not accept the saved username or password. Update your login under Mailboxes.' : `Could not read new mail over IMAP: ${msg}`
    live.fix = authFail ? 'credentials' : null
    changed('mailboxes')
    throw err
  }
}

export async function pollImapMailbox(mailboxId: string): Promise<void> {
  if (!SMTP_SUPPORTED || !duty.mine()) return
  const live = liveOf(mailboxId)
  await (live.polling ??= doPollImap(mailboxId).finally(() => { live.polling = null }))
}

export async function refreshImapMailbox(mailboxId: string, maxAgeMs: number): Promise<void> {
  if (!SMTP_SUPPORTED || !duty.mine()) return
  const box = db.select().from(mailboxes).where(eq(mailboxes.id, mailboxId)).get()
  if (!box || box.inbound !== 'imap' || !box.config?.imap?.host) return
  const live = liveOf(mailboxId)
  if (Date.now() - live.mailAt <= maxAgeMs) return
  try {
    await pollImapMailbox(mailboxId)
  } catch (err) {
    throw new AppError(err instanceof Error ? err.message : 'Could not read new mail over IMAP', { status: 502, code: 'imap' })
  }
}

export async function pollAllImap(): Promise<void> {
  if (!SMTP_SUPPORTED || !duty.mine()) return
  const boxes = db.select({ id: mailboxes.id, provider: mailboxes.provider, inbound: mailboxes.inbound }).from(mailboxes).all()
    .filter(m => m.provider === 'smtp' && m.inbound === 'imap')
  for (const b of boxes) {
    await pollImapMailbox(b.id).catch(err => console.error('[imap]', err instanceof Error ? err.message : err))
  }
}

export function startImap() {
  if (!SMTP_SUPPORTED) return
  every(120_000, 'imap', () => {
    if (SMTP_SUPPORTED && duty.mine()) return pollAllImap()
  }, { quiet: true })
}
