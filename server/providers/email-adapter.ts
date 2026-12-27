import { and, eq, inArray, like, sql } from 'drizzle-orm'
import type { EmailInbound, EmailProvider, Mailbox, MailboxView } from '../../shared/campaigns.ts'
import { activities, conversations, db, files, mailboxes, messages, notifications, withDeleted } from '../db/index.ts'
import { teamAddress } from '../lib/address.ts'
import { changed } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { PORT } from '../lib/paths.ts'
import { getSetting, removeSetting } from '../lib/settings.ts'
import { deleteFile } from '../services/files.ts'
import { accountIds, inAccount, isConnected, MAIN, mainAccount as mainGoogleAccount, state, teammates } from './google-auth.ts'
import { accountHealth, checkGoogle, disconnectAccount, mailCount, refreshMailbox } from './google-sync.ts'
import { google, mailbox as googleMailbox } from './google.ts'
import type { MessageProvider } from './index.ts'
import { getMailboxSecret, removeMailboxSecret, sendResend, verifyResend } from './resend.ts'
import { forgetSmtpLive, pollImapMailbox, refreshImapMailbox, sendViaSmtp, smtpLive, SMTP_SUPPORTED, verifySmtpImap } from './smtp-imap.ts'

export { SMTP_SUPPORTED }

export type MailboxHealthInfo = Pick<
  MailboxView,
  'connected' | 'lastSyncAt' | 'endsAt' | 'importing' | 'syncMail' | 'newContactsFromMail' | 'asksWhose' | 'shared' | 'syncCalendar' | 'calendarAllowed' | 'addresses' | 'webhookUrl' | 'hasWebhookSecret'
> & {
  problem: { message: string; fix: MailboxView['fix'] } | null
}

/** Public URL where an external email router / webhook POSTs inbound mail for a mailbox. */
export function webhookBaseUrl(): string {
  return (teamAddress() ?? `http://localhost:${PORT}`).replace(/\/$/, '')
}

export function inboundWebhookUrl(mailboxId: string): string {
  return `${webhookBaseUrl()}/api/in/email/${encodeURIComponent(mailboxId)}`
}

export function effectiveInbound(m: Pick<Mailbox, 'provider' | 'inbound' | 'config'>): EmailInbound {
  if (m.inbound) return m.inbound
  if (m.provider === 'google') return 'google'
  if (m.provider === 'smtp' && m.config?.imap?.host) return 'imap'
  return 'none'
}

export function mailboxRow(id: string): Mailbox | undefined {
  return db.select().from(mailboxes).where(eq(mailboxes.id, id)).get()
}

export function providerOf(id: string): EmailProvider {
  return mailboxRow(id)?.provider ?? 'google'
}

/** Whether a non-Google mailbox has saved credentials on this computer. */
export function isProviderConnected(m: Pick<Mailbox, 'id' | 'provider' | 'config'>): boolean {
  if (m.provider === 'google') return inAccount(m.id, isConnected)
  const secret = getMailboxSecret(m.id)
  if (m.provider === 'resend') return !!secret?.apiKey
  if (m.provider === 'smtp') return SMTP_SUPPORTED && !!m.config?.smtp?.host && !!secret?.smtpPass
  return false
}

/** Every connected mailbox ID across Google, Resend, and SMTP/IMAP. */
export function connectedMailboxIds(): string[] {
  const googleIds = accountIds()
  const otherIds = db.select().from(mailboxes).all()
    .filter(m => m.provider !== 'google' && isProviderConnected(m))
    .map(m => m.id)
  return [...new Set([...googleIds, ...otherIds])]
}

/** The mailbox ID used for everyday email: chosen main_account if connected, else Google main, else first non-teammate connected mailbox. */
export function mainEmailAccount(): string {
  const others = teammates()
  const chosen = getSetting<string>('main_account')
  const ids = connectedMailboxIds().filter(id => !others.has(id))
  if (chosen && ids.includes(chosen)) return chosen
  const gIds = accountIds().filter(id => !others.has(id))
  if (gIds.length) return mainGoogleAccount()
  return ids[0] ?? MAIN
}

