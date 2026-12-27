import http from 'node:http'
import { QueryClientProvider } from '@tanstack/react-query'
import { eq, like, or } from 'drizzle-orm'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_EFFORTS, AI_SPEEDS, COMPANIES, type CompanyKey, type CompanyState, type ModelsView } from '../shared/models.ts'
import { app } from '../server/app.ts'
import { KNOWN, specsOf } from '../server/ai/catalog.ts'
import { startChat } from '../server/ai/chat.ts'
import { aiStatus, saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { connectCompany, defaultEffort, defaultSpeed, pointAtFakes, refreshLists, urls } from '../server/ai/companies.ts'
import { startAi } from '../server/ai/index.ts'
import { viaKey, type ModelRequest } from '../server/ai/models.ts'
import { forPlan } from '../server/ai/providers/responses.ts'
import { effortOf, type Setup, type Spec } from '../server/ai/providers/talk.ts'
import { voiceTargets } from '../server/ai/transcribe.ts'
import { activities, agents, aiRuns, approvals, blocklist, contacts, db, messages, notifications, settings, tags, workflowRuns, workflows } from '../server/db/index.ts'
import { addSampleData } from '../server/db/sample.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent } from '../server/lib/bus.ts'
import { setSetting } from '../server/lib/settings.ts'
import { isMinorMention, parseBounce, stripQuotedReply } from '../server/providers/mail-kind.ts'
import { notify } from '../server/services/activity.ts'
import { consentFor, isStopWord, noteConsent } from '../server/services/consent.ts'
import { createContact, getContact } from '../server/services/contacts.ts'
import { receiveMessage, saysNoTexts } from '../server/services/messages.ts'
import { blockedAs } from '../server/services/never-email.ts'
import { ensureConversation } from '../server/services/conversations.ts'
import { asksToStop, onAnswer } from '../server/workflows/answers.ts'
import { createWorkflow, publish } from '../server/workflows/store.ts'
import { enrollAs } from '../server/workflows/engine.ts'
import { getRun } from '../server/workflows/runs.ts'
import { FakeModels, GOOD_KEYS, LISTS, specFor } from './fake-models.ts'

vi.mock('../server/ai/models.ts', async original => ({
  ...await original<typeof import('../server/ai/models.ts')>(),
  signedIn: async () => 'missing',
}))

vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
const { queryClient, NEED_STATES } = await import('../web/src/lib/queries')
const { MODELS_KEY } = await import('../web/src/features/models/data')
const { AiNotice, NOT_CONNECTED } = await import('../web/src/features/ai/notice')
const { stripMarkdownForSpeech } = await import('../web/src/features/chat/voice')

const fakes = new FakeModels()
let seq = 0
const req = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`http://localhost:4747/api${url}`, {
    method,
    headers: {
      host: 'localhost:4747',
      'x-crm': '1',
      ...(body !== undefined && !(body instanceof FormData) && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : body instanceof FormData ? body : body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body),
  }, { door: 'home' })

const html = (el: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, el)))

const origOpenAiList = { ...LISTS.openai, data: [...LISTS.openai.data] }
const origBluebox = voiceTargets.bluebox
const origOpenAiUrl = urls.openai
const origCrmHost = process.env.CRM_HOST
const origAnthropicBase = process.env.ANTHROPIC_BASE_URL

beforeAll(async () => {
  seed()
  startAi()
  onEvent(onAnswer)
  await fakes.start()
  pointAtFakes(fakes.base)
})

