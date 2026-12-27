import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

type Status = 'CallPrepared' | 'CallLive' | 'CallCompleted' | 'CallEnded' | 'CallFailed' | 'CallKilled'
type FakeCall = { callId: string; destination: string; voiceId: string; mode: string; status: Status; recordRequested: boolean; recordingConsent: string; recordingSaved: boolean; turnCount: number }
type FakeTurn = { turnId: string; callId: string; speaker: 'TurnAgent' | 'TurnCaller' | 'TurnSystem'; text: string; timestamp: string }
const OVER: Status[] = ['CallCompleted', 'CallEnded', 'CallFailed', 'CallKilled']

export function sound(seconds: number) {
  const data = Buffer.alloc(8_000 * 2 * seconds), head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(8_000, 24); head.writeUInt32LE(16_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

export async function startFakeBluebox(port = 0) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-bluebox-'))
  fs.mkdirSync(path.join(dataDir, 'recordings'))
  let count = 0
  const fake = {
    url: '', dataDir, service: 'bluebox', broken: false,
    policy: { posture: 'Supervised', killSwitch: false, allowlist: [] as string[] },
    voices: [{ voiceId: 'af_heart', name: 'Heart', active: true }, { voiceId: 'am_puck', name: 'Puck', active: true }, { voiceId: 'old', name: 'Retired', active: false }],
    calls: [] as FakeCall[], transcripts: {} as Record<string, FakeTurn[]>,
    asked: [] as { action: string; payload: Record<string, unknown> }[], requests: [] as string[],
    of(sid: string) { const call = fake.calls.find(c => c.callId === sid); if (!call) throw new Error(`Unknown callId "${sid}".`); return call },
    person: {
      approve(sid: string) {
        const call = fake.of(sid), { posture, killSwitch, allowlist } = fake.policy
        if (call.status !== 'CallPrepared') throw new Error(`Call ${sid} cannot transition to live.`)
        if (call.mode !== 'Rehearsal' && (killSwitch || posture === 'LocalSafe' || !allowlist.includes(call.destination))) throw new Error(`Live dial blocked under ${posture}`)
        call.status = 'CallLive'
        fake.person.turn(sid, 'TurnSystem', `${call.mode} audio session live.`)
      },
      turn(sid: string, speaker: FakeTurn['speaker'], text: string, at = Date.now()) {
        fake.of(sid).turnCount++
        ;(fake.transcripts[sid] ??= []).push({ turnId: `turn-${++count}`, callId: sid, speaker, text, timestamp: new Date(at).toISOString() })
      },
      record(sid: string, bytes: Buffer | null) { Object.assign(fake.of(sid), { recordingConsent: 'ConsentGranted', recordingSaved: true }); if (bytes) fs.writeFileSync(path.join(dataDir, 'recordings', `${sid}.wav`), bytes) },
      end(sid: string, status: Status = 'CallCompleted') { fake.of(sid).status = status },
    },
    stop: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => { fs.rmSync(dataDir, { recursive: true, force: true }); resolve() }) }),
  }
  const snapshot = () => ({
    mode: 'live', version: '0.1.0', dataDir, baseUrl: fake.url, policy: fake.policy, voice: { daemonStatus: 'DaemonReady', voices: fake.voices }, call: { audioLeaseOwner: '', callIds: fake.calls.map(c => c.callId), calls: fake.calls },
    metadata: { transcripts: Object.fromEntries(fake.calls.filter(c => c.turnCount > 0 || !OVER.includes(c.status)).slice(-25).flatMap(c => (fake.transcripts[c.callId] ? [[c.callId, fake.transcripts[c.callId]]] : []))), lastNotice: '', counter: count },
  })
  function act(action: string, payload: Record<string, unknown>): [number, unknown] {
    fake.asked.push({ action, payload })
    if (action === 'prepareCall') {
      const destination = String(payload.destination ?? ''), mode = String(payload.mode || 'Rehearsal')
      if (!['Rehearsal', 'MacContinuity', 'Carrier'].includes(mode)) return [400, { ok: false, error: 'invalid_mode', message: 'Use Rehearsal, MacContinuity, or Carrier.' }]
      if (!/^\+[1-9]\d{6,14}$/.test(destination)) return [400, { ok: false, error: 'invalid_destination', message: 'Enter a valid E.164 phone number.' }]
      fake.calls.push({ callId: `call-${Date.now()}-${++count}`, destination, mode, voiceId: String(payload.voiceId ?? 'af_heart'), status: 'CallPrepared', recordRequested: payload.recordRequested === true, recordingConsent: payload.recordRequested === true ? 'ConsentPending' : 'ConsentNone', recordingSaved: false, turnCount: 0 })
      return [200, snapshot()]
    }
    if (action === 'approveAndDial') { try { fake.person.approve(String(payload.callId)) } catch (err) { return [409, { ok: false, error: 'policy_denied', message: (err as Error).message }] } return [200, snapshot()] }
    if (action === 'killCall') {
      const call = fake.calls.find(c => c.callId === payload.callId)
      if (!call || OVER.includes(call.status)) return [409, { ok: false, error: 'action_rejected', message: `Cannot kill call ${String(payload.callId)}.` }]
      call.status = 'CallKilled'
      return [200, snapshot()]
    }
    return [400, { ok: false, error: 'unknown_action', message: `Unknown console action "${action}".` }]
  }
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const route = `${req.method} ${req.url}`, answer = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
      fake.requests.push(route)
      if (fake.broken) { res.writeHead(200, { 'content-type': 'text/html' }); return void res.end('<html>') }
      if (route === 'GET /health') return answer(200, { ok: true, service: fake.service, version: '0.1.0', posture: fake.policy.posture, killSwitch: fake.policy.killSwitch, activeCalls: fake.calls.filter(c => !OVER.includes(c.status)).length })
      if (!/^(127\.0\.0\.1|localhost)(:|$)/.test(req.headers.host ?? '')) return answer(403, { ok: false, error: 'forbidden_host', message: 'Disallowed Host header for Console API.' })
      if (route === 'GET /api/console/snapshot') return answer(200, snapshot())
      if (route !== 'POST /api/console/action') return answer(404, { ok: false, error: 'not_found' })
      if (req.headers['x-bluebox-console'] !== '1') return answer(403, { ok: false, error: 'forbidden', message: 'Missing required X-Bluebox-Console: 1 header' })
      const { action, payload } = JSON.parse(Buffer.concat(chunks).toString()) as { action: string; payload: Record<string, unknown> }
      answer(...act(action, payload ?? {}))
    })
  })
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve))
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return fake
}
