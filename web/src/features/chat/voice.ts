import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, showError } from '@/lib/api'

type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } }
type SpeechRecognitionEventLike = { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> }
type SpeechRecognitionErrorEventLike = { error: string }
type SpeechRecognitionLike = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((e: SpeechRecognitionEventLike) => void) | null
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const hasBrowserDictation = () => !!speechRecognitionCtor()
export const hasAudioRecording = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
export const canDictate = () => hasBrowserDictation() || hasAudioRecording()
export const canSpeak = () => typeof window !== 'undefined' && ('speechSynthesis' in window || typeof Audio !== 'undefined')

/** Turns markdown replies into plain spoken prose before reading aloud. */
export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---- Spoken replies (local Bluebox TTS when available, browser speechSynthesis fallback) ----

let activeAudio: HTMLAudioElement | null = null
let activeAudioUrl: string | null = null
let activeOnEnd: (() => void) | null = null
let blueboxDownUntil = 0

export function stopSpeaking() {
  if (activeAudio) {
    activeAudio.pause()
    activeAudio.src = ''
    activeAudio = null
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl)
    activeAudioUrl = null
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel() } catch { /* ignore */ }
  }
  const finish = activeOnEnd
  activeOnEnd = null
  finish?.()
}

export async function speakText(raw: string, { online = false, onEnd }: { online?: boolean; onEnd?: () => void } = {}): Promise<boolean> {
  stopSpeaking()
  const clean = stripMarkdownForSpeech(raw).slice(0, 3500)
  if (!clean) { onEnd?.(); return false }
  activeOnEnd = onEnd ?? null

  if (!online && typeof Audio !== 'undefined' && Date.now() > blueboxDownUntil) {
    try {
      const res = await fetch('/api/ai/speak', { method: 'POST', headers: { 'x-crm': '1', 'content-type': 'application/json' }, body: JSON.stringify({ text: clean }) })
      if (res.ok) {
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const audio = new Audio(url)
        activeAudio = audio
        activeAudioUrl = url
        audio.onended = () => stopSpeaking()
        audio.onerror = () => stopSpeaking()
        await audio.play()
        return true
      }
      if (res.status === 503 || res.status === 404) blueboxDownUntil = Date.now() + 60_000
    } catch {
      blueboxDownUntil = Date.now() + 60_000
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      const utterance = new SpeechSynthesisUtterance(clean)
      utterance.onend = () => {
        if (activeOnEnd === onEnd) { activeOnEnd = null; onEnd?.() }
      }
      utterance.onerror = () => {
        if (activeOnEnd === onEnd) { activeOnEnd = null; onEnd?.() }
      }
      window.speechSynthesis.speak(utterance)
      return true
    } catch { /* fall through */ }
  }

  const finish = activeOnEnd
  activeOnEnd = null
  finish?.()
  return false
}

// ---- Voice dictation (browser SpeechRecognition + MediaRecorder /api/ai/transcribe fallback) ----

export type DictationState = 'idle' | 'listening' | 'transcribing'

function joinDraft(base: string, spoken: string) {
  const a = base.trimEnd(), b = spoken.trim()
  if (!a) return b
  if (!b) return base
  return `${a} ${b}`
}

async function uploadAudio(blob: Blob): Promise<{ text: string; provider: string }> {
  const res = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: { 'x-crm': '1', 'content-type': blob.type || 'audio/webm' },
    body: blob,
  })
  const json = await res.json().catch(() => null) as { text?: string; provider?: string; error?: string; code?: string; data?: unknown } | null
  if (!res.ok) throw new ApiError(json?.error ?? 'Voice transcription did not work', json?.code ?? 'internal', json?.data)
  return { text: json?.text ?? '', provider: json?.provider ?? 'unknown' }
}

export function useVoiceDictation({ getText, setText }: { getText: () => string; setText: (next: string) => void }) {
  const [state, setState] = useState<DictationState>('idle')
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const baseRef = useRef('')
  const cancelledRef = useRef(false)
  const getTextRef = useRef(getText)
  const setTextRef = useRef(setText)
  getTextRef.current = getText
  setTextRef.current = setText

  const releaseTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
  }, [])

  const stop = useCallback((cancel = false) => {
    cancelledRef.current = cancel
    if (recognitionRef.current) {
      const rec = recognitionRef.current
      recognitionRef.current = null
      try { if (cancel) rec.abort(); else rec.stop() } catch { /* ignore */ }
      setState('idle')
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try { recorderRef.current.stop() } catch { /* ignore */ }
      if (cancel) {
        recorderRef.current = null
        releaseTracks()
        setState('idle')
      }
    }
  }, [releaseTracks])

  useEffect(() => () => stop(true), [stop])

  const startRecorder = useCallback(async () => {
    if (!hasAudioRecording()) {
      toast.error('This browser does not support voice dictation.')
      setState('idle')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const mime = MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : MediaRecorder.isTypeSupported?.('audio/webm') ? 'audio/webm' : ''
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      const chunks: BlobPart[] = []
      recorder.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data) }
      recorder.onstop = () => {
        recorderRef.current = null
        releaseTracks()
        if (cancelledRef.current || !chunks.length) { setState('idle'); return }
        setState('transcribing')
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
        void uploadAudio(blob).then(({ text }) => {
          if (text.trim()) setTextRef.current(joinDraft(baseRef.current, text))
          else toast('No speech heard')
        }, err => showError(err)).finally(() => setState('idle'))
      }
      recorderRef.current = recorder
      recorder.start()
      setState('listening')
    } catch {
      releaseTracks()
      toast.error('Microphone access was blocked. Allow the microphone in your browser and try again.')
      setState('idle')
    }
  }, [releaseTracks])

  const start = useCallback(() => {
    if (state !== 'idle') return
    stopSpeaking()
    cancelledRef.current = false
    baseRef.current = getTextRef.current()

    const Ctor = speechRecognitionCtor()
    if (!Ctor) {
      void startRecorder()
      return
    }

    try {
      const rec = new Ctor()
      rec.continuous = true
      rec.interimResults = true
      rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US'
      let settled = ''
      let fellBack = false
      rec.onresult = e => {
        let interim = ''
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const piece = e.results[i][0]?.transcript ?? ''
          if (e.results[i].isFinal) settled += piece
          else interim += piece
        }
        setTextRef.current(joinDraft(baseRef.current, settled + interim))
      }
      rec.onerror = e => {
        if (e.error === 'aborted') return
        if ((e.error === 'service-not-allowed' || e.error === 'network' || e.error === 'language-not-supported') && hasAudioRecording()) {
          fellBack = true
          recognitionRef.current = null
          try { rec.abort() } catch { /* ignore */ }
          void startRecorder()
          return
        }
        if (e.error === 'not-allowed' || e.error === 'audio-capture') toast.error('Microphone access was blocked. Allow the microphone in your browser and try again.')
        else if (e.error === 'no-speech') toast('No speech heard')
        recognitionRef.current = null
        setState('idle')
      }
      rec.onend = () => {
        if (fellBack) return
        recognitionRef.current = null
        setState('idle')
      }
      recognitionRef.current = rec
      rec.start()
      setState('listening')
    } catch {
      void startRecorder()
    }
  }, [state, startRecorder])

  const toggle = useCallback(() => {
    if (state === 'idle') start()
    else if (state === 'listening') stop(false)
  }, [state, start, stop])

  return { state, toggle, stop }
}
