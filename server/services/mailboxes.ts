import { randomBytes } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { TZDate } from '@date-fns/tz'
import { startOfDay } from 'date-fns'
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import { boxesOf, type DnsHealth, type EmailInbound, type EmailProvider, type ImapConfig, type Mailbox, type MailboxProviderConfig, type MailboxView, type SmtpConfig } from '../../shared/campaigns.ts'
import { FIRST_ID } from '../../shared/team.ts'
import type { Workflow } from '../../shared/types.ts'
import type { GoogleAppView } from '../../shared/views.ts'
import { db, emailSends, mailboxes, messages, workflows } from '../db/index.ts'
import { asCrm, changed } from '../lib/bus.ts'
import { firstMidnight } from '../lib/day.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { getAccount, getSetting, setSetting } from '../lib/settings.ts'
import { every } from '../lib/ticker.ts'
import { checkAnyMailbox, disconnectAnyMailbox, effectiveInbound, isProviderConnected, mailboxHealth, mainEmailAccount, SMTP_SUPPORTED, webhookBaseUrl } from '../providers/email-adapter.ts'
import { accountIds, inAccount, isConnected, isSomebodys, MAIN, patchState, saveApp, startSignIn, state, toPerson, type Began } from '../providers/google-auth.ts'
import { checkSoon, googleConnected, useAccountFor } from '../providers/google-sync.ts'
import { getMailboxSecret, setMailboxSecret, verifyResend } from '../providers/resend.ts'
import { smtpLive, verifySmtpImap } from '../providers/smtp-imap.ts'
import { sayWhen } from '../workflows/time.ts'
import { notify } from './activity.ts'
import { note } from './audit.ts'
import { sweepUnsent } from './email-log.ts'
import { acting, alone, isAdmin, isHere, memberOf } from './members.ts'
import { limitToday, protection, REAL, tooManyBack } from './protection.ts'

const DAY = 86_400_000

/** Removed mailboxes by address, so that adding one again carries on with its numbers and settings. */
const removed = () => getSetting<Record<string, Mailbox>>('old_mailboxes') ?? {}
/** The address of every mailbox there is or was, by id. Reports outlive a mailbox. */
export const mailboxEmails = () => new Map([...Object.values(removed()), ...db.select().from(mailboxes).all()].map(m => [m.id, m.email]))

/** `memberId`: whose it is, when somebody just signed in with it. */
function remember(id: string, memberId?: string | null) {
  const email = inAccount(id, state).email!, { [email]: before, ...others } = removed()
  // Every new one only brings in people who are here, until somebody says otherwise. Everybody who sees a contact reads the email with them, so a teammate's own does not reach back either.
  db.insert(mailboxes).values({ ...before, provider: 'google', inbound: 'google', knownOnly: true, id, email, ...(memberId !== undefined && { memberId, othersSend: before?.memberId === memberId && before.othersSend }), ...(isTeammate(memberId) && { importDays: 0 }) })
    // While somebody works alone, one that was only for automations can become their own that way.
    .onConflictDoUpdate({ target: mailboxes.id, set: { email, provider: 'google', inbound: 'google', ...(memberId && alone() && { memberId }) } }).run()
  if (before) setSetting('old_mailboxes', others)
  if (wanted().includes(email)) setWanted(wanted())
  changed('mailboxes')
}
const isTeammate = (memberId: string | null | undefined) => !!memberId && memberId !== FIRST_ID
/** Somebody alone never said whose an account is, so it goes by what it is used for (isOwn). Before that changes it is written down, and the account stays where they found it. */
function keepPlace(...ids: string[]) {
  if (alone()) for (const id of ids) {
    const row = db.select({ provider: mailboxes.provider }).from(mailboxes).where(eq(mailboxes.id, id)).get()
    if (row?.provider !== 'google') continue
    if (isSomebodys(id)) db.update(mailboxes).set({ memberId: FIRST_ID }).where(eq(mailboxes.id, id)).run(); else inAccount(id, () => patchState({ shared: true }))
  }
}
function forget(id: string) {
  const row = db.delete(mailboxes).where(eq(mailboxes.id, id)).returning().get()
  if (row) setSetting('old_mailboxes', { ...removed(), [row.email]: row })
  changed('mailboxes')
}

/** The mailboxes an automation sends from. A list without one picked goes out from the main one. */
const usedBy = ({ settings: { email, sending } }: Pick<Workflow, 'settings'>, all: Pick<Mailbox, 'id' | 'tags'>[]) => { const picked = boxesOf(email, all); return picked.length || email?.mailboxTags?.length || !sending ? picked : [mainEmailAccount()] }

