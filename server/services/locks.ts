import { and, asc, eq, gt } from 'drizzle-orm'
import { FIRST_ID } from '../../shared/team.ts'
import { contactLocks, db, hiddenFrom, sqlite } from '../db/index.ts'
import { asCrm, changed, currentActor } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'

export const DEFAULT_LOCK_TTL_MS = 15 * 60_000
export const MIN_LOCK_TTL_MS = 1_000
export const MAX_LOCK_TTL_MS = 86_400_000

export type ContactLock = typeof contactLocks.$inferSelect

const resolveTtl = (ttlMs?: number, ttlSeconds?: number) => {
  const raw = ttlMs ?? (ttlSeconds !== undefined ? ttlSeconds * 1000 : DEFAULT_LOCK_TTL_MS)
  return Math.max(MIN_LOCK_TTL_MS, Math.min(MAX_LOCK_TTL_MS, Math.trunc(raw)))
}

const currentOwner = (explicit?: string | null) => explicit?.trim() || currentActor().by || FIRST_ID

export function listLocks(q: { targetKey?: string; ownerId?: string } = {}): ContactLock[] {
  const now = Date.now(), { eyes } = currentActor()
  const rows = db.select().from(contactLocks).where(and(
    gt(contactLocks.expiresAt, now),
    q.targetKey ? eq(contactLocks.targetKey, q.targetKey) : undefined,
    q.ownerId ? eq(contactLocks.ownerId, q.ownerId) : undefined,
  )).orderBy(asc(contactLocks.targetKey)).all()
  if (!eyes) return rows
  return rows.filter(row => {
    if (!row.targetKey.startsWith('contact:')) return true
    const contactId = row.targetKey.slice('contact:'.length)
    return !hiddenFrom([contactId], eyes)
  })
}

export function acquireLock(input: { targetKey: string; ownerId?: string; ttlMs?: number; ttlSeconds?: number }): ContactLock {
  const targetKey = input.targetKey.trim()
  if (!targetKey) throw new AppError('Lock target is required')
  const ownerId = currentOwner(input.ownerId)
  const ttl = resolveTtl(input.ttlMs, input.ttlSeconds)
  const now = Date.now()
  const row = db.transaction(tx => {
    const existing = tx.select().from(contactLocks).where(eq(contactLocks.targetKey, targetKey)).get()
    if (existing && existing.expiresAt > now && existing.ownerId !== ownerId) {
      throw new AppError(`Locked by ${existing.ownerId} until ${new Date(existing.expiresAt).toISOString()}`, {
        status: 409,
        code: 'lease_held',
        data: { targetKey, ownerId: existing.ownerId, fencingToken: existing.fencingToken, expiresAt: existing.expiresAt },
      })
    }
    const fencingToken = (existing?.fencingToken ?? 0) + 1
    const expiresAt = now + ttl
    if (existing) {
      return tx.update(contactLocks).set({ ownerId, fencingToken, expiresAt, updatedAt: now }).where(eq(contactLocks.targetKey, targetKey)).returning().get()
    }
    return tx.insert(contactLocks).values({ targetKey, ownerId, fencingToken, expiresAt, createdAt: now, updatedAt: now }).returning().get()
  })
  changed('locks')
  return row
}

export function renewLock(input: { targetKey: string; ownerId?: string; fencingToken?: number; ttlMs?: number; ttlSeconds?: number }): ContactLock {
  const targetKey = input.targetKey.trim(), ownerId = currentOwner(input.ownerId), ttl = resolveTtl(input.ttlMs, input.ttlSeconds), now = Date.now()
  const row = db.transaction(tx => {
    const existing = tx.select().from(contactLocks).where(eq(contactLocks.targetKey, targetKey)).get()
    if (!existing || existing.expiresAt <= now) throw notFound('Lock')
    if (existing.ownerId !== ownerId) {
      throw new AppError(`Locked by ${existing.ownerId}`, { status: 409, code: 'lease_held', data: { targetKey, ownerId: existing.ownerId, fencingToken: existing.fencingToken, expiresAt: existing.expiresAt } })
    }
    if (input.fencingToken !== undefined && existing.fencingToken !== input.fencingToken) {
      throw new AppError('Lock fencing token is out of date', { status: 409, code: 'stale_lock', data: { fencingToken: existing.fencingToken } })
    }
    return tx.update(contactLocks).set({ expiresAt: now + ttl, updatedAt: now }).where(eq(contactLocks.targetKey, targetKey)).returning().get()
  })
  changed('locks')
  return row
}

export function releaseLock(input: { targetKey: string; ownerId?: string; fencingToken?: number }): { ok: true; released: boolean } {
  const targetKey = input.targetKey.trim(), ownerId = currentOwner(input.ownerId), now = Date.now()
  const released = db.transaction(tx => {
    const existing = tx.select().from(contactLocks).where(eq(contactLocks.targetKey, targetKey)).get()
    if (!existing) return false
    if (existing.expiresAt > now && existing.ownerId !== ownerId) {
      throw new AppError(`Locked by ${existing.ownerId}`, { status: 409, code: 'lease_held', data: { targetKey, ownerId: existing.ownerId, fencingToken: existing.fencingToken, expiresAt: existing.expiresAt } })
    }
    if (input.fencingToken !== undefined && existing.fencingToken !== input.fencingToken) {
      throw new AppError('Lock fencing token is out of date', { status: 409, code: 'stale_lock', data: { fencingToken: existing.fencingToken } })
    }
    return tx.delete(contactLocks).where(eq(contactLocks.targetKey, targetKey)).run().changes > 0
  })
  if (released) changed('locks')
  return { ok: true, released }
}

/** Refuses with 409 when another owner holds an active lock on this contact. */
export function assertNotLockedByOther(contactId: string, actorOwnerId?: string | null): void {
  const targetKey = `contact:${contactId}`, now = Date.now(), ownerId = currentOwner(actorOwnerId)
  const existing = sqlite.prepare('select owner_id, fencing_token, expires_at from contact_locks where target_key = ? and expires_at > ?').get(targetKey, now) as { owner_id: string; fencing_token: number; expires_at: number } | undefined
  if (existing && existing.owner_id !== ownerId) {
    throw new AppError(`This contact is locked by ${existing.owner_id} right now`, {
      status: 409,
      code: 'lease_held',
      data: { targetKey, ownerId: existing.owner_id, fencingToken: existing.fencing_token, expiresAt: existing.expires_at },
    })
  }
}

/** Merges a remote lock from sync when its fencing token is newer or the existing lock expired. */
export function upsertRemoteLock(input: { targetKey: string; ownerId: string; fencingToken: number; expiresAt: number }): void {
  const now = Date.now()
  if (input.expiresAt <= now) return
  asCrm(() => db.transaction(tx => {
    const existing = tx.select().from(contactLocks).where(eq(contactLocks.targetKey, input.targetKey)).get()
    if (existing && existing.expiresAt > now && existing.fencingToken > input.fencingToken) return
    if (existing) {
      tx.update(contactLocks).set({ ownerId: input.ownerId, fencingToken: input.fencingToken, expiresAt: input.expiresAt, updatedAt: now }).where(eq(contactLocks.targetKey, input.targetKey)).run()
    } else {
      tx.insert(contactLocks).values({ targetKey: input.targetKey, ownerId: input.ownerId, fencingToken: input.fencingToken, expiresAt: input.expiresAt, createdAt: now, updatedAt: now }).run()
    }
  }))
  changed('locks')
}
