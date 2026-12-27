import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { asc, eq, gt, lte } from 'drizzle-orm'
import { blocklist, contactLocks, db, sqlite, syncLog, syncState } from '../db/index.ts'
import { changed, onTopics } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { AppError } from '../lib/errors.ts'
import { getSetting, removeSetting, setSecret, setSetting } from '../lib/settings.ts'
import { upsertRemoteLock } from '../services/locks.ts'
import { block, digestOf } from '../services/never-email.ts'
import { byKey, fromWire, isLocalSetting, logEverything, orderOf, partsOf, PAUSE, tableOf, topicsOf, toWire, watchChanges, type Table, type Wire } from './tables.ts'

export const DEFAULT_CF_SYNC_URL = process.env.CRM_CLOUDFLARE_SYNC_URL?.trim() || 'https://sync.homou.io'
const CONFIG_KEY = 'cf_sync'
const SECRET_KEY = 'cf_sync_secret'

export type CloudflareSyncConfig = {
  url: string
  projectId: string
  e2e: boolean
  deviceId: string
  cursor: number
  lastPushAt: number | null
  lastPullAt: number | null
  lastError: string | null
}

export type DerivedSyncKeys = {
  authToken: string
  e2eKey: Uint8Array
  edgeToken: string
}

/** Derives project-scoped auth, E2E encryption, and edge tokens with HKDF-SHA256 (ProjectSyncDO wire-protocol info strings). */
export function deriveCloudflareKeys(projectId: string, secretKey: string): DerivedSyncKeys {
  const ikm = Buffer.from(secretKey, 'utf8')
  const salt = Buffer.from(projectId, 'utf8')
  const authToken = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('autogtm-v2-auth', 'utf8'), 32)).toString('hex')
  const e2eKey = new Uint8Array(hkdfSync('sha256', ikm, salt, Buffer.from('autogtm-v2-e2e', 'utf8'), 32))
  const edgeToken = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('autogtm-v2-edge', 'utf8'), 32)).toString('hex')
  return { authToken, e2eKey, edgeToken }
}