type Numbers = { today: number; sent: number; contacted: number; replied: number; bounced: number }
/** Emails of automations that really went out, per mailbox: today, ever, and in the last 30 days. */
function numbers(today: number) {
  const recent = sql`${emailSends.sentAt} > ${Date.now() - 30 * DAY}`
  const rows = db.select({
    id: emailSends.mailboxId, today: sql<number>`coalesce(sum(${emailSends.sentAt} >= ${today}), 0)`, sent: sql<number>`coalesce(sum(${recent}), 0)`,
    contacted: sql<number>`count(distinct case when ${recent} then ${emailSends.contactId} end)`, replied: sql<number>`count(distinct case when ${recent} and ${emailSends.repliedAt} is not null then ${emailSends.contactId} end)`, bounced: sql<number>`coalesce(sum(${recent} and ${emailSends.bouncedAt} is not null), 0)`,
  }).from(emailSends).where(and(isNotNull(emailSends.workflowId), gt(emailSends.sentAt, 0), eq(emailSends.practice, false))).groupBy(emailSends.mailboxId).all()
  return new Map(rows.map(({ id, ...n }) => [id, n]))
}

const domainOf = (email: string) => email.split('@')[1]
const spfMissingNote = (provider: EmailProvider, domain: string) =>
  provider === 'resend' ? `${domain} does not say yet that Resend may send its email, so a lot of it lands in spam.`
    : provider === 'smtp' ? `${domain} has no SPF record yet, so a lot of its email lands in spam.`
      : `${domain} does not say yet that Google may send its email, so a lot of it lands in spam.`

/** Whether emails from here are likely to arrive, with the one thing most worth knowing. One or two that came back say nothing yet. */
function healthOf({ email, provider, dns }: Mailbox, n: Numbers): Pick<MailboxView, 'health' | 'healthNote'> {
  const domain = domainOf(email), back = n.bounced >= 3 ? n.bounced / n.sent : 0, percent = `${Math.round(back * 100)}%`, most = protection().bounceLimit / 100
  const found: [MailboxView['health'], unknown, string][] = [
    ['bad', back > most, `${percent} of its emails came back. Pause it and check the addresses on your lists.`],
    ['bad', dns && !dns.mx, `Answers cannot reach ${domain}, because it is not set up to receive email.`],
    ['bad', dns && !dns.spf, spfMissingNote(provider, domain)],
    ['bad', dns && !dns.dkim, `Emails from ${domain} are not signed yet, so a lot of them land in spam.`],
    ['watch', back > Math.min(0.02, most / 2), `${percent} of its emails came back. Under ${Math.min(2, protection().bounceLimit / 2)}% is healthy.`],
    ['watch', dns && !dns.dmarc, `${domain} has no DMARC record. Gmail and Outlook expect one from senders like you.`],
    ['watch', n.contacted >= 100 && n.replied / n.contacted < 0.01, 'Hardly anyone answers. The emails may be landing in spam, or need another wording.'],
  ]
  const [health, , healthNote] = found.find(([, is]) => is) ?? ['good', true, null]
  return { health, healthNote }
}

/** Every connected account, the one for everyday email first. What went out today counts for everybody, whoever asks. */
export const listMailboxes = (): MailboxView[] => asCrm(allMailboxes)
function allMailboxes(): MailboxView[] {
  // Connected before there were mailboxes.
  if (inAccount(MAIN, isConnected) && !db.select().from(mailboxes).where(eq(mailboxes.id, MAIN)).get()) remember(MAIN)
  const { timezone } = getAccount(), today = firstMidnight(startOfDay(new TZDate(Date.now(), timezone)).getTime(), timezone), all = numbers(today)
  const others = new Map(db.select({ id: emailSends.mailboxId, n: sql<number>`count(*)` }).from(emailSends).where(and(isNull(emailSends.workflowId), eq(emailSends.practice, false), gte(emailSends.sentAt, today))).groupBy(emailSends.mailboxId).all().map(o => [o.id, o.n]))
  const main = mainEmailAccount()
  const rows = db.select().from(mailboxes).orderBy(sql`${mailboxes.id} <> ${main}`, mailboxes.createdAt, mailboxes.email).all()
  const inUse = db.select({ settings: workflows.settings }).from(workflows).all().flatMap(w => usedBy(w, rows))
  return rows.map(m => {
    const n = all.get(m.id) ?? { today: 0, sent: 0, contacted: 0, replied: 0, bounced: 0 }, { problem: trouble, ...now } = mailboxHealth(m)
    // Its sign-in was lost, for example with a backup that was put back without its key.
    const problem = now.connected ? trouble : trouble ?? { message: m.provider === 'google' ? 'This mailbox is not connected any more. Sign in again to go on.' : 'This mailbox is not connected any more. Update its connection to go on.', fix: m.provider === 'google' ? 'sign_in' as const : 'credentials' as const }
    return {
      ...m, ...now, inbound: effectiveInbound(m), main: m.id === main, problem: problem?.message ?? null, fix: problem?.fix ?? null,
      sentToday: n.today, limitToday: limitToday(m), otherToday: others.get(m.id) ?? 0, answersLost: !!m.replyTo && !accountFor(m.replyTo),
      stats30d: { sent: n.sent, replied: n.replied, bounced: n.bounced }, ...healthOf(m, n), automations: inUse.filter(id => id === m.id).length,
    }
  })
}
export function getMailbox(id: string): MailboxView {
  const found = listMailboxes().find(m => m.id === id)
  if (!found) throw notFound('Mailbox')
  return found
}
/** The connected account that gets what is sent to this address. */
export function accountFor(address: string): string | null {
  const plain = (a: string) => a.toLowerCase().replace(/\+[^@]*(?=@)/, ''), at = plain(address)
  return db.select().from(mailboxes).all().find(m => {
    const match = plain(m.email) === at || (m.provider === 'google' && inAccount(m.id, state).ownAddresses.some(own => plain(own) === at))
    return match && mailboxHealth(m).connected
  })?.id ?? null
}

