import type { Call as VoiceCall } from '@twilio/voice-sdk'
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { CallResult, Resulted } from '@shared/calls'
import type { Call } from '@shared/types'
import { api, qs, showError } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { useConnections } from '@/lib/queries'
import { NoLineDialog } from './no-line-dialog'
import { PhoneWindow } from './phone-window'
import { checkMicrophone, explain, useLine } from './use-line'

/** `from`: one of your numbers. Left out, it is the one they know, or else the default. */
export type DialTarget = { phone: string; contactId?: string | null; name?: string | null; from?: string; /** The call task this is for. */ taskId?: string; /** Part of going through a list, which has stricter rules: not at night, and nobody twice. */ list?: true; /** They were called today already. */ again?: boolean; /** Says it where the call was started, instead of in a message. */ onRefused?: (err: Error) => void }
/** One call from start to finish, including the card after it. `log` is a call made on another phone that is not saved yet. */
export type Live = {
  id: string
  phase: 'incoming' | 'connecting' | 'ringing' | 'active' | 'failed' | 'ended' | 'log'
  direction: 'in' | 'out'
  phone: string; contactId: string | null; name: string | null
  /** Which of your numbers it is on. */
  line?: string
  callId?: string; answeredAt?: number; endedAt?: number
  muted?: boolean; problem?: string; notice?: string
  /** The id of a result, and what became of the call task. */
  outcome?: string; did?: Resulted['tasks']
  notes?: string
  /** Made on another phone and written down here. */
  manual?: boolean
  /** Nobody is called. */
  practice?: boolean
  taskId?: string
}
export type PhoneControls = { answer: () => void; hangUp: () => void; mute: () => void; press: (digit: string) => void; retry: () => void; patch: (id: string, next: Partial<Live>) => void; close: () => void; /** Saves how it went, or takes it back. Null when that did not work. */ result: (r: CallResult | null, at?: number) => Promise<Resulted | null>; keepNotes: (live: Live, onContact: boolean) => void }
/** One window at a time is on the phone. The server knows them by this. */
export const TAB = crypto.randomUUID()
let lane: Promise<unknown> = Promise.resolve()
/** Says whether this window is on the phone, one after the other, so the last word is the right one. */
const holdLine = (on: boolean) => { lane = lane.then(() => fetch('/api/phone/line', { method: 'POST', headers: { 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ tab: TAB, on }), keepalive: true }).catch(() => {})) }

/** `over`: calls that ended in this tab, by their id at Twilio, until Twilio says how. */
type Phone = { call: (target: DialTarget) => void; openDialer: () => void; over: Record<string, { answered: boolean; sec: number }>; live: Live | null; controls: PhoneControls | null; /** While a list of calls is gone through, its calls show there and not in the small window. */ dock: (on: boolean) => void }
const PhoneContext = createContext<Phone>({ call: () => {}, openDialer: () => {}, over: {}, live: null, controls: null, dock: () => {} })
/** const { call } = usePhone(); call({ phone: contact.phone, contactId: contact.id, name: contact.name }) */
export const usePhone = () => use(PhoneContext)

const NOTICES: Record<string, string> = { 'constant-audio-input-level': 'They may not hear you. Check your microphone.', 'high-rtt': 'Your connection is slow, so there may be a delay.', 'high-packet-loss': 'Your connection is weak, so the sound may break up.', 'high-packets-lost-fraction': 'Your connection is weak, so the sound may break up.', 'low-mos': 'Your connection is weak, so the sound may break up.' }

