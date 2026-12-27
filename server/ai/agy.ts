import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { extractText } from 'unpdf'
import type { ClaudeSignIn } from '../../shared/models.ts'
import { AppError } from '../lib/errors.ts'
import { ClaudeProblem as Problem, emptyFolder, type Driver, type ModelFile } from './models.ts'
import { readJson, shapeOf, toolsFor, type Tool } from './providers/schema.ts'
import { effortOf, outcome, readArgs, type Setup, type Spec } from './providers/talk.ts'
import { fence } from './voice.ts'

const exec = promisify(execFile)
const home = os.homedir(), win = process.platform === 'win32', { LOCALAPPDATA = '' } = process.env
const PLACES = win
  ? [path.join(home, '.local/bin/agy.exe'), path.join(LOCALAPPDATA, 'Microsoft/WinGet/Links/agy.exe')]
  : [path.join(home, '.local/bin/agy'), '/opt/homebrew/bin/agy', '/usr/local/bin/agy', '/usr/bin/agy']

const EFFORT_SUFFIX = /^(.+)-(none|low|medium|high|xhigh|max)$/
const EFFORT_LABEL = /\s+\((None|Low|Medium|High|XHigh|Max)\)$/i
const EFFORT_RANK = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const NON_TEXT = /image|realtime|live|audio|transcribe|tts|speech|whisper|embed|moderation|cyber|robotics|omni|computer-use|nano-banana|guard|ocr|classifier/i
const MAX_PROMPT_BYTES = 200_000
const MAX_BUFFER = 16 * 1024 * 1024

const TOOL_ENVELOPE = JSON.stringify({
  type: 'object',
  properties: {
    reply: { type: 'string' },
    calls: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, arguments: { type: 'string' } },
        required: ['name', 'arguments'],
        additionalProperties: false,
      },
    },
  },
  required: ['reply', 'calls'],
  additionalProperties: false,
})

export type AgyFake = {
  find?: () => Promise<string | null>
  status?: () => Promise<ClaudeSignIn | null>
  models?: () => Promise<string>
  run?: (args: string[], opts: { signal: AbortSignal }) => Promise<{ stdout: string; stderr?: string }>
}

let fake: AgyFake | null = null
let found: string | undefined

export function useFakeAgy(next: AgyFake | null) {
  fake = next
  found = undefined
}

function agyEnv() {
  const env = { ...process.env }
  delete env.GOOGLE_API_KEY
  delete env.GEMINI_API_KEY
  return env
}

function onPath(): string | undefined {
  const bin = win ? 'agy.exe' : 'agy'
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    const file = path.join(dir, bin)
    if (fs.existsSync(file)) return file
  }
  return undefined
}

export async function findAgy(): Promise<string | null> {
  if (process.env.CRM_HOST) return null
  if (fake?.find) return fake.find()
  if (found && fs.existsSync(found)) return found
  found = PLACES.find(file => fs.existsSync(file)) ?? onPath()
  if (!found && !win) {
    found = await exec(process.env.SHELL || '/bin/sh', [process.env.CRM_APP ? '-ilc' : '-lc', 'command -v agy'], { timeout: 8_000 })
      .then(r => r.stdout.trim().split('\n').at(-1), () => undefined)
  }
  return found && path.isAbsolute(found) ? found : null
}

export async function agySignedIn(): Promise<ClaudeSignIn | null> {
  if (process.env.CRM_HOST) return null
  if (fake?.status) return fake.status()
  const program = await findAgy()
  if (!program) return 'missing'
  try {
    await exec(program, ['login', '--status'], { cwd: emptyFolder(), env: agyEnv(), timeout: 15_000, windowsHide: true })
    return 'here'
  } catch (err: any) {
    if (err?.code === 'ENOENT') return 'missing'
    if (err?.code === 1) return 'out'
    return null
  }
}

export type AgyListed = { id: string; name: string; context: number; can: Spec['can']; efforts?: string[] }

