import type { BlueboxMode, BlueboxSettings, BlueboxStatus } from '../../shared/calls.ts'
import { changed, currentActor } from '../lib/bus.ts'
import { AppError, needs } from '../lib/errors.ts'
import { getSetting, setSetting } from '../lib/settings.ts'

type Policy = { posture: string; killSwitch: boolean; allowlist: string[] }
type Row = { callId: string; destination: string; status: string; turnCount: number; recordingSaved: boolean }
type Turn = { speaker: string; text: string; timestamp: string }
export type Snapshot = { dataDir: string; policy: Policy; voice: { voices: { voiceId: string; name: string; active: boolean }[] }; call: { calls: Row[] }; metadata: { transcripts: Record<string, Turn[]> } }

const USUAL: BlueboxSettings = { url: 'http://127.0.0.1:4290', mode: 'Rehearsal', record: false, voice: null }
const ON_THIS_COMPUTER = /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/
const OFF = 'Bluebox is not running on this computer. Start it, then try again.'

const saved = () => (process.env.CRM_HOST ? null : getSetting<BlueboxSettings>('bluebox'))
export const blueboxOn = () => !!saved()
export const blueboxHere = () => blueboxOn() && !!currentActor().atThisComputer
export function blueboxSettings(): BlueboxSettings {
  const s = saved()
  if (!s) throw needs('bluebox')
  return s
}
export const consoleOf = ({ url }: Pick<BlueboxSettings, 'url'>) => `${url}/console`

async function ask<T>(url: string, path: string, body?: object): Promise<T> {
  const res = await fetch(url + path, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', 'x-bluebox-console': '1' }, redirect: 'error', signal: AbortSignal.timeout(5_000) })
    .catch(() => { throw new AppError(OFF, { status: 502, code: 'bluebox_off' }) })
  const said = await res.json().catch(() => null) as T & { message?: string } | null
  if (!res.ok || !said) throw new AppError(said?.message ? `Bluebox says: ${said.message}` : 'Bluebox gave an answer the CRM does not understand. Update Bluebox, then try again.', { status: 502, code: 'bluebox' })
  return said
}
export const lookIn = () => ask<Snapshot>(blueboxSettings().url, '/api/console/snapshot')
export const tellBluebox = (action: 'prepareCall' | 'killCall', payload: object) => ask<Snapshot>(blueboxSettings().url, '/api/console/action', { action, payload })

export function inTheWay({ killSwitch, posture, allowlist }: Policy, mode: BlueboxMode, phone?: string): string | null {
  if (mode === 'Rehearsal') return null
  if (killSwitch) return 'Bluebox has stopped every call. Let them through again there first.'
  if (posture === 'LocalSafe') return 'Bluebox only does practice calls right now. Allow real calls there first.'
  return phone && !allowlist.includes(phone) ? 'Bluebox does not know this number yet. Allow it there first.' : null
}

let known: Pick<BlueboxStatus, 'running' | 'problem'> = { running: true, problem: null }
export const blueboxNow = () => ({ ...blueboxSettings(), ...known })
export async function blueboxStatus(): Promise<BlueboxStatus> {
  const s = saved(), here = !process.env.CRM_HOST && !!currentActor().atThisComputer
  if (!s) return { ...USUAL, on: false, here, running: false, problem: null, voices: [] }
  const was = known, found = await lookIn().catch(() => null)
  known = found ? { running: true, problem: inTheWay(found.policy, s.mode) } : { running: false, problem: OFF }
  if (known.problem !== was.problem) changed('connections')
  return { ...s, ...known, on: true, here, voices: found?.voice.voices.filter(v => v.active).map(v => ({ id: v.voiceId, name: v.name })) ?? [] }
}

export async function connectBluebox(address = USUAL.url) {
  if (process.env.CRM_HOST || !currentActor().atThisComputer) throw new AppError('Bluebox only works at the computer your CRM runs on. Connect it there.', { status: 409, code: 'not_here' })
  const url = address.trim().replace(/\/$/, '').toLowerCase()
  if (!ON_THIS_COMPUTER.test(url) || !URL.canParse(url)) throw new AppError(`Bluebox has to run on this computer. Its address looks like ${USUAL.url}`, { code: 'invalid_url' })
  const { service } = await ask<{ service?: string }>(url, '/health')
  if (service !== 'bluebox') throw new AppError('Something else answers at that address, and not Bluebox.', { status: 409, code: 'not_bluebox' })
  setSetting('bluebox', { ...USUAL, ...saved(), url })
}
export const changeBluebox = (patch: Partial<Omit<BlueboxSettings, 'url'>>) => setSetting('bluebox', { ...blueboxSettings(), ...patch })
