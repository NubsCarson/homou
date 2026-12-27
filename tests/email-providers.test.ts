import { createHmac } from 'node:crypto'
import net from 'node:net'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MailboxView } from '../shared/campaigns.ts'
import { parseMime } from '../shared/mime.ts'
import { app } from '../server/app.ts'
import { contacts, db, emailEvents, emailSends, mailboxes, messages, settings } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, runAs, type CrmEvent } from '../server/lib/bus.ts'
import { setAccount } from '../server/lib/settings.ts'
import { stopAll } from '../server/lib/ticker.ts'
import { resendUrls } from '../server/providers/resend.ts'
import { pollImapMailbox } from '../server/providers/smtp-imap.ts'
import { pollImap, SMTP_SUPPORTED, useFakeSmtpImap, verifyImap, type ImapFetched, type SmtpSendInput } from '../server/providers/smtp-imap-transport.ts'
import { createContact, findContact } from '../server/services/contacts.ts'
import { ensureConversation, getConversation, listMessages } from '../server/services/conversations.ts'
import { dns, listMailboxes } from '../server/services/mailboxes.ts'
import { sendMessage } from '../server/services/messages.ts'
import { neverEmail } from '../server/services/never-email.ts'
import { onAnswer } from '../server/workflows/answers.ts'

const FAKE_RESEND_KEY = 're_test_fake_example_key_1234567890'
const FAKE_RESEND_KEY_2 = 're_test_fake_example_key_rotated_99'
const FAKE_SMTP_PASS = 'smtp_fake_password_test_123'
const FAKE_IMAP_PASS = 'imap_fake_password_test_456'

const events: CrmEvent[] = []
let seq = 0
const person = (email = `lead${++seq}@client.test`) => createContact({ name: `Lead ${seq}`, email, type: 'cold' })
const mailOf = (contactId: string) => listMessages({ contactId, limit: 200 })
const sendOf = (id: string) => db.select().from(emailSends).where(eq(emailSends.messageId, id)).get()!
const campaign = (contactId: string, mailboxId: string, extra: object = {}) =>
  runAs({ actor: 'campaign', depth: 0 }, () =>
    sendMessage({
      contactId,
      channel: 'email',
      mailboxId,
      subject: 'Quick note',
      body: 'Hello there',
      origin: { workflowId: 'wf-test', stepId: 'step-1', variantId: 'var-1', paced: true },
      ...extra,
    }),
  )

const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(
    `http://localhost:4747/api${path}`,
    {
      method,
      headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    },
    { door: 'home' },
  )

const json = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => (await req(method, path, body)).json() as Promise<T>

/** Server-to-server webhook POST (intentionally omits x-crm: 1). */
const postWebhook = (mailboxId: string, body: string | object, headers: Record<string, string> = {}) => {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  return app.request(
    `http://localhost:4747/api/in/email/${mailboxId}`,
    {
      method: 'POST',
      headers: {
        host: 'localhost:4747',
        'content-type': typeof body === 'string' ? 'message/rfc822' : 'application/json',
        ...headers,
      },
      body: raw,
    },
    { door: 'home' },
  )
}

function signSvix(rawBody: string, secret: string, opts: { id?: string; timestamp?: number } = {}) {
  const id = opts.id ?? `msg_${crypto.randomUUID()}`
  const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000))
  const keyBytes = secret.startsWith('whsec_') ? Buffer.from(secret.slice(6), 'base64') : Buffer.from(secret, 'utf8')
  const sig = createHmac('sha256', keyBytes).update(`${id}.${ts}.${rawBody}`).digest('base64')
  return { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }
}

const origFetch = globalThis.fetch
const origDnsTxt = dns.txt
const origDnsMx = dns.mx

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>
let resendHandler: FetchHandler = () => new Response(JSON.stringify({ data: [] }), { status: 200 })

beforeAll(() => {
  seed()
  setAccount({ timezone: 'America/Los_Angeles', ownerName: 'Robin Test', emailSignature: 'Robin\nExample Co' })
  onEvent(e => { events.push(e) })
  onEvent(onAnswer)
  stopAll()

  const records: Record<string, string[]> = {
    'sales.example.com': ['v=spf1 include:amazonses.com ~all'],
    'resend._domainkey.sales.example.com': ['v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOC'],
    '_dmarc.sales.example.com': ['v=DMARC1; p=quarantine'],
    'mail.example.com': ['v=spf1 include:fastmail.com ~all'],
    'fm1._domainkey.mail.example.com': ['v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOC'],
    '_dmarc.mail.example.com': ['v=DMARC1; p=none'],
  }
  const notFoundDns = () => { throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }) }
  dns.txt = async name => records[name] ?? notFoundDns()
  dns.mx = async name => (name.endsWith('.example.com') ? [{ exchange: 'mx.example.com', priority: 10 }] : notFoundDns())

  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url.startsWith(resendUrls.api)) return resendHandler(url, init)
    throw new Error(`Unexpected live fetch in tests: ${url}`)
  })
})