export function providerInfo() {
  return {
    smtpSupported: SMTP_SUPPORTED,
    webhookBaseUrl: webhookBaseUrl(),
    providers: ['google', 'resend', 'smtp'] as const,
  }
}

export type ConnectProviderInput =
  | {
    provider: 'resend'
    email: string
    name?: string
    apiKey: string
    inbound?: 'webhook' | 'none'
    inboundMode?: 'cloudflare' | 'resend' | 'none'
    webhookSecret?: string
    memberId?: string | null
  }
  | {
    provider: 'smtp'
    email: string
    name?: string
    smtp: SmtpConfig
    smtpPass: string
    imap?: ImapConfig
    imapPass?: string
    inbound?: 'imap' | 'webhook' | 'none'
    webhookSecret?: string
    memberId?: string | null
  }

/** Connects a Resend or SMTP/IMAP mailbox, verifies credentials, stores secrets encrypted, and returns any newly generated webhook secret once. */
export async function connectProviderMailbox(input: ConnectProviderInput): Promise<{ mailbox: MailboxView; webhookSecret?: string }> {
  const email = input.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Enter a valid email address')

  const existing = db.select().from(mailboxes).where(eq(mailboxes.email, email)).get()
  if (existing && existing.provider !== input.provider) {
    throw new AppError(`${email} is already connected through ${existing.provider === 'google' ? 'Google' : existing.provider === 'resend' ? 'Resend' : 'SMTP'}. Disconnect it first to switch providers.`, { status: 409 })
  }

  let config: MailboxProviderConfig
  let inbound: EmailInbound
  let secretData: { apiKey?: string; webhookSecret?: string; smtpPass?: string; imapPass?: string }
  let generatedWebhookSecret: string | undefined

  if (input.provider === 'resend') {
    const verified = await verifyResend(email, input.apiKey)
    inbound = input.inbound ?? 'webhook'
    const webhookSecret = inbound === 'webhook' ? (input.webhookSecret?.trim() || (generatedWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`)) : undefined
    config = {
      resend: { domainVerified: verified.domainVerified, inboundMode: input.inboundMode ?? (inbound === 'webhook' ? 'cloudflare' : 'none') },
      syncMail: true,
      lastSyncAt: Date.now(),
    }
    secretData = { apiKey: input.apiKey.trim(), ...(webhookSecret && { webhookSecret }) }
  } else {
    const imap = input.imap?.host ? { ...input.imap, host: input.imap.host.trim(), user: input.imap.user.trim(), mailbox: input.imap.mailbox?.trim() || 'INBOX' } : undefined
    const smtp: SmtpConfig = { ...input.smtp, host: input.smtp.host.trim(), user: input.smtp.user.trim() }
    const info = await verifySmtpImap(smtp, input.smtpPass, imap, input.imapPass)
    inbound = input.inbound ?? (imap ? 'imap' : 'none')
    const webhookSecret = inbound === 'webhook' ? (input.webhookSecret?.trim() || (generatedWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`)) : undefined
    config = {
      smtp,
      ...(imap ? { imap: { ...imap, ...(info.uidValidity ? { uidValidity: info.uidValidity, lastUid: info.lastUid ?? 0 } : {}) } } : {}),
      syncMail: true,
      lastSyncAt: Date.now(),
    }
    secretData = {
      smtpPass: input.smtpPass,
      ...(input.imapPass ? { imapPass: input.imapPass } : imap ? { imapPass: input.smtpPass } : {}),
      ...(webhookSecret && { webhookSecret }),
    }
  }

  const me = alone() ? null : acting()
  const memberId = input.memberId !== undefined ? input.memberId : (me && !isAdmin(me) ? me.id : null)
  const { [email]: before, ...others } = removed()
  const id = existing?.id ?? before?.id ?? crypto.randomUUID()

  db.insert(mailboxes).values({
    ...before,
    id,
    email,
    provider: input.provider,
    config,
    inbound,
    name: input.name?.trim() ?? existing?.name ?? before?.name ?? '',
    knownOnly: existing?.knownOnly ?? before?.knownOnly ?? true,
    memberId: memberId ?? null,
    othersSend: before?.memberId === memberId && !!before?.othersSend,
  }).onConflictDoUpdate({
    target: mailboxes.id,
    set: {
      provider: input.provider,
      config,
      inbound,
      ...(input.name !== undefined && { name: input.name.trim() }),
    },
  }).run()

  setMailboxSecret(id, secretData)
  if (before) setSetting('old_mailboxes', others)
  if (wanted().includes(email)) setWanted(wanted())
  changed('mailboxes', 'connections', 'needs')
  note('connected', { detail: { name: email } })
  void lookUp(id)
  return { mailbox: getMailbox(id), ...(generatedWebhookSecret && { webhookSecret: generatedWebhookSecret }) }
}

