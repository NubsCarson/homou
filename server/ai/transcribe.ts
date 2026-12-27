import { AppError } from '../lib/errors.ts'
import { getSetting } from '../lib/settings.ts'
import { DEFAULT_BLUEBOX_URL, validateBlueboxUrl } from '../providers/bluebox-calls.ts'
import { keyName, modeOf, urls } from './companies.ts'
import { explain } from './providers/problems.ts'
import { SaidNo } from './providers/wire.ts'

/** Audio transcription and optional local speech synthesis for Ask AI. Local Bluebox is preferred on this computer; OpenAI Whisper works anywhere. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024
export const voiceTargets = { bluebox: DEFAULT_BLUEBOX_URL }

function blueboxBaseUrl() {
  if (voiceTargets.bluebox !== DEFAULT_BLUEBOX_URL) return voiceTargets.bluebox
  const configured = getSetting<string>('bluebox_url')
  if (typeof configured === 'string' && configured.trim()) {
    try { return validateBlueboxUrl(configured) } catch { /* fall back to default loopback */ }
  }
  return voiceTargets.bluebox
}

export type TranscribeInput = {
  audio: Uint8Array
  mime?: string
  filename?: string
  language?: string
}
export type TranscribeResult = { text: string; provider: 'bluebox' | 'openai' }

function audioFilename(mime: string, given?: string) {
  if (given && /\.[a-z0-9]{2,5}$/i.test(given)) return given
  const ext = /mp4|m4a/i.test(mime) ? 'm4a' : /ogg/i.test(mime) ? 'ogg' : /wav/i.test(mime) ? 'wav' : /mpeg|mp3/i.test(mime) ? 'mp3' : 'webm'
  return `voice.${ext}`
}

async function sendTranscription(url: string, headers: Record<string, string>, { audio, mime = 'audio/webm', filename, language }: TranscribeInput, timeoutMs: number) {
  const form = new FormData()
  const copy = new Uint8Array(audio.byteLength)
  copy.set(audio)
  form.append('file', new Blob([copy], { type: mime || 'audio/webm' }), audioFilename(mime, filename))
  form.append('model', 'whisper-1')
  if (language?.trim()) form.append('language', language.trim().slice(0, 16))
  return fetch(url, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(timeoutMs) })
}

export async function transcribeAudio(input: TranscribeInput): Promise<TranscribeResult> {
  if (!input.audio.byteLength) throw new AppError('No audio was sent', { status: 400, code: 'invalid' })
  if (input.audio.byteLength > MAX_AUDIO_BYTES) throw new AppError('That recording is too long. Keep voice notes under 25 MB.', { status: 413, code: 'too_big' })

  if (!process.env.CRM_HOST) {
    try {
      const res = await sendTranscription(`${blueboxBaseUrl()}/v1/audio/transcriptions`, {}, input, 15_000)
      if (res.ok) {
        const data = await res.json().catch(() => null) as { text?: unknown } | null
        if (typeof data?.text === 'string') return { text: data.text.trim(), provider: 'bluebox' }
      }
    } catch { /* Local Bluebox is optional; fall through to OpenAI Whisper. */ }
  }

  const openaiKey = modeOf('openai') === 'key' ? getSetting<string>(keyName('openai')) : null
  if (openaiKey) {
    let res: Response
    try {
      res = await sendTranscription(`${urls.openai}/audio/transcriptions`, { authorization: `Bearer ${openaiKey}` }, input, 45_000)
    } catch (err) {
      const why = explain('openai', err)
      if (why instanceof AppError) throw why
      throw new AppError(why?.message ?? 'OpenAI could not be reached for voice transcription.', { status: 503, code: 'offline' })
    }
    const data = await res.json().catch(() => ({})) as Record<string, unknown>
    if (!res.ok) {
      const why = explain('openai', new SaidNo(res.status, data, res.headers), 'Whisper')
      if (why instanceof AppError) throw why
      throw new AppError(why?.message ?? 'Voice transcription did not work. Try again in a minute.', { status: res.status >= 400 && res.status < 600 ? res.status : 502, code: 'ai_failed' })
    }
    return { text: String(data.text ?? '').trim(), provider: 'openai' }
  }

  throw new AppError(
    process.env.CRM_HOST
      ? 'Voice transcription needs an OpenAI API key in Settings while the CRM runs online.'
      : 'Voice transcription needs local Bluebox or an OpenAI API key in Settings.',
    { status: 409, code: 'not_connected', data: { company: 'openai', model: null } },
  )
}

export async function speakAudio(text: string, voice?: string): Promise<{ audio: ArrayBuffer; mime: string; provider: 'bluebox' }> {
  if (process.env.CRM_HOST) throw new AppError('Local voice playback only works while the CRM runs on your own computer.', { status: 503, code: 'offline' })
  const chosenVoice = voice?.trim() || getSetting<string>('bluebox_voice_id')?.trim() || 'alloy'
  try {
    const res = await fetch(`${blueboxBaseUrl()}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'tts-1', input: text, voice: chosenVoice }),
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) return { audio: await res.arrayBuffer(), mime: res.headers.get('content-type') || 'audio/wav', provider: 'bluebox' }
  } catch { /* Local Bluebox is optional; the browser falls back to built-in speech. */ }
  throw new AppError('Local voice playback is not running on this computer.', { status: 503, code: 'offline' })
}