afterAll(() => {
  useFakeSmtpImap(null)
  vi.stubGlobal('fetch', origFetch)
  dns.txt = origDnsTxt
  dns.mx = origDnsMx
})

beforeEach(async () => {
  await eventsSettled()
  events.length = 0
  useFakeSmtpImap(null)
})

afterEach(async () => {
  await eventsSettled()
  useFakeSmtpImap(null)
})

describe('shared MIME parser', () => {
  it('parses RFC 2047 headers, multipart text/html, QP/base64 bodies, attachments and DSN reports', () => {
    const htmlBase64 = Buffer.from('<p>Hello <b>world</b></p><img src="cid:logo1">', 'utf8').toString('base64')
    const attachBase64 = Buffer.from('PDF-CONTENT', 'utf8').toString('base64')
    const raw = [
      'From: =?UTF-8?B?TWF5YSBDaGVu?= <maya@client.test>',
      'To: Alex <alex@sales.example.com>',
      'Cc: Sam <sam@client.test>',
      'Subject: =?UTF-8?Q?Re:_Caf=C3=A9_quote?=',
      'Message-ID: <reply-1@client.test>',
      'In-Reply-To: <orig-1@sales.example.com>',
      'References: <root-1@sales.example.com> <orig-1@sales.example.com>',
      'Date: Mon, 01 Dec 2025 10:00:00 +0000',
      'Content-Type: multipart/mixed; boundary="mix"',
      '',
      '--mix',
      'Content-Type: multipart/alternative; boundary="alt"',
      '',
      '--alt',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Hi Alex,=0D=0AThanks for the caf=C3=A9 quote!',
      '--alt',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      htmlBase64,
      '--alt--',
      '--mix',
      'Content-Type: application/pdf; name="quote.pdf"',
      'Content-Disposition: attachment; filename="quote.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      attachBase64,
      '--mix--',
    ].join('\r\n')

    const parsed = parseMime(raw)
    expect(parsed.from).toEqual([{ name: 'Maya Chen', address: 'maya@client.test' }])
    expect(parsed.to).toEqual([{ name: 'Alex', address: 'alex@sales.example.com' }])
    expect(parsed.cc).toEqual([{ name: 'Sam', address: 'sam@client.test' }])
    expect(parsed.subject).toBe('Re: Café quote')
    expect(parsed.messageId).toBe('<reply-1@client.test>')
    expect(parsed.inReplyTo).toBe('<orig-1@sales.example.com>')
    expect(parsed.references).toEqual(['<orig-1@sales.example.com>', '<root-1@sales.example.com>'])
    expect(parsed.text).toContain('Thanks for the café quote!')
    expect(parsed.html).toContain('<p>Hello <b>world</b></p>')
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0]).toMatchObject({ filename: 'quote.pdf', contentType: 'application/pdf' })
    expect(Buffer.from(parsed.attachments[0].data).toString('utf8')).toBe('PDF-CONTENT')
  })
})

