import { QueryClientProvider } from '@tanstack/react-query'
import { eq, like, or } from 'drizzle-orm'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { ConnectionCard } from '../shared/connections.ts'
import { AGY_LOGIN, type CompanyState, type ModelsView } from '../shared/models.ts'
import { app } from '../server/app.ts'
import { parseAgyModels, useFakeAgy, viaAgy } from '../server/ai/agy.ts'
import { approve, listApprovals } from '../server/ai/approvals.ts'
import { startChat } from '../server/ai/chat.ts'
import { agySigninAvailable, askJson, askText, callModel, resetAgySignin, saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import { connectCompany, disconnectCompany, isConnected, modeOf, onlyAtHome, stateOf } from '../server/ai/companies.ts'
import { startAi } from '../server/ai/index.ts'
import type { Spec } from '../server/ai/providers/talk.ts'
import { aiRuns, approvals, db, messages, notifications, settings } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled } from '../server/lib/bus.ts'
import { getSetting, setSecret } from '../server/lib/settings.ts'
import { createContact } from '../server/services/contacts.ts'
import * as cfAgy from '../host/cloudflare/agy.ts'

vi.mock('../server/ai/agy.ts', async original => original())
vi.mock('../server/ai/models.ts', async original => ({
  ...await original<typeof import('../server/ai/models.ts')>(),
  signedIn: async () => 'missing',
}))

vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
const { queryClient, NEED_STATES } = await import('../web/src/lib/queries')
const { MODELS_KEY } = await import('../web/src/features/models/data')
const { AiCompany } = await import('../web/src/features/settings/ai-models')

const AGY_MODELS_OUT = [
  'gemini-4-neon-high\tGemini Neon (High)',
  'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
  'gemini-4-neon-medium\tGemini Neon (Medium)',
  'gemini-4-neon-low\tGemini Neon (Low)',
  'gemini-4-carbon-medium\tGemini Carbon (Medium)',
  'gemini-4-carbon-high\tGemini Carbon (High)',
  'gemini-4-carbon-low\tGemini Carbon (Low)',
  'gemini-helium-high\tGemini Helium (High)',
  'gemini-helium-xhigh\tGemini Helium (XHigh)',
  'gemini-helium-medium\tGemini Helium (Medium)',
  'gemini-helium-low\tGemini Helium (Low)',
  'gemini-4-hydrogen-high\tGemini Hydrogen (High)',
  'gemini-4-hydrogen-low\tGemini Hydrogen (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'gemini-pro-orchestrator\tOrchestrator (Carbon)',
  'gemini-embedding-2\tEmbedding',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
].join('\n')

const okJson = (response: string, more: Record<string, unknown> = {}) => JSON.stringify({
  conversation_id: 'conv-1',
  status: 'SUCCESS',
  response,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 10 },
  ...more,
})

