import http from 'node:http'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readSaid } from '../shared/calls.ts'
import { app } from '../server/app.ts'
import { calls, db, messages, sqlite } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent, type CrmEvent } from '../server/lib/bus.ts'
import { duty } from '../server/lib/duty.ts'
import { ruleOf } from '../server/lib/rights.ts'
import { removeSetting, setSetting } from '../server/lib/settings.ts'
import { checkBlueboxHealth, DEFAULT_BLUEBOX_URL, validateBlueboxUrl } from '../server/providers/bluebox-calls.ts'
import { syncBlueboxOnce } from '../server/providers/bluebox-sync.ts'
import { activeCallProvider } from '../server/providers/call-provider.ts'
import { changeState, timing as twilioTiming, useFakeTwilio } from '../server/providers/twilio-api.ts'
import { syncNow as syncTwilioNow } from '../server/providers/twilio-sync.ts'
import { createContact, updateContact } from '../server/services/contacts.ts'
import { isLocalSetting, shareSetting } from '../server/sync/tables.ts'
import { SID, startFakeTwilio, TOKEN } from './fake-twilio.ts'

type RecordedAction = {
  action: string
  payload: Record<string, unknown> | undefined
  consoleHeader: string | undefined
}

type MockBlueboxCall = {
  callId: string
  destination: string
  voiceId: string
  mode: 'Rehearsal' | 'MacContinuity' | 'Carrier'
  status: string
  recordRequested: boolean
  turnCount: number
}

type MockBlueboxTurn = {
  turnId: string
  callId: string
  speaker: 'TurnCaller' | 'TurnAgent' | 'TurnSystem'
  text: string
  timestamp: string
}

async function startFakeBluebox() {
  let seq = 0
  const state = {
    posture: 'Supervised' as 'LocalSafe' | 'Supervised' | 'LiveAutonomous',
    killSwitch: false,
    daemonStatus: 'DaemonReady',
    calls: [] as MockBlueboxCall[],
    transcripts: {} as Record<string, MockBlueboxTurn[]>,
    actions: [] as RecordedAction[],
    requests: [] as { method: string; url: string }[],
  }

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET'
    const url = req.url ?? '/'
    state.requests.push({ method, url })

    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')

    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }

    if (method === 'GET' && url === '/health') {
      const activeCalls = state.calls.filter(c => !['CallCompleted', 'CallEnded', 'CallFailed', 'CallKilled'].includes(c.status)).length
      return send(200, {
        ok: true,
        service: 'bluebox',
        version: '0.1.0',
        daemonStatus: state.daemonStatus,
        posture: state.posture,
        killSwitch: state.killSwitch,
        activeVoices: 2,
        activeCalls,
        audioLeaseOwner: '',
        activePairingTokens: 0,
      })
    }

    if (method === 'GET' && url === '/api/console/snapshot') {
      return send(200, {
        mode: 'live',
        version: '0.1.0',
        baseUrl: `http://127.0.0.1:${port}`,
        policy: { posture: state.posture, killSwitch: state.killSwitch },
        call: {
          callIds: state.calls.map(c => c.callId),
          calls: state.calls,
        },
        metadata: {
          transcripts: state.transcripts,
          lastNotice: '',
          counter: seq,
        },
      })
    }

    if (method === 'POST' && url === '/api/console/action') {
      const consoleHeader = typeof req.headers['x-bluebox-console'] === 'string' ? req.headers['x-bluebox-console'] : undefined
      if (consoleHeader !== '1') {
        return send(403, { ok: false, error: 'forbidden', message: 'Missing required X-Bluebox-Console: 1 header' })
      }
      const parsed = JSON.parse(raw || '{}') as { action?: string; payload?: Record<string, unknown> }
      const action = String(parsed.action ?? '')
      state.actions.push({ action, payload: parsed.payload, consoleHeader })

      if (action === 'prepareCall') {
        seq++
        const mode = (parsed.payload?.mode as MockBlueboxCall['mode']) ?? 'Rehearsal'
        const callId = `${mode === 'Rehearsal' ? 'rehearsal' : 'call'}-${Date.now()}-${seq}`
        state.calls.push({
          callId,
          destination: String(parsed.payload?.destination ?? ''),
          voiceId: String(parsed.payload?.voiceId ?? 'paradee-default'),
          mode,
          status: 'CallPrepared',
          recordRequested: parsed.payload?.recordRequested === true,
          turnCount: 0,
        })
        return send(200, {
          mode: 'live',
          policy: { posture: state.posture, killSwitch: state.killSwitch },
          call: { callIds: state.calls.map(c => c.callId), calls: state.calls },
          metadata: { transcripts: state.transcripts, lastNotice: `Prepared ${callId}`, counter: seq },
        })
      }

      return send(400, { ok: false, error: 'unknown_action', message: `Unsupported action ${action}` })
    }

    send(404, { ok: false, error: 'not_found' })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    state,
    reset() {
      state.posture = 'Supervised'
      state.killSwitch = false
      state.daemonStatus = 'DaemonReady'
      state.calls.length = 0
      state.transcripts = {}
      state.actions.length = 0
      state.requests.length = 0
    },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

