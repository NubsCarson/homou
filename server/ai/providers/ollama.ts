import { AppError } from '../../lib/errors.ts'
import { effortOf, outcome, type Format } from './talk.ts'
import { CutOff, type Json } from './wire.ts'

/** Room for the answer on top of the question. */
const ANSWER = 6_000
/**
 * Ollama gives a model little room unless it is told otherwise, and then quietly forgets the start of what it was asked. More room takes
 * more memory, and changing it loads the model anew, so it grows in big steps.
 */
function roomFor(body: Json, most: number | null) {
  const need = JSON.stringify(body, (k, v) => (k === 'images' ? undefined : v)).length / 3.5 + ANSWER, max = most ?? 32_768
  if (need > max) throw new AppError('That is more than this model can take in at once. Ask about less, or choose a bigger model.', { code: 'too_big' })
  return Math.min(max, [16_384, 32_768, 65_536, 131_072].find(n => n >= need) ?? max)
}

/** Ollama's own way of talking. The one that looks like OpenAI's cannot say how much room a model gets. */
export const ollama: Format = s => {
  const images = s.parts.flatMap(p => ('image' in p ? [p.image.data] : [])), think = effortOf(s)
  const messages: Json[] = [{ role: 'system', content: s.system }, { role: 'user', content: s.parts.flatMap(p => ('text' in p ? [p.text] : [])).join('\n\n'), ...(images.length && { images }) }]
  let n = 0, room = 0
  return {
    async next() {
      const body = {
        model: s.model.id, messages, stream: true, ...(think !== undefined && { think }), ...(s.shape && { format: s.shape.schema }),
        ...(s.tools.length && { tools: s.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }),
      }
      room = Math.max(room, roomFor(body, s.model.context))
      const said: Json = { role: 'assistant', content: '' }, calls: Json[] = []
      let end: Json | undefined
      for await (const e of s.send('/api/chat', { ...body, options: { num_ctx: room } })) {
        const m = e.message ?? {}
        if (m.content) { said.content += m.content; s.onText?.(m.content) }
        if (m.thinking) said.thinking = (said.thinking ?? '') + m.thinking
        calls.push(...m.tool_calls ?? [])
        if (e.done) end = e
      }
      if (!end) throw new CutOff()
      messages.push({ ...said, ...(calls.length && { tool_calls: calls }) })
      return {
        text: said.content, calls: calls.map(c => ({ id: `call_${++n}`, name: c.function.name, args: c.function.arguments ?? {} })),
        used: { input: end.prompt_eval_count ?? 0, output: end.eval_count ?? 0, cacheRead: 0, cacheWrite: 0 }, end: end.done_reason === 'length' ? 'length' : 'done',
      }
    },
    results: list => { messages.push(...list.map(r => ({ role: 'tool', tool_name: r.call.name, content: outcome(r) }))) },
    say: text => { messages.push({ role: 'user', content: text }) },
  }
}
