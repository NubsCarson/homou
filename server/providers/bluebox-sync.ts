import { and, eq, gte, inArray, isNull, like, or } from 'drizzle-orm'
import { writeSaid, type Said } from '../../shared/calls.ts'
import type { Call } from '../../shared/types.ts'
import { calls, db } from '../db/index.ts'
import { runAs } from '../lib/bus.ts'
import { duty } from '../lib/duty.ts'
import { every } from '../lib/ticker.ts'
import { saveCall } from '../services/messages.ts'
import { getBlueboxConfig, isBlueboxCallId, isBlueboxEnabled, isHostedOnline, validateBlueboxUrl } from './bluebox-calls.ts'

const DAY = 24 * 60 * 60 * 1000
const SNAPSHOT_TIMEOUT_MS = 4_000
const FINISHED: Call['status'][] = ['completed', 'missed', 'voicemail', 'failed', 'busy', 'no_answer', 'canceled']
const BLUEBOX_TERMINAL = new Set(['CallCompleted', 'CallEnded', 'CallFailed', 'CallKilled'])

type BlueboxTurn = {
  turnId?: string
  callId?: string
  speaker?: string
  text?: string
  timestamp?: string
}

type BlueboxCallRow = {
  callId?: string
  status?: string
  destination?: string
  mode?: string
  turnCount?: number
}

type BlueboxSnapshot = {
  call?: { calls?: BlueboxCallRow[] }
  metadata?: { transcripts?: Record<string, BlueboxTurn[]> }
}

function mapBlueboxStatus(status: string | undefined): Call['status'] | undefined {
  switch (status) {
    case 'CallCompleted':
    case 'CallEnded':
      return 'completed'
    case 'CallFailed':
      return 'failed'
    case 'CallKilled':
      return 'canceled'
    case 'CallLive':
      return 'in_progress'
    default:
      return undefined
  }
}

/** Converts Bluebox `TurnAgent`/`TurnCaller` turns into Homou's `Said[]` format for `writeSaid(...)`. */
export function blueboxTurnsToSaid(turns: readonly BlueboxTurn[], startedAt: number): { said: Said[]; durationSec: number } {
  const spoken = turns.filter(t => (t.speaker === 'TurnAgent' || t.speaker === 'TurnCaller') && typeof t.text === 'string' && t.text.trim())
  if (!spoken.length) return { said: [], durationSec: 0 }
  const times = spoken.map(t => (typeof t.timestamp === 'string' ? Date.parse(t.timestamp) : NaN))
  const validTimes = times.filter(ms => Number.isFinite(ms))
  const baseMs = validTimes.length ? Math.min(...validTimes) : startedAt
  const lastMs = validTimes.length ? Math.max(...validTimes) : baseMs
  const said: Said[] = spoken.map((t, i) => ({
    at: Number.isFinite(times[i]) ? Math.max(0, Math.round((times[i] - baseMs) / 1000)) : i * 5,
    who: t.speaker === 'TurnAgent' ? 'us' : 'them',
    text: t.text!.trim(),
  }))
  const durationSec = validTimes.length >= 2 ? Math.max(1, Math.round((lastMs - baseMs) / 1000)) : 0
  return { said, durationSec }
}

function hasPendingBlueboxCalls(now = Date.now()): boolean {
  const recent = now - DAY
  const found = db.select({ id: calls.id }).from(calls).where(and(
    or(like(calls.providerSid, 'call-%'), like(calls.providerSid, 'rehearsal-%')),
    or(
      inArray(calls.status, ['ringing', 'in_progress']),
      and(eq(calls.status, 'completed'), isNull(calls.transcript), gte(calls.startedAt, recent)),
    ),
  )).limit(1).get()
  return !!found
}

let running: Promise<{ synced: number }> | null = null

/** Polls local Bluebox's `/api/console/snapshot` once and syncs completed transcripts + statuses into Homou's `calls` table at $0 cloud STT cost. */
export async function syncBlueboxOnce(opts: { force?: boolean; now?: number } = {}): Promise<{ synced: number }> {
  if (!duty.mine() || isHostedOnline() || !isBlueboxEnabled()) return { synced: 0 }
  if (!opts.force && !hasPendingBlueboxCalls(opts.now)) return { synced: 0 }
  if (running) return running
  running = runSync().finally(() => { running = null })
  return running
}

async function runSync(): Promise<{ synced: number }> {
  const baseUrl = validateBlueboxUrl(getBlueboxConfig().url)
  let snapshot: BlueboxSnapshot | null = null
  try {
    const res = await fetch(`${baseUrl}/api/console/snapshot`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
    })
    if (!res.ok) return { synced: 0 }
    snapshot = await res.json().catch(() => null) as BlueboxSnapshot | null
  } catch {
    return { synced: 0 }
  }
  if (!snapshot || typeof snapshot !== 'object') return { synced: 0 }

  const callsById = new Map<string, BlueboxCallRow>()
  for (const row of snapshot.call?.calls ?? []) {
    if (isBlueboxCallId(row.callId)) callsById.set(row.callId, row)
  }
  const transcripts = snapshot.metadata?.transcripts ?? {}
  const candidateIds = new Set<string>([...callsById.keys(), ...Object.keys(transcripts).filter(isBlueboxCallId)])
  if (!candidateIds.size) return { synced: 0 }

  let synced = 0
  for (const callId of candidateIds) {
    const existing = db.select().from(calls).where(eq(calls.providerSid, callId)).get()
    if (!existing) continue
    const bbCall = callsById.get(callId)
    const turns = Array.isArray(transcripts[callId]) ? transcripts[callId] : []
    const isTerminal = bbCall ? BLUEBOX_TERMINAL.has(bbCall.status ?? '') : turns.length > 0
    const nextStatus = mapBlueboxStatus(bbCall?.status)

    let formatted: string | undefined
    let durationSec = 0
    if (isTerminal && turns.length) {
      const converted = blueboxTurnsToSaid(turns, existing.startedAt)
      if (converted.said.length) {
        formatted = writeSaid(converted.said)
        durationSec = converted.durationSec
      }
    }

    const statusChanged = nextStatus !== undefined && nextStatus !== existing.status && !FINISHED.includes(existing.status)
    const transcriptChanged = !!formatted && formatted !== existing.transcript
    if (!statusChanged && !transcriptChanged) continue

    runAs({ actor: 'sync', depth: 0, by: existing.memberId, eyes: null, looks: false }, () => {
      saveCall({
        id: existing.id,
        contactId: existing.contactId,
        direction: existing.direction,
        ...(statusChanged && { status: nextStatus }),
        ...(transcriptChanged && { transcript: formatted }),
        ...(durationSec > 0 && existing.durationSec === 0 && { durationSec }),
      })
    })
    synced++
  }
  return { synced }
}

/** Starts lightweight background polling for local Bluebox call transcripts. */
export function startBlueboxSync() {
  if (isHostedOnline()) return
  every(10_000, 'bluebox calls', () => {
    if (!duty.mine() || isHostedOnline() || !isBlueboxEnabled()) return
    return syncBlueboxOnce().catch(err => console.error('[bluebox]', err instanceof Error ? err.message : String(err)))
  }, { quiet: true })
}
