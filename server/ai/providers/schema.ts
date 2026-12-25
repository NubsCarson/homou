import { z } from 'zod'
import type { CompanyKey } from '../../../shared/models.ts'
import type { ModelTool } from '../models.ts'
import { leanSchema } from '../toolbox.ts'
import type { Json } from './wire.ts'

/**
 * The one place where what the CRM asks for is put in words a company accepts: names of tools, what goes into them, and the shape an
 * answer has to have. Everything that comes back is checked against the whole schema afterwards, whatever is left out here.
 */

const each = (node: any, change: (n: Json) => Json): any => (Array.isArray(node) ? node.map(n => each(n, change)) : !node || typeof node !== 'object' ? node
  : Object.fromEntries(Object.entries(change(node)).map(([k, v]) => [k, k === 'properties' ? Object.fromEntries(Object.entries(v as Json).map(([name, p]) => [name, each(p, change)])) : k === 'enum' || k === 'required' || k === 'const' ? v : each(v, change)])))

const WHOLE = Number.MAX_SAFE_INTEGER
function plain({ $schema: _, pattern: _p, format: _f, propertyNames: _n, ...n }: Json): Json {
  if (n.minimum === -WHOLE) delete n.minimum
  if (n.maximum === WHOLE) delete n.maximum
  return n
}
/** Gemini knows a list of allowed values, but not a single one. */
const forGemini = ({ const: only, ...n }: Json): Json => (only === undefined ? n : { ...n, enum: [only] })

export type Tool = { /** What the company calls it. */ name: string; description: string; parameters: Json; run: ModelTool['run'] }
/** Names may only have letters, digits, _ and -, and at most 64 of them. */
export function toolsFor(company: CompanyKey, tools: ModelTool[] = []): Tool[] {
  const taken = new Set<string>()
  return tools.map(t => {
    const base = t.name.replace(/[^\w-]/g, '_').replace(/^(?![a-z_])/i, '_').slice(0, 60)
    let name = base
    for (let i = 2; taken.has(name); i++) name = `${base}_${i}`
    taken.add(name)
    const lean = each(leanSchema(t.input), n => (company === 'gemini' ? forGemini(plain(n)) : plain(n)))
    return { name, description: t.description, parameters: { ...lean, type: 'object', properties: lean.properties ?? {} }, run: t.run }
  })
}

/** `strict`: nothing is optional and nothing is open, so the company can hold the model to it. */
export type Shape = { schema: Json; strict: boolean }
export function shapeOf(company: CompanyKey, answer: z.ZodType): Shape {
  const schema = each(z.toJSONSchema(answer, { target: 'draft-7' }), n => (company === 'gemini' ? forGemini(plain(n)) : plain(n))) as Json
  let strict = schema.type === 'object'
  each(schema, n => { if (n.type === 'object' && (n.additionalProperties !== false || Object.keys(n.properties ?? {}).some(k => !n.required?.includes(k)))) strict = false; return n })
  return { schema, strict }
}
/** For models that cannot be held to a shape. */
export const inWords = ({ schema }: Shape) => `Answer with one JSON object and nothing else: no introduction and no code block. It has to fit this JSON schema:\n${JSON.stringify(schema)}`
/** Models that were only told so in words like to put a code block around it, or a sentence before it. */
export function readJson(text: string): unknown {
  for (const t of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) try { return JSON.parse(t) } catch { /* the next one */ }
  return undefined
}
