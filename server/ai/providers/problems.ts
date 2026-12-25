import { TZDate } from '@date-fns/tz'
import { COMPANY, type CompanyKey } from '../../../shared/models.ts'
import { AppError } from '../../lib/errors.ts'
import { ClaudeProblem as Problem } from '../models.ts'
import { CutOff, SaidNo, type Json } from './wire.ts'

/** Every company says no in its own way. Here it becomes one plain sentence, and what kind of no it is. */
function read(body: Json) {
  const e: Json = body.error && typeof body.error === 'object' ? body.error : body, detail = typeof body.detail === 'string' ? body.detail : Array.isArray(body.detail) ? body.detail.map((d: Json) => `${d.loc?.join('.')}: ${d.msg}`).join('. ') : ''
  return {
    code: [e.code, e.type, e.status, e.metadata?.error_type, ...(Array.isArray(e.details) ? e.details.map((d: Json) => d.reason) : [])].filter(Boolean).join(' ').toLowerCase(),
    said: String(e.message ?? (typeof body.error === 'string' ? body.error : '') ?? '') || detail,
  }
}
/** Seconds, or a moment. */
function waitOf(headers: Headers) {
  const after = headers.get('retry-after')
  if (!after) return null
  const ms = Number.isFinite(Number(after)) ? Number(after) * 1000 : Date.parse(after) - Date.now()
  return ms > 0 ? ms : null
}
/** Google counts days in California. */
const googleMidnight = () => { const d = new TZDate(Date.now(), 'America/Los_Angeles'); return new TZDate(d.getFullYear(), d.getMonth(), d.getDate() + 1, 'America/Los_Angeles').getTime() }
const NO_NETWORK = /^(fetch failed|terminated|network error)/i