describe('Resend provider & Cloudflare Email Routing inbound webhook', () => {
  let resendBoxId = ''
  let webhookSecret = ''
  const sentRequests: { url: string; headers: Headers; body: any }[] = []

  it('connects a Resend mailbox without Google OAuth configured, encrypts secrets, and exposes provider status', async () => {
    expect(SMTP_SUPPORTED).toBe(true)
    expect(await json('GET', '/google/status')).toMatchObject({ connected: false, app: { ready: false } })
    expect(await json('GET', '/mailboxes/providers')).toMatchObject({ smtpSupported: true, webhookBaseUrl: expect.any(String) })

    // Wrong key shape rejected before hitting API
    const badKey = await req('POST', '/mailboxes/connect', {
      provider: 'resend',
      email: 'alex@sales.example.com',
      apiKey: 'not-a-resend-key',
    })
    expect(badKey.status).toBe(400)

    // Invalid key rejected by Resend API
    resendHandler = () => new Response(JSON.stringify({ name: 'validation_error', message: 'API key is invalid' }), { status: 401 })
    const rejected = await req('POST', '/mailboxes/connect', {
      provider: 'resend',
      email: 'alex@sales.example.com',
      apiKey: FAKE_RESEND_KEY,
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json()).error).toMatch(/Resend did not accept that API key/)

    // Valid Resend API key with verified domain
    resendHandler = (url) => {
      if (url.endsWith('/domains')) {
        return new Response(JSON.stringify({ data: [{ id: 'dom_1', name: 'sales.example.com', status: 'verified' }] }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }

    const res = await req('POST', '/mailboxes/connect', {
      provider: 'resend',
      email: 'alex@sales.example.com',
      name: 'Alex Sales',
      apiKey: FAKE_RESEND_KEY,
      inbound: 'webhook',
      inboundMode: 'cloudflare',
    })
    expect(res.status).toBe(200)
    const connected = await res.json() as { mailbox: MailboxView; webhookSecret?: string }
    expect(connected.mailbox).toMatchObject({
      email: 'alex@sales.example.com',
      name: 'Alex Sales',
      provider: 'resend',
      inbound: 'webhook',
      connected: true,
      hasWebhookSecret: true,
      webhookUrl: expect.stringContaining(`/api/in/email/${connected.mailbox.id}`),
    })
    expect(connected.webhookSecret).toBeTruthy()
    resendBoxId = connected.mailbox.id
    webhookSecret = connected.webhookSecret!

    // Secrets must NEVER leak in settings table plaintext, /mailboxes, or /connections
    const rawSettings = JSON.stringify(db.select().from(settings).all())
    expect(rawSettings).not.toContain(FAKE_RESEND_KEY)
    expect(rawSettings).not.toContain(webhookSecret)
    expect(JSON.stringify(await json('GET', '/mailboxes'))).not.toContain(FAKE_RESEND_KEY)
    expect(JSON.stringify(await json('GET', '/mailboxes'))).not.toContain(webhookSecret)

    // /connections unlocks email without Google OAuth; calendar stays false
    const conns = await json('GET', '/connections')
    expect(conns.email).toMatchObject({ connected: true, address: 'alex@sales.example.com', provider: 'resend', smtpSupported: true })
    expect(conns.google).toMatchObject({ connected: true, email: 'alex@sales.example.com', calendar: false })

    // Provider-aware daily limits: Resend allows up to 10,000/day
    expect(await json('PATCH', `/mailboxes/${resendBoxId}`, { dailyLimit: 2000, rampUp: false })).toMatchObject({ dailyLimit: 2000, limitToday: 2000 })
    expect((await req('PATCH', `/mailboxes/${resendBoxId}`, { dailyLimit: 10_001 })).status).toBe(400)

    // Provider-aware DNS check passes for Resend (amazonses SPF + resend._domainkey + _dmarc)
    const checked = await json<MailboxView>('POST', `/mailboxes/${resendBoxId}/check`)
    expect(checked).toMatchObject({ health: 'good', dns: { spf: true, dkim: true, dmarc: true, mx: true } })
  })

  it('accepts a sending-only (restricted) Resend API key', async () => {
    resendHandler = () => new Response(JSON.stringify({ name: 'restricted_api_key', message: 'This API key is restricted to only send emails' }), { status: 401 })
    const res = await req('POST', '/mailboxes/connect', {
      provider: 'resend',
      email: 'restricted@sales.example.com',
      apiKey: FAKE_RESEND_KEY,
      inbound: 'none',
    })
    expect(res.status).toBe(200)
    const { mailbox } = await res.json() as { mailbox: MailboxView }
    expect(mailbox).toMatchObject({ provider: 'resend', inbound: 'none', connected: true })
    expect((await req('DELETE', `/mailboxes/${mailbox.id}`)).status).toBe(200)
  })

  it('sends outbound email and threaded follow-up via Resend with Idempotency-Key and RFC headers, and maps API errors', async () => {
    sentRequests.length = 0
    let resendId = 0
    resendHandler = async (url, init) => {
      if (url.endsWith('/emails') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        sentRequests.push({ url, headers: new Headers(init.headers), body })
        return new Response(JSON.stringify({ id: `re_msg_${++resendId}` }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }

    await json('PATCH', `/mailboxes/${resendBoxId}`, { replyTo: 'replies@sales.example.com' })
    const c = person('maya@client.test')
    const first = await campaign(c.id, resendBoxId, { subject: 'Intro to Homou', body: 'Hi Maya!' })
    expect(first).toMatchObject({ status: 'sent', provider: 'resend', mailboxId: resendBoxId, fromAddress: 'alex@sales.example.com', simulated: false })
    expect(sentRequests).toHaveLength(1)
    expect(sentRequests[0].headers.get('authorization')).toBe(`Bearer ${FAKE_RESEND_KEY}`)
    expect(sentRequests[0].headers.get('idempotency-key')).toBe(first.id)
    expect(sentRequests[0].body).toMatchObject({
      from: '"Alex Sales" <alex@sales.example.com>',
      to: ['maya@client.test'],
      reply_to: 'replies@sales.example.com',
      subject: 'Intro to Homou',
      headers: {
        'Message-ID': first.rfcMessageId,
        'X-CRM-ID': first.rfcMessageId,
      },
    })

    // Follow-up keeps same thread and includes In-Reply-To & References
    const follow = await campaign(c.id, resendBoxId, { subject: 'Re: Intro to Homou', body: 'Following up', threadId: first.threadId })
    expect(follow.status).toBe('sent')
    expect(follow.threadId).toBe(first.threadId)
    expect(sentRequests[1].body.headers['In-Reply-To']).toBe(first.rfcMessageId)
    expect(sentRequests[1].body.headers['References']).toBe(first.rfcMessageId)

    // Error mapping: 429 rate limit, 422 unverified domain, 422 invalid recipient
    resendHandler = () => new Response(JSON.stringify({ message: 'Rate limit exceeded' }), { status: 429 })
    const rateLimited = await campaign(person().id, resendBoxId)
    expect(rateLimited).toMatchObject({ status: 'failed', error: expect.stringMatching(/too many emails/) })

    resendHandler = () => new Response(JSON.stringify({ message: 'The domain is not verified.' }), { status: 422 })
    const unverified = await campaign(person().id, resendBoxId)
    expect(unverified).toMatchObject({ status: 'failed', error: expect.stringMatching(/domain is not verified/) })

    resendHandler = () => new Response(JSON.stringify({ message: 'Invalid recipient email address' }), { status: 422 })
    const badAddr = await campaign(person().id, resendBoxId)
    expect(badAddr).toMatchObject({ status: 'failed', error: expect.stringMatching(/did not accept one of the email addresses/) })

    // Clear replyTo for later tests
    await json('PATCH', `/mailboxes/${resendBoxId}`, { replyTo: null })
  })

  it('verifies webhook auth (secret header, Bearer, Svix HMAC-SHA256) and rejects bad/missing/stale/CSRF requests', async () => {
    const payload = { from: 'stranger@unknown.test', to: 'alex@sales.example.com', subject: 'Hi', text: 'Test' }
    // Missing auth -> 401
    expect((await postWebhook(resendBoxId, payload)).status).toBe(401)
    // Wrong secret header -> 401
    expect((await postWebhook(resendBoxId, payload, { 'x-homou-webhook-secret': 'wrong-secret' })).status).toBe(401)
    // Wrong bearer -> 401
    expect((await postWebhook(resendBoxId, payload, { authorization: 'Bearer wrong-secret' })).status).toBe(401)
    // Browser cross-origin CSRF attempt -> 403
    expect((await postWebhook(resendBoxId, payload, { 'x-homou-webhook-secret': webhookSecret, origin: 'https://evil.example' })).status).toBe(403)
    // Invalid Svix signature -> 401
    const raw = JSON.stringify(payload)
    expect((await postWebhook(resendBoxId, raw, { 'content-type': 'application/json', 'svix-id': 'msg_1', 'svix-timestamp': String(Math.floor(Date.now() / 1000)), 'svix-signature': 'v1,invalid' })).status).toBe(401)
    // Expired Svix timestamp -> 401
    const stale = signSvix(raw, webhookSecret, { timestamp: Math.floor(Date.now() / 1000) - 600 })
    expect((await postWebhook(resendBoxId, raw, { 'content-type': 'application/json', ...stale })).status).toBe(401)
    // Valid X-Homou-Webhook-Secret -> 200
    expect((await postWebhook(resendBoxId, payload, { 'x-homou-webhook-secret': webhookSecret })).status).toBe(200)
    // Valid Authorization: Bearer -> 200
    expect((await postWebhook(resendBoxId, payload, { authorization: `Bearer ${webhookSecret}` })).status).toBe(200)
    // Valid Svix HMAC-SHA256 (with whsec_ secret) -> 200
    const whsec = `whsec_${Buffer.from('test-svix-signing-key-32-bytes!!').toString('base64')}`
    resendHandler = () => new Response(JSON.stringify({ data: [{ id: 'd1', name: 'sales.example.com', status: 'verified' }] }), { status: 200 })
    await json('PATCH', `/mailboxes/${resendBoxId}/credentials`, { webhookSecret: whsec })
    const validSvix = signSvix(raw, whsec)
    expect((await postWebhook(resendBoxId, raw, { 'content-type': 'application/json', ...validSvix })).status).toBe(200)
    // Rotate secret back and save new secret
    const rotated = await json<{ mailbox: MailboxView; webhookSecret?: string }>('PATCH', `/mailboxes/${resendBoxId}/credentials`, {
      apiKey: FAKE_RESEND_KEY_2,
      rotateWebhookSecret: true,
    })
    expect(rotated.webhookSecret).toBeTruthy()
    expect(rotated.webhookSecret).not.toBe(whsec)
    webhookSecret = rotated.webhookSecret!
  })

  it('threads JSON & Cloudflare Worker raw RFC 5322 inbound replies, deduplicates, handles OOO, STOP, and bounces', async () => {
    let sendCount = 100
    resendHandler = async () => new Response(JSON.stringify({ id: `re_live_${++sendCount}` }), { status: 200 })

    // 1. JSON inbound reply threads onto existing conversation & deduplicates repeat webhook
    const c1 = person('reply1@client.test')
    const out1 = await campaign(c1.id, resendBoxId)
    const replyPayload = {
      id: 'cf-evt-1',
      from: 'Reply One <reply1@client.test>',
      to: 'alex@sales.example.com',
      subject: 'Re: Quick note',
      text: 'Yes, let us talk next Tuesday!\n\nOn Mon, Alex wrote:\n> Hello there',
      messageId: '<cf-reply-1@client.test>',
      inReplyTo: out1.rfcMessageId,
      references: [out1.rfcMessageId],
    }
    const r1 = await postWebhook(resendBoxId, replyPayload, { 'x-homou-webhook-secret': webhookSecret })
    expect(r1.status).toBe(200)
    expect(await r1.json()).toMatchObject({ ok: true, status: 'stored' })
    await eventsSettled()

    // Duplicate delivery is ignored cleanly
    const r1Dup = await postWebhook(resendBoxId, replyPayload, { 'x-homou-webhook-secret': webhookSecret })
    expect(await r1Dup.json()).toMatchObject({ ok: true, status: 'duplicate' })

    expect(mailOf(c1.id).map(m => [m.direction, m.body])).toEqual([['out', 'Hello there'], ['in', 'Yes, let us talk next Tuesday!']])
    expect(mailOf(c1.id)[1].threadId).toBe(out1.threadId)
    expect(sendOf(out1.id).repliedAt).toBeGreaterThan(0)

    // 2. Cloudflare Email Routing Worker { raw } RFC 5322 MIME payload
    const c2 = person('cfraw@client.test')
    const out2 = await campaign(c2.id, resendBoxId)
    const cfRaw = [
      'From: CF Lead <cfraw@client.test>',
      'To: alex@sales.example.com',
      'Subject: Re: Quick note',
      'Message-ID: <cf-raw-1@client.test>',
      `In-Reply-To: ${out2.rfcMessageId}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Sounds great, send over the details.',
    ].join('\r\n')
    const r2 = await postWebhook(resendBoxId, { raw: cfRaw }, { authorization: `Bearer ${webhookSecret}` })
    expect(await r2.json()).toMatchObject({ ok: true, status: 'stored' })
    await eventsSettled()
    expect(mailOf(c2.id).at(-1)).toMatchObject({ direction: 'in', body: 'Sounds great, send over the details.', threadId: out2.threadId })
    expect(sendOf(out2.id).repliedAt).toBeGreaterThan(0)

    // 3. OOO / automatic reply marks autoRepliedAt, leaves repliedAt null and unread 0
    const c3 = person('ooo@client.test')
    const out3 = await campaign(c3.id, resendBoxId)
    const r3 = await postWebhook(
      resendBoxId,
      {
        id: 'cf-ooo-1',
        from: 'ooo@client.test',
        to: 'alex@sales.example.com',
        subject: 'Automatic reply: Quick note',
        text: 'I am out of office until Monday.',
        inReplyTo: out3.rfcMessageId,
        headers: { 'Auto-Submitted': 'auto-replied' },
      },
      { 'x-homou-webhook-secret': webhookSecret },
    )
    expect(await r3.json()).toMatchObject({ ok: true, status: 'stored' })
    await eventsSettled()
    expect(sendOf(out3.id).autoRepliedAt).toBeGreaterThan(0)
    expect(sendOf(out3.id).repliedAt).toBeNull()
    expect(getConversation(ensureConversation(c3.id).id).unread).toBe(0)

    // 4. STOP reply triggers unsubscribe, contact DND, and never-email list
    const c4 = person('stopme@client.test')
    const out4 = await campaign(c4.id, resendBoxId)
    const r4 = await postWebhook(
      resendBoxId,
      {
        id: 'cf-stop-1',
        from: 'stopme@client.test',
        to: 'alex@sales.example.com',
        subject: 'Re: Quick note',
        text: 'STOP',
        inReplyTo: out4.rfcMessageId,
      },
      { 'x-homou-webhook-secret': webhookSecret },
    )
    expect(await r4.json()).toMatchObject({ ok: true, status: 'stored' })
    await eventsSettled()
    expect(sendOf(out4.id).unsubscribedAt).toBeGreaterThan(0)
    expect(findContact(c4.id)?.dnd.email).toBe(true)
    expect(neverEmail(c4.id, 'stopme@client.test')).toBe('unsubscribed')

    // 5. Resend email.delivered + email.bounced webhook events
    const c5 = person('bounced@client.test')
    const out5 = await campaign(c5.id, resendBoxId)
    expect(out5.providerId).toBeTruthy()
    const delivRes = await postWebhook(
      resendBoxId,
      { type: 'email.delivered', data: { email_id: out5.providerId } },
      { 'x-homou-webhook-secret': webhookSecret },
    )
    expect(await delivRes.json()).toEqual({ ok: true, event: 'email.delivered' })
    expect(db.select().from(messages).where(eq(messages.id, out5.id)).get()?.status).toBe('delivered')

    const bounceRes = await postWebhook(
      resendBoxId,
      {
        type: 'email.bounced',
        data: { email_id: out5.providerId, bounce: { type: 'Permanent', subType: 'General', message: 'User unknown' } },
      },
      { 'x-homou-webhook-secret': webhookSecret },
    )
    expect(await bounceRes.json()).toEqual({ ok: true, event: 'email.bounced' })
    await eventsSettled()
    expect(db.select().from(messages).where(eq(messages.id, out5.id)).get()).toMatchObject({ status: 'failed', error: expect.stringMatching(/came back/) })
    expect(sendOf(out5.id).bouncedAt).toBeGreaterThan(0)
    expect(findContact(c5.id)?.emailStatus).toBe('invalid')
    expect(neverEmail(c5.id, 'bounced@client.test')).toBe('bounced')

    // 6. RFC 5322 DSN multipart/report bounce via Cloudflare Worker { raw }
    const c6 = person('dsnbounce@client.test')
    const out6 = await campaign(c6.id, resendBoxId)
    const dsnRaw = [
      'From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>',
      'To: alex@sales.example.com',
      'Subject: Delivery Status Notification (Failure)',
      `In-Reply-To: ${out6.rfcMessageId}`,
      `X-Failed-Recipients: ${c6.email}`,
      'Content-Type: multipart/report; boundary="dsn"; report-type=delivery-status',
      '',
      '--dsn',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Your message could not be delivered.',
      '--dsn',
      'Content-Type: message/delivery-status',
      '',
      `Final-Recipient: rfc822; ${c6.email}`,
      'Action: failed',
      'Status: 5.1.1',
      '--dsn--',
    ].join('\r\n')
    const dsnRes = await postWebhook(resendBoxId, { raw: dsnRaw }, { 'x-homou-webhook-secret': webhookSecret })
    expect(await dsnRes.json()).toMatchObject({ ok: true, status: 'bounced' })
    await eventsSettled()
    expect(db.select().from(messages).where(eq(messages.id, out6.id)).get()).toMatchObject({ status: 'failed', error: expect.stringMatching(/does not exist/) })
    expect(sendOf(out6.id).bouncedAt).toBeGreaterThan(0)
    expect(findContact(c6.id)?.emailStatus).toBe('invalid')
    expect(neverEmail(c6.id, 'dsnbounce@client.test')).toBe('bounced')
  })
})

describe('Generic SMTP / IMAP provider', () => {
  let smtpBoxId = ''
  const smtpSent: SmtpSendInput[] = []

  it('validates config, redacts secrets, sends MIME over SMTP, rotates credentials, and polls IMAP', async () => {
    // Rejects invalid port / missing required fields
    const badPort = await req('POST', '/mailboxes/connect', {
      provider: 'smtp',
      email: 'sam@mail.example.com',
      smtp: { host: 'smtp.mail.example.com', port: 99999, secure: true, user: 'sam@mail.example.com' },
      smtpPass: FAKE_SMTP_PASS,
    })
    expect(badPort.status).toBe(400)

    // Rejects when SMTP verify fails
    useFakeSmtpImap({
      verifySmtp: async () => { throw Object.assign(new Error('Invalid login'), { responseCode: 535, code: 'EAUTH' }) },
    })
    const authFail = await req('POST', '/mailboxes/connect', {
      provider: 'smtp',
      email: 'sam@mail.example.com',
      smtp: { host: 'smtp.mail.example.com', port: 465, secure: true, user: 'sam@mail.example.com' },
      smtpPass: FAKE_SMTP_PASS,
    })
    expect(authFail.status).toBe(400)
    expect((await authFail.json()).error).toMatch(/did not accept the saved username or password/)

    // Succeeds when SMTP + IMAP verify pass
    let polledItems: ImapFetched[] = []
    let smtpShouldFailAuth = false
    useFakeSmtpImap({
      verifySmtp: async () => {},
      verifyImap: async () => ({ uidValidity: 42, uidNext: 101 }),
      sendSmtp: async (_cfg, _pass, mail) => {
        if (smtpShouldFailAuth) throw Object.assign(new Error('535 Authentication failed'), { responseCode: 535, code: 'EAUTH' })
        smtpSent.push(mail)
        return { messageId: `<smtp-${smtpSent.length}@mail.example.com>` }
      },
      pollImap: async (_cfg, _pass, cursor) => ({
        uidValidity: 42,
        lastUid: Math.max(cursor.lastUid ?? 100, ...polledItems.map(i => i.uid)),
        messages: polledItems,
      }),
    })

    const res = await req('POST', '/mailboxes/connect', {
      provider: 'smtp',
      email: 'sam@mail.example.com',
      name: 'Sam Bridge',
      smtp: { host: '127.0.0.1', port: 1025, secure: false, user: 'sam@mail.example.com', rejectUnauthorized: false },
      smtpPass: FAKE_SMTP_PASS,
      imap: { host: '127.0.0.1', port: 1143, secure: false, user: 'sam@mail.example.com', mailbox: 'INBOX', rejectUnauthorized: false },
      imapPass: FAKE_IMAP_PASS,
      inbound: 'imap',
    })
    expect(res.status).toBe(200)
    const { mailbox } = await res.json() as { mailbox: MailboxView }
    smtpBoxId = mailbox.id
    expect(mailbox).toMatchObject({
      email: 'sam@mail.example.com',
      provider: 'smtp',
      inbound: 'imap',
      connected: true,
      config: {
        smtp: { host: '127.0.0.1', port: 1025, secure: false, user: 'sam@mail.example.com' },
        imap: { host: '127.0.0.1', port: 1143, secure: false, user: 'sam@mail.example.com', uidValidity: 42, lastUid: 100 },
      },
    })

    // Verify zero password leakage in DB row, settings plaintext, or API responses
    const boxRow = db.select().from(mailboxes).where(eq(mailboxes.id, smtpBoxId)).get()!
    expect(JSON.stringify(boxRow)).not.toContain(FAKE_SMTP_PASS)
    expect(JSON.stringify(boxRow)).not.toContain(FAKE_IMAP_PASS)
    expect(JSON.stringify(db.select().from(settings).all())).not.toContain(FAKE_SMTP_PASS)
    expect(JSON.stringify(db.select().from(settings).all())).not.toContain(FAKE_IMAP_PASS)
    expect(JSON.stringify(await json('GET', '/mailboxes'))).not.toContain(FAKE_SMTP_PASS)

    // Send outbound email via SMTP and verify RFC 5322 MIME headers
    const c = person('imap-lead@client.test')
    const out = await campaign(c.id, smtpBoxId, { subject: 'SMTP Hello', body: 'Testing SMTP' })
    expect(out).toMatchObject({ status: 'sent', provider: 'smtp', mailboxId: smtpBoxId, fromAddress: 'sam@mail.example.com' })
    expect(smtpSent).toHaveLength(1)
    const mimeStr = smtpSent[0].raw.toString('utf8')
    expect(mimeStr).toContain('From: Sam Bridge <sam@mail.example.com>')
    expect(mimeStr).toContain(`Message-ID: ${out.rfcMessageId}`)
    expect(mimeStr.toLowerCase()).toContain(`x-crm-id: ${out.rfcMessageId!.toLowerCase()}`)
    expect(mimeStr).toContain('Testing SMTP')

    // SMTP auth failure sets fix: 'credentials', and PATCH /:id/credentials clears it
    smtpShouldFailAuth = true
    const failed = await campaign(person().id, smtpBoxId)
    expect(failed.status).toBe('failed')
    expect(listMailboxes().find(m => m.id === smtpBoxId)).toMatchObject({ fix: 'credentials', problem: expect.stringMatching(/did not accept/) })

    smtpShouldFailAuth = false
    const updated = await json<{ mailbox: MailboxView }>('PATCH', `/mailboxes/${smtpBoxId}/credentials`, { smtpPass: 'new_smtp_fake_pass_789' })
    expect(updated.mailbox.fix).toBeNull()
    expect(updated.mailbox.problem).toBeNull()

    // Poll IMAP and verify reply ingestion, \Deleted skip, and UID cursor advancement
    const replyRaw = Buffer.from(
      [
        'From: IMAP Lead <imap-lead@client.test>',
        'To: sam@mail.example.com',
        'Subject: Re: SMTP Hello',
        'Message-ID: <imap-reply-101@client.test>',
        `In-Reply-To: ${out.rfcMessageId}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Got your SMTP email!',
      ].join('\r\n'),
      'utf8',
    )
    const deletedRaw = Buffer.from(
      'From: imap-lead@client.test\r\nTo: sam@mail.example.com\r\nSubject: Deleted\r\nMessage-ID: <del@client.test>\r\n\r\nSkip me',
      'utf8',
    )
    polledItems = [
      { uid: 101, date: Date.now(), flags: ['\\Seen'], raw: replyRaw },
      { uid: 102, date: Date.now(), flags: ['\\Deleted'], raw: deletedRaw },
    ]
    await pollImapMailbox(smtpBoxId)
    await eventsSettled()

    expect(mailOf(c.id).map(m => [m.direction, m.body])).toEqual([['out', 'Testing SMTP'], ['in', 'Got your SMTP email!']])
    expect(sendOf(out.id).repliedAt).toBeGreaterThan(0)
    expect(db.select().from(mailboxes).where(eq(mailboxes.id, smtpBoxId)).get()?.config?.imap?.lastUid).toBe(102)
  })

  it('speaks RFC 3501 over a local loopback TCP IMAP server (CAPABILITY, LOGIN, SELECT, UID SEARCH, UID FETCH literal)', async () => {
    const rawMsg = Buffer.from(
      [
        'From: Loopback User <loop@client.test>',
        'To: sam@mail.example.com',
        'Subject: Loopback IMAP test',
        'Message-ID: <loop-1@client.test>',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Hello over raw TCP IMAP!',
      ].join('\r\n'),
      'utf8',
    )
    const commands: string[] = []
    const server = net.createServer(sock => {
      sock.write('* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] Mock IMAP ready\r\n')
      let buf = ''
      sock.on('data', chunk => {
        buf += chunk.toString('latin1')
        let idx: number
        while ((idx = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, idx)
          buf = buf.slice(idx + 2)
          const [, tag, rest] = /^(\S+)\s+(.*)$/.exec(line) ?? []
          if (!tag) continue
          commands.push(rest)
          if (/^CAPABILITY/i.test(rest)) {
            sock.write(`* CAPABILITY IMAP4rev1\r\n${tag} OK CAPABILITY completed\r\n`)
          } else if (/^LOGIN\b/i.test(rest)) {
            sock.write(`${tag} OK LOGIN completed\r\n`)
          } else if (/^SELECT\b/i.test(rest)) {
            sock.write(`* 1 EXISTS\r\n* OK [UIDVALIDITY 777] UIDs valid\r\n* OK [UIDNEXT 12] Predicted next UID\r\n${tag} OK [READ-WRITE] SELECT completed\r\n`)
          } else if (/^UID SEARCH\b/i.test(rest)) {
            sock.write(`* SEARCH 11\r\n${tag} OK UID SEARCH completed\r\n`)
          } else if (/^UID FETCH\b/i.test(rest)) {
            sock.write(`* 1 FETCH (UID 11 FLAGS (\\Seen) INTERNALDATE "01-Dec-2025 12:00:00 +0000" BODY[] {${rawMsg.byteLength}}\r\n`)
            sock.write(rawMsg)
            sock.write(`\r\n)\r\n${tag} OK UID FETCH completed\r\n`)
          } else if (/^LOGOUT/i.test(rest)) {
            sock.write(`* BYE Logging out\r\n${tag} OK LOGOUT completed\r\n`)
            sock.end()
          } else {
            sock.write(`${tag} BAD Unknown command\r\n`)
          }
        }
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as net.AddressInfo

    try {
      const cfg = { host: '127.0.0.1', port, secure: false, user: 'sam@mail.example.com', mailbox: 'INBOX' }
      const info = await verifyImap(cfg, 'loop-pass')
      expect(info).toEqual({ uidValidity: 777, uidNext: 12 })

      const res = await pollImap(cfg, 'loop-pass', { uidValidity: 777, lastUid: 10 })
      expect(res.uidValidity).toBe(777)
      expect(res.lastUid).toBe(11)
      expect(res.messages).toHaveLength(1)
      const parsed = parseMime(res.messages[0].raw)
      expect(parsed.subject).toBe('Loopback IMAP test')
      expect(parsed.text).toBe('Hello over raw TCP IMAP!')
      expect(commands.some(c => c.startsWith('UID SEARCH UID 11:*'))).toBe(true)
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })

  it('removes provider mailbox and wipes encrypted secrets on disconnect', async () => {
    expect((await req('DELETE', `/mailboxes/${smtpBoxId}`)).status).toBe(200)
    expect(db.select().from(settings).where(eq(settings.key, `mailbox_secret_${smtpBoxId}`)).get()).toBeUndefined()
    expect(listMailboxes().some(m => m.id === smtpBoxId)).toBe(false)
  })
})