export function parseAgyModels(stdout: string): AgyListed[] {
  const grouped = new Map<string, { id: string; name: string; efforts: Set<string> }>()
  for (const raw of stdout.split(/\r?\n/)) {
    const tab = raw.indexOf('\t')
    if (tab < 0) continue
    const rawId = raw.slice(0, tab).trim(), rawName = raw.slice(tab + 1).trim()
    if (!rawId.startsWith('gemini-') || NON_TEXT.test(rawId)) continue
    const match = EFFORT_SUFFIX.exec(rawId)
    const id = match ? match[1] : rawId
    const name = match ? rawName.replace(EFFORT_LABEL, '').trim() || rawName : rawName
    let entry = grouped.get(id)
    if (!entry) { entry = { id, name, efforts: new Set() }; grouped.set(id, entry) }
    if (match) entry.efforts.add(match[2])
  }
  return [...grouped.values()].map(({ id, name, efforts }) => ({
    id, name, context: 1_048_576, can: { tools: true, pictures: false, pdf: false },
    ...(efforts.size ? { efforts: EFFORT_RANK.filter(e => efforts.has(e)) } : {}),
  }))
}

type AgyJson = {
  status?: string
  response?: string
  structured_output?: unknown
  error?: string
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_tokens?: number }
}

function parseAgyJson(stdout: string): AgyJson | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try { return JSON.parse(trimmed) as AgyJson } catch { /* fall through */ }
  const lines = trimmed.split(/\r?\n/).reverse()
  for (const line of lines) {
    if (line.trim().startsWith('{')) try { return JSON.parse(line) as AgyJson } catch { /* next */ }
  }
  const from = trimmed.indexOf('{'), to = trimmed.lastIndexOf('}')
  if (from >= 0 && to > from) try { return JSON.parse(trimmed.slice(from, to + 1)) as AgyJson } catch { /* none */ }
  return null
}

function agyError(err: unknown, model: string): Error {
  if (err instanceof AppError || err instanceof Problem) return err
  const e = err as { code?: unknown; stdout?: string; stderr?: string; message?: string }
  if (e?.code === 'ENOENT') return new Problem('signin', 'Antigravity CLI is not on this computer any more. Reconnect Gemini in Settings.')
  if (e?.code === 'E2BIG') return new AppError(`That is more than ${model} can take in at once. Ask about less, add fewer files, or choose another model.`, { code: 'too_big' })
  const json = typeof e?.stdout === 'string' ? parseAgyJson(e.stdout) : null
  const detail = [json?.error, typeof e?.stderr === 'string' ? e.stderr : '', e?.message].filter(Boolean).join(' ').trim()
  if (/not (signed|logged) in|unauthenticated|unauthorized|auth(entication)? failed|token expired|login required|re-?authenticate/i.test(detail)) {
    return new Problem('signin', 'Your Antigravity sign-in on this computer has ended. Run agy login, then reconnect Gemini in Settings.')
  }
  if (/quota|rate limit|too many requests|resource_exhausted|limit reached|429/i.test(detail)) {
    return new Problem('plan_limit', 'You have reached your Antigravity plan limit for now.')
  }
  if (/overloaded|unavailable|capacity|deadline|502|503|504/i.test(detail)) {
    return new Problem('overloaded', 'Gemini is very busy right now. Try again in a minute.')
  }
  if (/unable to connect|connection error|fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(detail)) {
    return new Problem('offline', 'Gemini could not be reached. Check the internet connection on this computer.')
  }
  if (/invalid model|model not found|unknown model|does not exist/i.test(detail)) {
    return new AppError(`Google does not offer ${model} any more. Choose another model.`, { status: 404, code: 'model_gone' })
  }
  return new Error(detail || 'Antigravity CLI could not finish')
}