afterAll(async () => {
  LISTS.openai = { ...origOpenAiList, data: [...origOpenAiList.data] }
  voiceTargets.bluebox = origBluebox
  urls.openai = origOpenAiUrl
  if (origCrmHost === undefined) delete process.env.CRM_HOST; else process.env.CRM_HOST = origCrmHost
  if (origAnthropicBase === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = origAnthropicBase
  await fakes.stop()
})

beforeEach(async () => {
  await eventsSettled()
  LISTS.openai = { ...origOpenAiList, data: [...origOpenAiList.data] }
  voiceTargets.bluebox = origBluebox
  pointAtFakes(fakes.base)
  if (origCrmHost === undefined) delete process.env.CRM_HOST; else process.env.CRM_HOST = origCrmHost
  if (origAnthropicBase === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = origAnthropicBase
  db.delete(approvals).run()
  db.delete(aiRuns).run()
  db.delete(agents).run()
  db.delete(notifications).run()
  db.delete(blocklist).run()
  db.delete(settings).where(or(eq(settings.key, 'ai_companies'), like(settings.key, 'ai_key%'))).run()
  saveAiSettings({ mode: null, keyHint: null, paused: false, monthlyCapUsd: 20, problem: null })
  useFakeModel(null)
  fakes.forget()
  fakes.keys = { ...GOOD_KEYS }
  fakes.brain = async () => ({ text: 'Ready' })
  queryClient.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ---- 1. Codex models ----

describe('Codex models in catalog and Responses API', () => {
  it('keeps Codex entries quiet with xhigh effort and preserves OpenAI dearest === 60', () => {
    const codexIds = ['gpt-5.3-codex', 'gpt-5.2-codex', 'gpt-5.1-codex-max', 'gpt-5.1-codex', 'gpt-5.1-codex-mini', 'codex-mini-latest']
    for (const id of codexIds) {
      const entry = KNOWN.openai.find(k => k.id === id)
      expect(entry, id).toBeDefined()
      expect(entry!.quiet).toBe(true)
      expect(entry!.efforts).toEqual(['low', 'medium', 'high', 'xhigh'])
    }
    const dearest = Math.max(...KNOWN.openai.map(k => k.price!.input + k.price!.output))
    expect(dearest).toBe(60)
  })

  it('admits gpt-*-codex and codex-* from OpenAI /models with xhigh effort while still filtering audio/image/dated jobs', async () => {
    LISTS.openai = {
      object: 'list',
      data: [
        ...origOpenAiList.data,
        { id: 'gpt-5.3-codex', object: 'model', created: 1_790_000_020, owned_by: 'openai', shutdown_date: null },
        { id: 'gpt-5.1-codex-max', object: 'model', created: 1_790_000_019, owned_by: 'openai', shutdown_date: null },
        { id: 'codex-mini-latest', object: 'model', created: 1_790_000_018, owned_by: 'openai', shutdown_date: null },
        { id: 'gpt-5.3-codex-2026-11-01', object: 'model', created: 1_790_000_017, owned_by: 'openai', shutdown_date: null },
        { id: 'gpt-5-audio-preview', object: 'model', created: 1_790_000_016, owned_by: 'openai', shutdown_date: null },
      ],
    }
    await connectCompany('openai', { mode: 'key', key: GOOD_KEYS.openai })
    await refreshLists(0)

    const specs = specsOf('openai')
    const ids = specs.map(s => s.id)
    expect(ids).toContain('gpt-5.3-codex')
    expect(ids).toContain('gpt-5.1-codex-max')
    expect(ids).toContain('codex-mini-latest')
    expect(ids).not.toContain('gpt-5.3-codex-2026-11-01')
    expect(ids).not.toContain('gpt-5-audio-preview')

    expect(specs.find(s => s.id === 'gpt-5.3-codex')!.efforts).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(specs.find(s => s.id === 'codex-mini-latest')!.efforts).toEqual(['low', 'medium', 'high', 'xhigh'])

    const view = await (await req('GET', '/ai/models')).json() as ModelsView
    const codexModel = view.models.find(m => m.id === 'openai/gpt-5.3-codex')
    expect(codexModel).toMatchObject({ id: 'openai/gpt-5.3-codex', name: 'GPT-5.3 Codex', efforts: ['low', 'medium', 'high', 'xhigh'], fast: true })
  })

  it('strips max_output_tokens and service_tier for ChatGPT plan requests while keeping reasoning effort', () => {
    const planBody = forPlan({
      model: 'gpt-5.3-codex',
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }],
      max_output_tokens: 32_000,
      service_tier: 'priority',
      reasoning: { effort: 'xhigh' },
    })
    expect(planBody.max_output_tokens).toBeUndefined()
    expect(planBody.service_tier).toBeUndefined()
    expect(planBody.reasoning).toEqual({ effort: 'xhigh' })
  })
})

// ---- 2. Thinking effort & speed controls ----

describe('Thinking effort and speed controls', () => {
  const setupWith = (efforts: Spec['efforts'], effort: Setup['effort']): Setup => ({
    model: { ...specFor('openai'), efforts },
    system: 'Be brief.',
    parts: [{ text: 'hi' }],
    tools: [],
    shape: null,
    effort,
    send: async function* () {},
  })

  it('maps all 6 effort levels cleanly across provider capability arrays', () => {
    expect(AI_EFFORTS).toEqual(['off', 'minimal', 'low', 'medium', 'high', 'xhigh'])
    expect(AI_SPEEDS).toEqual(['standard', 'fast'])

    expect(effortOf(setupWith(['low', 'medium', 'high', 'xhigh'], 'xhigh'))).toBe('xhigh')
    expect(effortOf(setupWith(['low', 'medium', 'high'], 'xhigh'))).toBe('high')
    expect(effortOf(setupWith(['low', 'medium', 'high'], 'off'))).toBeUndefined()
    expect(effortOf(setupWith(['none', 'high'], 'off'))).toBe('none')
    expect(effortOf(setupWith(['low', 'high', 'max'], 'xhigh'))).toBe('max')
    expect(effortOf(setupWith(['low', 'high', 'max'], 'minimal'))).toBe('low')
    expect(effortOf(setupWith([false, true], 'off'))).toBe(false)
    expect(effortOf(setupWith([false, true], 'high'))).toBe(true)
  })

  it('sends reasoning effort and service_tier=priority on OpenAI Responses API when speed is fast', async () => {
    LISTS.openai = {
      object: 'list',
      data: [...origOpenAiList.data, { id: 'gpt-5.3-codex', object: 'model', created: 1_790_000_020, owned_by: 'openai', shutdown_date: null }],
    }
    await connectCompany('openai', { mode: 'key', key: GOOD_KEYS.openai })
    await refreshLists(0)

    await startChat({ message: 'Summarize open deals', model: 'openai/gpt-5.3-codex', effort: 'xhigh', speed: 'fast' }).finished
    const fastReq = fakes.reqs('openai').at(-1)!
    expect(fastReq.body.model).toBe('gpt-5.3-codex')
    expect(fastReq.body.reasoning).toEqual({ effort: 'xhigh' })
    expect(fastReq.body.service_tier).toBe('priority')

    await startChat({ message: 'Summarize again', model: 'openai/gpt-5.3-codex', effort: 'low', speed: 'standard' }).finished
    const standardReq = fakes.reqs('openai').at(-1)!
    expect(standardReq.body.reasoning).toEqual({ effort: 'low' })
    expect(standardReq.body.service_tier).toBeUndefined()
  })

  it('persists default effort and speed via PATCH /api/ai/models and threads overrides from POST /api/ai/chat', async () => {
    await connectCompany('openai', { mode: 'key', key: GOOD_KEYS.openai })
    expect(defaultEffort()).toBeNull()
    expect(defaultSpeed()).toBe('standard')

    const patched = await (await req('PATCH', '/ai/models', { effort: 'high', speed: 'fast' })).json() as ModelsView
    expect(patched.effort).toBe('high')
    expect(patched.speed).toBe('fast')
    expect(defaultEffort()).toBe('high')
    expect(defaultSpeed()).toBe('fast')

    const seen: ModelRequest[] = []
    useFakeModel(async r => { seen.push(r); return { text: 'Done' } })
    const res = await req('POST', '/ai/chat', { message: 'Hello', effort: 'minimal', speed: 'standard' })
    expect(res.status).toBe(200)
    await res.text()
    // seen[0] is the chat turn itself; a second background call may generate the thread title.
    expect(seen[0]).toMatchObject({ effort: 'minimal', speed: 'standard' })
  })

  it('sends Anthropic output_config.effort and fast-mode beta header when using API key', async () => {
    const captured: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
    const realFetch = globalThis.fetch
    const sse = [
      { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Fast reply' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: 'message_stop' },
    ].map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')

    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.startsWith('https://api.anthropic.com')) return realFetch(input, init)
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      const raw = typeof init?.body === 'string' ? init.body : '{}'
      captured.push({ url, headers, body: JSON.parse(raw) })
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    try {
      const usage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

      const fastReply = await viaKey('sk-ant-test-key')({
        system: 'Be brief.', prompt: 'Hi', model: 'smart', effort: 'high', speed: 'fast',
        maxTurns: 1, signal: AbortSignal.timeout(10_000), usage: usage(),
      })
      expect(fastReply.text).toBe('Fast reply')
      expect(captured[0].body.output_config).toEqual({ effort: 'high' })
      expect(captured[0].body.speed).toBe('fast')
      expect(captured[0].headers.get('anthropic-beta') ?? '').toContain('fast-mode-2026-02-01')

      await viaKey('sk-ant-test-key')({
        system: 'Be brief.', prompt: 'Hi', model: 'smart', effort: 'off', speed: 'standard',
        maxTurns: 1, signal: AbortSignal.timeout(10_000), usage: usage(),
      })
      expect(captured[1].body.output_config).toBeUndefined()
      expect(captured[1].body.speed).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
      vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    }
  })
})

// ---- 3. Voice dictation & speech-to-speech ----

describe('Ask AI voice transcription and speech endpoints', () => {
  it('routes POST /api/ai/transcribe and POST /api/ai/speak to local Bluebox first', async () => {
    const calls: { url: string; contentType: string; size: number }[] = []
    const bluebox = http.createServer((q, s) => {
      const chunks: Buffer[] = []
      q.on('data', d => chunks.push(Buffer.from(d))).on('end', () => {
        const buf = Buffer.concat(chunks)
        calls.push({ url: q.url ?? '', contentType: String(q.headers['content-type'] ?? ''), size: buf.byteLength })
        if (q.url === '/v1/audio/transcriptions') {
          s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: 'Show me hot deals from this week' }))
        } else if (q.url === '/v1/audio/speech') {
          s.writeHead(200, { 'content-type': 'audio/mpeg' }).end(Buffer.from('ID3-fake-mp3-bytes'))
        } else {
          s.writeHead(404).end()
        }
      })
    }).listen(0, '127.0.0.1')
    await new Promise(resolve => bluebox.once('listening', resolve))

    try {
      voiceTargets.bluebox = `http://127.0.0.1:${(bluebox.address() as { port: number }).port}`

      // Multipart FormData upload
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }), 'clip.webm')
      const resMultipart = await req('POST', '/ai/transcribe', form)
      expect(resMultipart.status).toBe(200)
      expect(await resMultipart.json()).toEqual({ text: 'Show me hot deals from this week', provider: 'bluebox' })

      // Raw audio bytes upload
      const resRaw = await req('POST', '/ai/transcribe', new Uint8Array([9, 8, 7, 6]), { 'content-type': 'audio/webm' })
      expect(resRaw.status).toBe(200)
      expect(await resRaw.json()).toEqual({ text: 'Show me hot deals from this week', provider: 'bluebox' })

      // Local Bluebox TTS
      const resSpeak = await req('POST', '/ai/speak', { text: 'You have three deals closing soon.' })
      expect(resSpeak.status).toBe(200)
      expect(resSpeak.headers.get('x-voice-provider')).toBe('bluebox')
      expect(await resSpeak.text()).toBe('ID3-fake-mp3-bytes')
      expect(calls.map(c => c.url)).toEqual(['/v1/audio/transcriptions', '/v1/audio/transcriptions', '/v1/audio/speech'])
    } finally {
      await new Promise<void>(resolve => bluebox.close(() => resolve()))
    }
  })

  it('falls back to connected OpenAI Whisper when local Bluebox is offline or hosted online, and returns 409 when neither is available', async () => {
    // Unreachable local port (nothing listening)
    voiceTargets.bluebox = 'http://127.0.0.1:1'

    const empty = await req('POST', '/ai/transcribe', new Uint8Array([]), { 'content-type': 'audio/webm' })
    expect(empty.status).toBe(400)

    const none = await req('POST', '/ai/transcribe', new Uint8Array([1, 2, 3]), { 'content-type': 'audio/webm' })
    expect(none.status).toBe(409)
    expect(await none.json()).toMatchObject({ code: 'not_connected' })

    // Connect OpenAI key and point urls.openai to a local Whisper stub
    await connectCompany('openai', { mode: 'key', key: GOOD_KEYS.openai })
    let seenAuth = ''
    let blueboxHits = 0
    const whisper = http.createServer((q, s) => {
      q.resume()
      q.on('end', () => {
        seenAuth = String(q.headers.authorization ?? '')
        if (q.url === '/audio/transcriptions') {
          s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: 'Follow up with Maya Chen tomorrow' }))
        } else {
          s.writeHead(404).end()
        }
      })
    }).listen(0, '127.0.0.1')
    const blueboxSpy = http.createServer((q, s) => { blueboxHits++; q.resume(); s.writeHead(200).end(JSON.stringify({ text: 'local' })) }).listen(0, '127.0.0.1')
    await Promise.all([
      new Promise(resolve => whisper.once('listening', resolve)),
      new Promise(resolve => blueboxSpy.once('listening', resolve)),
    ])

    try {
      urls.openai = `http://127.0.0.1:${(whisper.address() as { port: number }).port}`
      voiceTargets.bluebox = `http://127.0.0.1:${(blueboxSpy.address() as { port: number }).port}`
      process.env.CRM_HOST = 'cloudflare'

      const res = await req('POST', '/ai/transcribe', new Uint8Array([4, 5, 6]), { 'content-type': 'audio/webm' })
      const text = await res.text()
      expect(res.status).toBe(200)
      expect(JSON.parse(text)).toEqual({ text: 'Follow up with Maya Chen tomorrow', provider: 'openai' })
      expect(seenAuth).toBe(`Bearer ${GOOD_KEYS.openai}`)
      expect(text).not.toContain(GOOD_KEYS.openai)
      expect(blueboxHits).toBe(0)

      // Hosted online refuses local Bluebox TTS cleanly
      const speakOnline = await req('POST', '/ai/speak', { text: 'Hello' })
      expect(speakOnline.status).toBe(503)
    } finally {
      await Promise.all([
        new Promise<void>(resolve => whisper.close(() => resolve())),
        new Promise<void>(resolve => blueboxSpy.close(() => resolve())),
      ])
    }
  })

  it('strips markdown formatting cleanly before speech playback', () => {
    const md = '## Summary\n- **Maya Chen** ([view](/contacts/1)) replied with `yes`\n```ts\nconst x = 1\n```\n> Ready to meet'
    expect(stripMarkdownForSpeech(md)).toBe('Summary Maya Chen (view) replied with yes Code snippet omitted. Ready to meet')
  })
})

