import { TZDate } from '@date-fns/tz'
import { startOfMonth } from 'date-fns'
import { and, eq, gte, sum } from 'drizzle-orm'
import type { z } from 'zod'
import type { AiStatus } from '../../shared/ai.ts'
import { COMPANIES, COMPANY, companyOf, isTier, type AiProblem, type CompanyKey, type ModelChoice, type ModelErrorData, type ModelsView } from '../../shared/models.ts'
import type { Agent, AgentToolSetting, AiRun } from '../../shared/types.ts'
import { aiRuns, db } from '../db/index.ts'
import { changed } from '../lib/bus.ts'
import { AppError, notConnected } from '../lib/errors.ts'
import { otherKey } from '../lib/keys.ts'
import { getAccount, getSetting, removeSetting, setSecret, setSetting } from '../lib/settings.ts'
import { notify } from '../services/activity.ts'
import { anyConnected, cannotUseTools, driverFor, isConnected, keeping, modelsView, modeOf, runName, setProblem, stateOf, stillOn, target, type Target } from './companies.ts'
import { ClaudeProblem, price, signedIn, viaKey, viaSignin, type Driver, type ModelRequest } from './models.ts'
import { costOf } from './providers/drive.ts'
import { basePrompt } from './voice.ts'

export type { ModelTier } from './models.ts'
export type AskOptions = {
  /** Added after the standard introduction to the business and how to write. */
  system?: string
  prompt: string
  model?: ModelChoice
  kind: AiRun['kind']
  title?: string
  contactId?: string | null
}
export type AskResult<T> = T & { runId: string; costUsd: number }
export type AgentRunOptions = { task?: string; contactId?: string | null; opportunityId?: string | null; appointmentId?: string | null; messageId?: string | null; depth?: number; test?: boolean; tools?: AgentToolSetting[] }

// ---- Settings and status ----

type AiSettings = { mode: 'signin' | 'key' | null; keyHint: string | null; paused: boolean; disclosure: string; monthlyCapUsd: number; problem: AiStatus['problem'] }
const DEFAULTS: AiSettings = { mode: null, keyHint: null, paused: false, disclosure: 'Sent by our AI assistant.', monthlyCapUsd: 20, problem: null }
export const aiSettings = (): AiSettings => ({ ...DEFAULTS, ...getSetting<Partial<AiSettings>>('ai') })
export const saveAiSettings = (patch: Partial<AiSettings>) => { setSetting('ai', { ...aiSettings(), ...patch }); changed('ai') }

/** `connected`: any AI company at all, because each of them can do everything. `mode` is about Claude alone. */
export const claudeStatus = (): { connected: boolean; mode: 'signin' | 'key' | null } => ({ connected: anyConnected(), mode: aiSettings().mode })
/** There is an AI to work with, whichever it is. */
export const claudeReady = anyConnected

let signin: { at: number; found: Promise<boolean> } | null = null, seen = false
/** Looks for a sign-in to Claude Code on this computer. Starting Claude Code takes a few seconds, so a yes is remembered and a no is checked again after a while. */
export async function signinAvailable() {
  if (!signin || Date.now() - signin.at > 30_000 && !await signin.found) signin = { at: Date.now(), found: signedIn() }
  const found = await signin.found
  if (found !== seen) { seen = found; changed('ai') }
  return found
}
const problemOf = (company: CompanyKey): AiProblem | null => (company === 'claude' ? aiSettings().problem : stateOf(company)?.problem ?? null)
/** The owner has already been told that one of them does not answer. */
export const aiInTrouble = () => COMPANIES.some(c => isConnected(c) && stillOn(problemOf(c)))
const remember = (company: CompanyKey, problem: AiProblem | null) => { if (company === 'claude') saveAiSettings({ problem }); else setProblem(company, problem) }
/** Every company with its models. It does not wait for the look at this computer for a Claude sign-in, which arrives by itself. */
export function models(): ModelsView {
  const { mode, keyHint, problem } = aiSettings()
  if (mode !== 'signin' && !signin) void signinAvailable()
  return modelsView({ keyHint, signin: mode === 'signin' || seen ? 'here' : null, problem: stillOn(problem) }, monthStart())
}

