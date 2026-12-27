import { dataUrl, effortOf, outcome, readArgs, type Format, type Part, type Setup } from './talk.ts'
import { CutOff, type Json } from './wire.ts'

/** Chat Completions, which most companies speak in their own dialect. */
const content = (p: Part): Json => ('text' in p ? { type: 'text', text: p.text }
  : 'image' in p ? { type: 'image_url', image_url: { url: dataUrl(p.image) } }
  : { type: 'file', file: { filename: p.pdf.name, file_data: dataUrl(p.pdf) } })

/** What each of them wants to be told in a way of its own. They refuse what they do not know. */
function dialect(s: Setup): Json {
  const effort = effortOf(s)
  switch (s.model.company) {
    case 'openrouter': return {
      // Without this it may pick a provider that learns from what it is sent, or one that ignores half of the question.
      provider: { data_collection: 'deny', require_parameters: true }, max_tokens: 16_000, ...(effort && { reasoning: { effort } }),
      ...(s.parts.some(p => 'pdf' in p) && { plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }] }),
    }
    // Groq puts what the model thinks into the answer unless it is told not to. OpenAI's open models keep it apart by themselves, and refuse to be told.
    case 'groq': return { ...(!s.shape && { stream_options: { include_usage: true } }), ...(effort && { reasoning_effort: effort }), ...(s.effort && s.effort !== 'off' && !/gpt-oss/.test(s.model.id) && { reasoning_format: 'parsed' }) }
    case 'perplexity': return { stream_options: { include_usage: true }, ...(effort && { reasoning_effort: effort }) }
    default: return effort ? { reasoning_effort: effort } : {}
  }
}

/** Puts the pieces of a list together again, such as Mistral's thinking and OpenRouter's reasoning. */
function join(list: Json[], piece: Json, same: (a: Json, b: Json) => boolean) {
  const last = list.at(-1)
  if (!last || !same(last, piece)) return void list.push(structuredClone(piece))
  for (const [k, v] of Object.entries(piece)) {
    if (v == null || k === 'type' || k === 'index') continue
    if (Array.isArray(v)) for (const x of v) join(last[k] ??= [], x, (a, b) => a.type === b.type && a.type === 'text')
    else last[k] = typeof v === 'string' && typeof last[k] === 'string' && ['text', 'summary', 'data'].includes(k) ? last[k] + v : v
  }
}

export const chat: Format = s => {
  const messages: Json[] = [{ role: 'system', content: s.system }, { role: 'user', content: s.parts.every(p => 'text' in p) ? s.parts.map(p => p.text).join('\n\n') : s.parts.map(content) }]
  // Groq holds a model to a shape only when the answer comes in one piece.
  const stream = !(s.model.company === 'groq' && s.shape)
  return {
    async next() {
      const parts: Json[] = [], calls: { id: string; name: string; args: string }[] = [], at = new Map<number, (typeof calls)[number]>(), thought: Json = {}
      let end = '', usage: Json = {}
      for await (const e of s.send('/chat/completions', {
        model: s.model.id, messages, stream, ...dialect(s),
        ...(s.tools.length && { tools: s.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }),
        ...(s.shape && { response_format: s.model.shape === 'json' ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: 'answer', schema: s.shape.schema, strict: s.shape.strict } } }),
      })) {
        usage = e.usage ?? e.x_groq?.usage ?? usage
        const [c] = e.choices ?? []
        if (!c) continue
        end = c.finish_reason ?? end
        const d = c.delta ?? c.message ?? {}
        for (const piece of typeof d.content === 'string' ? d.content ? [{ type: 'text', text: d.content }] : [] : d.content ?? []) {
          join(parts, piece, (a, b) => a.type === b.type)
          if (piece.type === 'text') s.onText?.(piece.text)
        }
        // The same thinking comes in up to three ways. The most exact one goes back.
        for (const k of ['reasoning_content', 'reasoning']) if (typeof d[k] === 'string') thought[k] = (thought[k] ?? '') + d[k]
        for (const piece of d.reasoning_details ?? []) join(thought.reasoning_details ??= [], piece, (a, b) => a.type === b.type && a.index === b.index)
        for (const [i, t] of (d.tool_calls ?? []).entries()) {
          const place = t.index ?? i
          let call = at.get(place)
          if (!call || (t.id && call.id && t.id !== call.id)) { call = { id: t.id ?? '', name: '', args: '' }; at.set(place, call); calls.push(call) }
          call.id ||= t.id ?? ''; call.name ||= t.function?.name ?? ''
          const a = t.function?.arguments
          call.args += typeof a === 'string' ? a : a ? JSON.stringify(a) : ''
        }
      }
      if (!end || end === 'error' || end === 'insufficient_system_resource') throw new CutOff()
      calls.forEach((c, i) => { c.id ||= `call_${messages.length}_${i}` })
      const text = parts.filter(p => p.type === 'text').map(p => p.text).join(''), read = calls.map(c => ({ id: c.id, name: c.name, args: readArgs(c.args) }))
      const [key] = ['reasoning_details', 'reasoning_content', 'reasoning'].filter(k => k in thought)
      messages.push({
        role: 'assistant', content: parts.some(p => p.type !== 'text') ? parts : text || (calls.length ? null : ''), ...(key && { [key]: thought[key] }),
        ...(calls.length && { tool_calls: calls.map((c, i) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: read[i].args === undefined ? '{}' : c.args || '{}' } })) }),
      })
      const cacheRead = usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0, cacheWrite = usage.prompt_tokens_details?.cache_write_tokens ?? 0
      return {
        text, calls: read,
        used: { input: (usage.prompt_tokens ?? 0) - cacheRead - cacheWrite, output: usage.completion_tokens ?? 0, cacheRead, cacheWrite, ...(typeof usage.cost === 'number' && { usd: usage.cost }) },
        end: end === 'length' || end === 'model_length' ? 'length' : end === 'content_filter' ? 'refused' : 'done',
      }
    },
    results: list => { messages.push(...list.map(r => ({ role: 'tool', tool_call_id: r.call.id, content: outcome(r) }))) },
    say: text => { messages.push({ role: 'user', content: text }) },
  }
}