// ---- 4. Cloud Ask AI clarity & 1-click Clear Sample Data ----

describe('Cloud Ask AI banner and 1-click Clear Sample Data', () => {
  it('explains local logins vs API keys when hosted online with no AI connected', async () => {
    process.env.CRM_HOST = 'cloudflare'
    const status = await aiStatus()
    expect(status.connected).toBe(false)
    expect(status.why).toMatch(/local Claude and ChatGPT logins only work on your own computer/i)
    expect(status.why).toMatch(/API key/i)

    const companies = COMPANIES.map((key): CompanyState => ({
      key, connected: false, mode: null, keyHint: null, signin: null, address: null, problem: null, spentThisMonthUsd: 0, listedAt: 1,
    }))
    queryClient.setQueryData(MODELS_KEY, { companies, models: [], uses: { smart: null, fast: null, best: null }, chosen: { smart: null, fast: null } } satisfies ModelsView)
    queryClient.setQueryData(['me'], { alone: true, role: 'owner', door: 'home', rights: { ai: true }, team: [] })
    queryClient.setQueryData(NEED_STATES.queryKey, { online: 'on' } as never)

    const onlineHtml = html(createElement(AiNotice, { problem: NOT_CONNECTED, use: 'chat with your CRM' }))
    expect(onlineHtml).toContain('Local Claude and ChatGPT logins only work on your own computer')
    expect(onlineHtml).toContain('Add an API key')

    queryClient.setQueryData(NEED_STATES.queryKey, { online: 'off' } as never)
    const localHtml = html(createElement(AiNotice, { problem: NOT_CONNECTED, use: 'chat with your CRM' }))
    expect(localHtml).toContain('Connect an AI to chat with your CRM')
    expect(localHtml).not.toContain('Local Claude and ChatGPT logins only work on your own computer')
  })

  it('removes sample records, orphan sample tags, and sample notifications while keeping real data via DELETE /api/account/sample', async () => {
    setSetting('sample_loaded', false)
    addSampleData()
    const sampleContact = db.select().from(contacts).where(eq(contacts.sample, true)).all()[0]
    expect(sampleContact).toBeDefined()
    notify('Sample notice', { link: `/contacts/${sampleContact.id}` })

    const real = createContact({ name: 'Real Customer', email: `real${++seq}@example.com`, phone: `+141555501${String(10 + seq).padStart(2, '0')}` })
    db.insert(tags).values({ name: 'Real VIP Tag', color: '#2563eb' }).onConflictDoNothing().run()

    const res = await req('DELETE', '/account/sample')
    expect(res.status).toBe(200)

    expect(db.select().from(contacts).where(eq(contacts.sample, true)).all()).toHaveLength(0)
    expect(getContact(real.id).name).toBe('Real Customer')
    const remainingTags = db.select().from(tags).all().map(t => t.name)
    expect(remainingTags).toContain('Real VIP Tag')
    expect(remainingTags).not.toContain('Hot Lead')
    expect(db.select().from(notifications).where(eq(notifications.link, `/contacts/${sampleContact.id}`)).all()).toHaveLength(0)
  })
})

