import { createHash } from 'node:crypto'
import type { Wording } from '../../shared/campaigns.ts'
import { render } from '../lib/merge.ts'
import { htmlToText } from './messages.ts'

/** 0 up to 1, always the same for the same text. */
export const chance = (seed: string) => createHash('sha256').update(seed).digest().readUInt32BE() / 2 ** 32

// ---- Reading tags ----

type Tag = { name: string; options: Node[][] }
type Node = string | Tag
const RANDOM = /^random$/i
/** Tags inside tags inside tags. Nobody writes more than this. */
const DEEPEST = 8
const NAME = /^[\p{L}\p{N}_.\- ]+$/u

/** `{{name}}`, `{{name | other words}}` and `{{RANDOM | one | two}}`, with tags inside tags. `broken` is what looks like a tag and is none. */
function parse(text: string): { nodes: Node[]; broken: string[] } {
  const close = new Map<number, number>(), open: number[] = [], tooDeep: number[] = [], broken: string[] = []
  for (const m of text.matchAll(/\{\{|\}\}/g)) { if (m[0] === '{{') open.push(m.index); else if (open.length) { const at = open.pop()!; if (open.length < DEEPEST) close.set(at, m.index); else tooDeep.push(at) } }
  for (const at of [...open, ...tooDeep.slice(0, 1)]) broken.push(text.slice(at, at + 30))
  function read(from: number, to: number): Node[][] {
    const parts: Node[][] = [[]]
    for (let at = from, start = from; at <= to; at++) {
      const end = at < to && text.startsWith('{{', at) ? close.get(at) : undefined
      const split = at < to && text[at] === '|'
      if (at < to && end === undefined && !split) continue
      if (at > start) parts.at(-1)!.push(text.slice(start, at))
      if (split) parts.push([])
      if (end === undefined) { start = at + 1; continue }
      const [head, ...options] = read(at + 2, end), name = head.every(n => typeof n === 'string') ? head.join('').replace(/<[^<>]*>|&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : ''
      if (NAME.test(name)) parts.at(-1)!.push({ name, options: options.map(trimmed) })
      else { broken.push(text.slice(at, Math.min(end + 2, at + 60))); parts.at(-1)!.push(text.slice(at, end + 2)) }
      at = end + 1
      start = end + 2
    }
    return parts
  }
  // Outside a tag "|" is just a letter.
  const nodes = read(0, text.length).flatMap((part, i) => (i ? ['|', ...part] : part))
  return { nodes, broken }
}
const SPACE = '(?:\\s|&nbsp;)+'
const trimmed = (nodes: Node[]) => nodes.map((n, i) => (typeof n !== 'string' ? n : n.replace(i ? /$^/ : new RegExp(`^${SPACE}`), '').replace(i < nodes.length - 1 ? /$^/ : new RegExp(`${SPACE}$`), '')))

export const brokenTags = (text: string) => parse(text).broken
/** Every tag that is used, also the ones inside others. */
export function tagsIn(text: string): string[] {
  const out = new Set<string>()
  const walk = (nodes: Node[]) => { for (const n of nodes) if (typeof n !== 'string') { if (!RANDOM.test(n.name) && !isSignature(n.name)) out.add(n.name); n.options.forEach(walk) } }
  walk(parse(text).nodes)
  return [...out]
}

/** What has to be known about a person: one list for each place, of which one tag must have a value. A place with other words to fall back on needs nothing. */
export function needsOf(text: string): string[][] {
  const needs = (nodes: Node[]): string[][] => nodes.flatMap(n => {
    if (typeof n === 'string' || isSignature(n.name)) return []
    if (RANDOM.test(n.name) && n.options.length) return n.options.flatMap(needs)
    const tags = n.options.flat().filter(o => typeof o !== 'string')
    return !n.options.length ? [[n.name]] : tags.length && n.options.every(o => o.every(x => typeof x !== 'string' || !x.trim())) ? [[n.name, ...tags.flatMap(t => needs([t]).flat())]] : []
  })
  return needs(parse(text).nodes)
}

// ---- Finding values ----

/** `ctx` is what buildContext returns, `vars` are the extra columns the person was imported with. */
export type Reader = { ctx: Record<string, any>; vars: Record<string, string> }
/** Goes below every email by itself, so whoever writes this tag as well does not get it twice. */
const isSignature = (name: string) => squash(name) === 'accountsignature'
const squash = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Names other tools use, so an email can be pasted in as it is. */
const ALSO: Record<string, string[]> = {
  firstname: ['contact.first_name'], lastname: ['contact.last_name'], fullname: ['contact.name'], name: ['contact.name'], email: ['contact.email'], phone: ['contact.phone'],
  companyname: ['contact.company_name'], company: ['contact.company_name'], website: ['contact.website', 'company.website'], companywebsite: ['company.website', 'contact.website'], jobtitle: ['contact.job_title'], title: ['contact.job_title'],
  city: ['contact.city', 'company.city'], state: ['contact.state', 'company.state'], country: ['contact.country'], location: ['contact.city', 'contact.state', 'contact.country'], industry: ['contact.industry', 'company.industry'], linkedin: ['contact.linkedin_url'],
  sendingaccountname: ['user.name'], sendingaccountfirstname: ['user.first_name'], sendingaccountemail: ['user.email'],
}
const inside = (from: Record<string, unknown> | undefined, name: string) => { const key = squash(name); return key ? Object.keys(from ?? {}).find(k => squash(k) === key) : undefined }
/** Imported text sometimes comes with markup. As text it keeps its line breaks. */
const cleaned = (value: string) => (/<(br|p|div|a|b|i|strong|em|span|ul|li)\b[^<>]*>/i.test(value) ? htmlToText(value) : value)
export function valueOf({ ctx, vars }: Reader, name: string): string {
  const at = (path: string) => render(`{{${path}}}`, ctx).trim()
  const own = (key: string) => { const found = inside(vars, key); return found ? cleaned(String(vars[found] ?? '')).trim() : '' }
  if (/^lead\./i.test(name)) return own(name.slice(5))
  if (name.includes('.')) return at(name)
  if (own(name)) return own(name)
  for (const path of ALSO[squash(name)] ?? []) { const value = at(path); if (value) return value }
  for (const object of ['contact', 'company', 'custom_values']) { const key = inside(ctx[object], name); const value = key && typeof ctx[object][key] !== 'object' ? at(`${object}.${key}`) : ''; if (value) return value }
  return ''
}
export const isBlank = (r: Reader, name: string) => !valueOf(r, name)

// ---- Filling in ----

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r?\n/g, '<br>')
/** `seed` decides which words of a RANDOM this person gets. It is the same every time, so a preview shows what will be sent. */
function fill(template: string, r: Reader, seed: string, html: boolean) {
  const missing = new Set<string>()
  let n = 0
  // Someone can have a tag for a name. Nothing after this may take a value for one.
  const safe = (value: string) => { const v = value.replace(/\{(?=\{)/g, '{ '); return html ? escapeHtml(v) : v.replace(/\s+/g, ' ') }
  const out = (nodes: Node[]): string => nodes.map(node => {
    if (typeof node === 'string') return node
    if (RANDOM.test(node.name) && node.options.length) return out(node.options[Math.floor(chance(`${seed}:${n++}`) * node.options.length)])
    if (isSignature(node.name)) return ''
    const value = valueOf(r, node.name)
    if (value) return safe(value)
    for (const option of node.options) { const other = out(option); if (other.trim()) return other }
    if (!node.options.length) missing.add(node.name)
    return ''
  }).join('')
  const text = out(parse(template).nodes)
  return { text, missing: [...missing] }
}

/** For the plain text copy, and for emails without any markup: a blank line between paragraphs, and links spelled out. */
export function toPlain(html: string) {
  const spelled = html.replace(/<a\b[^<>]*?href="([^"<>]*)"[^<>]*>([^]*?)<\/a>/gi, (_, url: string, label: string) => { const text = label.replace(/<[^<>]+>/g, '').trim(), to = url.replace(/^mailto:/i, ''); return !text || text.replace(/^https?:\/\/|\/$/g, '') === to.replace(/^https?:\/\/|\/$/g, '') ? to : `${text} (${to})` })
  return htmlToText(spelled.replace(/<li\b[^<>]*>(\s*<p\b[^<>]*>)?/gi, '- ').replace(/<\/p>\s*<\/li>/gi, '</li>').replace(/<\/(p|ul|ol|blockquote|h\d)>/gi, '</$1>\n')).split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n')
}

export type Written = { subject: string; html: string; text: string; missing: string[] }
/** One wording for one person. A blank subject stays blank: the caller knows which thread it carries on. */
export function write(v: Pick<Wording, 'subject' | 'html'>, r: Reader, seed: string): Written {
  const subject = fill(v.subject, r, `${seed}:subject`, false), body = fill(v.html, r, `${seed}:body`, true)
  return { subject: subject.text.replace(/\s+/g, ' ').trim(), html: body.text, text: toPlain(body.text), missing: [...new Set([...subject.missing, ...body.missing])] }
}
