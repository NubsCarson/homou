import { BLUEBOX_MODES, type BlueboxConfig, type BlueboxHealth, type BlueboxMode, type BlueboxPosture, type BlueboxStatus } from '../../shared/calls.ts'
import { changed } from '../lib/bus.ts'
import { AppError } from '../lib/errors.ts'
import { getSetting, setSetting } from '../lib/settings.ts'

export const DEFAULT_BLUEBOX_URL = 'http://127.0.0.1:4290'
export const BLUEBOX_CALL_ID_RE = /^(?:call|rehearsal)-[A-Za-z0-9_-]{4,64}$/
const POSTURES = new Set<BlueboxPosture>(['LocalSafe', 'Supervised', 'LiveAutonomous'])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost'])
const HEALTH_TIMEOUT_MS = 3_000
const ACTION_TIMEOUT_MS = 10_000

export const isBlueboxCallId = (sid: string | null | undefined): sid is string => !!sid && BLUEBOX_CALL_ID_RE.test(sid)
/** Hosted copies on Cloudflare or Vercel cannot reach a loopback daemon on the owner's computer. */
export const isHostedOnline = () => Boolean(process.env.CRM_HOST)

/** Strictly validates a loopback HTTP origin (`http://127.0.0.1:<port>` or `http://localhost:<port>`) to block SSRF. */
export function validateBlueboxUrl(raw: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed || trimmed.length > 200) throw new AppError('Enter a local Bluebox URL such as http://127.0.0.1:4290', { code: 'invalid_url' })
  let parsed: URL
  try { parsed = new URL(trimmed) } catch { throw new AppError('Enter a valid local URL such as http://127.0.0.1:4290', { code: 'invalid_url' }) }
  if (parsed.protocol !== 'http:') throw new AppError('Bluebox URL must use http:// on this computer', { code: 'invalid_url' })
  if (parsed.username || parsed.password) throw new AppError('Bluebox URL cannot include credentials', { code: 'invalid_url' })
  const host = parsed.hostname.toLowerCase()
  if (!LOOPBACK_HOSTS.has(host)) throw new AppError('Bluebox URL must point to 127.0.0.1 or localhost', { code: 'invalid_url' })
  if (!/^\d+$/.test(parsed.port)) throw new AppError('Bluebox URL must include an explicit port, such as http://127.0.0.1:4290', { code: 'invalid_url' })
  const port = Number(parsed.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError('Bluebox port must be between 1 and 65535', { code: 'invalid_url' })
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) throw new AppError('Bluebox URL must be a bare host and port, without a path or query', { code: 'invalid_url' })
  return `http://${host}:${port}`
}

const safeMode = (raw: unknown): BlueboxMode => (typeof raw === 'string' && (BLUEBOX_MODES as readonly string[]).includes(raw) ? raw as BlueboxMode : 'Rehearsal')
const safePosture = (raw: unknown): BlueboxPosture | null => (typeof raw === 'string' && POSTURES.has(raw as BlueboxPosture) ? raw as BlueboxPosture : null)

export function getBlueboxConfig(): BlueboxConfig {
  const enabled = getSetting<boolean>('bluebox_enabled') === true
  const rawUrl = getSetting<string>('bluebox_url')
  let url = DEFAULT_BLUEBOX_URL
  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    try { url = validateBlueboxUrl(rawUrl) } catch { url = DEFAULT_BLUEBOX_URL }
  }
  const mode = safeMode(getSetting<string>('bluebox_mode'))
  const rawVoice = getSetting<string>('bluebox_voice_id')
  const voiceId = typeof rawVoice === 'string' && rawVoice.trim() ? rawVoice.trim() : null
  return { enabled, url, mode, voiceId }
}

export const isBlueboxEnabled = () => !isHostedOnline() && getBlueboxConfig().enabled
export const blueboxConsoleUrl = (url = getBlueboxConfig().url) => `${validateBlueboxUrl(url)}/console`

export type BlueboxSettingsPatch = {
  enabled?: boolean
  url?: string
  mode?: BlueboxMode
  voiceId?: string | null
}

export function saveBlueboxSettings(patch: BlueboxSettingsPatch): BlueboxConfig {
  if (isHostedOnline() && patch.enabled === true) {
    throw new AppError('Bluebox only runs on this computer, not while the CRM is hosted online.', { code: 'local_only' })
  }
  if (patch.url !== undefined) setSetting('bluebox_url', validateBlueboxUrl(patch.url))
  if (patch.mode !== undefined) {
    if (!(BLUEBOX_MODES as readonly string[]).includes(patch.mode)) throw new AppError('Choose Rehearsal, MacContinuity, or Carrier')
    setSetting('bluebox_mode', patch.mode)
  }
  if (patch.voiceId !== undefined) {
    const clean = typeof patch.voiceId === 'string' ? patch.voiceId.trim() : ''
    if (clean.length > 128) throw new AppError('Voice ID is too long')
    setSetting('bluebox_voice_id', clean || null)
  }
  if (patch.enabled !== undefined) setSetting('bluebox_enabled', Boolean(patch.enabled))
  changed('phone', 'connections')
  return getBlueboxConfig()
}

