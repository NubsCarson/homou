import { Hono } from 'hono'
import { z } from 'zod'
import { emailSettingsInput, sendingInput } from '../../shared/inputs.ts'
import { body } from '../lib/http.ts'
import { mailCountAny } from '../providers/email-adapter.ts'
import { startInboxCheck } from '../services/inbox-check.ts'
import { checkMailbox, connectProviderMailbox, listMailboxes, providerInfo, removeMailbox, senderFor, setWanted, updateMailbox, updateMailboxCredentials, updateMailboxes, wanted } from '../services/mailboxes.ts'
import { protection, setProtection } from '../services/protection.ts'
import { sendingToday } from '../services/sending-today.ts'

const id = z.string().min(1).max(64), tag = z.string().trim().min(1).max(30)
/** Written twice in another case it is still the same one. */
const once = (list: string[]) => list.filter((t, i) => list.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i)
const whole = (least: number, most: number, low: string, high: string) => z.number().int('Whole numbers only').min(least, low).max(most, high)
const emailField = z.string().trim().toLowerCase().max(320).pipe(z.email('That is not an email address'))
const hostField = z.string().trim().min(1, 'Enter the server address').max(255)
const portField = whole(1, 65535, 'Port must be between 1 and 65535', 'Port must be between 1 and 65535')
const smtpSchema = z.object({ host: hostField, port: portField, secure: z.boolean(), user: z.string().trim().min(1, 'Enter the username').max(320), rejectUnauthorized: z.boolean().optional() })
const imapSchema = z.object({ host: hostField, port: portField, secure: z.boolean(), user: z.string().trim().min(1, 'Enter the username').max(320), mailbox: z.string().trim().max(120).optional(), rejectUnauthorized: z.boolean().optional() })

const connectSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('resend'),
    email: emailField,
    name: z.string().trim().max(200).optional(),
    apiKey: z.string().trim().min(1, 'Paste your Resend API key').max(500),
    inbound: z.enum(['webhook', 'none']).optional(),
    inboundMode: z.enum(['cloudflare', 'resend', 'none']).optional(),
    webhookSecret: z.string().trim().max(500).optional(),
    memberId: id.nullable().optional(),
  }),
  z.object({
    provider: z.literal('smtp'),
    email: emailField,
    name: z.string().trim().max(200).optional(),
    smtp: smtpSchema,
    smtpPass: z.string().min(1, 'Enter the SMTP password').max(500),
    imap: imapSchema.optional(),
    imapPass: z.string().max(500).optional(),
    inbound: z.enum(['imap', 'webhook', 'none']).optional(),
    webhookSecret: z.string().trim().max(500).optional(),
    memberId: id.nullable().optional(),
  }),
])

const credentialsSchema = z.object({
  apiKey: z.string().trim().min(1).max(500),
  inbound: z.enum(['google', 'webhook', 'imap', 'none']),
  inboundMode: z.enum(['cloudflare', 'resend', 'none']),
  webhookSecret: z.string().trim().max(500),
  rotateWebhookSecret: z.boolean(),
  smtp: smtpSchema,
  smtpPass: z.string().min(1).max(500),
  imap: imapSchema.nullable(),
  imapPass: z.string().min(1).max(500),
}).partial()

const mailboxPatch = z.object({
  name: z.string().trim().max(200), signature: z.string().max(20_000).nullable(), paused: z.boolean(), rampUp: z.boolean(),
  dailyLimit: whole(1, 10_000, 'Send at least 1 a day, or switch it off', '10,000 is the most.'),
  rampStart: whole(1, 10_000, 'Start with at least 1 a day', '10,000 is the most'), rampStep: whole(1, 1_000, 'Add at least 1 a day, or switch the slow start off', 'Add at most 1,000 a day'),
  gapMin: whole(1, 240, 'Leave at least 1 minute', 'Leave at most 4 hours'), gapExtra: whole(0, 240, 'This cannot be less than 0', 'Add at most 4 hours'),
  tags: z.array(tag).max(20, '20 tags are the most').transform(once), replyTo: z.union([z.literal('').transform(() => null), emailField]).nullable(),
  skipWords: z.array(z.string().trim().min(3, 'Give at least 3 characters, or it leaves out too much').max(100)).max(50).transform(once), knownOnly: z.boolean(), importDays: z.union([z.literal(0), z.literal(30)]),
  main: z.literal(true), syncMail: z.boolean(), newContactsFromMail: z.boolean(), syncCalendar: z.boolean(),
  /** Whose it is, null for the team's, and whether the others may send from it. */
  memberId: id.nullable(), othersSend: z.boolean(),
}).partial()
const manyPatch = mailboxPatch.omit({ main: true, tags: true, syncCalendar: true, memberId: true, othersSend: true }).extend({ addTags: z.array(tag).max(20), removeTags: z.array(tag).max(20) }).partial()
const protectionPatch = z.object({
  bounceLimit: z.number().min(1, 'At least 1 percent').max(50, 'At most 50 percent'), bounceAfter: whole(10, 1000, 'Fewer than 10 emails say nothing yet', '1,000 is the most'),
  perCompany: whole(1, 1000, 'At least 1 person', '1,000 is the most').nullable(), firstPlain: z.boolean(),
  defaults: sendingInput.pick({ windows: true, dailyLimit: true, newPerDay: true }).extend(emailSettingsInput.pick({ trackOpens: true, trackClicks: true }).shape),
}).partial()

export const mailboxesRoutes = new Hono()
mailboxesRoutes.get('/', c => c.json(listMailboxes()))
mailboxesRoutes.patch('/', async c => { const { ids, patch } = await body(c, z.object({ ids: z.array(id).min(1).max(500), patch: manyPatch })); return c.json(updateMailboxes(ids, patch)) })
mailboxesRoutes.get('/providers', c => c.json(providerInfo()))
mailboxesRoutes.post('/connect', async c => c.json(await connectProviderMailbox(await body(c, connectSchema))))
mailboxesRoutes.get('/today', c => c.json({ text: sendingToday() }))
mailboxesRoutes.get('/protection', c => c.json(protection()))
mailboxesRoutes.patch('/protection', async c => c.json(setProtection(await body(c, protectionPatch))))
mailboxesRoutes.get('/wanted', c => c.json(wanted()))
mailboxesRoutes.put('/wanted', async c => c.json(setWanted((await body(c, z.object({ emails: z.array(z.string().max(320)).max(500) }))).emails)))
mailboxesRoutes.get('/from', c => c.json(senderFor(c.req.query('contactId') ?? '', c.req.query('threadId'))))
mailboxesRoutes.get('/:id/mail', c => c.json({ count: mailCountAny(c.req.param('id')) }))
mailboxesRoutes.patch('/:id/credentials', async c => c.json(await updateMailboxCredentials(c.req.param('id'), await body(c, credentialsSchema))))
mailboxesRoutes.patch('/:id', async c => c.json(updateMailbox(c.req.param('id'), await body(c, mailboxPatch))))
mailboxesRoutes.post('/:id/check', async c => c.json(await checkMailbox(c.req.param('id'))))
mailboxesRoutes.post('/:id/inbox-check', async c => c.json(await startInboxCheck(c.req.param('id'), await body(c, z.object({ workflowId: id, stepId: id, wordingId: id })))))
mailboxesRoutes.delete('/:id', async c => { await removeMailbox(c.req.param('id'), c.req.query('deleteMail') === 'true'); return c.json({ ok: true }) })
