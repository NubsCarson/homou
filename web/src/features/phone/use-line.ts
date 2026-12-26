import type { Call, Device } from '@twilio/voice-sdk'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { api } from '@/lib/api'

const getToken = () => api.get<{ token: string }>('/phone/token').then(t => t.token)
const inTime = <T,>(job: Promise<T>) => Promise.race([job, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The phone line is not answering. Check your internet and try again.')), 15_000))])

/** This tab's connection to the phone line. The calling code is only downloaded once a phone is connected. `silent`: it does not ring by itself, see `useRingtone`. */
export function useLine(enabled: boolean, silent: boolean, onRing: (call: Call) => void) {
  const [online, setOnline] = useState(true)
  const open = useRef<(() => Promise<Device>) | null>(null)
  const ring = useEffectEvent(onRing), line = useRef<Device | null>(null), hush = useEffectEvent((d: Device | null) => d?.audio?.incoming(!silent))
  // Not by starting anew, which would end a call that is going on.
  useEffect(() => { hush(line.current) }, [silent])
  useEffect(() => {
    if (!enabled) return
    let device: Device | null = null, opening: Promise<Device> | null = null, closed = false
    const renew = async (d: Device) => {
      d.updateToken(await getToken())
      if (d.state === 'unregistered') await d.register()
      return d
    }
    const start = async () => {
      const [{ Device }, token] = await Promise.all([import('@twilio/voice-sdk'), getToken()])
      if (closed) throw new Error('The phone was disconnected')
      device = new Device(token, { closeProtection: true, codecPreferences: ['opus', 'pcmu'] as Call.Codec[], /* A customer who comes back while you still talk with a teammate. Everybody else is turned away in onRing. */ allowIncomingWhileBusy: true })
      line.current = device
      hush(device)
      device.on('incoming', (call: Call) => ring(call))
      device.on('registered', () => setOnline(true))
      device.on('unregistered', () => { if (!closed) setOnline(false) })
      device.on('tokenWillExpire', () => { void renew(device!).catch(() => {}) })
      device.on('error', () => {}) // Each call explains its own problem, and the timer below signs in again.
      await device.register()
      return device
    }
    const ready = () => (opening ??= inTime(!device ? start() : device.state === 'registered' ? Promise.resolve(device) : renew(device)).finally(() => { opening = null }))
    const check = () => { if (device?.state !== 'registered') ready().then(() => setOnline(true), () => { if (!closed) setOnline(false) }) }
    open.current = ready
    check()
    // Signs in again after sleep or a lost connection.
    const timer = setInterval(check, 20_000)
    window.addEventListener('online', check)
    return () => { closed = true; open.current = null; line.current = null; clearInterval(timer); window.removeEventListener('online', check); device?.destroy(); setOnline(true) }
  }, [enabled])
  return { online, open }
}

const MIC: Record<string, string> = {
  NotAllowedError: 'Your browser is not allowed to use the microphone. Click the icon to the left of the web address, allow the microphone, and try again. If it is already allowed, check System Settings, Privacy & Security, Microphone.',
  NotFoundError: 'No microphone found. Plug one in or connect your headphones, then try again.',
  NotReadableError: 'Another app is using your microphone. Close it and try again.',
}
/** Throws in plain words when the microphone cannot be used. */
export async function checkMicrophone() {
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()) } catch (err) { throw new Error(MIC[(err as Error).name] ?? 'Your microphone did not start. Check that it is connected, then try again.') }
}
export function explain(err: { code?: number }) {
  if (err.code === 31401) return MIC.NotAllowedError
  if (err.code === 31402) return MIC.NotFoundError
  if ([20101, 20104, 31204, 31205].includes(err.code ?? 0)) return 'The phone line signed out. Try again.'
  if ([31005, 31009, 53000, 53001, 53405].includes(err.code ?? 0)) return 'The connection dropped. Check your internet and call again.'
  return 'The call did not go through. Try again in a moment.'
}