/** Encrypts a JSON payload with AES-256-GCM using the `e2e1:<iv>:<tag>:<ciphertext>` wire format. */
export function encryptPayloadE2E(payload: unknown, e2eKey: Uint8Array): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', e2eKey, iv)
  const plaintext = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `e2e1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
}

/** Decrypts an `e2e1:<iv>:<tag>:<ciphertext>` AES-256-GCM payload. */
export function decryptPayloadE2E(ciphertext: string, e2eKey: Uint8Array): string {
  const parts = ciphertext.split(':')
  if (parts.length !== 4 || parts[0] !== 'e2e1') throw new AppError('Invalid encrypted sync payload')
  const iv = Buffer.from(parts[1] ?? '', 'base64')
  const tag = Buffer.from(parts[2] ?? '', 'base64')
  const data = Buffer.from(parts[3] ?? '', 'base64')
  const decipher = createDecipheriv('aes-256-gcm', e2eKey, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}

const normalizeUrl = (url?: string | null) => (url?.trim() || DEFAULT_CF_SYNC_URL).replace(/\/+$/, '')

function loadConfig(): CloudflareSyncConfig | null {
  return getSetting<CloudflareSyncConfig>(CONFIG_KEY)
}

export function isCloudflareSyncConfigured(): boolean {
  return !!(loadConfig() && getSetting<string>(SECRET_KEY))
}

export function getCloudflareSyncConfig() {
  const cfg = loadConfig(), hasSecret = !!getSetting<string>(SECRET_KEY)
  if (!cfg || !hasSecret) {
    return { configured: false, url: DEFAULT_CF_SYNC_URL, projectId: null as string | null, e2e: false, deviceId: null as string | null }
  }
  return { configured: true, url: cfg.url, projectId: cfg.projectId, e2e: cfg.e2e, deviceId: cfg.deviceId }
}

export function configureCloudflareSync(input: { projectId: string; secretKey?: string; url?: string; e2e?: boolean }) {
  const projectId = input.projectId.trim()
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(projectId)) throw new AppError('Give a valid project id')
  const existing = loadConfig()
  const secretKey = input.secretKey?.trim() || getSetting<string>(SECRET_KEY)
  if (!secretKey) throw new AppError('Provide a secret key to set up sync')
  const url = normalizeUrl(input.url ?? existing?.url)
  if (!/^https?:\/\/\S+$/i.test(url)) throw new AppError('Give a valid sync URL')
  const next: CloudflareSyncConfig = {
    url,
    projectId,
    e2e: input.e2e ?? existing?.e2e ?? false,
    deviceId: existing?.deviceId ?? `homou-${randomUUID().slice(0, 12)}`,
    cursor: existing?.projectId === projectId ? existing.cursor : 0,
    lastPushAt: existing?.projectId === projectId ? existing.lastPushAt : null,
    lastPullAt: existing?.projectId === projectId ? existing.lastPullAt : null,
    lastError: null,
  }
  const isNewProject = existing?.projectId !== projectId
  setSetting(CONFIG_KEY, next)
  setSecret(SECRET_KEY, secretKey)
  watchChanges()
  if (isNewProject) logEverything()
  changed('settings', 'cf-sync')
  if (bgActive) scheduleDebouncedPush()
  return getCloudflareSyncConfig()
}

export function clearCloudflareSync() {
  removeSetting(CONFIG_KEY)
  removeSetting(SECRET_KEY)
  changed('settings', 'cf-sync')
  return getCloudflareSyncConfig()
}

export function getCloudflareSyncStatus() {
  const cfg = loadConfig(), hasSecret = !!getSetting<string>(SECRET_KEY)
  const pendingChanges = (sqlite.prepare('select count(*) from sync_log').pluck().get() as number) ?? 0
  const activeLocks = db.select().from(contactLocks).where(gt(contactLocks.expiresAt, Date.now())).all().length
  const stickyBlocked = db.select().from(blocklist).where(eq(blocklist.sticky, 1)).all().length
  return {
    configured: !!(cfg && hasSecret),
    url: cfg?.url ?? DEFAULT_CF_SYNC_URL,
    projectId: cfg?.projectId ?? null,
    e2e: cfg?.e2e ?? false,
    deviceId: cfg?.deviceId ?? null,
    cursor: cfg?.cursor ?? 0,
    pendingChanges,
    activeLocks,
    stickyBlocked,
    lastPushAt: cfg?.lastPushAt ?? null,
    lastPullAt: cfg?.lastPullAt ?? null,
    lastError: cfg?.lastError ?? null,
  }
}

function requireConfigured(): { cfg: CloudflareSyncConfig; keys: DerivedSyncKeys } {
  const cfg = loadConfig(), secret = getSetting<string>(SECRET_KEY)
  if (!cfg || !secret) throw new AppError('Cloudflare sync is not set up yet', { status: 400, code: 'not_configured' })
  return { cfg, keys: deriveCloudflareKeys(cfg.projectId, secret) }
}

const makeHlc = (at: number, seq: number, deviceId: string) => `${String(at).padStart(16, '0')}:${String(seq % 10000).padStart(4, '0')}:${deviceId}`

type SyncOpWire = {
  opId: string
  kind: 'patch' | 'append' | 'suppress'
  entityTable: string
  entityId: string
  hlc: string
  deviceId: string
  encrypted?: boolean
  fields?: Record<string, unknown>
  payload?: unknown
  targetHash?: string
  reason?: string
  ciphertext?: string
}

/** Pushes local sync_log deltas, sticky never-email entries, and active contact locks to a Cloudflare sync worker. */
export async function pushToCloudflare() {
  const { cfg, keys } = requireConfigured()
  const base = `${cfg.url}/v2/workspaces/${encodeURIComponent(cfg.projectId)}`
  const edgeAuthHash = createHash('sha256').update(keys.edgeToken, 'utf8').digest('hex')
  const headers = {
    authorization: `Bearer ${keys.authToken}`,
    'content-type': 'application/json',
    'x-sync-device': cfg.deviceId,
    'x-sync-edge-hash': edgeAuthHash,
    'x-autogtm-device': cfg.deviceId,
    'x-autogtm-edge-hash': edgeAuthHash,
  }

  const logRows = db.select().from(syncLog).orderBy(asc(syncLog.seq)).limit(400).all()
  const latest = new Map<string, typeof logRows[number]>()
  for (const row of logRows) latest.set(`${row.tbl}:${row.pk}`, row)

  // Push parents before children so receiving peers never hit missing-parent foreign key errors.
  const ordered = [...latest.values()].sort((a, b) => (orderOf.get(a.tbl) ?? 999) - (orderOf.get(b.tbl) ?? 999) || a.seq - b.seq)

  const ops: SyncOpWire[] = []
  for (const entry of ordered) {
    const t = tableOf.get(entry.tbl)
    if (!t) continue
    if (t.name === 'settings' && isLocalSetting(entry.pk)) continue
    const raw = sqlite.prepare(`select * from "${t.name}" where ${byKey(t)}`).get(partsOf(t, entry.pk)) as Wire | undefined
    if (t.name === 'blocklist' && raw?.sticky) continue
    const fields: Record<string, unknown> = raw ? toWire(t, raw) : { _deleted: true }
    if (t.name === 'settings' && raw?.secret) continue
    const opId = `homou-${cfg.deviceId}-${entry.seq}`
    const hlc = makeHlc(entry.at, entry.seq, cfg.deviceId)
    if (cfg.e2e) {
      const ciphertext = encryptPayloadE2E(fields, keys.e2eKey)
      ops.push({ opId, kind: 'patch', entityTable: t.name, entityId: entry.pk, hlc, deviceId: cfg.deviceId, encrypted: true, ciphertext, payload: ciphertext })
    } else {
      ops.push({ opId, kind: 'patch', entityTable: t.name, entityId: entry.pk, hlc, deviceId: cfg.deviceId, fields })
    }
  }

  const stickyRows = db.select().from(blocklist).where(eq(blocklist.sticky, 1)).all()
  const now = Date.now()
  for (const s of stickyRows) {
    const targetHash = s.digest || digestOf(s.value)
    ops.push({
      opId: `suppress-${targetHash}`,
      kind: 'suppress',
      entityTable: 'blocklist',
      entityId: targetHash,
      hlc: makeHlc(s.createdAt || now, 0, cfg.deviceId),
      deviceId: cfg.deviceId,
      targetHash,
      reason: s.reason,
    })
  }

  let headSeq = cfg.cursor, accepted = 0
  if (ops.length) {
    const res = await fetch(`${base}/push`, { method: 'POST', headers, body: JSON.stringify({ deviceId: cfg.deviceId, ops }) })
    if (!res.ok) {
      const msg = await res.text().catch(() => `HTTP ${res.status}`)
      setSetting(CONFIG_KEY, { ...cfg, lastError: msg })
      throw new AppError(`Sync push failed (${res.status}): ${msg}`, { status: 502, code: 'sync_failed' })
    }
    const json = await res.json() as { headSeq?: number; accepted?: number }
    headSeq = json.headSeq ?? headSeq
    accepted = json.accepted ?? ops.length
  } else if (!cfg.lastPushAt) {
    const regRes = await fetch(`${base}/edge/register`, { method: 'POST', headers, body: JSON.stringify({ edgeAuthHash }) })
    if (!regRes.ok && regRes.status !== 404) {
      const msg = await regRes.text().catch(() => `HTTP ${regRes.status}`)
      setSetting(CONFIG_KEY, { ...cfg, lastError: msg })
      throw new AppError(`Sync edge register failed (${regRes.status}): ${msg}`, { status: 502, code: 'sync_failed' })
    }
  }

  const activeLocks = db.select().from(contactLocks).where(gt(contactLocks.expiresAt, now)).all()
  let pushedLocks = 0
  for (const lock of activeLocks) {
    const ttlSeconds = Math.max(5, Math.ceil((lock.expiresAt - now) / 1000))
    const lockRes = await fetch(`${base}/leases/acquire`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ targetKey: lock.targetKey, ownerId: lock.ownerId, ttlSeconds }),
    })
    if (lockRes.ok) pushedLocks++
  }

  const maxSeq = logRows.at(-1)?.seq
  if (maxSeq !== undefined) db.delete(syncLog).where(lte(syncLog.seq, maxSeq)).run()
  const updated: CloudflareSyncConfig = { ...cfg, lastPushAt: Date.now(), lastError: null }
  setSetting(CONFIG_KEY, updated)
  changed('cf-sync')
  return { ok: true, headSeq, pushedOps: ops.length, accepted, pushedLocks, pushedSuppressions: stickyRows.length }
}

type PulledOp = {
  seq: number
  kind: 'patch' | 'append' | 'suppress'
  entityTable: string
  entityId: string
  encrypted?: boolean
  fields?: Record<string, unknown>
  payload?: unknown
  ciphertext?: string
  targetHash?: string
  reason?: string
}

type PullPayload = {
  ok?: boolean
  headSeq?: number
  ops?: PulledOp[]
  suppressions?: { targetHash: string; reason?: string }[]
  leases?: { targetKey: string; ownerId: string; fencingToken: number; expiresAt: number }[]
}

const VALID_REASONS = new Set(['unsubscribed', 'bounced', 'manual', 'competitor_conflict'])

/** Applies one upserted row inside a savepoint. Handles unique non-PK collisions (e.g. seeded tags/calendars/blocklist) cleanly and reports FK misses for retry. */
function applyUpsertRow(t: Table, values: Wire): 'ok' | 'fk_missing' {
  const cols = Object.keys(values)
  if (!cols.length) return 'ok'
  const sets = cols.filter(c => !t.pk.includes(c)).map(c => `"${c}" = excluded."${c}"`).join(', ')
  const sql = `insert into "${t.name}" (${cols.map(c => `"${c}"`).join(', ')}) values (${cols.map(c => `@${c}`).join(', ')}) on conflict (${t.pk.map(c => `"${c}"`).join(', ')}) do ${sets ? `update set ${sets}` : 'nothing'}`
  sqlite.exec('savepoint cf_op')
  try {
    sqlite.prepare(sql).run(values)
    sqlite.exec('release cf_op')
    return 'ok'
  } catch (err) {
    sqlite.exec('rollback to cf_op; release cf_op')
    const code = (err as { code?: string }).code ?? ''
    if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY') return 'fk_missing'
    if (code === 'SQLITE_CONSTRAINT_UNIQUE') {
      for (const uniq of t.uniques) {
        if (!uniq.every(c => values[c] !== undefined && values[c] !== null)) continue
        const where = uniq.map(c => `"${c}" = @${c}`).join(' and ')
        const matchParams = Object.fromEntries(uniq.map(c => [c, values[c]]))
        const existing = sqlite.prepare(`select ${t.pk.map(c => `"${c}"`).join(', ')} from "${t.name}" where ${where}`).get(matchParams) as Wire | undefined
        if (!existing) continue
        const updateCols = cols.filter(c => !t.pk.includes(c) && !uniq.includes(c))
        if (updateCols.length) {
          const updateSets = updateCols.map(c => (t.name === 'blocklist' && c === 'sticky'
            ? `"sticky" = max("sticky", @sticky)`
            : `"${c}" = @${c}`)).join(', ')
          const params = { ...Object.fromEntries(updateCols.map(c => [c, values[c]])), ...matchParams }
          sqlite.exec('savepoint cf_uniq')
          try {
            sqlite.prepare(`update "${t.name}" set ${updateSets} where ${where}`).run(params)
            sqlite.exec('release cf_uniq')
          } catch {
            sqlite.exec('rollback to cf_uniq; release cf_uniq')
          }
        }
        return 'ok'
      }
      return 'ok'
    }
    throw err
  }
}

/** Pulls deltas, sticky suppressions, and active contact locks from a Cloudflare sync worker into local SQLite. */
export async function pullFromCloudflare() {
  const { cfg, keys } = requireConfigured()
  const base = `${cfg.url}/v2/workspaces/${encodeURIComponent(cfg.projectId)}`
  const res = await fetch(`${base}/pull?since=${cfg.cursor}`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${keys.authToken}`,
      'x-sync-device': cfg.deviceId,
      'x-autogtm-device': cfg.deviceId,
    },
  })
  if (!res.ok) {
    const msg = await res.text().catch(() => `HTTP ${res.status}`)
    setSetting(CONFIG_KEY, { ...cfg, lastError: msg })
    throw new AppError(`Sync pull failed (${res.status}): ${msg}`, { status: 502, code: 'sync_failed' })
  }
  const data = await res.json() as PullPayload
  let appliedSuppressions = 0, appliedLocks = 0, appliedOps = 0
  const touchedTopics = new Set<string>()

  // Wrap suppressions, locks, and ops in PAUSE so pulled changes never re-enter sync_log or echo back.
  db.insert(syncState).values({ key: PAUSE, value: '1' }).onConflictDoNothing().run()
  try {
    // Apply sticky suppressions first so STOP rules always win.
    for (const sup of data.suppressions ?? []) {
      if (!sup.targetHash) continue
      const reason = VALID_REASONS.has(sup.reason ?? '') ? sup.reason as 'unsubscribed' | 'bounced' | 'manual' | 'competitor_conflict' : 'unsubscribed'
      block([], reason, { sticky: true, digests: [sup.targetHash] })
      appliedSuppressions++
      touchedTopics.add('blocklist')
      touchedTopics.add('workflows')
    }

    for (const lease of data.leases ?? []) {
      upsertRemoteLock(lease)
      appliedLocks++
      touchedTopics.add('locks')
    }

    const ops = data.ops ?? []
    if (ops.length) {
      type Decoded = { op: PulledOp; t: Table; fields: Record<string, unknown> }
      const upserts: Decoded[] = []
      const deletes: Decoded[] = []
      const suppressOps: PulledOp[] = []

      for (const op of ops) {
        if (op.kind === 'suppress' && op.targetHash) {
          suppressOps.push(op)
          continue
        }
        const t = tableOf.get(op.entityTable)
        if (!t) continue
        if (t.name === 'settings' && isLocalSetting(op.entityId)) continue
        let fields: Record<string, unknown> | null = null
        if (op.encrypted || typeof op.ciphertext === 'string' || (typeof op.payload === 'string' && op.payload.startsWith('e2e1:'))) {
          const ct = op.ciphertext ?? (typeof op.payload === 'string' ? op.payload : '')
          if (!ct) continue
          fields = JSON.parse(decryptPayloadE2E(ct, keys.e2eKey)) as Record<string, unknown>
        } else if (op.fields && typeof op.fields === 'object') {
          fields = op.fields
        } else if (op.payload && typeof op.payload === 'object' && !Array.isArray(op.payload)) {
          fields = op.payload as Record<string, unknown>
        }
        if (!fields) continue
        if (fields._deleted === true) deletes.push({ op, t, fields })
        else upserts.push({ op, t, fields })
      }

      // Topological sort: parents before children for upserts, children before parents for deletes.
      upserts.sort((a, b) => (orderOf.get(a.t.name) ?? 999) - (orderOf.get(b.t.name) ?? 999) || a.op.seq - b.op.seq)
      deletes.sort((a, b) => (orderOf.get(b.t.name) ?? 999) - (orderOf.get(a.t.name) ?? 999) || a.op.seq - b.op.seq)

      db.transaction(() => {
        for (const op of suppressOps) {
          const reason = VALID_REASONS.has(op.reason ?? '') ? op.reason as 'unsubscribed' | 'bounced' | 'manual' | 'competitor_conflict' : 'unsubscribed'
          block([], reason, { sticky: true, digests: [op.targetHash!] })
          appliedSuppressions++
          touchedTopics.add('blocklist')
          touchedTopics.add('workflows')
        }

        const retry: Decoded[] = []
        for (const item of upserts) {
          const values = fromWire(item.t, item.fields)
          const outcome = applyUpsertRow(item.t, values)
          if (outcome === 'ok') {
            appliedOps++
            for (const topic of topicsOf(item.t.name)) touchedTopics.add(topic)
          } else {
            retry.push(item)
          }
        }
        // Second pass for any self-referential or out-of-order parent within the same batch; skips unresolvable orphans without wedging cursor.
        for (const item of retry) {
          const values = fromWire(item.t, item.fields)
          if (applyUpsertRow(item.t, values) === 'ok') {
            appliedOps++
            for (const topic of topicsOf(item.t.name)) touchedTopics.add(topic)
          }
        }

        for (const item of deletes) {
          sqlite.exec('savepoint cf_del')
          try {
            sqlite.prepare(`delete from "${item.t.name}" where ${byKey(item.t)}`).run(partsOf(item.t, item.op.entityId))
            sqlite.exec('release cf_del')
            appliedOps++
            for (const topic of topicsOf(item.t.name)) touchedTopics.add(topic)
          } catch {
            sqlite.exec('rollback to cf_del; release cf_del')
          }
        }
      })
    }
  } finally {
    db.delete(syncState).where(eq(syncState.key, PAUSE)).run()
  }

  const headSeq = typeof data.headSeq === 'number' ? Math.max(cfg.cursor, data.headSeq) : cfg.cursor
  setSetting(CONFIG_KEY, { ...cfg, cursor: headSeq, lastPullAt: Date.now(), lastError: null })
  changed('cf-sync', ...touchedTopics)
  return { ok: true, headSeq, appliedOps, appliedLocks, appliedSuppressions }
}