export async function aiStatus(): Promise<AiStatus> {
  const { mode, keyHint, paused, disclosure, monthlyCapUsd } = aiSettings()
  let first: Target | null = null
  try { first = target() } catch { /* The one that was chosen is gone. The list of models says so. */ }
  return { connected: anyConnected(), mode, signinAvailable: mode === 'signin' || await signinAvailable(), keyHint, paused, disclosure, monthlyCapUsd, spentThisMonthUsd: spentThisMonth(), problem: first && stillOn(problemOf(first.company)) }
}
export const monthStart = () => startOfMonth(new TZDate(Date.now(), getAccount().timezone)).getTime()
/** What was billed. For one agent it is what its use is worth, so its limit also holds while the owner's Claude plan covers the bill. */
export const spentThisMonth = (agentId?: string) => Number(db.select({ usd: sum(agentId ? aiRuns.valueUsd : aiRuns.costUsd) }).from(aiRuns).where(and(gte(aiRuns.createdAt, monthStart()), agentId ? eq(aiRuns.agentId, agentId) : undefined)).get()?.usd ?? 0)

/** What is wrong with a pasted key, as far as its shape says. Checked here, so a password or another key pasted by mistake is not sent to anyone. */
function wrongKey(key: string): string | null {
  const other = otherKey(key, 'a Claude API key')
  if (other) return `${other} A Claude API key starts with sk-ant-.`
  if (/^sk-ant-admin/.test(key)) return 'That is an admin key, which only manages your Anthropic account. Make an ordinary key on the page API keys.'
  if (/^sk-ant-oat/.test(key)) return 'That is the sign-in of Claude Code and not an API key. Use your Claude sign-in instead, or make an API key.'
  return /^sk-ant-[\w-]+$/.test(key) ? null : 'That is not a whole Claude API key. Make a new one and copy all of it, it starts with sk-ant-.'
}
/** Tries the connection with one tiny question and only saves it when that works. */
export async function connect(input: { mode: 'signin' } | { mode: 'key'; key: string }) {
  const wrong = input.mode === 'key' && wrongKey(input.key)
  if (wrong) throw new AppError(wrong, { code: 'connect_failed' })
  try {
    await callModel({ system: 'Answer with one word.', prompt: 'Say ready.', model: 'fast', driver: fake ?? (input.mode === 'key' ? viaKey(input.key) : viaSignin) })
  } catch (err) {
    // While a key is being pasted, sending someone to Settings for a new one makes no sense.
    throw err instanceof AppError ? new AppError(input.mode === 'key' && err.code === 'not_connected' ? 'Anthropic does not accept this key. Copy all of it again, or make a new one.' : err.message, { code: 'connect_failed', data: err.data }) : err
  }
  keeping(() => {
    if (input.mode === 'key') setSecret('ai_key', input.key); else removeSetting('ai_key')
    saveAiSettings({ mode: input.mode, keyHint: input.mode === 'key' ? input.key.slice(-4) : null, problem: null })
  })
}
export const disconnect = () => keeping(() => {
  removeSetting('ai_key')
  saveAiSettings({ mode: null, keyHint: null, problem: null })
})

function assertMoneyLeft(now = 0) {
  const { monthlyCapUsd } = aiSettings()
  if (monthlyCapUsd && spentThisMonth() + now >= monthlyCapUsd) throw new AppError(`AI has used the $${monthlyCapUsd} you allow per month. Raise the limit in Settings to carry on.`, { status: 429, code: 'ai_limit' })
}
/** Throws when AI should not run right now, or when this one model cannot. Work nobody is waiting for also holds back while a plan limit lasts. */
export function assertReady({ background, model }: { background?: boolean; model?: ModelChoice } = {}): Target {
  const { paused } = aiSettings()
  if (!anyConnected()) throw notConnected('claude')
  if (paused) throw new AppError('AI is paused. Turn it back on in Settings.', { status: 423, code: 'ai_paused' })
  const goal = target(model)!, problem = background ? stillOn(problemOf(goal.company)) : null
  // What runs on this computer costs nothing, so it may go on.
  if (modeOf(goal.company) !== 'local') assertMoneyLeft()
  if (problem?.until) throw new AppError(problem.message, { status: 429, code: 'ai_limit', data: { company: goal.company, model: goal.id, until: problem.until } satisfies ModelErrorData })
  return goal
}
/** Throws when an agent has used up its own month. The owner hears it once per month and limit, because from then on nothing it does is there to see. */
export function assertWithinCap({ id, name, monthlyCapUsd }: Agent) {
  if (!monthlyCapUsd || spentThisMonth(id) < monthlyCapUsd) return
  const message = `${name} has used the $${monthlyCapUsd} of AI it may use per month`
  const told = getSetting<Record<string, string>>('ai_cap_told') ?? {}, now = `${monthStart()}:${monthlyCapUsd}`
  if (told[id] !== now) {
    setSetting('ai_cap_told', { ...told, [id]: now })
    notify(`${name} has stopped until next month`, { body: `${message}. Raise its limit if it should carry on now.`, link: `/agents/${id}` })
  }
  throw new AppError(message, { status: 429, code: 'ai_limit', data: 'agent' })
}

