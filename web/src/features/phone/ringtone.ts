import { useRef } from 'react'

/** The same sound Twilio plays. In a team somebody else can be asked first, so when it starts is decided here. */
const SOUND = 'https://sdk.twilio.com/js/client/sounds/releases/1.0.0/incoming.mp3'
export function useRingtone() {
  const sound = useRef<HTMLAudioElement | null>(null)
  return {
    start: () => { sound.current ??= Object.assign(new Audio(SOUND), { loop: true }); void sound.current.play().catch(() => { /* A tab nobody has clicked in yet may not make a sound. */ }) },
    stop: () => { sound.current?.pause(); if (sound.current) sound.current.currentTime = 0 },
  }
}