/** Returns a MessageProvider for any mailbox ID (Google, Resend, or SMTP). */
export function providerMailbox(id: string): MessageProvider {
  const row = mailboxRow(id)
  if (!row || row.provider === 'google') return id === MAIN ? google : googleMailbox(id)
  if (row.provider === 'resend') {
    return {
      name: 'resend',
      connected: () => isProviderConnected(row),
      from: () => row.email,
      send: m => sendResend(row.id, m),
    }
  }
  return {
    name: 'smtp',
    connected: () => isProviderConnected(row),
    from: () => row.email,
    send: m => sendViaSmtp(row.id, m),
  }
}

/** Runtime health & status summary for any mailbox provider. */
export function mailboxHealth(m: Mailbox): MailboxHealthInfo {
  if (m.provider === 'google') {
    const h = accountHealth(m.id)
    return { ...h, webhookUrl: null, hasWebhookSecret: false }
  }

  const reach = duty.mine() ? null : duty.reach()
  const secret = getMailboxSecret(m.id)
  const hasWebhookSecret = !!secret?.webhookSecret
  const inbound = effectiveInbound(m)
  const webhookUrl = inbound === 'webhook' ? inboundWebhookUrl(m.id) : null
  const syncMail = m.config?.syncMail ?? true
  const common = {
    syncMail,
    newContactsFromMail: !m.knownOnly,
    asksWhose: false,
    shared: !m.memberId,
    syncCalendar: false,
    calendarAllowed: false,
    addresses: [m.email],
    endsAt: null,
    importing: false,
    webhookUrl,
    hasWebhookSecret,
  }

  if (reach) {
    return { ...common, connected: reach.mail[m.id] != null, lastSyncAt: m.config?.lastSyncAt ?? null, problem: null }
  }

  if (m.provider === 'resend') {
    const connected = !!secret?.apiKey
    const domainUnverified = m.config?.resend?.domainVerified === false
    const problem = !connected
      ? { message: 'This Resend mailbox is missing its API key. Update it to send again.', fix: 'credentials' as const }
      : domainUnverified
        ? { message: `Verify ${m.email.split('@')[1]} in Resend so emails can be delivered.`, fix: { label: 'Open Resend', url: 'https://resend.com/domains' } }
        : null
    return { ...common, connected, lastSyncAt: m.config?.lastSyncAt ?? null, problem }
  }

  // SMTP / IMAP
  const live = smtpLive(m.id)
  if (!SMTP_SUPPORTED) {
    return {
      ...common,
      connected: false,
      lastSyncAt: live.lastSyncAt ?? m.config?.lastSyncAt ?? null,
      problem: { message: 'SMTP and IMAP mailboxes only work when the CRM runs on your own computer. Use Resend online.', fix: null },
    }
  }
  const connected = !!m.config?.smtp?.host && !!secret?.smtpPass
  const problem = !connected
    ? { message: 'This mailbox is missing its SMTP login. Update the connection to send again.', fix: 'credentials' as const }
    : live.problem
      ? { message: live.problem, fix: live.fix }
      : null
  return { ...common, connected, lastSyncAt: live.lastSyncAt ?? m.config?.lastSyncAt ?? null, problem }
}

/** Verifies credentials and polls new mail (where supported) for any mailbox provider. */
export async function checkAnyMailbox(m: Mailbox): Promise<void> {
  if (m.provider === 'google') {
    await inAccount(m.id, checkGoogle)
    return
  }
  const secret = getMailboxSecret(m.id)
  if (m.provider === 'resend') {
    if (!secret?.apiKey) return
    const status = await verifyResend(m.email, secret.apiKey)
    db.update(mailboxes).set({
      config: { ...m.config, resend: { ...m.config?.resend, domainVerified: status.domainVerified }, lastSyncAt: Date.now() },
    }).where(eq(mailboxes.id, m.id)).run()
    changed('mailboxes')
    return
  }
  if (m.provider === 'smtp') {
    if (!SMTP_SUPPORTED || !m.config?.smtp || !secret?.smtpPass) return
    await verifySmtpImap(m.config.smtp, secret.smtpPass, m.inbound === 'imap' ? m.config.imap : undefined, secret.imapPass)
    if (m.inbound === 'imap' && m.config.imap?.host) await pollImapMailbox(m.id)
    else {
      db.update(mailboxes).set({ config: { ...m.config, lastSyncAt: Date.now() } }).where(eq(mailboxes.id, m.id)).run()
      changed('mailboxes')
    }
  }
}