async function runAgyCli(args: string[], signal: AbortSignal): Promise<{ stdout: string; stderr: string }> {
  if (fake?.run) {
    const r = await fake.run(args, { signal })
    return { stdout: r.stdout, stderr: r.stderr ?? '' }
  }
  const program = await findAgy()
  if (!program) throw new Problem('signin', 'Antigravity CLI is not on this computer any more. Reconnect Gemini in Settings.')
  const r = await exec(program, args, { cwd: emptyFolder(), env: agyEnv(), signal, maxBuffer: MAX_BUFFER, windowsHide: true })
  return { stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') }
}

export async function listAgyModels(): Promise<AgyListed[]> {
  if (process.env.CRM_HOST) throw new AppError('Your Antigravity sign-in only works while the CRM runs on your own computer. Online it takes an API key.', { code: 'connect_failed' })
  try {
    const stdout = fake?.models ? await fake.models() : (await runAgyCli(['models'], AbortSignal.timeout(20_000))).stdout
    return parseAgyModels(stdout)
  } catch (err) {
    throw agyError(err, 'Gemini')
  }
}

async function promptWithFiles(files: ModelFile[], prompt: string): Promise<string> {
  if (!files.length) return prompt
  const parts: string[] = []
  for (const f of files) {
    const name = `File: ${f.name.replace(/[\r\n<>]/g, ' ')}`
    if (f.kind === 'pdf') {
      const text = await extractText(new Uint8Array(Buffer.from(f.data, 'base64')), { mergePages: true }).then(x => x.text.trim(), () => '')
      parts.push(text ? `${name}\nThe words in it:\n${fence(f.name, text, 100_000)}` : `${name}\n(There are no words in it that can be read. It may be a scan, and you cannot see it.)`)
    } else {
      parts.push(`${name}\n(A picture that you cannot see. Say so when it matters.)`)
    }
  }
  return [...parts, prompt].join('\n\n')
}

function toolGuide(tools: Tool[], finalSchema: string | null): string {
  const list = tools.map(t => `- ${t.name}: ${t.description} Parameters: ${JSON.stringify(t.parameters)}`).join('\n')
  return [
    'Do not use any local shell, file, or workspace tools. Use ONLY the CRM tools listed below by returning them in the JSON `calls` array.',
    'Each item in `calls` has `name` and `arguments` (a JSON object encoded as a string, e.g. "{}").',
    'When you need to call CRM tools, include them in `calls` and leave `reply` empty. When you have your final answer, return `"calls": []` and put the complete final answer in `reply`.',
    ...(finalSchema ? [`When returning "calls": [], \`reply\` must be one JSON object matching this schema: ${finalSchema}`] : []),
    '',
    'CRM tools:',
    list,
  ].join('\n')
}

function buildPrompt(system: string, prompt: string, transcript: string[]): string {
  const sections = [system && `System instructions:\n${system}`, `User:\n${prompt}`].filter(Boolean)
  if (transcript.length) sections.push(`Tool history:\n${transcript.join('\n\n')}`)
  return sections.join('\n\n')
}

export const viaAgy = (spec: Spec): Driver => async req => {
  const tools = req.tools?.length ? toolsFor('gemini', req.tools) : []
  const shape = req.schema ? shapeOf('gemini', req.schema) : null
  const basePrompt = await promptWithFiles(req.files ?? [], req.prompt)
  const mappedEffort = EFFORT_SUFFIX.test(spec.id) ? undefined : effortOf({ model: spec, effort: req.effort } as Setup)
  const effort = typeof mappedEffort === 'string' ? mappedEffort : undefined

  const invoke = async (combinedPrompt: string, jsonSchema?: string): Promise<{ text: string; structured?: unknown }> => {
    req.signal.throwIfAborted()
    if (Buffer.byteLength(combinedPrompt, 'utf8') > MAX_PROMPT_BYTES) {
      throw new AppError(`That is more than ${spec.name} can take in at once. Ask about less, add fewer files, or choose another model.`, { code: 'too_big' })
    }
    const args = [
      '--output-format', 'json',
      '--model', spec.id,
      ...(effort ? ['--effort', effort] : []),
      '--disable-slash-commands',
      '--print-timeout', '120s',
      ...(jsonSchema ? ['--json-schema', jsonSchema] : []),
      `--print=${combinedPrompt}`,
    ]
    let out: { stdout: string; stderr: string }
    try {
      out = await runAgyCli(args, req.signal)
    } catch (err) {
      if (req.signal.aborted) throw err
      throw agyError(err, spec.name)
    }
    const parsed = parseAgyJson(out.stdout)
    if (!parsed) throw agyError(new Error(out.stderr || 'Antigravity CLI returned an unreadable answer'), spec.name)
    if (parsed.status && parsed.status !== 'SUCCESS') throw agyError({ stdout: out.stdout, stderr: out.stderr, message: parsed.error }, spec.name)
    if (parsed.usage) {
      const cacheRead = parsed.usage.cache_read_tokens ?? 0
      req.usage.input += Math.max(0, (parsed.usage.input_tokens ?? 0) - cacheRead)
      req.usage.output += parsed.usage.output_tokens ?? 0
      req.usage.cacheRead += cacheRead
    }
    return { text: (parsed.response ?? '').trim(), structured: parsed.structured_output }
  }

  if (tools.length) {
    const finalSchema = shape ? JSON.stringify(shape.schema) : null
    const system = [req.system, toolGuide(tools, finalSchema)].filter(Boolean).join('\n\n')
    const transcript: string[] = []
    for (let turn = 0; turn < req.maxTurns; turn++) {
      if (turn) req.goOn?.()
      const { text, structured } = await invoke(buildPrompt(system, basePrompt, transcript), TOOL_ENVELOPE)
      const env = (structured && typeof structured === 'object' ? structured : readJson(text)) as { reply?: unknown; calls?: unknown } | undefined
      const calls = Array.isArray(env?.calls) ? env.calls.filter((c): c is { name: string; arguments?: unknown } => !!c && typeof c === 'object' && typeof (c as { name?: unknown }).name === 'string') : []
      if (!calls.length) {
        const reply = typeof env?.reply === 'string' ? env.reply : text
        if (reply) req.onText?.(reply)
        return { text: reply, ...(req.schema ? { data: readJson(reply) } : {}) }
      }
      const results = await Promise.all(calls.map(async call => {
        const tool = tools.find(x => x.name === call.name)
        const args = readArgs(call.arguments)
        const r = !tool
          ? { text: 'There is no such tool', failed: true }
          : args === undefined || typeof args !== 'object' || args === null
            ? { text: 'What you gave it is not valid JSON. Try again.', failed: true }
            : await tool.run(args)
        return { call, result: outcome(r) }
      }))
      transcript.push(results.map(({ call, result }) => `Tool call ${call.name}(${typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {})}):\n${result}`).join('\n\n'))
    }
    return { text: '', outOfTurns: true }
  }

  if (shape && req.schema) {
    const schemaJson = JSON.stringify(shape.schema)
    let prompt = buildPrompt(req.system, basePrompt, []), repaired = false
    for (let turn = 0; turn < Math.max(1, req.maxTurns); turn++) {
      if (turn) req.goOn?.()
      const { text, structured } = await invoke(prompt, schemaJson)
      const data = structured !== undefined ? structured : readJson(text)
      const fits = req.schema.safeParse(data)
      if (fits.success || repaired || turn + 1 >= req.maxTurns) return { text, data, ...(repaired ? { repaired } : {}) }
      repaired = true
      const issue = data === undefined ? 'It is not one whole JSON object.' : fits.error.issues.slice(0, 8).map(i => `${i.path.join('.') || 'answer'}: ${i.message}`).join('. ')
      prompt = `${prompt}\n\nPrevious answer:\n${text}\n\nThat does not fit. ${issue}\nGive the whole answer again, corrected, as one JSON object and nothing else.`
    }
    return { text: '', outOfTurns: true }
  }

  const { text } = await invoke(buildPrompt(req.system, basePrompt, []))
  if (text) req.onText?.(text)
  return { text }
}