// ---- 5. Hardened STOP / Bounce / Minor reply parser ----

describe('Hardened STOP, Bounce, and Minor-age reply parser', () => {
  it('strips quoted email history so quoted STOP footers never cause false opt-outs', () => {
    const gmailQuote = 'Sounds great, let us chat Thursday at 2pm!\n\nOn Mon, Dec 21, 2026 at 9:00 AM Sam <sam@example.com> wrote:\n> Quick check-in about your renewal.\n> Reply STOP to opt out or unsubscribe anytime.'
    expect(stripQuotedReply(gmailQuote)).toBe('Sounds great, let us chat Thursday at 2pm!')
    expect(asksToStop(gmailQuote)).toBe(false)

    const outlookQuote = 'Yes, send over the proposal.\n\nFrom: Sam <sam@example.com>\nSent: Monday, December 21, 2026 9:00 AM\nTo: Alex <alex@example.com>\nSubject: Hello\n\nReply STOP to opt out.'
    expect(stripQuotedReply(outlookQuote)).toBe('Yes, send over the proposal.')
    expect(asksToStop(outlookQuote)).toBe(false)

    const germanQuote = 'Ja, sehr gerne!\n\nAm 21.12.2026 um 10:00 schrieb Sam <sam@example.com>:\n> Bitte abmelden wenn kein Interesse.'
    expect(asksToStop(germanQuote)).toBe(false)
  })

  it('catches explicit STOP and unsubscribe requests even in long (>45 word) emails and multiple languages', () => {
    const longBody = [
      'Hi there, thank you for reaching out about your services last week and sending the follow-up note.',
      'We reviewed our vendor roster with the operations group and already have an established partner under a multi-year contract.',
      'We will not be switching providers anytime in the foreseeable future and prefer to keep our inbox clear.',
      'Please unsubscribe me from your mailing list and do not email me again.',
    ].join(' ')
    expect(longBody.split(/\s+/).length).toBeGreaterThan(55)
    expect(asksToStop(longBody)).toBe(true)

    const longWithStopLine = `${'Thanks for writing about the spring schedule. '.repeat(10)}\n\nSTOP`
    expect(asksToStop(longWithStopLine)).toBe(true)

    for (const phrase of ['Bitte abmelden', 'Me désinscrire', 'Dar de baja', 'No me escriban', 'Cancellami', 'Afmelden', 'Me descadastrar', 'Uitschrijven']) {
      expect(asksToStop(phrase), `asksToStop(${phrase})`).toBe(true)
      expect(saysNoTexts(phrase), `saysNoTexts(${phrase})`).toBe(true)
    }
    for (const sms of ['stop please', 'STOP!', 'unsubscribe me', 'Bitte abmelden', 'Afmelden']) {
      expect(isStopWord(sms), `isStopWord(${sms})`).toBe(true)
    }
  })

  it('detects first-person and minor-owned-channel age disclosures without false positives on objects or adult inquiries', () => {
    for (const safe of [
      'I have a 10-year-old car to trade in.',
      'Looking for SAT tutoring for my 16 y/o daughter.',
      'We have 15 years in business and 40 staff.',
      'My 12-year-old son loves soccer, can we book a family tour?',
      'I am 25 years old and interested in a quote.',
      'Sure, send pricing!\n\nOn Tue, Dec 22, 2026 Sam wrote:\n> I am 15 years old',
    ]) {
      expect(isMinorMention(safe), `safe: ${safe}`).toBe(false)
      expect(asksToStop(safe), `asksToStop safe: ${safe}`).toBe(false)
    }

    for (const minor of [
      'I am 15 years old',
      "I'm 14 y/o please stop",
      'Sorry, I am a minor',
      "This is my 15-year-old son's cell",
      'Stop texting my 14-year-old daughter',
      'This phone belongs to a 13 year old',
      'You are texting a child',
    ]) {
      expect(isMinorMention(minor), `minor: ${minor}`).toBe(true)
      expect(asksToStop(minor), `asksToStop minor: ${minor}`).toBe(true)
    }
  })

  it('suppresses contact immediately on inbound minor disclosure via SMS and email (DND all, block email, stop automation, notify owner, no message.received)', async () => {
    const wf = createWorkflow({
      name: 'Check-in sequence',
      graph: {
        triggers: [{ id: 't1', type: 'manual', config: {} }],
        steps: [{ id: 'w1', type: 'wait', config: { mode: 'duration', duration: { amount: 60, unit: 'minutes' } } }],
      },
    })
    const live = publish(wf.id)

    const smsPhone = `+141555501${String(30 + ++seq).padStart(2, '0')}`
    const cSms = createContact({ name: 'Jordan Lee', phone: smsPhone, email: `jordan${seq}@example.com` })
    const enrolledSms = enrollAs(live, { contactId: cSms.id }, { type: 'manual' })
    expect('run' in enrolledSms).toBe(true)
    const runSms = 'run' in enrolledSms ? enrolledSms.run : null

    const receivedEvents: string[] = []
    let watching = true
    onEvent(ev => { if (watching && ev.type === 'message.received' && ev.contactId) receivedEvents.push(ev.contactId) })

    try {
      receiveMessage({ channel: 'sms', from: smsPhone, body: "This is my 15-year-old son's cell, do not contact", provider: 'twilio', providerId: `SM_MINOR_${seq}` })
      await eventsSettled()

      const updatedSms = getContact(cSms.id)
      expect(updatedSms.dnd.all).toBe(true)
      expect(blockedAs(cSms.email!)).toBe('unsubscribed')
      expect(getRun(runSms!.id)!).toMatchObject({ status: 'removed', outcome: 'stopped' })
      expect(consentFor(cSms.id, smsPhone)?.state).toBe('stopped')
      expect(receivedEvents).not.toContain(cSms.id)
      expect(db.select().from(notifications).where(eq(notifications.link, `/conversations/${ensureConversation(cSms.id).id}`)).all().some(n => /minor/i.test(n.title))).toBe(true)

      const emailAddr = `pat${++seq}@example.com`
      const cEmail = createContact({ name: 'Pat Morgan', email: emailAddr })
      const enrolledEmail = enrollAs(live, { contactId: cEmail.id }, { type: 'manual' })
      expect('run' in enrolledEmail).toBe(true)
      const runEmail = 'run' in enrolledEmail ? enrolledEmail.run : null
      receiveMessage({ channel: 'email', from: emailAddr, subject: 'Re: Hello', body: 'I am 15 years old, please remove me.', provider: 'gmail', providerId: `GM_MINOR_${seq}` })
      await eventsSettled()

      expect(getContact(cEmail.id).dnd.all).toBe(true)
      expect(blockedAs(emailAddr)).toBe('unsubscribed')
      expect(getRun(runEmail!.id)!).toMatchObject({ status: 'removed', outcome: 'stopped' })
      expect(receivedEvents).not.toContain(cEmail.id)
    } finally {
      watching = false
    }
  })

  it('recognizes extended STOP words and restarts cleanly in consentFor', () => {
    const phone = `+141555501${String(50 + ++seq).padStart(2, '0')}`
    const c = createContact({ name: 'Taylor Kim', phone })
    const conv = ensureConversation(c.id)
    const t0 = Date.now() - 60_000
    noteConsent(c.id, { phone, how: 'website', info: true, marketing: true, at: t0 })
    expect(consentFor(c.id, phone)?.state).toBe('yes')

    db.insert(messages).values({
      conversationId: conv.id,
      contactId: c.id,
      channel: 'sms',
      direction: 'in',
      status: 'received',
      fromAddress: phone,
      body: 'stop please!',
      provider: 'twilio',
      createdAt: t0 + 10_000,
    }).run()
    expect(consentFor(c.id, phone)?.state).toBe('stopped')

    db.insert(messages).values({
      conversationId: conv.id,
      contactId: c.id,
      channel: 'sms',
      direction: 'in',
      status: 'received',
      fromAddress: phone,
      body: 'START',
      provider: 'twilio',
      createdAt: t0 + 20_000,
    }).run()
    expect(consentFor(c.id, phone)).toMatchObject({ state: 'yes', info: true, marketing: true })
  })

  it('parses RFC 3464 hard bounces, Exchange NDRs, soft mailbox-full notices, and delay notices via parseBounce', () => {
    const hard = parseBounce({
      from: 'MAILER-DAEMON@mx.example.com',
      subject: 'Delivery Status Notification (Failure)',
      headers: [{ name: 'Content-Type', value: 'multipart/report; report-type=delivery-status' }],
      text: 'Action: failed\nStatus: 5.1.1\nFinal-Recipient: rfc822; missing@example.com\nDiagnostic-Code: smtp; 550-5.1.1 User unknown',
      copiedHeaders: 'Message-ID: <msg-1@crm.example.com>\n',
    })
    expect(hard).toMatchObject({ failed: ['missing@example.com'], hard: true, delayed: false, originalMessageId: '<msg-1@crm.example.com>' })

    const exchange = parseBounce({
      from: 'postmaster@corp.example.com',
      subject: 'Undeliverable: Quarterly update',
      headers: [{ name: 'X-Failed-Recipients', value: 'gone@corp.example.com' }],
      text: 'Remote Server returned 550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup',
    })
    expect(exchange).toMatchObject({ failed: ['gone@corp.example.com'], hard: true, delayed: false, reason: 'That email address does not exist.' })

    const soft = parseBounce({
      from: 'mailer-daemon@mail.example.com',
      subject: 'Mail delivery failed',
      headers: [{ name: 'X-Failed-Recipients', value: 'full@example.com' }],
      text: 'Status: 5.2.2\nMailbox is full / quota exceeded',
    })
    expect(soft).toMatchObject({ failed: ['full@example.com'], hard: false, delayed: false, reason: 'Their mailbox is full.' })

    const delay = parseBounce({
      from: 'mailer-daemon@mail.example.com',
      subject: 'Delivery Status Notification (Delay)',
      headers: [{ name: 'Content-Type', value: 'multipart/report; report-type=delivery-status' }],
      text: 'Action: delayed\nStatus: 4.4.1\nFinal-Recipient: rfc822; slow@example.com',
    })
    expect(delay).toMatchObject({ failed: ['slow@example.com'], hard: false, delayed: true })

    // Normal email is never treated as a bounce
    expect(parseBounce({ from: 'maya@example.com', subject: 'Re: Proposal', text: 'Looks good!' })).toBeNull()
  })
})
