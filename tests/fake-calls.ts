import { MESSAGE_FUNCTION, VOICE_FUNCTION } from '../server/providers/twilio-function.ts'
import type { startFakeTwilio } from './fake-twilio.ts'

type Attrs = Record<string, any>
type Verb = { verb: string; attrs: Attrs; text?: string; inside: Verb[] }
/** One half of a call, the way Twilio lists it, with what it is doing. */
export type Leg = { row: Attrs; who: string; todo: Verb[]; dial?: { attrs: Attrs; legs: Leg[]; picked?: Leg }; asked?: Attrs; queue?: { name: string; attrs: Attrs }; screening?: Leg; partner?: Leg; heard: string[]; params: Record<string, string>; began?: number; recording?: Attrs }

/** Builds what the script answers, the way Twilio's own library does. */
class VoiceResponse {
  verbs: Verb[] = []
  add(verb: string, args: any[], into = this.verbs) { const attrs = typeof args[0] === 'object' ? args[0] : {}, text = args.find(a => typeof a === 'string'); const v: Verb = { verb, attrs, text, inside: [] }; into.push(v); return v }
  say(...a: any[]) { this.add('say', a) } play(...a: any[]) { this.add('play', a) } hangup() { this.add('hangup', []) } record(...a: any[]) { this.add('record', a) } leave() { this.add('leave', []) } enqueue(...a: any[]) { this.add('enqueue', a) }
  gather(...a: any[]) { const v = this.add('gather', a); return { say: (...b: any[]) => { this.add('say', b, v.inside) } } }
  dial(...a: any[]) {
    const v = this.add('dial', a)
    return { number: (...b: any[]) => { this.add('number', b, v.inside) }, queue: (...b: any[]) => { this.add('queue', b, v.inside) }, client: () => { const c = this.add('client', [], v.inside); return { identity: (x: string) => { c.text = x }, parameter: (p: { name: string; value: string }) => { c.attrs[p.name] = p.value } } } }
  }
}
const load = (code: string) => { const exports: any = {}; new Function('exports', 'Twilio', 'console', code)(exports, { twiml: { VoiceResponse } }, { error() {} }); return exports.handler as (c: object, e: object, cb: (err: unknown, r: VoiceResponse) => void) => void }

/**
 * Plays calls against the fake Twilio: it asks the real script what to do, by the rules that stand in Twilio's pages. A half that is redirected leaves the other one,
 * and that goes on after its <Dial>, or ends. A phone is "picked up" before anybody pressed 1. `greedy`: the others stop ringing as soon as one is picked up, which is
 * the worst that Twilio's words allow. The clock is its own, a few minutes back, so nothing has to wait.
 */