/** Lives above every page, so a call keeps going while you move around. */
export function PhoneProvider({ children }: { children: ReactNode }) {
  const connected = !!useConnections().data?.phone.connected
  const [live, render] = useState<Live | null>(null)
  const current = useRef<Live | null>(null)
  const voice = useRef<VoiceCall | null>(null)
  const alert = useRef<Notification | null>(null)
  const dialing = useRef(false)
  /** The call you ended yourself. */
  const hungUp = useRef<string>(undefined)
  const [dialer, setDialer] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [noLine, setNoLine] = useState<DialTarget | null>(null)
  const [ended, setEnded] = useState<Record<string, { answered: boolean; sec: number }>>({})
  const set = (next: Live | null) => { current.current = next; render(next) }
  const patch = (id: string, next: Partial<Live>) => { if (current.current?.id === id) set({ ...current.current, ...next }) }
  const show = (next: Live) => { set(next); setDialer(false); setCollapsed(false) }
  const [docked, dock] = useState(false)
  /** The saved call behind each one on screen. It is on its way for a moment, and what was picked or typed meanwhile waits for it. */
  const saved = useRef(new Map<string, Promise<Call | null>>())
  const pretend = useRef<ReturnType<typeof setTimeout>>(undefined)
  const busy = () => ['incoming', 'connecting', 'ringing', 'active'].includes(current.current?.phase ?? '')

  const follow = (call: VoiceCall, { id, phone, contactId, direction, line }: Live) => {
    voice.current = call
    let since = 0
    const began = Date.now()
    const sidOf = () => (direction === 'out' ? call.parameters.CallSid : call.customParameters.get('callSid'))
    const log = (answered: boolean) => {
      const sid = sidOf()
      if (sid) saved.current.set(id, api.post<Call>('/phone/calls', { phone, contactId, direction, sid, line, answered }).then(c => { patch(id, { callId: c.id, contactId: c.contactId }); return c }, err => { showError(err); return null }))
    }
    const over = () => {
      alert.current?.close()
      const l = current.current, sid = sidOf()
      if (sid) setEnded(all => ({ ...all, [sid]: { answered: !!since, sec: since && Math.round((Date.now() - since) / 1000) } }))
      if (l?.id !== id) return
      voice.current = null
      if (l.phase === 'incoming') set(null)
      else if (l.phase === 'connecting') set(l.problem || hungUp.current !== id ? { ...l, phase: 'failed', problem: l.problem ?? explain({}) } : null)
      else patch(id, { phase: 'ended', endedAt: Date.now(), notice: undefined })
      if (direction === 'out' && phone.startsWith('+1') && !since && hungUp.current !== id && Date.now() - began < 8000) void api.get<{ why: string | null }>('/phone/blocked').then(({ why }) => { if (why && !current.current?.outcome) patch(id, { phase: 'failed', problem: why }) }, () => {})
      // Twilio needs a moment to write down how the call ended.
      setTimeout(() => { void api.post('/phone/sync').catch(() => {}) }, 3000)
    }
    call.on('ringing', () => { patch(id, { phase: 'ringing' }); log(false) })
    call.on('accept', () => { since = Date.now(); alert.current?.close(); patch(id, { phase: 'active', answeredAt: Date.now(), problem: undefined }); log(true) })
    call.on('mute', (muted: boolean) => patch(id, { muted }))
    call.on('warning', (name: string) => { if (NOTICES[name]) patch(id, { notice: NOTICES[name] }) })
    call.on('warning-cleared', (name: string) => { if (current.current?.notice === NOTICES[name]) patch(id, { notice: undefined }) })
    call.on('error', (err: { code?: number }) => patch(id, { problem: explain(err) }))
    for (const event of ['disconnect', 'cancel', 'reject']) call.on(event, over)
  }

  const line = useLine(connected, call => {
    if (busy()) return call.ignore()
    const next: Live = { id: crypto.randomUUID(), phase: 'incoming', direction: 'in', phone: call.parameters.From ?? '', contactId: null, name: null, line: call.customParameters.get('line') || undefined }
    show(next)
    follow(call, next)
    void api.get<{ contactId: string; name: string } | null>(`/phone/caller${qs({ phone: next.phone })}`).catch(() => null).then(who => {
      if (who) patch(next.id, who)
      if (current.current?.id !== next.id || current.current.phase !== 'incoming' || document.hasFocus() || !('Notification' in window) || Notification.permission !== 'granted') return
      alert.current = new Notification(`${who?.name ?? phoneName(next.phone)} is calling`, { tag: 'crm-call', requireInteraction: true })
      alert.current.onclick = () => { window.focus(); alert.current?.close() }
    })
  })

  const dial = async (target: DialTarget) => {
    if (busy()) { setCollapsed(false); toast('You are already on a call'); return }
    if (dialing.current) return
    dialing.current = true
    let to: { phone: string; contactId: string | null; name: string | null; connected: boolean; practice: boolean; from: string | null }
    try { to = await api.post('/phone/dial', { phone: target.phone, contactId: target.contactId, from: target.from, taskId: target.list && target.taskId, again: target.again, tab: TAB }) } catch (err) {
      // Next to the number that was typed, or as a message when the call was started from somewhere else.
      if (target.onRefused) target.onRefused(err as Error)
      else if (dialer) setRefused((err as Error).message)
      else showError(err)
      return
    } finally { dialing.current = false }
    const name = to.name ?? target.name ?? null
    if (!to.connected && !to.practice) { set(null); setDialer(false); return setNoLine({ phone: to.phone, contactId: to.contactId, name, taskId: target.taskId }) }
    // Somebody called in that very moment.
    if (busy()) return holdLine(false)
    const next: Live = { id: crypto.randomUUID(), phase: 'connecting', direction: 'out', phone: to.phone, contactId: to.contactId, name, line: to.from ?? undefined, taskId: target.taskId, practice: to.practice || undefined }
    show(next)
    if (to.practice) {
      // It rings a moment and somebody picks up, so everything after that can be tried out.
      patch(next.id, { phase: 'ringing' })
      pretend.current = setTimeout(() => patch(next.id, { phase: 'active', answeredAt: Date.now() }), 2500)
      return
    }
    const waiting = () => current.current?.id === next.id
    try {
      await checkMicrophone()
      const device = await line.open.current?.()
      if (!device || !waiting()) return
      const call = await device.connect({ params: { To: to.phone, ...(to.from && { CallFrom: to.from }) } })
      if (waiting()) follow(call, next)
      else call.disconnect()
    } catch (err) { holdLine(false); patch(next.id, { phase: 'failed', problem: err instanceof Error && !('code' in err) ? err.message : explain(err as { code?: number }) }) }
  }

  const controls: PhoneControls = {
    patch,
    answer: () => {
      const id = live?.id, call = voice.current
      if (id && call) checkMicrophone().then(() => call.accept(), (err: Error) => patch(id, { problem: err.message }))
    },
    hangUp: () => {
      const call = voice.current, l = current.current
      // Clicked twice: it is over already, and the card asks how it went.
      if (!busy()) return
      hungUp.current = l?.id
      if (l?.practice) {
        clearTimeout(pretend.current)
        saved.current.set(l.id, api.post<Call>('/phone/calls', { phone: l.phone, contactId: l.contactId, direction: 'out', practice: true, answered: l.phase === 'active' }).then(c => { patch(l.id, { callId: c.id }); return c }, err => { showError(err); return null }))
        return patch(l.id, { phase: 'ended', endedAt: Date.now() })
      }
      if (!call) set(null)
      else if (current.current?.phase === 'incoming') call.reject()
      else call.disconnect()
    },
    mute: () => { const l = current.current; if (l?.practice) patch(l.id, { muted: !l.muted }); else voice.current?.mute(!voice.current.isMuted()) },
    press: digit => voice.current?.sendDigits(digit),
    retry: () => { if (live) void dial({ ...live, from: live.line, again: true }) },
    close: () => { set(null); setDialer(false) },
    result: async (r, when) => {
      const l = current.current
      if (!l) return null
      patch(l.id, { outcome: r?.id, did: undefined })
      try {
        const id = l.callId ?? (await saved.current.get(l.id))?.id, said = { outcome: r?.id ?? null, taskId: l.taskId, at: when }
        const done = id ? await api.patch<Resulted>(`/phone/calls/${id}`, said) : await api.post<Resulted>('/phone/calls', { ...said, outcome: r?.id, phone: l.phone, contactId: l.contactId, direction: l.direction, notes: l.notes?.trim() || undefined })
        saved.current.set(l.id, Promise.resolve(done))
        patch(l.id, { callId: done.id, contactId: done.contactId, did: done.tasks, phase: 'ended' })
        return done
      } catch (err) { showError(err); patch(l.id, { outcome: l.outcome, did: l.did }); return null }
    },
    keepNotes: (l, onContact) => {
      const id = l.callId ? Promise.resolve(l.callId) : saved.current.get(l.id)?.then(c => c?.id)
      void id?.then(id => (id ? api.patch(`/phone/calls/${id}`, { notes: l.notes, onContact }) : undefined)).catch(showError)
    },
  }
  // Said again and again while it goes on, so that a window that was closed in the middle holds nobody up for long.
  const talking = !!live && ['connecting', 'ringing', 'active'].includes(live.phase) && (!!live.practice || connected)
  useEffect(() => {
    if (!talking) return
    holdLine(true)
    const timer = setInterval(() => holdLine(true), 20_000), leave = () => holdLine(false)
    window.addEventListener('pagehide', leave)
    return () => { clearInterval(timer); window.removeEventListener('pagehide', leave); leave() }
  }, [talking])
  const small = !(docked && live?.taskId)
  return (
    <PhoneContext value={{ live, controls, dock, over: ended, call: target => void dial(target), openDialer: () => { setCollapsed(false); if (!busy()) { set(null); setRefused(null); setDialer(true) } } }}>
      {children}
      {(live || dialer) && small && <PhoneWindow live={live} controls={controls} online={line.online} refused={refused} onType={() => setRefused(null)} collapsed={collapsed} onCollapse={setCollapsed} />}
      <NoLineDialog target={noLine} onClose={() => setNoLine(null)} onCalled={t => show({ id: crypto.randomUUID(), phase: 'log', manual: true, direction: 'out', phone: t.phone, contactId: t.contactId ?? null, name: t.name ?? null, taskId: t.taskId })} />
    </PhoneContext>
  )
}
export const phoneName = (phone: string) => (/^\+?\d{5,}$/.test(phone) && phone !== '+266696687' ? phoneText(phone) : 'Hidden number')