export async function checkBlueboxHealth(urlOverride?: string): Promise<BlueboxHealth> {
  const baseUrl = validateBlueboxUrl(urlOverride ?? getBlueboxConfig().url)
  const consoleUrl = `${baseUrl}/console`
  if (isHostedOnline()) {
    return { ok: false, online: false, posture: null, killSwitch: false, daemonStatus: null, activeCalls: 0, consoleUrl, error: 'Bluebox only runs on this computer.' }
  }
  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    })
    if (!res.ok) {
      return { ok: false, online: false, posture: null, killSwitch: false, daemonStatus: null, activeCalls: 0, consoleUrl, error: `Bluebox returned HTTP ${res.status}` }
    }
    const data = await res.json().catch(() => null) as Record<string, unknown> | null
    if (!data || typeof data !== 'object' || (typeof data.service === 'string' && data.service !== 'bluebox')) {
      return { ok: false, online: false, posture: null, killSwitch: false, daemonStatus: null, activeCalls: 0, consoleUrl, error: 'That address did not answer as Bluebox.' }
    }
    return {
      ok: data.ok !== false,
      online: true,
      posture: safePosture(data.posture),
      killSwitch: data.killSwitch === true,
      daemonStatus: typeof data.daemonStatus === 'string' ? data.daemonStatus : null,
      activeCalls: typeof data.activeCalls === 'number' && Number.isFinite(data.activeCalls) ? data.activeCalls : 0,
      consoleUrl,
    }
  } catch {
    return { ok: false, online: false, posture: null, killSwitch: false, daemonStatus: null, activeCalls: 0, consoleUrl }
  }
}

export async function blueboxStatus(urlOverride?: string): Promise<BlueboxStatus> {
  const config = getBlueboxConfig()
  const url = urlOverride !== undefined ? validateBlueboxUrl(urlOverride) : config.url
  const health = await checkBlueboxHealth(url)
  return { ...config, url, available: !isHostedOnline(), health }
}

export type BlueboxStartInput = {
  to: string
  contactId?: string | null
  objective?: string
  recordRequested?: boolean
}

export type BlueboxStartResult = {
  transport: 'bluebox_local'
  callId: string
  mode: BlueboxMode
  posture: BlueboxPosture | null
  requiresHumanApproval: true
  consoleUrl: string
}

type BlueboxActionSnapshot = {
  callId?: unknown
  mode?: unknown
  posture?: unknown
  message?: unknown
  error?: unknown
  policy?: { posture?: unknown; killSwitch?: unknown }
  call?: {
    calls?: Array<{
      callId?: unknown
      destination?: unknown
      mode?: unknown
      status?: unknown
    }>
  }
}

/**
 * Prepares a call session in local Bluebox via `prepareCall` only.
 * Never invokes `approveAndDial`: live dialing stays strictly behind Bluebox's Human Airgap Console/CLI.
 */
export async function startBlueboxCall(input: BlueboxStartInput): Promise<BlueboxStartResult> {
  if (isHostedOnline()) throw new AppError('Bluebox only runs on this computer, not while the CRM is hosted online.', { code: 'local_only' })
  const config = getBlueboxConfig()
  const baseUrl = validateBlueboxUrl(config.url)
  const consoleUrl = `${baseUrl}/console`
  const payload = {
    destination: input.to,
    ...(config.voiceId ? { voiceId: config.voiceId } : {}),
    mode: config.mode,
    recordRequested: Boolean(input.recordRequested),
    ...(input.objective?.trim() ? { objective: input.objective.trim() } : {}),
  }

  let res: Response
  try {
    res = await fetch(`${baseUrl}/api/console/action`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'x-bluebox-console': '1',
      },
      body: JSON.stringify({ action: 'prepareCall', payload }),
      redirect: 'error',
      signal: AbortSignal.timeout(ACTION_TIMEOUT_MS),
    })
  } catch {
    throw new AppError(`Bluebox is not running at ${baseUrl}. Start Bluebox on this computer, or turn it off under Settings, Connections.`, { status: 502, code: 'bluebox_offline' })
  }

  const json = await res.json().catch(() => null) as BlueboxActionSnapshot | null
  if (!res.ok) {
    const detail = typeof json?.message === 'string' && json.message.trim() ? json.message.trim() : `Bluebox could not prepare the call (HTTP ${res.status}).`
    throw new AppError(detail, { status: res.status === 400 || res.status === 409 ? res.status : 502, code: 'bluebox' })
  }

  const callsList = Array.isArray(json?.call?.calls) ? json.call.calls : []
  const matched = [...callsList].reverse().find(c => c.destination === input.to && c.status === 'CallPrepared' && isBlueboxCallId(typeof c.callId === 'string' ? c.callId : undefined))
    ?? [...callsList].reverse().find(c => c.destination === input.to && isBlueboxCallId(typeof c.callId === 'string' ? c.callId : undefined))
    ?? [...callsList].reverse().find(c => isBlueboxCallId(typeof c.callId === 'string' ? c.callId : undefined))
  const callId = isBlueboxCallId(typeof json?.callId === 'string' ? json.callId : undefined)
    ? json!.callId as string
    : typeof matched?.callId === 'string' ? matched.callId : null

  if (!callId) {
    throw new AppError('Bluebox prepared the session without returning a call ID.', { status: 502, code: 'bluebox' })
  }

  const mode = safeMode(matched?.mode ?? json?.mode ?? config.mode)
  const posture = safePosture(json?.policy?.posture ?? json?.posture)
  return {
    transport: 'bluebox_local',
    callId,
    mode,
    posture,
    requiresHumanApproval: true,
    consoleUrl,
  }
}
