import { parentPort } from 'node:worker_threads'
import { AppError } from '../lib/errors.ts'
import { readSite } from './site-reader.ts'

/** Turns pages and files from outside into plain text. Runs in a thread of its own, started by `takeApart` in web.ts. */

const HIDDEN = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'CANVAS', 'VIDEO', 'AUDIO', 'OBJECT', 'HEAD'])
const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TR', 'UL'])
/** The words of a page with its headings and lists, and nothing else. Pages come from strangers, so nothing here may take longer than one pass. */
function plainText(root: Node): string {
  const out: string[] = []
  // Answers that are folded away until someone clicks the question. The question is then a button.
  const doc = root.ownerDocument ?? (root as Document), folds = new Set([...doc.querySelectorAll('[aria-expanded][aria-controls]')].map(b => b.getAttribute('aria-controls')!).filter(id => doc.getElementById(id)?.textContent?.trim()))
  let tail = '\n\n', flat = false
  const put = (text: string) => { if (text) { out.push(text); tail = (tail + text).slice(-2) } }
  const line = (breaks: number) => put('\n'.repeat(Math.max(0, breaks - (tail === '\n\n' ? 2 : tail.endsWith('\n') ? 1 : 0))))
  const walk = (node: Node, pre: boolean) => {
    if (node.nodeType === 3) {
      const text = pre ? node.nodeValue ?? '' : (node.nodeValue ?? '').replace(/\s+/g, ' ')
      return put(!pre && /\s$/.test(tail) ? text.trimStart() : text)
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return
    const el = node as Element, tag = el.tagName?.toUpperCase() ?? ''
    if (HIDDEN.has(tag) && !(tag === 'BUTTON' && (folds.has(el.getAttribute('aria-controls') ?? '') || el.closest('h1, h2, h3, h4, h5, h6, dt, summary')))) return
    if ((el.getAttribute?.('aria-hidden') === 'true' || el.hasAttribute?.('hidden')) && !folds.has(el.id)) return
    if (tag === 'BR') return put('\n')
    // Two links with nothing between them are two words. The space on screen comes from the style of the page.
    if (tag === 'A' && node.previousSibling?.nodeType === 1 && !/\s$/.test(tail)) put(' ')
    const heading = /^H([1-6])$/.exec(tag), breaks = flat || !BLOCK.has(tag) ? 0 : heading || tag === 'P' || tag === 'PRE' || tag === 'TABLE' ? 2 : 1
    line(breaks)
    if (flat && BLOCK.has(tag) && !/\s$/.test(tail)) put(' ')
    if (heading) put(`${'#'.repeat(Number(heading[1]))} `)
    if (tag === 'LI' && !flat) put('- ')
    const cell = tag === 'TD' || tag === 'TH', was = flat
    if (cell && el.previousElementSibling) put(' | ')
    // A heading is one line, and so is a row of a table, whatever is inside. Old pages also put whole texts in a cell, and those stay as they are.
    flat ||= !!heading || (cell && (el.textContent ?? '').length < 300)
    for (const child of node.childNodes) walk(child, pre || tag === 'PRE')
    flat = was
    line(breaks)
  }
  walk(root, false)
  return out.join('').split('\n').map(l => (/^#+ /.test(l) ? unmarked(l) : l.trimEnd())).filter(l => !/^(#+|-)$/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
/** Documentation sites put a small link to itself behind every heading. */
const unmarked = (heading: string) => heading.replace(/(\s+#|[\s¶\u200B])+$/, '')
/** Takes out menus, so they do not end up in what a page says. Notes and warnings are often in an aside too, but those are not mostly links. */
function dropMenus(root: Element) {
  const length = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim().length, linky = (el: Element) => [...el.querySelectorAll('a')].reduce((n, a) => n + length(a), 0) > length(el) / 2
  for (const el of root.querySelectorAll('nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo]')) if (!el.querySelector('h1') && (el.tagName !== 'ASIDE' || linky(el))) el.remove()
  for (const a of root.querySelectorAll('a[href^="#"]')) if (/^\s*skip to /i.test(a.textContent ?? '')) a.remove()
  // A list of links above the title is a menu, whatever it is called, and one that only points further down the page is a table of contents.
  const title = root.querySelector('h1')
  for (const el of root.querySelectorAll('ul, ol')) if (linky(el) && ((title && el.compareDocumentPosition(title) & 4 && !el.contains(title)) || [...el.querySelectorAll('a')].every(a => a.getAttribute('href')?.startsWith('#')))) el.remove()
}

export type WebPage = { title: string; text: string; links: string[] }
export type PdfFile = { title: string | null; pages: string[] }
const SCRIPTED = 'This page is drawn by a script, so there is no text to read. Paste the text as a note instead.'
/** No real page is this deep, and taking one apart would take minutes. */
function tooDeep(html: string) {
  let depth = 0
  for (const [, end] of html.matchAll(/<(\/?)(?:div|section|span|table|ul|ol|font|a|b|i|u|em|strong|blockquote)\b/gi)) if ((depth += end ? -1 : 1) > 1500) return true
  return false
}
/** Nothing on the page runs or loads. It is only taken apart. */
export async function readHtml(data: Uint8Array, type: string, address: string): Promise<WebPage> {
  const [{ JSDOM, VirtualConsole }, { Readability }] = await Promise.all([import('jsdom'), import('@mozilla/readability')])
  const body = Buffer.from(data), url = new URL(address)
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.toString('latin1', 0, 2048))?.[1] ?? 'utf-8'
  let raw: string
  try { raw = new TextDecoder(charset).decode(body) } catch { raw = body.toString('utf8') }
  const hasScript = /<script/i.test(raw)
  const html = raw.slice(0, 2_000_000).replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
  if (tooDeep(html)) throw new AppError('This page is too big or too tangled to read', { code: 'unreadable' })
  const open = () => new JSDOM(html, { url: url.href, contentType: 'text/html', virtualConsole: new VirtualConsole() }).window
  const window = open(), { document } = window
  try {
    const links = [...document.querySelectorAll('a[href]')].flatMap(a => { try { return [new URL(a.getAttribute('href')!, document.baseURI).href] } catch { return [] } })
    const heading = unmarked(document.querySelector('h1')?.textContent?.trim() ?? ''), shared = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim()
    // Most sites put their own name behind every title. The heading, or what they show when the page is shared, says the same without it.
    const full = document.title.trim() || heading || shared || '', title = ([heading, shared].find(t => t && full.toLowerCase().includes(t.toLowerCase())) ?? full).replace(/\s+/g, ' ').slice(0, 300)
    const shell = !!document.querySelector('#root:empty, #app:empty, #__next:empty, [data-reactroot]:empty') || /enable javascript/i.test(document.querySelector('noscript')?.textContent ?? '')
    // Everything on the page that is not a menu.
    const articles = document.querySelectorAll('article'), marked = document.querySelector('main, [role=main]') ?? (articles.length === 1 ? articles[0] : null), main = marked ?? document.body
    if (main) dropMenus(main)
    const all = main ? plainText(main) : ''
    let best = all
    // A page that does not say where its text is needs a cleaner reader. That one drops questions, notes and code, so it is only for those.
    if (!marked) {
      const again = open()
      dropMenus(again.document.body)
      const article = new Readability(again.document, { charThreshold: 200 }).parse()
      const holder = again.document.createElement('div')
      holder.innerHTML = article?.content ?? ''
      const clean = plainText(holder)
      again.close()
      if (clean.length >= all.length * 0.6) best = clean
    }
    if (best.length < 40 || (best.length < 250 && shell)) throw new AppError(hasScript ? SCRIPTED : 'There is no text on this page', { code: 'no_text' })
    return { title: title || url.hostname, text: heading && !best.slice(0, 1000).split('\n').some(l => l.replace(/^#+ /, '') === heading.replace(/\s+/g, ' ')) ? `# ${heading}\n\n${best}` : best, links }
  } finally { window.close() }
}
/** A Word file, by way of html, so headings and lists stay what they are. */
async function readDocx(data: Uint8Array) {
  const [{ default: mammoth }, { JSDOM }] = await Promise.all([import('mammoth'), import('jsdom')])
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(data) }, { externalFileAccess: false, convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }).catch(() => { throw new AppError('This Word file could not be opened. It may be damaged, or saved in the old .doc format.') })
  const { window } = new JSDOM(value)
  try { return plainText(window.document.body) } finally { window.close() }
}
/** The text of each page of a PDF, and its name when it carries one. */
async function readPdf(data: Uint8Array): Promise<PdfFile> {
  const { extractText, getMeta } = await import('unpdf')
  let pages: string[]
  try { ({ text: pages } = await extractText(new Uint8Array(data), { mergePages: false })) } catch (err) {
    throw new AppError(/password/i.test(String(err)) ? 'This PDF is locked with a password' : 'This PDF could not be opened. It may be damaged.')
  }
  if (!pages.some(p => p.trim().length > 20)) throw new AppError('This PDF is made of pictures, so there is no text to read. Paste the text as a note instead.', { code: 'no_text' })
  const named = String((await getMeta(new Uint8Array(data)).catch(() => null))?.info?.Title ?? '').trim(), words = named.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], start = pages.slice(0, 2).join(' ').toLowerCase()
  // Programs fill this in with names of their own, such as "printmgr file". A real one is also printed on the first pages.
  return { title: words.length > 1 && words.every(w => start.includes(w)) ? named.slice(0, 300) : null, pages: pages.map(p => p.replace(/(?: ?\.){5,}/g, ' ...').trim()) }
}

parentPort?.on('message', async (job: { what: 'html' | 'site' | 'pdf' | 'docx'; data: Uint8Array; type: string; url: string }) => {
  try { parentPort!.postMessage({ answer: await (job.what === 'html' ? readHtml(job.data, job.type, job.url) : job.what === 'site' ? readSite(job.data, job.type, job.url) : job.what === 'pdf' ? readPdf(job.data) : readDocx(job.data)) }) }
  catch (err) { parentPort!.postMessage(err instanceof AppError ? { error: err.message, code: err.code } : { error: 'This page is too big or too tangled to read', code: 'unreadable' }) }
})