// ---- Automatic background sync ----

const IGNORED_TOPICS = new Set(['cf-sync', 'dashboard', 'reports', 'prefs', 'connections', 'needs'])
let bgActive = false
let bgInterval: NodeJS.Timeout | null = null
let bgPushTimer: NodeJS.Timeout | null = null
let bgDebounceMs = 500
let bgInFlight: Promise<void> | null = null
let topicHookInstalled = false
let locksNeedPush = false

async function runSyncCycle(opts: { pushOnly?: boolean } = {}) {
  if (!isCloudflareSyncConfigured() || duty.closing || duty.asleep() || !duty.mine()) return
  if (bgInFlight) return bgInFlight
  const task = (async () => {
    for (let rounds = 0; rounds < 10; rounds++) {
      const pending = (sqlite.prepare('select count(*) from sync_log').pluck().get() as number) ?? 0
      const needInitial = !loadConfig()?.lastPushAt
      if (pending === 0 && !locksNeedPush && !needInitial) break
      locksNeedPush = false
      await pushToCloudflare()
      if (pending <= 400) break
    }
    if (!opts.pushOnly) {
      await pullFromCloudflare()
    }
  })()
    .catch(err => {
      if (!process.env.VITEST) console.error('[cf-sync]', err instanceof Error ? err.message : err)
    })
    .finally(() => { bgInFlight = null })
  bgInFlight = task
  return task
}

