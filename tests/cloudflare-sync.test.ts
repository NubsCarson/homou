import { createHash } from 'node:crypto'
import http from 'node:http'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { TABLES as BOOKING_TABLES } from '../cloud/booking.ts'
import { forwardEdgeEvent, TABLES, type Env } from '../cloud/store.ts'
import worker from '../cloud/worker.ts'
import { app } from '../server/app.ts'
import { blocklist, contactLocks, contacts, db, syncLog } from '../server/db/index.ts'
import { createContact } from '../server/services/contacts.ts'
import { acquireLock, listLocks } from '../server/services/locks.ts'
import { block, digestOf, listBlocked } from '../server/services/never-email.ts'
import { clearCloudflareSync, DEFAULT_CF_SYNC_URL, decryptPayloadE2E, deriveCloudflareKeys, encryptPayloadE2E } from '../server/sync/cloudflare-do.ts'
import { fakeD1 } from './cloud-fake.ts'

const jsonReq = (method: string, path: string, body?: unknown) =>
  app.request(`http://localhost:4747${path}`, {
    method,
    headers: { host: 'localhost:4747', 'x-crm': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }, { door: 'home' })

type FakeState = {
  authHeader: string | null
  edgeHashHeader: string | null
  edgeRegisterCalls: { edgeAuthHash?: string }[]
  pushedOps: any[]
  pushedLeases: any[]
  edgeEvents: { path: string; auth: string | null; body: any }[]
  pullPayload: {
    headSeq: number
    ops: any[]
    suppressions: { targetHash: string; reason: string }[]
    leases: { targetKey: string; ownerId: string; fencingToken: number; expiresAt: number }[]
  }
}

let server: http.Server
let baseUrl: string
const state: FakeState = {
  authHeader: null,
  edgeHashHeader: null,
  edgeRegisterCalls: [],
  pushedOps: [],
  pushedLeases: [],
  edgeEvents: [],
  pullPayload: { headSeq: 0, ops: [], suppressions: [], leases: [] },
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const body = raw ? JSON.parse(raw) : null
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      state.authHeader = req.headers.authorization ?? null
      if (typeof req.headers['x-autogtm-edge-hash'] === 'string') state.edgeHashHeader = req.headers['x-autogtm-edge-hash']
      res.setHeader('content-type', 'application/json')

      if (req.method === 'POST' && url.pathname.endsWith('/edge/register')) {
        state.edgeRegisterCalls.push(body ?? {})
        res.end(JSON.stringify({ ok: true, edgeRegistered: true }))
        return
      }

      if (req.method === 'POST' && url.pathname.endsWith('/push')) {
        state.pushedOps.push(...(body?.ops ?? []))
        res.end(JSON.stringify({ ok: true, headSeq: state.pushedOps.length, accepted: (body?.ops ?? []).length, duplicates: 0 }))
        return
      }
      if (req.method === 'POST' && url.pathname.endsWith('/leases/acquire')) {
        state.pushedLeases.push(body)
        res.end(JSON.stringify({ ok: true, lease: { ...body, fencingToken: 1, expiresAt: Date.now() + 60_000 } }))
        return
      }
      if (req.method === 'GET' && url.pathname.endsWith('/pull')) {
        res.end(JSON.stringify({ ok: true, projectId: 'proj-example', ...state.pullPayload }))
        return
      }
      if (req.method === 'POST' && url.pathname.endsWith('/edge/events')) {
        state.edgeEvents.push({ path: url.pathname, auth: req.headers.authorization ?? null, body })
        res.end(JSON.stringify({ ok: true, headSeq: state.edgeEvents.length, accepted: true }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not_found' }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as { port: number }
  baseUrl = `http://127.0.0.1:${addr.port}`
})

afterAll(async () => {
  clearCloudflareSync()
  await new Promise<void>(resolve => server.close(() => resolve()))
})

beforeEach(() => {
  clearCloudflareSync()
  db.delete(syncLog).run()
  db.delete(contactLocks).run()
  db.delete(blocklist).run()
  state.authHeader = null
  state.edgeHashHeader = null
  state.edgeRegisterCalls = []
  state.pushedOps = []
  state.pushedLeases = []
  state.edgeEvents = []
  state.pullPayload = { headSeq: 0, ops: [], suppressions: [], leases: [] }
})

describe('Cloudflare ProjectSyncDO local-first sync adapter', () => {
  it('derives HKDF-SHA256 keys and encrypts/decrypts e2e1 AES-256-GCM payloads', () => {
    expect(DEFAULT_CF_SYNC_URL).toBe('https://autogtm.xyz')
    const keys = deriveCloudflareKeys('proj-example', 'example_sync_secret_key')
    expect(keys.authToken).toMatch(/^[a-f0-9]{64}$/)
    expect(keys.edgeToken).toMatch(/^[a-f0-9]{64}$/)
    expect(keys.e2eKey).toHaveLength(32)
    expect(keys.authToken).not.toBe(keys.edgeToken)

    const ct = encryptPayloadE2E({ first_name: 'Ada', email: 'ada@example.com' }, keys.e2eKey)
    expect(ct.startsWith('e2e1:')).toBe(true)
    expect(ct).not.toContain('ada@example.com')
    expect(JSON.parse(decryptPayloadE2E(ct, keys.e2eKey))).toEqual({ first_name: 'Ada', email: 'ada@example.com' })
  })

  it('pushes and pulls encrypted deltas, contact locks, and sticky never-email hashes over HTTP routes', async () => {
    const secret = 'example_project_secret_key_999'
    const keys = deriveCloudflareKeys('proj-example', secret)

    const cfgRes = await jsonReq('POST', '/api/sync/cloudflare/config', { projectId: 'proj-example', secretKey: secret, url: baseUrl, e2e: true })
    expect(cfgRes.status).toBe(200)
    const cfg = await cfgRes.json() as Record<string, unknown>
    expect(cfg).toMatchObject({ configured: true, url: baseUrl, projectId: 'proj-example', e2e: true })
    expect(cfg).not.toHaveProperty('secretKey')

    // Create local changes: a contact, an active lock, and a sticky blocklist entry.
    const contact = createContact({ firstName: 'Sync', lastName: 'Local', email: 'sync-local@example.com' })
    acquireLock({ targetKey: `contact:${contact.id}`, ownerId: 'agent-local', ttlSeconds: 180 })
    block(['never-contact@example.com'], 'unsubscribed', { sticky: true })

    const statusBefore = await (await jsonReq('GET', '/api/sync/cloudflare/status')).json() as { configured: boolean; pendingChanges: number; activeLocks: number; stickyBlocked: number }
    expect(statusBefore.configured).toBe(true)
    expect(statusBefore.pendingChanges).toBeGreaterThan(0)
    expect(statusBefore.activeLocks).toBe(1)
    expect(statusBefore.stickyBlocked).toBe(1)

    const pushRes = await jsonReq('POST', '/api/sync/cloudflare/push')
    expect(pushRes.status).toBe(200)
    const pushOut = await pushRes.json() as { ok: boolean; pushedOps: number; pushedLocks: number; pushedSuppressions: number }
    expect(pushOut.ok).toBe(true)
    expect(pushOut.pushedOps).toBeGreaterThan(0)
    expect(pushOut.pushedLocks).toBe(1)
    expect(pushOut.pushedSuppressions).toBe(1)
    expect(state.authHeader).toBe(`Bearer ${keys.authToken}`)
    expect(state.edgeHashHeader).toBe(createHash('sha256').update(keys.edgeToken, 'utf8').digest('hex'))

    // Verify contact op was E2E encrypted on the wire.
    const contactOp = state.pushedOps.find(o => o.entityTable === 'contacts' && o.entityId === contact.id)
    expect(contactOp).toBeTruthy()
    expect(contactOp.encrypted).toBe(true)
    expect(String(contactOp.ciphertext).startsWith('e2e1:')).toBe(true)
    expect(JSON.stringify(contactOp)).not.toContain('sync-local@example.com')

    // Verify remote pull decrypts e2e1 contact, applies sticky suppression, and applies remote lock.
    const remoteContactId = crypto.randomUUID()
    const remoteStopHash = digestOf('remote-stop@example.com')
    const remoteCiphertext = encryptPayloadE2E({
      id: remoteContactId,
      first_name: 'Remote',
      last_name: 'Peer',
      email: 'remote-peer@example.com',
      additional_emails: [],
      additional_phones: [],
      type: 'lead',
      dnd: {},
      ai_mode: 'suggest',
      custom: {},
      sample: false,
      created_at: Date.now(),
      updated_at: Date.now(),
    }, keys.e2eKey)

    state.pullPayload = {
      headSeq: 7,
      ops: [{ seq: 7, kind: 'patch', entityTable: 'contacts', entityId: remoteContactId, encrypted: true, ciphertext: remoteCiphertext }],
      suppressions: [{ targetHash: remoteStopHash, reason: 'unsubscribed' }],
      leases: [{ targetKey: `contact:${remoteContactId}`, ownerId: 'agent-remote', fencingToken: 3, expiresAt: Date.now() + 120_000 }],
    }

    const pullRes = await jsonReq('POST', '/api/sync/cloudflare/pull')
    expect(pullRes.status).toBe(200)
    const pullOut = await pullRes.json() as { ok: boolean; headSeq: number; appliedOps: number; appliedLocks: number; appliedSuppressions: number }
    expect(pullOut).toMatchObject({ ok: true, headSeq: 7, appliedOps: 1, appliedLocks: 1, appliedSuppressions: 1 })

    const pulledContact = db.select().from(contacts).where(eq(contacts.id, remoteContactId)).get()
    expect(pulledContact?.email).toBe('remote-peer@example.com')
    expect(listBlocked().some(b => b.digest === remoteStopHash && b.sticky === 1)).toBe(true)
    expect(listLocks({ targetKey: `contact:${remoteContactId}` })[0]?.ownerId).toBe('agent-remote')

    // Initial empty push registers edge auth hash via /edge/register.
    clearCloudflareSync()
    db.delete(blocklist).run()
    db.delete(contactLocks).run()
    db.delete(syncLog).run()
    await jsonReq('POST', '/api/sync/cloudflare/config', { projectId: 'proj-empty', secretKey: secret, url: baseUrl, e2e: false })
    db.delete(syncLog).run()
    const emptyPush = await jsonReq('POST', '/api/sync/cloudflare/push')
    expect(emptyPush.status).toBe(200)
    const emptyKeys = deriveCloudflareKeys('proj-empty', secret)
    expect(state.edgeRegisterCalls).toEqual([{ edgeAuthHash: createHash('sha256').update(emptyKeys.edgeToken, 'utf8').digest('hex') }])
  })

  it('forwards cloud/ edge unsubscribe events when EDGE_SYNC_URL and EDGE_SYNC_TOKEN are configured, and is a no-op when unset', async () => {
    const d1 = fakeD1()
    for (const sql of [...TABLES, ...BOOKING_TABLES]) d1.sqlite.exec(sql)

    const runWorker = async (env: Env, token: string) => {
      const jobs: Promise<unknown>[] = []
      const req = new Request(`https://go.example.com/u/${token}`, { method: 'POST', headers: { 'cf-connecting-ip': '198.51.100.42' } })
      const res = await worker.fetch(req, env, { waitUntil: p => { jobs.push(p) } })
      await Promise.all(jobs)
      return res
    }

    // Without optional edge sync env vars: zero forwarding calls, 200 OK.
    const plainEnv: Env = { DB: d1, SYNC_KEY: 'example-sync-key', SIGN_KEY: 'example-sign-key' }
    const res1 = await runWorker(plainEnv, 'exampletoken12345')
    expect(res1.status).toBe(200)
    expect(state.edgeEvents).toHaveLength(0)

    // With optional EDGE_SYNC_URL + EDGE_SYNC_TOKEN + PROJECT_ID: forwards unsubscribe via ctx.waitUntil.
    const syncEnv: Env = {
      DB: d1,
      SYNC_KEY: 'example-sync-key',
      SIGN_KEY: 'example-sign-key',
      EDGE_SYNC_URL: baseUrl,
      EDGE_SYNC_TOKEN: 'example_edge_token_abc',
      PROJECT_ID: 'proj-example',
    }
    const res2 = await runWorker(syncEnv, 'exampletoken67890')
    expect(res2.status).toBe(200)
    expect(state.edgeEvents).toHaveLength(1)
    expect(state.edgeEvents[0]).toMatchObject({
      path: '/v2/workspaces/proj-example/edge/events',
      auth: 'Bearer example_edge_token_abc',
      body: {
        eventId: 'unsubscribe:exampletoken67890',
        kind: 'unsubscribe',
        targetHash: digestOf('exampletoken67890'),
        reason: 'unsubscribed',
      },
    })

    // Booking edge forwarding via ctx.waitUntil also posts to the ProjectSyncDO edge events endpoint.
    const bookingJobs: Promise<unknown>[] = []
    forwardEdgeEvent(syncEnv, { waitUntil: p => { bookingJobs.push(p) } }, 'booking', { eventId: 'booking:appt-1:1', payload: { action: 'booked', id: 'appt-1', email: 'guest@example.com' } })
    await Promise.all(bookingJobs)
    expect(state.edgeEvents).toHaveLength(2)
    expect(state.edgeEvents[1]).toMatchObject({
      path: '/v2/workspaces/proj-example/edge/events',
      auth: 'Bearer example_edge_token_abc',
      body: {
        eventId: 'booking:appt-1:1',
        kind: 'booking',
        payload: { action: 'booked', id: 'appt-1', email: 'guest@example.com' },
      },
    })
  })
})