/** What went wrong, for the owner. Null: nobody knows, so it goes in the log and the owner hears that it did not work. `plan`: it was asked with a ChatGPT sign-in and not with a key. */
export function explain(company: CompanyKey, err: unknown, model = 'This model', plan = false): Error | null {
  const { name, by, billingUrl } = COMPANY[company], other = 'or choose another model'
  if (err instanceof AppError || err instanceof Problem) return err
  if (err instanceof CutOff) return new Problem('overloaded', company === 'ollama' ? 'Ollama stopped halfway. Try again, or choose a smaller model.' : `${name} stopped halfway. Try again in a minute.`)
  if (err instanceof TypeError && NO_NETWORK.test(err.message)) return new Problem('offline', company === 'ollama' ? 'Ollama does not answer. Open it on this computer and try again.' : `${name} could not be reached. Check the internet connection on this computer.`)
  if (!(err instanceof SaidNo)) return null
  const { status, headers } = err, { code, said } = read(err.body), is = (re: RegExp) => re.test(code), says = (re: RegExp) => re.test(said), wait = waitOf(headers)

  if (company === 'ollama') {
    if (status === 404) return new AppError(`${model} is not in Ollama any more. Download it again, or choose another one.`, { status: 404, code: 'model_gone' })
    if (says(/memory/i)) return new AppError(`${model} is too big for this computer. Choose a smaller one.`, { status: 502, code: 'ai_failed' })
  }
  if (plan) {
    if (status === 401) return new Problem('signin', 'Your ChatGPT sign-in has ended. Sign in again in Settings.')
    if (is(/usage_limit_exceeded/)) return new Problem('plan_limit', `You have reached the limit of your ChatGPT plan, or of the part of it that the CRM may use. ChatGPT shows it in its settings under Usage. Wait until it starts anew, ${other}.`)
    if (is(/user_not_eligible|scope_not_authorized|invalid_authorization_context/)) return new Problem('key', `OpenAI does not let this ChatGPT account be used here. Use an API key, ${other}.`)
  }
  // Money that is set aside for questions that are still running. It is back in a moment.
  if (company === 'openrouter' && status === 402 && wait) return new Problem('overloaded', `OpenRouter is still settling what your last questions cost. Try again in a minute, ${other}.`)
  // Waiting does not help here: one question alone is over what the free plan gives in a minute.
  if (status === 413 && says(/tokens per minute|\bTPM\b/i)) return new Problem('plan_limit', `Your plan at ${by} allows too little per minute for this. Switch to the Developer plan there, ${other}.`)
  if (says(/usage tier/i)) return new AppError(`Your ${by} account cannot use ${model} yet. It opens after you have bought more credit there. Choose another model until then.`, { status: 409, code: 'model_closed' })
  if (is(/spend_limit|usage_limit_exceeded|budget|key_limit|blocked_api_access/) || (company === 'mistral' && /\b23(00|09|1[0-3])\b/.test(code)) || (company === 'openrouter' && status === 403 && says(/limit|budget/i))) return new Problem('plan_limit', `You have reached the spending limit that is set in your ${by} account. Raise it there, ${other}.`)
  if (status === 402 || is(/insufficient_quota|credit_balance|payment_required|insufficient_balance/) || says(/insufficient (balance|credit|funds)|(out of|no|any|used all( available)?) credits/i))
    return new Problem('credits', `Your ${by} account is out of credit.${billingUrl ? ` Add some there, ${other}.` : ''}`)
  if (status === 401 || is(/invalid_api_key|api_key_invalid|authentication/) || (status === 400 && says(/api key/i)))
    // A new key at Google takes a moment.
    return new Problem('key', `${by} did not accept the API key. ${company === 'gemini' ? 'A new one can take a minute to work. If it still does not, paste another one in Settings.' : 'Paste a new one in Settings.'}`)
  if (is(/safety|prohibited|blocklist|content_blocked|content_filter|content_policy|recitation|moderation|invalid_prompt/) || (company === 'openrouter' && status === 403)) return new AppError(`${name} declined to answer that.`, { status: 502, code: 'ai_refused' })
  // Its billing was never set up, or has come to an end.
  if (company === 'gemini' && is(/failed_precondition/)) return new Problem('credits', `Google does not answer because the billing of this key is not in order. Set it up there, ${other}.`)
  if (is(/spii/)) return new AppError('Gemini does not answer because there are sensitive personal details in it, such as a passport or bank number. Take them out, or choose another model.', { status: 502, code: 'ai_refused' })
  // The others may still work, so this says nothing about the key.
  if (status === 403 && (is(/model/) || says(/\bmodels?\b/i))) return new AppError(`${by} does not let this key use ${model}. Allow it in your account there, ${other}.`, { status: 409, code: 'model_closed' })
  if (status === 403) return new Problem('key', says(/country|region|territory/i) ? `${by} is not available in your country.` : `${by} does not let this key in${says(/leaked/i) ? ', because it was found in a public place. Make a new one there' : `. Look at your account there, ${other}`}.`)
  if (status === 413 || is(/context_length|context_window|request_too_large/) || (status === 400 && (/\b3059\b/.test(code) || says(/(context|token).{0,40}(length|limit|window|exceed|maximum)|too (long|large|many tokens)|maximum context/i)))) return new AppError(`That is more than ${model} can take in at once. Ask about less, add fewer files, ${other}.`, { code: 'too_big' })
  if (is(/model_not_found|model_not_available|\bnot-found\b/) || (status === 404 && is(/not_found/)) || says(/^invalid model|does not exist|no endpoints found/i)) return new AppError(company === 'openrouter' && says(/data policy|privacy|no endpoints/i) ? `Nobody offers ${model} right now without learning from what is sent. Choose another one.` : `${by} does not offer ${model} any more. Choose another one.`, { status: 404, code: 'model_gone' })
  if (is(/overloaded|slow_down|capacity|service_unavailable|server_error|api_error|deadline_exceeded|insufficient_system_resource|\b3505\b|\b3801\b/) || [408, 498, 500, 502, 503, 504, 520, 522, 524, 529].includes(status) || says(/overloaded|at capacity|not enough capacity/i)) return new Problem('overloaded', `${name} is very busy right now. Try again in a minute, ${other}.`, null)
  if (status === 429 || is(/rate_limit|too_many_requests|quota_exceeded/)) return new Problem('plan_limit', `You have reached the limit of your ${by} account for now.`, is(/quota_exceeded/) && company === 'gemini' ? googleMidnight() : wait ? Date.now() + wait : null)
  return null
}

/** In the middle of a use of tools some models write nonsense now and then. Nothing has run by then, so they simply get another try. Groq says so in a field of its own, with or without a code. */
const SLIP = /tool_use_failed|json_validate_failed|malformed_(function|tool)_call|unexpected_tool_call/
export const slipped = (err: unknown) => { if (!(err instanceof SaidNo)) return false; const { code, said } = read(err.body); return SLIP.test(code) || !!err.body.error?.failed_generation || /error parsing tool call/i.test(said) }
const PATIENCE = 10_000
/** How long to wait before the same question is worth another try. */
export function worthAgain(company: CompanyKey, err: unknown): number | null {
  if (err instanceof SaidNo && err.headers.get('x-should-retry') === 'false') return null
  if (slipped(err)) return 0
  const why = explain(company, err)
  if (!(why instanceof Problem)) return null
  const wait = err instanceof SaidNo ? waitOf(err.headers) : 0
  if (why.code === 'overloaded') return (wait ?? 0) <= PATIENCE ? wait ?? 0 : null
  return why.code === 'offline' ? 0 : why.code === 'plan_limit' && wait && wait <= PATIENCE ? wait : null
}
/** It did not understand the question, rather than not wanting to answer it. */
export const misunderstood = (company: CompanyKey, err: unknown) => err instanceof SaidNo && (err.status === 400 || err.status === 422) && !slipped(err) && !explain(company, err)
export const detailsOf = (err: unknown) => (err instanceof SaidNo ? `${err.status} ${read(err.body).said}`.slice(0, 300) : err instanceof Error ? err.message : String(err))