export function playCalls(fake: Awaited<ReturnType<typeof startFakeTwilio>>, { greedy = true, scripts = { '/voice': VOICE_FUNCTION, '/message': MESSAGE_FUNCTION } as Record<string, string> } = {}) {
  let n = 0, clock = Date.now() - 300_000
  const legs: Leg[] = [], functions = Object.fromEntries(Object.entries(scripts).map(([k, code]) => { try { return [k, load(code)] } catch { return [k, null] } }))
  const at = () => new Date(clock).toUTCString(), context = () => Object.fromEntries([...fake.services.values()].flatMap(s => s.variables.map((v: Attrs) => [v.key, v.value])))
  const isOver = (l: Leg) => !['ringing', 'in-progress'].includes(l.row.status)
  function start(from: string, to: string, who: string, parent?: Leg, params: Record<string, string> = {}): Leg {
    const row: Attrs = { sid: `CA${String(++n).padStart(6, '0')}${crypto.randomUUID().replaceAll('-', '').slice(6)}`, parent_call_sid: parent?.row.sid ?? null, from, to, status: 'ringing', duration: null, start_time: at(), end_time: null, date_created: at(), date_updated: at() }
    fake.calls.unshift(row)
    const leg: Leg = { row, who, todo: [], heard: [], params }
    legs.push(leg)
    return leg
  }
  /** What the script says to a request of this half. When it breaks, Twilio asks the second address. */
  function ask(leg: Leg, url: string, more: Attrs = {}, fallback = leg.params.fallback) {
    const u = new URL(url, 'https://fake.twil.io'), event = { CallSid: leg.row.sid, From: leg.row.from, To: leg.row.to, ...Object.fromEntries(u.searchParams), ...more }
    let out: Verb[] | null = null
    try { functions[u.pathname]!(context(), event, (_, r) => { out = r.verbs }) } catch { /* the second address */ }
    if (!out && fallback) return ask(leg, fallback, {}, '')
    return out ?? [{ verb: 'say', attrs: {}, text: 'An application error has occurred', inside: [] }, { verb: 'hangup', attrs: {}, inside: [] }]
  }
  const answered = (l: Leg) => { if (l.row.status === 'ringing') { l.row.status = 'in-progress'; l.began = clock } }
  function bridge(a: Leg, b: Leg, record: string, on: Leg) {
    answered(a); answered(b); a.partner = b; b.partner = a
    if (record !== 'do-not-record') { on.recording = { sid: `RE${++n}`, call_sid: on.row.sid, source: 'DialVerb', status: 'in-progress', duration: null, start_time: at(), date_created: at() }; fake.recordings.unshift(on.recording); (on.recording as any).began = clock }
  }
  const stopRecording = (...ls: (Leg | undefined)[]) => { for (const l of ls) if (l?.recording) { l.recording.status = 'completed'; l.recording.duration = String(Math.round((clock - l.recording.began) / 1000)); l.recording = undefined } }
  function part(l: Leg) { const p = l.partner; stopRecording(l, p); l.partner = undefined; if (p) p.partner = undefined; return p }
  function run(leg: Leg, verbs: Verb[]) { leg.todo = [...verbs]; step(leg) }
  function step(leg: Leg): void {
    for (let v = leg.todo.shift(); v; v = leg.todo.shift()) {
      if (v.verb === 'say' || v.verb === 'play') { answered(leg); leg.heard.push(v.text!); continue }
      if (v.verb === 'hangup') return end(leg)
      if (v.verb === 'record' || v.verb === 'gather') { answered(leg); leg.asked = v.attrs; leg.heard.push(...v.inside.map(x => x.text!)); if (v.verb === 'record') leg.heard.push('beep'); return }
      if (v.verb === 'enqueue') { answered(leg); leg.queue = { name: v.text!, attrs: v.attrs }; if (!fake.queues.some(q => q.friendly_name === v.text)) fake.queues.push({ sid: `QU${++n}`, friendly_name: v.text, current_size: 0 }); size(v.text!, 1); music(leg); return }
      if (v.verb === 'dial') return dial(leg, v)
      throw new Error(`Nobody plays <${v.verb}>`)
    }
    // Nothing more to do. Whoever is still here is put through, if it was only asked for a 1.
    if (leg.screening) { const parent = leg.screening; leg.screening = undefined; return connect(parent, leg) }
    end(leg)
  }
  const size = (name: string, by: number) => { const q = fake.queues.find(q => q.friendly_name === name)!; q.current_size += by }
  function music(leg: Leg, waited = 0) { for (const v of ask(leg, leg.queue!.attrs.waitUrl, { QueueTime: String(waited) })) if (v.verb === 'leave') return leaveQueue(leg, 'leave'); else leg.heard.push(v.text === undefined ? v.verb : 'music') }
  function leaveQueue(leg: Leg, result: string) { const { name, attrs } = leg.queue!; leg.queue = undefined; size(name, -1); run(leg, ask(leg, attrs.action, { QueueResult: result })) }
  function dial(leg: Leg, v: Verb): void {
    const [first] = v.inside, dialing = leg.dial = { attrs: v.attrs, legs: [] as Leg[] } as NonNullable<Leg['dial']>
    if (first.verb === 'queue') {
      const waiting = legs.find(l => l.queue?.name === first.text)
      if (!waiting) { leg.dial = undefined; return step(leg) }
      size(first.text!, -1)
      bridge(leg, waiting, v.attrs.record ?? 'do-not-record', waiting)
      return
    }
    for (const t of v.inside) {
      const to = t.verb === 'client' ? `client:${t.text}` : t.text!, kid = start(v.attrs.callerId ?? leg.row.from, to, to, leg, t.verb === 'client' ? { ...t.attrs } : { url: t.attrs.url ?? '' })
      dialing.legs.push(kid)
    }
  }
  function connect(parent: Leg, kid: Leg) {
    parent.dial!.picked = kid
    for (const l of parent.dial!.legs) if (l !== kid && !isOver(l)) finish(l, 'canceled')
    bridge(parent, kid, parent.dial!.attrs.record ?? 'do-not-record', parent)
  }
  /** Every half of this <Dial> has ended or timed out. */
  function dialed(parent: Leg, status: string, bridged: boolean) {
    const d = parent.dial!
    parent.dial = undefined
    if (isOver(parent)) return
    if (d.attrs.action) run(parent, ask(parent, d.attrs.action, { DialCallStatus: status, DialBridged: String(bridged) })); else step(parent)
  }
  function finish(l: Leg, status: string) { l.row.status = status; l.row.end_time = l.row.date_updated = at(); l.row.duration = String(l.began ? Math.round((clock - l.began) / 1000) : 0) }
  /** This half is over, whoever hung up. */
  function end(l: Leg, status = 'completed') {
    if (isOver(l)) return
    const p = part(l), queued = l.queue, parent = legs.find(x => x.dial?.legs.includes(l)), d = l.dial
    finish(l, l.began ? status : status === 'completed' ? 'no-answer' : status)
    if (queued) { l.queue = undefined; if (!p) size(queued.name, -1) }
    if (d) { l.dial = undefined; for (const k of d.legs) if (!isOver(k)) end(k, 'completed') }
    if (parent && !isOver(parent)) {
      if (parent.dial!.picked === l) dialed(parent, 'completed', true)
      else if (parent.dial!.legs.every(isOver)) dialed(parent, l.screening ? 'completed' : l.row.status, false)
      else if (l.screening && greedy) dialed(parent, 'completed', false)
      l.screening = undefined
    } else if (p && !isOver(p)) {
      if (p.queue) { const q = p.queue; p.queue = undefined; run(p, ask(p, q.attrs.action, { QueueResult: 'bridged' })) } else { p.dial = undefined; step(p) }
    }
  }
  fake.redirect = (sid, to) => {
    const leg = legs.find(l => l.row.sid === sid)!, p = part(leg), parent = legs.find(x => x.dial?.legs.includes(leg)), d = leg.dial, queued = leg.queue
    leg.dial = undefined; leg.queue = undefined; leg.asked = undefined
    if (queued && !p) size(queued.name, -1)
    // Twilio asks the old address too, and does nothing with the answer.
    for (const k of d?.legs ?? []) if (!isOver(k)) finish(k, k.began ? 'completed' : 'canceled')
    if (parent && !isOver(parent)) { parent.dial!.legs = parent.dial!.legs.filter(k => k !== leg); if (parent.dial!.picked === leg) dialed(parent, 'completed', true) } else if (p && !isOver(p) && !d) { p.dial = undefined; step(p) }
    if (to.FallbackUrl) leg.params.fallback = to.FallbackUrl
    run(leg, ask(leg, to.Url))
  }
  return {
    legs, pass: (seconds: number) => { clock += seconds * 1000 },
    /** Somebody calls one of our numbers. */
    callIn(from: string, to: string) { const { voice_url, voice_fallback_url } = fake.numbers.find(x => x.phone_number === to)!, leg = start(from, to, from, undefined, { fallback: voice_fallback_url }); run(leg, ask(leg, voice_url)); return leg },
    /** A browser calls, with what it hands to device.connect. */
    connect(identity: string, params: Record<string, string>) { const leg = start(`client:${identity}`, params.To ?? '', `client:${identity}`); run(leg, ask(leg, '/voice', params)); return leg },
    /** Who rings right now. */
    ringing: () => legs.filter(l => l.row.status === 'ringing' && l.row.parent_call_sid).map(l => l.who),
    half: (who: string) => legs.findLast(l => l.who === who && !isOver(l))!,
    /** Somebody picks up. On their own phone they hear whom it is about first. */
    pickUp(who: string) {
      const leg = legs.findLast(l => l.who === who && l.row.status === 'ringing')!, parent = legs.find(x => x.dial?.legs.includes(leg))!
      if (!leg.params.url) return connect(parent, leg), leg
      answered(leg); leg.screening = parent
      if (greedy) for (const l of parent.dial!.legs) if (l !== leg && !isOver(l)) finish(l, 'canceled')
      run(leg, ask(leg, leg.params.url))
      return leg
    },
    press(leg: Leg, digit: string) { const { action } = leg.asked!; leg.asked = undefined; run(leg, ask(leg, action, { Digits: digit })) },
    /** Nobody presses anything, like an answering machine. */
    silence(leg: Leg) { leg.asked = undefined; step(leg) },
    decline(who: string) { const leg = legs.findLast(l => l.who === who && l.row.status === 'ringing')!; end(leg, 'busy') },
    /** It rang for as long as it may. */
    timeOut(caller: Leg) { const d = caller.dial!; for (const l of d.legs) if (!isOver(l)) finish(l, 'no-answer'); clock += 25_000; dialed(caller, 'no-answer', false) },
    waits: (leg: Leg, seconds: number) => { clock += seconds * 1000; music(leg, seconds) },
    hangUp: (leg: Leg) => end(leg),
    talksTo: (leg: Leg) => leg.partner?.who,
    leaveMessage(leg: Leg, seconds: number) { clock += seconds * 1000; fake.recordings.unshift({ sid: `RE${++n}`, call_sid: leg.row.sid, source: 'RecordVerb', status: 'completed', duration: String(seconds), start_time: at(), date_created: at() }); const { action } = leg.asked!; leg.asked = undefined; run(leg, ask(leg, action)) },
  }
}