const req = (method: string, path: string, body?: unknown) =>
  app.request(`http://localhost:4747/api/phone${path}`, {
    method,
    headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { door: 'home' })

const apiJson = async (method: string, path: string, body?: unknown) => {
  const res = await req(method, path, body)
  return { status: res.status, body: await res.json() as Record<string, any> }
}

let fakeBluebox: Awaited<ReturnType<typeof startFakeBluebox>>
let fakeTwilio: Awaited<ReturnType<typeof startFakeTwilio>>
let phoneSeq = 0
const nextPhone = () => `+1415555${String(1000 + ++phoneSeq)}`
const events: CrmEvent[] = []
const LINE = '+14155550199'

beforeAll(async () => {
  seed()
  onEvent(e => { events.push(e) })
  Object.assign(twilioTiming, { buildPoll: 1, lookups: [5, 5], sendTimeout: 300, retry: 1 })
  fakeBluebox = await startFakeBluebox()
  fakeTwilio = await startFakeTwilio()
  useFakeTwilio(fakeTwilio.url)
})

beforeEach(async () => {
  fakeBluebox.reset()
  await fakeTwilio.close()
  fakeTwilio = await startFakeTwilio()
  useFakeTwilio(fakeTwilio.url)
  for (const key of ['bluebox_enabled', 'bluebox_url', 'bluebox_mode', 'bluebox_voice_id', 'phone', 'phone_sync', 'phone_texting', 'phone_pictures', 'phone_settings', 'practice_mode']) {
    removeSetting(key)
  }
  db.delete(calls).run()
  duty.asleep = () => false
  delete process.env.CRM_HOST
  await eventsSettled()
  events.length = 0
})

afterAll(async () => {
  duty.asleep = () => false
  delete process.env.CRM_HOST
  await fakeBluebox.close()
  await fakeTwilio.close()
})

async function connectTwilioLine() {
  const number = fakeTwilio.addNumber(LINE)
  await apiJson('POST', '/connect', { accountSid: SID, authToken: TOKEN })
  const used = await apiJson('POST', '/use', { sid: number.sid, takeOver: true })
  expect(used.status).toBe(200)
  changeState(s => { for (const l of s.lines) l.readyAt = Date.now() - 600_000 })
  fakeTwilio.requests.length = 0
  return number
}

describe('Bluebox local-only settings and loopback SSRF protection', () => {
  it('marks all bluebox_* settings as strictly local-only so they never sync to Supabase', () => {
    for (const key of ['bluebox_enabled', 'bluebox_url', 'bluebox_mode', 'bluebox_voice_id']) {
      expect(isLocalSetting(key), key).toBe(true)
      expect(shareSetting({ key, value: 'x', secret: 0 }), key).toBeNull()
    }
  })

  it('accepts strictly loopback http URLs with explicit ports and rejects non-loopback SSRF URLs', async () => {
    expect(validateBlueboxUrl(DEFAULT_BLUEBOX_URL)).toBe('http://127.0.0.1:4290')
    expect(validateBlueboxUrl('http://localhost:4290/')).toBe('http://localhost:4290')
    expect(validateBlueboxUrl(`http://127.0.0.1:${fakeBluebox.port}`)).toBe(fakeBluebox.url)

    const badUrls = [
      'https://127.0.0.1:4290',
      'http://169.254.169.254:4290',
      'http://169.254.169.254:80',
      'http://10.0.0.1:4290',
      'http://192.168.1.50:4290',
      'http://127.0.0.2:4290',
      'http://0.0.0.0:4290',
      'http://example.com:4290',
      'http://localhost.example.com:4290',
      'http://user:pass@127.0.0.1:4290',
      'http://127.0.0.1:4290/api/console/action',
      'http://127.0.0.1:4290?foo=bar',
      'http://127.0.0.1',
      'http://localhost',
      'file:///etc/passwd',
      'not-a-url',
    ]
    for (const url of badUrls) {
      expect(() => validateBlueboxUrl(url), url).toThrow()
      const res = await apiJson('POST', '/bluebox', { enabled: true, url })
      expect(res.status, url).toBe(400)
      expect(res.body.code, url).toBe('invalid_url')
    }
    // Failed SSRF saves must never enable Bluebox.
    const status = await apiJson('GET', '/bluebox')
    expect(status.body).toMatchObject({ enabled: false, url: DEFAULT_BLUEBOX_URL, mode: 'Rehearsal' })
  })
})

describe('Bluebox settings, health, and CallProvider routing', () => {
  it('tests and saves loopback settings, reports live health/posture, and updates /phone/ready', async () => {
    const initialReady = await apiJson('GET', '/ready')
    expect(initialReady.status).toBe(200)
    expect(initialReady.body).toMatchObject({ connected: false, transport: 'manual', provider: null })

    // Test connection without saving first.
    const tested = await apiJson('POST', '/bluebox', { test: true, url: fakeBluebox.url })
    expect(tested.status).toBe(200)
    expect(tested.body).toMatchObject({
      enabled: false,
      url: fakeBluebox.url,
      mode: 'Rehearsal',
      available: true,
      health: {
        ok: true,
        online: true,
        posture: 'Supervised',
        killSwitch: false,
        daemonStatus: 'DaemonReady',
        activeCalls: 0,
        consoleUrl: `${fakeBluebox.url}/console`,
      },
    })
    // Unsaved test did not enable Bluebox.
    expect((await apiJson('GET', '/ready')).body.transport).toBe('manual')

    // Save Bluebox enabled in MacContinuity mode with voiceId.
    const saved = await apiJson('POST', '/bluebox', { enabled: true, url: fakeBluebox.url, mode: 'MacContinuity', voiceId: 'paradee-warm' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ enabled: true, url: fakeBluebox.url, mode: 'MacContinuity', voiceId: 'paradee-warm', health: { ok: true, online: true, posture: 'Supervised' } })

    const ready = await apiJson('GET', '/ready')
    expect(ready.body).toMatchObject({
      connected: true,
      transport: 'bluebox_local',
      provider: 'bluebox',
      capabilities: { webrtc: false, handover: false, numberProvisioning: false, localRelay: true },
      bluebox: { enabled: true, mode: 'MacContinuity', url: fakeBluebox.url, consoleUrl: `${fakeBluebox.url}/console`, available: true },
    })
    expect(activeCallProvider()?.name).toBe('bluebox')
  })

  it('enforces owner prove on POST /phone/bluebox with zero new open rules', () => {
    expect(ruleOf('POST', '/phone/bluebox')).toMatchObject({ rights: ['owner'], mark: 'prove' })
    expect(ruleOf('GET', '/phone/bluebox')).toMatchObject({ rights: ['any'] })
    expect(ruleOf('GET', '/phone/ready')).toMatchObject({ rights: ['any'] })
  })

  it('reports offline gracefully when Bluebox daemon is unreachable', async () => {
    const health = await checkBlueboxHealth('http://127.0.0.1:1')
    expect(health).toMatchObject({ ok: false, online: false, posture: null, killSwitch: false, daemonStatus: null, activeCalls: 0, consoleUrl: 'http://127.0.0.1:1/console' })
  })
})

describe('Human Airgap dialing, CRM checks, and callSid validation', () => {
  it('prepares Bluebox calls via prepareCall only (never approveAndDial), logs call in Homou, and enforces CRM rules', async () => {
    await apiJson('POST', '/bluebox', { enabled: true, url: fakeBluebox.url, mode: 'MacContinuity', voiceId: 'paradee-warm' })
    const contact = createContact({ name: 'Maya Bluebox', phone: nextPhone() })

    const dialed = await apiJson('POST', '/dial', { phone: contact.phone, contactId: contact.id, recordRequested: false })
    expect(dialed.status).toBe(200)
    expect(dialed.body).toMatchObject({
      phone: contact.phone,
      contactId: contact.id,
      name: 'Maya Bluebox',
      connected: true,
      practice: false,
      transport: 'bluebox_local',
      from: null,
      mode: 'MacContinuity',
      posture: 'Supervised',
      requiresHumanApproval: true,
      consoleUrl: `${fakeBluebox.url}/console`,
    })
    expect(dialed.body.callId).toMatch(/^call-/)
    expect(dialed.body.recordId).toBeTypeOf('string')

    // Strictly Human Airgap: ONLY prepareCall sent with X-Bluebox-Console: 1, NEVER approveAndDial.
    expect(fakeBluebox.state.actions).toHaveLength(1)
    expect(fakeBluebox.state.actions[0]).toEqual({
      action: 'prepareCall',
      consoleHeader: '1',
      payload: { destination: contact.phone, voiceId: 'paradee-warm', mode: 'MacContinuity', recordRequested: false },
    })
    expect(fakeBluebox.state.actions.some(a => a.action === 'approveAndDial')).toBe(false)

    // Logged in Homou calls + messages tables with Bluebox callId and provider='bluebox'.
    const savedCall = db.select().from(calls).where(eq(calls.id, dialed.body.recordId)).get()!
    expect(savedCall).toMatchObject({
      contactId: contact.id,
      direction: 'out',
      providerSid: dialed.body.callId,
      status: 'ringing',
      fromNumber: null,
      toNumber: contact.phone,
    })
    const savedMsg = db.select().from(messages).where(eq(messages.id, savedCall.messageId)).get()!
    expect(savedMsg).toMatchObject({ channel: 'call', provider: 'bluebox', providerId: dialed.body.callId })

    // CRM guardrails stay shared (zero duplication): emergency, DND, sample all still enforced before touching Bluebox.
    const beforeCount = fakeBluebox.state.actions.length
    expect((await apiJson('POST', '/dial', { phone: '911' })).body).toMatchObject({ code: 'emergency' })
    const quiet = createContact({ name: 'Quiet Person', phone: nextPhone() })
    updateContact(quiet.id, { dnd: { call: true } })
    expect((await apiJson('POST', '/dial', { phone: quiet.phone })).body).toMatchObject({ code: 'dnd' })
    const sample = createContact({ name: 'Sample Person', phone: nextPhone(), sample: true })
    expect((await apiJson('POST', '/dial', { phone: sample.phone })).body).toMatchObject({ code: 'sample' })
    expect(fakeBluebox.state.actions).toHaveLength(beforeCount)

    // Bluebox allows international E.164, while forcing Twilio keeps US/Canada restriction and twilio_webrtc transport.
    const intl = await apiJson('POST', '/dial', { phone: '+442079460750' })
    expect(intl.status).toBe(200)
    expect(intl.body).toMatchObject({ transport: 'bluebox_local', phone: '+442079460750' })

    await connectTwilioLine()
    const forcedTwilio = await apiJson('POST', '/dial', { phone: contact.phone, contactId: contact.id, from: LINE })
    expect(forcedTwilio.status).toBe(200)
    expect(forcedTwilio.body).toMatchObject({ transport: 'twilio_webrtc', connected: true, from: LINE })
    const forcedTwilioIntl = await apiJson('POST', '/dial', { phone: '+442079460750', provider: 'twilio' })
    expect(forcedTwilioIntl.status).toBe(400)
    expect(forcedTwilioIntl.body.error).toMatch(/US and Canada/)
  })

  it('accepts both Twilio CA* and Bluebox call-/rehearsal- SIDs on POST /phone/calls while keeping handover CA*-only', async () => {
    const contact = createContact({ name: 'Sid Tester', phone: nextPhone() })
    const twilioSid = `CA${'a1b2c3d4'.repeat(4)}`
    const bbCallSid = 'call-1735258000000-42'
    const bbRehearsalSid = 'rehearsal-session_2026_01'

    for (const sid of [twilioSid, bbCallSid, bbRehearsalSid]) {
      const res = await apiJson('POST', '/calls', { phone: contact.phone, contactId: contact.id, direction: 'out', sid })
      expect(res.status, sid).toBe(200)
      expect(res.body.providerSid).toBe(sid)
    }

    for (const bad of ['invalid-sid', 'call-1', 'CA123', '../call-12345']) {
      expect((await apiJson('POST', '/calls', { phone: contact.phone, contactId: contact.id, direction: 'out', sid: bad })).status, bad).toBe(400)
    }

    // Handover routes stay strictly scoped to Twilio CA* SIDs.
    expect((await apiJson('POST', '/handover', { sid: bbCallSid, to: { phone: nextPhone() }, ask: false })).status).toBe(400)
  })
})

describe('twilio-sync isolation and bluebox-sync transcript ingestion', () => {
  it('keeps twilio-sync strictly scoped to CA* rows and never touches Bluebox call rows', async () => {
    await connectTwilioLine()
    await apiJson('POST', '/bluebox', { enabled: true, url: fakeBluebox.url, mode: 'Rehearsal' })

    const contact = createContact({ name: 'Sync Isolation', phone: nextPhone() })
    const dialed = await apiJson('POST', '/dial', { phone: contact.phone, contactId: contact.id })
    expect(dialed.status).toBe(200)
    const blueboxSid = dialed.body.callId as string

    // Inject both a legitimate Twilio CA* inbound call and a stray non-CA* call into fake Twilio's list.
    const caller = nextPhone()
    fakeTwilio.call(caller, LINE, 35)
    fakeTwilio.calls.unshift({
      sid: blueboxSid,
      parent_call_sid: null,
      from: caller,
      to: LINE,
      status: 'failed',
      duration: '0',
      start_time: new Date().toUTCString(),
      end_time: new Date().toUTCString(),
      date_created: new Date().toUTCString(),
      date_updated: new Date().toUTCString(),
    })

    await syncTwilioNow()

    // Bluebox call row was NOT overwritten by twilio-sync.
    const bbRow = db.select().from(calls).where(eq(calls.providerSid, blueboxSid)).get()!
    expect(bbRow.status).toBe('ringing')
    expect(bbRow.toNumber).toBe(contact.phone)
  })

  it('syncs completed Bluebox call turns into Homou calls table via writeSaid at $0 cloud STT cost and respects all gates', async () => {
    await apiJson('POST', '/bluebox', { enabled: true, url: fakeBluebox.url, mode: 'Rehearsal' })
    const contact = createContact({ name: 'Transcript Contact', phone: nextPhone() })
    const dialed = await apiJson('POST', '/dial', { phone: contact.phone, contactId: contact.id })
    expect(dialed.status).toBe(200)
    const callId = dialed.body.callId as string
    const recordId = dialed.body.recordId as string

    // Simulate Bluebox completing the call with System + Agent + Caller turns.
    const bbEntry = fakeBluebox.state.calls.find(c => c.callId === callId)!
    bbEntry.status = 'CallCompleted'
    bbEntry.turnCount = 3
    fakeBluebox.state.transcripts[callId] = [
      { turnId: 'turn-1', callId, speaker: 'TurnSystem', text: 'Rehearsal audio session live.', timestamp: '2026-12-27T00:00:00.000Z' },
      { turnId: 'turn-2', callId, speaker: 'TurnAgent', text: 'Hi, checking in about Thursday at 2pm.', timestamp: '2026-12-27T00:00:02.000Z' },
      { turnId: 'turn-3', callId, speaker: 'TurnCaller', text: 'Thursday at 2pm works great for me.', timestamp: '2026-12-27T00:00:14.000Z' },
    ]

    // Gate 1: asleep duty skips polling without making any HTTP request.
    fakeBluebox.state.requests.length = 0
    duty.asleep = () => true
    expect(await syncBlueboxOnce()).toEqual({ synced: 0 })
    expect(fakeBluebox.state.requests).toHaveLength(0)
    duty.asleep = () => false

    // Gate 2: hosted online (CRM_HOST) skips polling without making any HTTP request.
    process.env.CRM_HOST = 'cloudflare'
    expect(await syncBlueboxOnce()).toEqual({ synced: 0 })
    expect(fakeBluebox.state.requests).toHaveLength(0)
    delete process.env.CRM_HOST

    // Gate 3: bluebox_enabled = false skips polling without making any HTTP request.
    setSetting('bluebox_enabled', false)
    expect(await syncBlueboxOnce()).toEqual({ synced: 0 })
    expect(fakeBluebox.state.requests).toHaveLength(0)
    setSetting('bluebox_enabled', true)

    // Active local sync pulls snapshot and writes Homou transcript via writeSaid.
    const first = await syncBlueboxOnce()
    expect(first).toEqual({ synced: 1 })
    await eventsSettled()

    const updated = db.select().from(calls).where(eq(calls.id, recordId)).get()!
    expect(updated.status).toBe('completed')
    expect(updated.durationSec).toBe(12)
    expect(updated.transcript).toBe('[0:00] Us: Hi, checking in about Thursday at 2pm.\n[0:12] Them: Thursday at 2pm works great for me.')
    expect(readSaid(updated.transcript!)).toEqual([
      { at: 0, who: 'us', text: 'Hi, checking in about Thursday at 2pm.' },
      { at: 12, who: 'them', text: 'Thursday at 2pm works great for me.' },
    ])
    expect(events.some(e => e.type === 'call.completed' && e.contactId === contact.id)).toBe(true)

    // Second poll sees nothing pending (idempotent, zero extra network calls).
    fakeBluebox.state.requests.length = 0
    expect(await syncBlueboxOnce()).toEqual({ synced: 0 })
    expect(fakeBluebox.state.requests).toHaveLength(0)

    // Sanity: sqlite still open & healthy.
    expect(sqlite.open).toBe(true)
  })
})