function scheduleDebouncedPush() {
  if (!bgActive || !isCloudflareSyncConfigured() || duty.closing || duty.asleep() || !duty.mine()) return
  if (bgPushTimer) clearTimeout(bgPushTimer)
  bgPushTimer = setTimeout(() => {
    bgPushTimer = null
    void runSyncCycle({ pushOnly: true })
  }, bgDebounceMs)
}

/** Starts periodic pull/push and debounced push-on-change for Cloudflare sync. Skipped under Vitest unless `force: true`. */
export function startCloudflareSync(opts: { intervalMs?: number; debounceMs?: number; force?: boolean } = {}) {
  if (process.env.VITEST && !opts.force) return
  if (bgActive) return
  bgActive = true
  bgDebounceMs = opts.debounceMs ?? 500
  if (isCloudflareSyncConfigured()) watchChanges()
  if (!topicHookInstalled) {
    topicHookInstalled = true
    onTopics(topics => {
      if (!bgActive) return
      if (topics.includes('cf-sync')) return
      if (topics.includes('locks')) locksNeedPush = true
      if (topics.some(t => !IGNORED_TOPICS.has(t))) scheduleDebouncedPush()
    })
  }
  bgInterval = setInterval(() => { void runSyncCycle() }, opts.intervalMs ?? 5_000)
}

/** Stops background Cloudflare sync timers cleanly. */
export function stopCloudflareSync() {
  bgActive = false
  if (bgInterval) { clearInterval(bgInterval); bgInterval = null }
  if (bgPushTimer) { clearTimeout(bgPushTimer); bgPushTimer = null }
}

/** Flushes pending local changes before shutdown when Cloudflare sync is configured. */
export async function flushCloudflareSync() {
  if (!isCloudflareSyncConfigured()) return
  if (bgPushTimer) { clearTimeout(bgPushTimer); bgPushTimer = null }
  await pushToCloudflare().catch(() => {})
}
