import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { apiTokens, db } from '../db/index.ts'
import { asCrm, changed } from '../lib/bus.ts'
import { AppError, notFound } from '../lib/errors.ts'
import { memberOf, type Person } from './members.ts'

export const TOKEN_PREFIX = 'hm_live_'

export type OutboundMode = 'always_ask' | 'follow_user'

export type ApiTokenView = {
  id: string
  name: string
  userId: string
  prefix: string
  scopes: string[]
  outboundMode: OutboundMode
  lastUsedAt: number | null
  revokedAt: number | null
  createdAt: number
}

export type CreatedApiToken = ApiTokenView & { token: string }

export type VerifiedApiToken = {
  token: ApiTokenView
  person: Person
}

export const hashApiToken = (raw: string) => createHash('sha256').update(raw, 'utf8').digest('hex')

const toView = (row: typeof apiTokens.$inferSelect): ApiTokenView => ({
  id: row.id,
  name: row.name,
  userId: row.userId,
  prefix: row.prefix,
  scopes: row.scopes,
  outboundMode: row.outboundMode,
  lastUsedAt: row.lastUsedAt,
  revokedAt: row.revokedAt,
  createdAt: row.createdAt,
})

export function listTokens(userId: string): ApiTokenView[] {
  return asCrm(() => db.select().from(apiTokens).where(eq(apiTokens.userId, userId)).orderBy(desc(apiTokens.createdAt)).all().map(toView))
}

export function createToken(userId: string, input: { name: string; scopes?: string[]; outboundMode?: OutboundMode }): CreatedApiToken {
  const name = input.name.trim()
  if (!name) throw new AppError('Give the token a name')
  const raw = `${TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`
  const tokenHash = hashApiToken(raw)
  const prefix = raw.slice(0, 14)
  const scopes = input.scopes?.length ? [...new Set(input.scopes)] : ['*']
  const outboundMode: OutboundMode = input.outboundMode ?? 'always_ask'
  const row = asCrm(() => db.insert(apiTokens).values({ name, userId, tokenHash, prefix, scopes, outboundMode }).returning().get())
  changed('tokens', 'settings')
  return { ...toView(row), token: raw }
}

export function revokeToken(userId: string, id: string): void {
  const now = Date.now()
  const { changes } = asCrm(() => db.update(apiTokens).set({ revokedAt: now }).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt))).run())
  if (!changes) throw notFound('API token')
  changed('tokens', 'settings')
}

export function verifyToken(raw: string): VerifiedApiToken | null {
  if (!raw.startsWith(TOKEN_PREFIX) || raw.length < TOKEN_PREFIX.length + 12) return null
  const expected = hashApiToken(raw)
  return asCrm(() => {
    const row = db.select().from(apiTokens).where(and(eq(apiTokens.tokenHash, expected), isNull(apiTokens.revokedAt))).get()
    if (!row) return null
    const a = Buffer.from(row.tokenHash, 'hex'), b = Buffer.from(expected, 'hex')
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const person = memberOf(row.userId)
    if (!person || person.status !== 'active') return null
    const now = Date.now()
    if (!row.lastUsedAt || now - row.lastUsedAt > 60_000) {
      db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.id)).run()
    }
    return { token: toView({ ...row, lastUsedAt: now }), person }
  })
}