const req = (method: string, url: string, body?: unknown) => app.request(`http://localhost:4747/api${url}`, {
  method,
  headers: { host: 'localhost:4747', 'x-crm': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
  body: body !== undefined ? JSON.stringify(body) : undefined,
}, { door: 'home' })

const html = (el: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(MemoryRouter, null, el))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

const origHost = process.env.CRM_HOST
let seq = 0
let calls: string[][] = []
let runHandler: (args: string[], signal: AbortSignal) => Promise<{ stdout: string; stderr?: string }> = async () => ({ stdout: okJson('Ready') })
let agyStatus: 'here' | 'out' | 'missing' = 'here'

const installFake = () => useFakeAgy({
  find: async () => (agyStatus === 'missing' ? null : '/usr/local/bin/agy'),
  status: async () => agyStatus,
  models: async () => AGY_MODELS_OUT,
  run: async (args, { signal }) => { calls.push(args); return runHandler(args, signal) },
})

beforeAll(() => {
  seed()
  startAi()
})

afterAll(() => {
  if (origHost === undefined) delete process.env.CRM_HOST; else process.env.CRM_HOST = origHost
})

beforeEach(async () => {
  await eventsSettled()
  if (origHost === undefined) delete process.env.CRM_HOST; else process.env.CRM_HOST = origHost
  db.delete(approvals).run()
  db.delete(aiRuns).run()
  db.delete(notifications).run()
  db.delete(settings).where(or(eq(settings.key, 'ai_companies'), like(settings.key, 'ai_key%'))).run()
  saveAiSettings({ mode: null, keyHint: null, paused: false, monthlyCapUsd: 20, problem: null })
  useFakeModel(null)
  queryClient.clear()
  calls = []
  agyStatus = 'here'
  runHandler = async () => ({ stdout: okJson('Ready') })
  installFake()
  resetAgySignin()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('parseAgyModels', () => {
  it('filters to Gemini text models, groups effort variants, and keeps orchestrators', () => {
    const parsed = parseAgyModels(AGY_MODELS_OUT)
    expect(parsed.map(m => m.id)).toEqual([
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-pro-orchestrator-neon',
      'gemini-pro-orchestrator',
    ])
    expect(parsed.find(m => m.id === 'gemini-4-neon')).toMatchObject({
      name: 'Gemini Neon',
      efforts: ['low', 'medium', 'high', 'xhigh'],
      can: { tools: true, pictures: false, pdf: false },
    })
    expect(parsed.find(m => m.id === 'gemini-4-carbon')?.efforts).toEqual(['low', 'medium', 'high'])
    expect(parsed.find(m => m.id === 'gemini-pro-orchestrator-neon')?.efforts).toBeUndefined()
  })
})

describe('Antigravity / Gemini plan connection and lifecycle', () => {
  it('connects with mode signin, drops any old API key, lists Gemini 4 models, and charges $0', async () => {
    setSecret('ai_key_gemini', 'made-up-gemini-key-00002222')
    const res = await req('POST', '/ai/companies/gemini/connect', { mode: 'signin' })
    expect(res.status).toBe(200)
    const view = await res.json() as ModelsView

    expect(view.companies.find(c => c.key === 'gemini')).toMatchObject({
      connected: true,
      mode: 'signin',
      signin: 'here',
      keyHint: null,
      problem: null,
    })
    expect(getSetting('ai_key_gemini')).toBeNull()
    expect(view.models.map(m => m.id)).toEqual([
      'gemini/gemini-helium',
      'gemini/gemini-4-carbon',
      'gemini/gemini-4-neon',
      'gemini/gemini-4-hydrogen',
      'gemini/gemini-pro-orchestrator-neon',
      'gemini/gemini-pro-orchestrator',
    ])
    expect(view.uses).toMatchObject({ smart: 'gemini/gemini-helium', best: 'gemini/gemini-4-carbon' })

    const connectCall = calls[0]
    expect(connectCall).toContain('--output-format')
    expect(connectCall).toContain('json')
    expect(connectCall).toContain('--disable-slash-commands')
    expect(connectCall).toContain('--print-timeout')
    expect(connectCall.some(a => a.startsWith('--print='))).toBe(true)

    const card = (await (await req('GET', '/connections/cards')).json() as ConnectionCard[]).find(c => c.key === 'gemini')!
    expect(card).toMatchObject({ state: 'on', detail: 'Your Antigravity plan', costs: 'Nothing on top of your Antigravity plan' })

    const answer = await askText({ kind: 'other', prompt: 'Hello Gemini' })
    expect(answer.text).toBe('Ready')
    expect(answer.costUsd).toBe(0)
    const run = db.select().from(aiRuns).where(eq(aiRuns.id, answer.runId)).get()!
    expect(run.costUsd).toBe(0)
    expect(run.valueUsd).toBeGreaterThan(0)
    expect(run.inputTokens).toBe(100)
    expect(run.outputTokens).toBe(20)

    disconnectCompany('gemini')
    expect(isConnected('gemini')).toBe(false)
  })

  it('treats Gemini signin as onlyAtHome and unavailable under CRM_HOST while preserving saved config', async () => {
    await connectCompany('gemini', { mode: 'signin' })
    expect(onlyAtHome('gemini')).toBe(true)
    expect(isConnected('gemini')).toBe(true)

    process.env.CRM_HOST = 'cloudflare'
    expect(onlyAtHome('gemini')).toBe(true)
    expect(modeOf('gemini')).toBeNull()
    expect(isConnected('gemini')).toBe(false)
    expect(stateOf('gemini')?.mode).toBe('signin')

    const res = await req('POST', '/ai/companies/gemini/connect', { mode: 'signin' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/only works while the CRM runs on your own computer/i)
  })

  it('reports clear errors when agy is missing or signed out and supports refresh check', async () => {
    agyStatus = 'missing'
    await expect(connectCompany('gemini', { mode: 'signin' })).rejects.toThrow(/Antigravity CLI is not on this computer/)

    agyStatus = 'out'
    const refreshOut = await (await req('POST', '/ai/companies/gemini/refresh')).json() as ModelsView
    expect(refreshOut.companies.find(c => c.key === 'gemini')?.signin).toBe('out')
    await expect(connectCompany('gemini', { mode: 'signin' })).rejects.toThrow(/Nobody is signed in to Antigravity/)

    agyStatus = 'here'
    const refreshIn = await (await req('POST', '/ai/companies/gemini/refresh')).json() as ModelsView
    expect(refreshIn.companies.find(c => c.key === 'gemini')?.signin).toBe('here')
  })
})

describe('viaAgy execution, structured JSON, tool loop, and errors', () => {
  it('passes --json-schema, uses structured_output, and repairs invalid JSON once', async () => {
    await connectCompany('gemini', { mode: 'signin' })
    let turn = 0
    runHandler = async args => {
      expect(args).toContain('--json-schema')
      if (++turn === 1) return { stdout: okJson('{"name":"Maya","age":"bad"}', { structured_output: { name: 'Maya', age: 'bad' } }) }
      return { stdout: okJson('{"name":"Maya","age":31}', { structured_output: { name: 'Maya', age: 31 } }) }
    }
    const res = await askJson({
      kind: 'other',
      prompt: 'Extract Maya',
      schema: z.object({ name: z.string(), age: z.number().int() }),
    })
    expect(res.data).toEqual({ name: 'Maya', age: 31 })
    expect(res.costUsd).toBe(0)
    expect(turn).toBe(2)
  })

  it('runs CRM tools via JSON envelope for Ask AI, approvals, and connection Test it', async () => {
    await connectCompany('gemini', { mode: 'signin' })

    // Connection test (4 steps including word_of_the_day tool)
    runHandler = async args => {
      const promptArg = args.find(a => a.startsWith('--print=')) ?? ''
      if (promptArg.includes('word_of_the_day')) {
        const match = /The word of the day is (\S+)/.exec(promptArg)
        if (match) return { stdout: okJson('', { structured_output: { reply: match[1], calls: [] } }) }
        return { stdout: okJson('', { structured_output: { reply: '', calls: [{ name: 'word_of_the_day', arguments: '{}' }] } }) }
      }
      return { stdout: okJson('Ready') }
    }
    await req('POST', '/connections/gemini/test', {})
    const card = async () => (await (await req('GET', '/connections/cards')).json() as ConnectionCard[]).find(c => c.key === 'gemini')!
    await vi.waitFor(async () => expect((await card()).test?.state).not.toBe('running'), 10_000)
    expect((await card()).test!.steps.map(s => [s.title, s.state])).toEqual([
      ['Allowed to run', 'ok'],
      ['Reading its list of models', 'ok'],
      ['Answering a short question', 'ok'],
      ['Using a tool of the CRM', 'ok'],
    ])

    // Ask AI chat with approval-gated outbound tool
    const contact = createContact({ name: 'Maya Chen', phone: `+141555501${String(10 + ++seq).padStart(2, '0')}`, email: `maya${seq}@example.com` })
    runHandler = async args => {
      const promptArg = args.find(a => a.startsWith('--print=')) ?? ''
      if (promptArg.includes('The title, in')) return { stdout: okJson('Text Maya') }
      if (promptArg.includes('carries on now')) return { stdout: okJson('', { structured_output: { reply: 'Sent after your yes.', calls: [] } }) }
      if (promptArg.includes('Not done yet')) return { stdout: okJson('', { structured_output: { reply: 'Waiting for your approval.', calls: [] } }) }
      return {
        stdout: okJson('', {
          structured_output: {
            reply: '',
            calls: [{ name: 'send_sms', arguments: JSON.stringify({ contactId: contact.id, body: 'Hi Maya' }) }],
          },
        }),
      }
    }
    const chatRun = await startChat({ message: 'Text Maya hi' }).finished
    expect(chatRun).toMatchObject({ status: 'needs_approval', output: 'Waiting for your approval.', model: 'gemini/gemini-helium' })
    expect(db.select().from(messages).where(eq(messages.contactId, contact.id)).all()).toEqual([])
    await approve(listApprovals('pending')[0].id)
    await eventsSettled()
    await vi.waitFor(() => expect(db.select().from(aiRuns).where(eq(aiRuns.id, chatRun.id)).get()?.status).toBe('done'))
  })

  it('omits --effort when the model id already carries an effort suffix and maps errors cleanly', async () => {
    const suffixed: Spec = {
      company: 'gemini',
      id: 'gemini-4-neon-xhigh',
      name: 'Gemini Neon',
      can: { tools: true, pictures: false, pdf: false },
      context: 1_048_576,
      price: null,
      efforts: ['low', 'high', 'xhigh'],
    }
    calls = []
    await viaAgy(suffixed)({
      system: 'Be brief.',
      prompt: 'Hi',
      model: 'best',
      effort: 'low',
      maxTurns: 1,
      signal: AbortSignal.timeout(10_000),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
    expect(calls[0]).not.toContain('--effort')

    await connectCompany('gemini', { mode: 'signin' })
    runHandler = async () => ({ stdout: JSON.stringify({ status: 'ERROR', error: 'quota exceeded 429' }) })
    await expect(callModel({ system: 's', prompt: 'p', model: 'gemini/gemini-helium' })).rejects.toMatchObject({ code: 'ai_limit' })

    runHandler = async () => ({ stdout: JSON.stringify({ status: 'ERROR', error: 'user not signed in' }) })
    await expect(callModel({ system: 's', prompt: 'p', model: 'gemini/gemini-helium' })).rejects.toMatchObject({ code: 'not_connected' })
  })
})

describe('Gemini Settings UI and Cloudflare stub', () => {
  const renderGemini = (more: Partial<CompanyState>, online = false) => {
    queryClient.setQueryData(MODELS_KEY, {
      companies: [{ key: 'gemini', connected: false, mode: null, keyHint: null, signin: null, address: null, problem: null, spentThisMonthUsd: 0, listedAt: null, ...more }],
      models: more.connected ? [{ id: 'gemini/gemini-helium', company: 'gemini', name: 'Gemini Helium', top: true, tier: 'smart', price: null, can: { tools: true, pictures: false, pdf: false }, context: 1_048_576, efforts: ['low', 'medium', 'high', 'xhigh'] }] : [],
      uses: { smart: more.connected ? 'gemini/gemini-helium' : null, fast: null, best: null },
      chosen: { smart: null, fast: null },
    } satisfies ModelsView)
    queryClient.setQueryData(NEED_STATES.queryKey, { online: online ? 'on' : 'off' } as never)
    return html(createElement(AiCompany, { company: 'gemini' }))
  }

  it('shows Antigravity plan alongside API key locally, shows agy login when signed out, and hides local plan online', () => {
    const here = renderGemini({ signin: 'here' })
    expect(here).toContain('Your Antigravity / Gemini plan')
    expect(here).toContain('Use my Antigravity plan')
    expect(here).toContain('API key (pay per use)')

    const out = renderGemini({ signin: 'out' })
    expect(out).toContain('Nobody is signed in to Antigravity on this computer.')
    expect(out).toContain(AGY_LOGIN)
    expect(out).toContain('Check again')

    const online = renderGemini({ signin: 'here' }, true)
    expect(online).not.toContain('Use my Antigravity plan')

    const linked = renderGemini({ connected: true, mode: 'signin', signin: 'here' })
    expect(linked).toContain('Nothing extra to pay. It shares the limits of your plan.')
    expect(linked).toContain('Gemini Helium')
  })

  it('keeps Cloudflare agy stub free of child processes', async () => {
    expect(await cfAgy.findAgy()).toBeNull()
    expect(await cfAgy.agySignedIn()).toBeNull()
    expect(cfAgy.parseAgyModels(AGY_MODELS_OUT)).toEqual([])
    await expect(cfAgy.listAgyModels()).rejects.toMatchObject({ code: 'connect_failed' })
    await expect(cfAgy.viaAgy({ company: 'gemini', id: 'gemini-helium', name: 'Gemini Helium', can: { tools: true, pictures: false, pdf: false }, context: 1_048_576, price: null })({
      system: '', prompt: 'hi', model: 'smart', effort: 'low', maxTurns: 1, signal: AbortSignal.timeout(5_000), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })).rejects.toMatchObject({ code: 'signin' })
  })

  it('reports agySigninAvailable false when CRM_HOST is set', async () => {
    process.env.CRM_HOST = 'cloudflare'
    expect(await agySigninAvailable(true)).toBe(false)
  })
})