// ---- Calling a model ----

let fake: Driver | null = null
/** Tests answer in the place of every company. */
export const useFakeModel = (driver: Driver | null) => { fake = driver }

/** Each sign-in call is its own Claude Code process, so only a few run at once. One place is always kept for people who are waiting. */
const MAX_AT_ONCE = 3, MAX_BACKGROUND = 2
type Line = 'urgent' | 'background'
const going = { urgent: 0, background: 0 }, waiting: Record<Line, (() => void)[]> = { urgent: [], background: [] }
const hasRoom = (line: Line) => going.urgent + going.background < MAX_AT_ONCE && (line === 'urgent' || going.background < MAX_BACKGROUND)
async function inTurn<T>(line: Line, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
  if (hasRoom(line)) going[line]++
  else await new Promise<void>((resolve, reject) => {
    waiting[line].push(resolve)
    signal?.addEventListener('abort', () => { const at = waiting[line].indexOf(resolve); if (at >= 0) { waiting[line].splice(at, 1); reject(signal.reason) } }, { once: true })
  })
  try { return await fn() } finally {
    going[line]--
    const next = (['urgent', 'background'] as const).find(l => waiting[l].length && hasRoom(l))
    if (next) { going[next]++; waiting[next].shift()!() }
  }
}

export type Usage = { inputTokens: number; outputTokens: number; costUsd: number; valueUsd: number }
export type CallOptions = Pick<ModelRequest, 'system' | 'prompt' | 'files' | 'schema' | 'tools' | 'onText'> & Partial<Pick<ModelRequest, 'effort' | 'maxTurns' | 'signal'>> & {
  model?: ModelChoice
  urgent?: boolean; timeoutMs?: number; driver?: Driver; onUsage?: (usage: Usage) => void
  /** Throws when this call may no longer be made once it is its turn. */
  check?: () => void
}

/** The one place a model is called from, whichever company it is of. Turns every known failure into a message for the owner and remembers it for the status screen. It never takes another model than the one that was asked for. */
export async function callModel({ urgent = true, timeoutMs = 120_000, driver, onUsage, model = 'smart', effort = 'low', check = () => { assertReady({ background: !urgent, model }) }, ...options }: CallOptions) {
  let timeout: AbortSignal | undefined, before: AiProblem | null = null, goal: Target | null = null
  const company = () => goal?.company ?? 'claude', about = (until?: number | null): ModelErrorData => ({ company: company(), model: goal?.id ?? null, ...(until !== undefined && { until }) })
  try {
    const reply = await inTurn(urgent ? 'urgent' : 'background', options.signal, async () => {
      options.signal?.throwIfAborted()
      // A lot can change while a call waits in line: AI is paused, or the calls before it used up the limit.
      if (!driver) { check(); goal = target(model) }
      const mode = driver ? null : modeOf(company()), spec = goal?.spec, tier = goal?.tier ?? (isTier(model) ? model : 'smart')
      const send = driver ?? fake ?? (goal && spec ? driverFor(goal) : mode === 'key' ? viaKey(getSetting<string>('ai_key') ?? '') : viaSignin)
      if (spec && !spec.can.tools && options.tools?.length) throw cannotUseTools(spec.name)
      before = driver ? null : problemOf(company())
      const usage: ModelRequest['usage'] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      // Only thinking counts, not the time spent in line. This computer is not as fast as theirs.
      timeout = AbortSignal.timeout(mode === 'local' ? Math.max(timeoutMs, 10 * 60_000) : timeoutMs)
      try { return await send({ maxTurns: options.schema ? 4 : 1, ...options, effort, model: tier, usage, goOn: () => { if (mode === 'key') assertMoneyLeft(usage.usd) }, signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout }) }
      finally {
        // Saved before the next in line gets its turn, so its limit check counts this one.
        const valueUsd = usage.usd ?? (spec ? spec.price ? costOf(spec.price, usage) : 0 : price(tier, usage))
        onUsage?.({ inputTokens: usage.input + usage.cacheRead + usage.cacheWrite, outputTokens: usage.output, valueUsd, costUsd: mode === 'key' ? valueUsd : 0 })
      }
    })
    if (before && !driver) remember(company(), null)
    return reply
  } catch (err) {
    const { name } = COMPANY[company()]
    if (options.signal?.aborted) throw new AppError('Stopped', { code: 'stopped' })
    if (timeout?.aborted) throw new AppError(`${name} took too long to answer. Try again.`, { status: 504, code: 'ai_timeout', data: about() })
    if (err instanceof AppError) { if (goal && err.data === undefined && /^(ai_(failed|refused)|model_|too_big)/.test(err.code)) err.data = about(); throw err }
    if (!(err instanceof ClaudeProblem)) { console.error(`[${name.toLowerCase()}]`, err instanceof Error ? err.message : err); throw new AppError(`${name} could not finish. Try again.`, { status: 502, code: 'ai_failed', data: about() }) }
    if (!driver) {
      // Agents and workflows may be the only ones calling, so say it once where the owner will see it.
      if (problemOf(company())?.code !== err.code && err.code !== 'overloaded' && err.code !== 'offline') notify(`${name} has stopped answering`, { body: err.message, link: `/settings/connections#${company()}` })
      remember(company(), { code: err.code, message: err.message, until: err.until })
    }
    throw problemError(err, about(err.until))
  }
}
function problemError({ code, message }: ClaudeProblem, data: ModelErrorData) {
  if (code === 'signin' || code === 'key') return new AppError(message, { status: 409, code: 'not_connected', data })
  if (code === 'plan_limit' || code === 'credits') return new AppError(message, { status: 429, code: 'ai_limit', data })
  return new AppError(message, { status: 503, code: code === 'offline' ? 'offline' : 'ai_busy', data })
}