export type CredentialsPatch = {
  apiKey?: string
  inbound?: EmailInbound
  inboundMode?: 'cloudflare' | 'resend' | 'none'
  webhookSecret?: string
  rotateWebhookSecret?: boolean
  smtp?: SmtpConfig
  smtpPass?: string
  imap?: ImapConfig | null
  imapPass?: string
}

/** Updates credentials or transport settings for a Resend or SMTP/IMAP mailbox after verifying them. */
export async function updateMailboxCredentials(id: string, input: CredentialsPatch): Promise<{ mailbox: MailboxView; webhookSecret?: string }> {
  const row = db.select().from(mailboxes).where(eq(mailboxes.id, id)).get()
  if (!row) throw notFound('Mailbox')
  if (row.provider === 'google') {
    throw new AppError('Google mailboxes use Sign in again, not saved credentials.')
  }

  const oldSecret = getMailboxSecret(id) ?? {}
  const oldConfig = row.config ?? {}
  let generatedWebhookSecret: string | undefined

  if (row.provider === 'resend') {
    const apiKey = input.apiKey?.trim() || oldSecret.apiKey
    if (!apiKey) throw new AppError('Paste your Resend API key')
    const verified = await verifyResend(row.email, apiKey)
    const inbound: EmailInbound = input.inbound ?? row.inbound ?? 'webhook'
    let webhookSecret = oldSecret.webhookSecret
    if (inbound === 'webhook') {
      if (input.rotateWebhookSecret) webhookSecret = generatedWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`
      else if (input.webhookSecret?.trim()) webhookSecret = input.webhookSecret.trim()
      else if (!webhookSecret) webhookSecret = generatedWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`
    } else {
      webhookSecret = undefined
    }
    const nextConfig: MailboxProviderConfig = {
      ...oldConfig,
      resend: { domainVerified: verified.domainVerified, inboundMode: input.inboundMode ?? oldConfig.resend?.inboundMode ?? (inbound === 'webhook' ? 'cloudflare' : 'none') },
      lastSyncAt: Date.now(),
    }
    db.update(mailboxes).set({ config: nextConfig, inbound }).where(eq(mailboxes.id, id)).run()
    setMailboxSecret(id, { apiKey, ...(webhookSecret && { webhookSecret }) })
    changed('mailboxes', 'connections', 'needs')
    return { mailbox: getMailbox(id), ...(generatedWebhookSecret && { webhookSecret: generatedWebhookSecret }) }
  }

  // SMTP / IMAP
  const smtp = input.smtp ? { ...input.smtp, host: input.smtp.host.trim(), user: input.smtp.user.trim() } : oldConfig.smtp
  const smtpPass = input.smtpPass || oldSecret.smtpPass
  if (!smtp?.host || !smtpPass) throw new AppError('Enter your SMTP server and password')
  const imap = input.imap === null ? undefined : input.imap ? { ...oldConfig.imap, ...input.imap, host: input.imap.host.trim(), user: input.imap.user.trim(), mailbox: input.imap.mailbox?.trim() || 'INBOX' } : oldConfig.imap
  const imapPass = input.imapPass || oldSecret.imapPass || smtpPass
  const info = await verifySmtpImap(smtp, smtpPass, imap, imapPass)
  const inbound: EmailInbound = input.inbound ?? (imap ? 'imap' : row.inbound === 'webhook' ? 'webhook' : 'none')
  let webhookSecret = oldSecret.webhookSecret
  if (inbound === 'webhook') {
    if (input.rotateWebhookSecret) webhookSecret = generatedWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`
    else if (input.webhookSecret?.trim()) webhookSecret = input.webhookSecret.trim()
    else if (!webhookSecret) webhookSecret = generatedWebhookSecret = `whsec_${randomBytes(24).toString('base64')}`
  } else {
    webhookSecret = undefined
  }
  const nextConfig: MailboxProviderConfig = {
    ...oldConfig,
    smtp,
    imap: imap ? { ...imap, ...(info.uidValidity && !imap.uidValidity ? { uidValidity: info.uidValidity, lastUid: info.lastUid ?? 0 } : {}) } : undefined,
    lastSyncAt: Date.now(),
  }
  db.update(mailboxes).set({ config: nextConfig, inbound }).where(eq(mailboxes.id, id)).run()
  setMailboxSecret(id, { smtpPass, ...(imap ? { imapPass } : {}), ...(webhookSecret && { webhookSecret }) })
  const live = smtpLive(id)
  live.problem = null
  live.fix = null
  changed('mailboxes', 'connections', 'needs')
  return { mailbox: getMailbox(id), ...(generatedWebhookSecret && { webhookSecret: generatedWebhookSecret }) }
}

function assertProviderLimits(provider: EmailProvider, values: { dailyLimit?: number; rampStart?: number; rampStep?: number }) {
  if (provider === 'google') {
    if (values.dailyLimit !== undefined && values.dailyLimit > 500) throw new AppError('Google blocks accounts that send this much. 500 is the most.')
    if (values.rampStart !== undefined && values.rampStart > 500) throw new AppError('500 is the most')
    if (values.rampStep !== undefined && values.rampStep > 100) throw new AppError('Add at most 100 a day')
  }
}

export type MailboxPatch = Partial<Pick<Mailbox, 'name' | 'signature' | 'paused' | 'dailyLimit' | 'rampUp' | 'rampStart' | 'rampStep' | 'gapMin' | 'gapExtra' | 'tags' | 'replyTo' | 'skipWords' | 'knownOnly' | 'importDays' | 'memberId' | 'othersSend'> & Pick<MailboxView, 'main' | 'syncMail' | 'newContactsFromMail' | 'syncCalendar'>>
export function updateMailbox(id: string, { main, syncMail, newContactsFromMail, syncCalendar, ...values }: MailboxPatch): MailboxView {
  const before = getMailbox(id)
  assertProviderLimits(before.provider, values)
  const patch: Partial<Mailbox> = { ...values, ...(values.replyTo?.toLowerCase() === before.email && { replyTo: null }) }
  // Written in another case it is still the same tag, and automations go by it.
  if (patch.tags) { const known = db.select({ tags: mailboxes.tags }).from(mailboxes).all().flatMap(m => m.tags); patch.tags = patch.tags.map(t => known.find(k => k.toLowerCase() === t.toLowerCase()) ?? t) }
  // Switched by hand, so it is not the CRM's doing any more. Carrying on also ends a rest, and what came back before does not count again.
  if (patch.paused !== undefined) Object.assign(patch, { pausedReason: null, ...(!patch.paused && { restUntil: null, ...(before.pausedReason && { bouncesFrom: Date.now() }) }) })
  // Two names for one switch.
  if (values.knownOnly !== undefined) newContactsFromMail = !values.knownOnly
  if (main) keepPlace(id, mainEmailAccount()); else if (syncCalendar !== undefined) keepPlace(id)
  if (before.provider === 'google') {
    const uses = Object.fromEntries(Object.entries({ syncMail, newContactsFromMail, syncCalendar }).filter(([, v]) => v !== undefined))
    if (Object.keys(uses).length) inAccount(id, () => useAccountFor(uses))
  } else {
    if (newContactsFromMail !== undefined) patch.knownOnly = !newContactsFromMail
    if (syncMail !== undefined) patch.config = { ...(before.config ?? {}), syncMail }
  }
  if (values.memberId !== undefined && values.memberId !== before.memberId) {
    const person = memberOf(values.memberId)
    if (values.memberId && !(person && isHere(person))) throw new AppError('This person is not in your team any more. Pick somebody else.', { status: 404, code: 'not_found' })
    if (before.main && isTeammate(values.memberId)) throw new AppError('This is the main mailbox. Make another one the main one first.', { status: 409 })
    // Whether others may send from it is up to whoever has it now.
    patch.othersSend = values.othersSend ?? false
  }
  if (main && isTeammate(patch.memberId === undefined ? before.memberId : patch.memberId)) throw new AppError('Only yours or the team\'s can be the main one.', { status: 409 })
  if (main) {
    // The rule for whose emails come in stands in another place for the main one. It stays what it was, for this one and for the one before it.
    const prev = mainEmailAccount()
    const rules = [prev, id].map(box => [box, mailRules(box).everyone] as const)
    setSetting('main_account', id)
    for (const [box, everyone] of rules) {
      const row = db.select({ provider: mailboxes.provider }).from(mailboxes).where(eq(mailboxes.id, box)).get()
      if (!row || row.provider === 'google') inAccount(box, () => patchState({ newContactsFromMail: everyone }))
      db.update(mailboxes).set({ knownOnly: !everyone }).where(eq(mailboxes.id, box)).run()
    }
  }
  if (Object.keys(patch).length) db.update(mailboxes).set(patch).where(eq(mailboxes.id, id)).run()
  changed('mailboxes', 'calendars', 'google', 'connections')
  return getMailbox(id)
}
/** The same change for many. Their other tags stay as they are. */
export function updateMailboxes(ids: string[], { addTags = [], removeTags = [], ...patch }: Omit<MailboxPatch, 'tags' | 'main'> & { addTags?: string[]; removeTags?: string[] }): MailboxView[] {
  const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase()
  db.transaction(() => {
    for (const id of new Set(ids)) {
      const { tags } = getMailbox(id), kept = tags.filter(t => !removeTags.some(same(t)))
      updateMailbox(id, { ...patch, ...((addTags.length || removeTags.length) && { tags: [...kept, ...addTags.filter(t => !kept.some(same(t)))] }) })
    }
  })
  return listMailboxes()
}

const link = (id: string) => `/workflows?tab=mailboxes&box=${id}`
/** An email came back. Too many of them and the mailbox stops by itself, before its sender reputation drops. The owner hears of it once. */
export function checkBounces(id: string) {
  const all = db.select().from(mailboxes).all(), m = all.find(x => x.id === id)
  if (!m || m.paused) return
  // Without an automation that uses it nothing goes out anyway.
  if (!db.select({ settings: workflows.settings }).from(workflows).where(and(eq(workflows.status, 'published'), eq(workflows.practice, false))).all().some(w => usedBy(w, all).includes(id))) return
  const n = db.select({ sent: sql<number>`count(*)`, back: sql<number>`count(${emailSends.bouncedAt})` }).from(emailSends).where(and(eq(emailSends.mailboxId, id), REAL, gt(emailSends.sentAt, Math.max(m.bouncesFrom ?? 0, Date.now() - 30 * DAY)))).get()!
  if (!tooManyBack(n)) return
  const said = `${n.back} of its ${n.sent} emails came back`
  db.update(mailboxes).set({ paused: true, pausedReason: `Paused itself, because ${said}. Check the addresses on your lists before you carry on.` }).where(eq(mailboxes.id, id)).run()
  changed('mailboxes', 'workflows')
  notify('A mailbox paused itself', { body: `${m.email}: ${said}. More of them would hurt its name as a sender. Check the addresses on your lists, then switch it on again.`, link: link(id), ...toPerson(id) })
}
/** The owner looked at what came back and carries on, so only later ones count. */
export const forgiveBounces = (ids: string[]) => { if (ids.length) db.update(mailboxes).set({ bouncesFrom: Date.now() }).where(inArray(mailboxes.id, ids)).run() }

/** Mail providers keep a rate-limited sender out for a while. Trying every now and then is how to find out when it is over. */
const REST = 2 * 3_600_000
/** The provider said it sent too much. It goes on by itself, and the owner hears of it once, however long it takes. */
export function restMailbox(id: string) {
  const m = db.select().from(mailboxes).where(eq(mailboxes.id, id)).get(), until = Date.now() + REST
  if (!m) return
  db.update(mailboxes).set({ restUntil: until }).where(eq(mailboxes.id, id)).run()
  changed('mailboxes', 'workflows')
  const who = m.provider === 'resend' ? 'Resend' : m.provider === 'smtp' ? 'Your mail server' : 'Google'
  if ((m.restUntil ?? 0) < Date.now() - DAY) notify(`${who} wants a mailbox to slow down`, { body: `${m.email} sent as much as ${who} allows for now. The next try is ${sayWhen(until)}, and it goes on by itself. If this happens again, lower how many it may send a day.`, link: link(id), ...toPerson(id) })
}
export async function removeMailbox(id: string, deleteMail: boolean) {
  const { email } = getMailbox(id)
  await disconnectAnyMailbox(id, deleteMail)
  forget(id)
  changed('connections', 'needs')
  note('disconnected', { detail: { name: email } })
}

/** Keeps the Google app, and lets everyone who was waiting for its secret go on. */
export async function saveGoogleApp(...how: Parameters<typeof saveApp>): Promise<GoogleAppView> {
  const saved = await saveApp(...how)
  for (const id of accountIds()) inAccount(id, checkSoon)
  return saved
}
/**
 * The Google page where an account signs in: `account` again, `email` picked already, or whoever is picked there. It becomes the mailbox of whoever signs in when they say it is
 * theirs (`mine`, from My profile) or are no admin, and else the team's. Nobody connects one for somebody else.
 */
export function connectAccount({ mine, ...input }: { tag: string; account?: string; email?: string; calendar?: boolean; mine?: boolean; began?: Began }) {
  const me = alone() ? null : acting(), whose = mine || (me && !isAdmin(me)) ? me?.id ?? FIRST_ID : null, own = isTeammate(whose)
  if (input.account && input.calendar) keepPlace(input.account)
  return startSignIn({
    ...input, email: input.account ? getMailbox(input.account).email : input.email?.trim().toLowerCase(), calendar: input.calendar || (own && !input.account),
    // The first one with a calendar gets the place that an older copy of the CRM knows as the main one. Never a teammate's.
    slotFor: address => {
      const here = db.select().from(mailboxes).where(eq(mailboxes.email, address)).get(), known = here ?? removed()[address], free = !accountIds().includes(MAIN)
      if (me && here && here.memberId !== me.id && !(here.memberId === null && !whose)) return null
      return known && (known.id !== MAIN || !free) ? known.id : input.calendar && free && !own ? MAIN : crypto.randomUUID()
    },
    connected: (id, news) => { remember(id, me ? whose : whose ?? undefined); googleConnected(news); if (news.isNew) note('connected', { detail: { name: getMailbox(id).email } }); void lookUp(id) },
  })
}

/**
 * Which email a mailbox brings in. The main Google account only brings in people who are here, unless its own switch says otherwise.
 */
export function mailRules(id: string): { everyone: boolean; skipWords: string[]; importDays: number; /** Also what they wrote with people here before it was connected. Not from a teammate's own: nobody else is meant to read that. */ older: boolean } {
  const m = db.select().from(mailboxes).where(eq(mailboxes.id, id)).get(), main = id === MAIN || id === getSetting('main_account')
  const everyone = (!m || m.provider === 'google') && main ? inAccount(id, state).newContactsFromMail : !m?.knownOnly
  return { everyone, skipWords: m?.skipWords ?? [], importDays: main ? 0 : m?.importDays ?? 0, older: !isTeammate(m?.memberId) }
}

/** Addresses that still have to be connected, from a list the owner pasted. */
export const wanted = () => getSetting<string[]>('wanted_mailboxes') ?? []
export function setWanted(emails: string[]): string[] {
  const here = new Set(db.select({ email: mailboxes.email }).from(mailboxes).all().map(m => m.email))
  setSetting('wanted_mailboxes', [...new Set(emails.map(e => e.trim().toLowerCase()))].filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !here.has(e)))
  changed('mailboxes')
  return wanted()
}

/** The mailbox of a teammate, the main one when there are several. Null: none of their own. */
export function mailboxOf(memberId: string): { id: string; email: string } | null {
  const theirs = db.select({ id: mailboxes.id, email: mailboxes.email }).from(mailboxes).where(eq(mailboxes.memberId, memberId)).orderBy(mailboxes.createdAt, mailboxes.email).all(), main = memberOf(memberId)?.mailboxId
  return theirs.find(m => m.id === main) ?? theirs[0] ?? null
}
/** The mailbox somebody knows, in this thread or at all: the one they wrote to, or the one you wrote to them from since. Failing that the one any other email went out from. */
export function knownBox(contactId: string, threadId?: string): string | undefined {
  const last = (any: boolean) => db.select({ id: sql<string>`coalesce(${messages.mailboxId}, ${MAIN})` }).from(messages)
    .where(and(eq(messages.contactId, contactId), eq(messages.channel, 'email'), ne(messages.provider, 'practice'), ne(messages.status, 'failed'), threadId ? eq(messages.threadId, threadId) : undefined, any ? undefined : or(eq(messages.direction, 'in'), eq(messages.source, 'me'))))
    .orderBy(desc(messages.createdAt)).limit(1).get()?.id
  return last(false) ?? last(true)
}
/** Which mailbox an email to someone starts from. In a thread, only that thread counts. Someone new gets it from the one for everyday email. */
export function senderFor(contactId: string, threadId?: string): { id: string } {
  const id = (threadId && knownBox(contactId, threadId)) || knownBox(contactId)
  const row = id ? db.select().from(mailboxes).where(eq(mailboxes.id, id)).get() : undefined
  const ok = id ? (row ? isProviderConnected(row) : inAccount(id, isConnected)) : false
  return { id: ok ? id! : mainEmailAccount() }
}

const resolver = new Resolver({ timeout: 3_000, tries: 2 })
/** Tests answer these themselves. */
export const dns = { txt: async (name: string) => (await resolver.resolveTxt(name)).map(parts => parts.join('')), mx: (name: string) => resolver.resolveMx(name) }
const orNone = (err: { code?: string }) => { if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') return []; throw err }
/** Follows SPF include/redirect chains looking for a matching mechanism. */
async function allowsSpf(name: string, match: RegExp, depth = 0): Promise<boolean> {
  const spf = (await dns.txt(name).catch(orNone)).find(r => /^v=spf1\b/i.test(r)) ?? ''
  if (match.test(spf)) return true
  for (const [, next] of depth < 3 ? spf.matchAll(/\b(?:include:|redirect=)(\S+)/gi) : []) if (await allowsSpf(next, match, depth + 1)) return true
  return false
}
/** What other mail servers look up before they trust a sender. Null when nobody answers, like without internet. */
async function readDns(domain: string, provider: EmailProvider = 'google'): Promise<DnsHealth | null> {
  if (provider === 'google' && /^(gmail|googlemail)\.com$/.test(domain)) return { checkedAt: Date.now(), spf: true, dkim: true, dmarc: true, mx: true }
  const has = async (name: string, pattern: RegExp) => (await dns.txt(name).catch(orNone)).some(r => pattern.test(r))
  try {
    let spf: boolean
    let dkim: boolean
    if (provider === 'resend') {
      const [spfSend, spfRoot, dkimResend] = await Promise.all([
        allowsSpf(`send.${domain}`, /\bamazonses\.com\b|\bresend\.com\b/i),
        allowsSpf(domain, /\bamazonses\.com\b|\bresend\.com\b/i),
        has(`resend._domainkey.${domain}`, /\bp=[\w+/]/),
      ])
      spf = spfSend || spfRoot
      dkim = dkimResend
    } else if (provider === 'smtp') {
      const selectors = ['default', 'dkim', 'mail', 'selector1', 'fm1', 'protonmail', 'zmail', 'google']
      const [hasSpf, dkimChecks] = await Promise.all([
        has(domain, /^v=spf1\b/i),
        Promise.all(selectors.map(s => has(`${s}._domainkey.${domain}`, /\bp=[\w+/]/))),
      ])
      spf = hasSpf
      dkim = dkimChecks.some(Boolean)
    } else {
      ;[spf, dkim] = await Promise.all([allowsSpf(domain, /\b_spf\.google\.com\b/i), has(`google._domainkey.${domain}`, /\bp=[\w+/]/)])
    }
    const [dmarc, mx] = await Promise.all([has(`_dmarc.${domain}`, /^v=DMARC1\b/i), dns.mx(domain).catch(orNone)])
    return { checkedAt: Date.now(), spf, dkim, dmarc, mx: mx.length > 0 }
  } catch { return null }
}
/** Looks up SPF, DKIM, DMARC and MX. Without internet the last result stays. */
export async function lookUp(id: string): Promise<void> {
  const row = db.select().from(mailboxes).where(eq(mailboxes.id, id)).get(), found = row && await readDns(domainOf(row.email), row.provider)
  if (!found) return
  db.update(mailboxes).set({ dns: found }).where(eq(mailboxes.id, id)).run()
  changed('mailboxes')
}
export async function checkMailbox(id: string): Promise<MailboxView> {
  const row = db.select().from(mailboxes).where(eq(mailboxes.id, id)).get()
  if (!row) throw notFound('Mailbox')
  await Promise.all([lookUp(id), checkAnyMailbox(row)])
  return getMailbox(id)
}

export function startMailboxes() {
  sweepUnsent()
  void every(3_600_000, 'mailbox health', async () => { for (const m of listMailboxes()) if ((m.dns?.checkedAt ?? 0) < Date.now() - DAY) await lookUp(m.id) }, { quiet: true })()
}