/** Refreshes a mailbox before sending a follow-up so recent replies are seen first. */
export async function refreshAnyMailbox(id: string, maxAgeMs: number): Promise<void> {
  const row = mailboxRow(id)
  if (!row || row.provider === 'google') return refreshMailbox(id, maxAgeMs)
  if (row.provider === 'smtp' && row.inbound === 'imap') return refreshImapMailbox(id, maxAgeMs)
  // Webhook-driven Resend / Cloudflare Email Routing mailboxes receive replies immediately.
}

/** Count of incoming/synced emails stored for a mailbox (for disconnect dialog). */
export function mailCountAny(id: string): number {
  const row = mailboxRow(id)
  if (!row || row.provider === 'google') return mailCount(id)
  return withDeleted(() => db.select({ n: sql<number>`count(*)` }).from(messages).where(and(eq(messages.channel, 'email'), eq(messages.mailboxId, id), inArray(messages.source, ['contact', 'sync']))).get()!.n)
}

/** Disconnects a mailbox of any provider, clearing its local secrets and optionally removing synced inbound emails. */
export async function disconnectAnyMailbox(id: string, deleteMail: boolean): Promise<void> {
  const row = mailboxRow(id)
  if (!row || row.provider === 'google') {
    await disconnectAccount(id, deleteMail)
    return
  }
  removeMailboxSecret(id)
  forgetSmtpLive(id)
  if (getSetting('main_account') === id) removeSetting('main_account')
  if (deleteMail) {
    withDeleted(() => {
      const scope = and(eq(messages.channel, 'email'), eq(messages.mailboxId, id), inArray(messages.source, ['contact', 'sync']))
      const mail = db.select({ id: messages.id, conversationId: messages.conversationId }).from(messages).where(scope).all()
      for (const f of db.select({ id: files.id }).from(files).innerJoin(messages, eq(messages.id, files.messageId)).where(scope).all()) deleteFile(f.id)
      db.transaction(() => {
        for (const { id: msgId } of mail) {
          db.delete(messages).where(eq(messages.id, msgId)).run()
          db.delete(activities).where(and(eq(activities.type, 'email_received'), sql`json_extract(${activities.meta}, '$.messageId') = ${msgId}`)).run()
        }
        for (const conversationId of new Set(mail.map(m => m.conversationId))) {
          db.delete(notifications).where(and(like(notifications.title, '% emailed you'), eq(notifications.link, `/conversations/${conversationId}`))).run()
          const last = db.select().from(messages).where(and(eq(messages.conversationId, conversationId), sql`${messages.channel} != 'comment'`)).orderBy(sql`${messages.createdAt} desc`).limit(1).get()
          const total = (direction: 'in' | 'out') => db.select({ at: sql<number | null>`max(${messages.createdAt})`, n: sql<number>`count(*)` }).from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.direction, direction))).get()!
          db.update(conversations).set({ unread: sql`min(${conversations.unread}, ${total('in').n})`, lastMessageAt: last?.createdAt ?? null, lastPreview: last?.body.slice(0, 160) ?? null, lastChannel: last?.channel ?? null, lastDirection: last?.direction ?? null, lastInboundAt: total('in').at, lastOutboundAt: total('out').at }).where(eq(conversations.id, conversationId)).run()
        }
      })
      changed('messages', 'conversations', 'activities', 'notifications', 'files', 'mailboxes')
    })
  }
}

/** Reach map of all connected mailboxes (Google + Resend + SMTP) for multi-computer sync. */
export function allConnectedMailReach(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const id of accountIds()) out[id] = inAccount(id, state).email ?? 'a mailbox'
  for (const m of db.select().from(mailboxes).all()) {
    if (m.provider !== 'google' && isProviderConnected(m)) out[m.id] = m.email
  }
  return out
}