// ---- The log every call goes into ----

export function openRun(values: Pick<AiRun, 'kind'> & Partial<AiRun>) {
  const run = db.insert(aiRuns).values(values).returning().get()
  changed('ai-runs')
  return run
}
export function saveRun(id: string, patch: Partial<AiRun>) {
  const run = db.update(aiRuns).set(patch).where(eq(aiRuns.id, id)).returning().get() as AiRun | undefined
  changed('ai-runs')
  return run
}
/** Adds to what the run used before, because a run that waited for a yes calls the model more than once. */
export function addUsage(id: string, usage: Usage) {
  const run = db.select().from(aiRuns).where(eq(aiRuns.id, id)).get()
  if (run) saveRun(id, { inputTokens: run.inputTokens + usage.inputTokens, outputTokens: run.outputTokens + usage.outputTokens, costUsd: run.costUsd + usage.costUsd, valueUsd: run.valueUsd + usage.valueUsd })
}

/** What people call the company whose model this was. */
const modelName = (model: string | null) => COMPANY[companyOf(model ?? '') ?? 'claude'].name
async function ask({ system, prompt, model = 'smart', kind, title, contactId, schema, effort, timeoutMs }: AskOptions & { schema?: z.ZodType; effort?: ModelRequest['effort']; timeoutMs?: number }) {
  assertReady({ background: kind === 'workflow', model })
  const run = openRun({ kind, title, contactId, prompt, model: runName(model) })
  try {
    const call = () => callModel({ system: [basePrompt(), system].filter(Boolean).join('\n\n'), prompt, model, schema, effort, timeoutMs, urgent: kind !== 'workflow', onUsage: u => addUsage(run.id, u) })
    let reply = await call(), data: unknown
    if (schema) {
      let parsed = schema.safeParse(reply.data)
      // Now and then an answer does not fit the shape. Asking again nearly always works.
      if (!parsed.success && !reply.repaired) { reply = await call(); parsed = schema.safeParse(reply.data) }
      if (!parsed.success) throw new AppError(`${modelName(run.model)} gave an answer that could not be used. Try again.`, { status: 502, code: 'ai_failed' })
      data = parsed.data
    }
    const text = reply.text.trim()
    const { costUsd } = saveRun(run.id, { status: 'done', output: schema ? JSON.stringify(data) : text, finishedAt: Date.now() }) ?? run
    return { text, data, runId: run.id, costUsd }
  } catch (err) {
    saveRun(run.id, { status: 'failed', error: err instanceof Error ? err.message : String(err), finishedAt: Date.now() })
    throw err
  }
}
/** One question, one text answer. Logged in ai_runs. Throws `not_connected` when no AI is set up. */
export async function askText(options: AskOptions): Promise<AskResult<{ text: string }>> {
  const { text, runId, costUsd } = await ask(options)
  // It goes where text is shown or sent as it is, and some models mark words as bold whatever they are told.
  return { text: text.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1'), runId, costUsd }
}
/** One question, an answer that fits the schema. */
export async function askJson<T extends z.ZodType>(options: AskOptions & { schema: T; effort?: ModelRequest['effort']; timeoutMs?: number }): Promise<AskResult<{ data: z.infer<T> }>> {
  const { data, runId, costUsd } = await ask(options)
  return { data: data as z.infer<T>, runId, costUsd }
}
