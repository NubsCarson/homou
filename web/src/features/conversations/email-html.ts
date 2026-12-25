import DOMPurify from 'dompurify'
import { format } from 'date-fns'
import type { ContactView, MessageView } from '@shared/types'

const purify = DOMPurify(window)
purify.addHook('afterSanitizeAttributes', node => {
  if (node.tagName === 'A') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer') }
  // Pictures that live inside the original email cannot load here.
  if (node.tagName === 'IMG' && /^cid:/i.test(node.getAttribute('src') ?? '')) node.remove()
})
const FORBID_TAGS = ['form', 'input', 'button', 'select', 'textarea', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'audio', 'video', 'title']
const parse = (html: string) => new DOMParser().parseFromString(purify.sanitize(html, { WHOLE_DOCUMENT: true, FORBID_TAGS }), 'text/html')

export const hasRemoteImages = (html: string) => /<[^<>]+\s(src|background)\s*=[\s"']*(https?:)?\/\//i.test(html) || /url\([\s"']*(https?:)?\/\//i.test(html)
/** Emails with their own colours were made for a white page. */
export const isStyled = (html: string) => /<table|bgcolor|background|[^-]color\s*:/i.test(html)

const QUOTES = '.gmail_quote, .gmail_quote_container, blockquote[type="cite"], .yahoo_quoted, .protonmail_quote, .moz-cite-prefix, #appendonsend, #divRplyFwdMsg'
/** Clean HTML, and the same without the earlier emails quoted below it when there are any. */
export function splitHtml(html: string): { full: string; own: string | null } {
  const doc = parse(html)
  const full = doc.documentElement.innerHTML
  const quote = doc.querySelector(QUOTES), only = doc.body.children.length === 1 ? doc.body.firstElementChild : null
  // An email in plain text is kept as one block, where only its words tell where the earlier ones start.
  if (!quote && only?.matches('pre')) {
    const { own } = splitText((only.textContent ?? '').replace(/\r\n/g, '\n'))
    if (own) only.textContent = own
    return { full, own: own && doc.documentElement.innerHTML }
  }
  if (!quote || /^[\s-]*(forwarded message|begin forwarded)/i.test(quote.textContent ?? '')) return { full, own: null }
  // These three only mark where the quote starts. The others wrap it.
  if (quote.matches('.moz-cite-prefix, #appendonsend, #divRplyFwdMsg')) { const rest = doc.createRange(); rest.setStartBefore(quote); rest.setEndAfter(doc.body.lastChild!); rest.deleteContents() } else quote.remove()
  return { full, own: doc.body.textContent?.trim() || doc.querySelector('img') ? doc.documentElement.innerHTML : null }
}
export function splitText(text: string): { full: string; own: string | null } {
  const at = text.search(/\n[^\S\n]*(On [^\n]{5,200}(\n[^\n]{0,80})? wrote:\s*\n|-{2,} ?Original Message ?-{2,}|>[^\n]*\n\s*>)/)
  return { full: text, own: at > 0 && text.slice(0, at).trim() ? text.slice(0, at).trimEnd() : null }
}

export function frameDocument(html: string, o: { images: boolean; dark: boolean; color: string; link: string }) {
  const styled = isStyled(html)
  // The frame is as high as the email, so sizes taken from the frame would keep growing it.
  html = html.replace(/<style[\s\S]*?(?:<\/style>|$)|\sstyle="[^"]*"/gi, css => css.replace(/(\d)[dsl]?v(h|b|min|max)\b/gi, '$1px'))
  // The policy below blocks them too. Without an address there is no broken picture either.
  if (!o.images) html = html.replace(/(<img\b[^>]*?\s)(src|srcset)=(?!["']?data:)/gi, '$1data-$2=')
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:${o.images ? ' https: http:' : ''}"><style>
:root{color-scheme:${o.dark && !styled ? 'dark' : 'light'}}html{overflow-y:hidden;overflow-x:auto}:root,:root>body{height:auto!important;min-height:0!important}
body{margin:0;display:flow-root;overflow-wrap:anywhere;font:14px/1.6 "Geist Variable",ui-sans-serif,system-ui,sans-serif;${styled ? 'color:#18181b;background:#fff;padding:12px' : `color:${o.color}`}}
a{color:${styled ? '#2563eb' : o.link}}img{max-width:100%;height:auto}img[data-src]:not([alt]),img[data-src][alt=""]{visibility:hidden}p{margin:0 0 1em}body>:last-child,body>div:last-child>:last-child{margin-bottom:0}blockquote{margin:0 0 0 .5em;padding-left:.8em;border-left:2px solid #8885}pre{white-space:pre-wrap}body>pre:only-child{margin:0}
</style></head>${html}</html>`
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** The original email, added under a reply or a forward the way mail apps expect it. */
export function quoteOf(m: MessageView, contact: ContactView, forward: boolean, myEmail: string | null | undefined) {
  const doc = m.html && m.html.length < 250_000 ? parse(m.html) : null
  doc?.querySelectorAll('style').forEach(s => s.remove())
  const original = doc?.body.innerHTML ?? escape(m.body.slice(0, 100_000)).replace(/\n/g, '<br>')
  const when = format(m.createdAt, "EEE, MMM d, yyyy 'at' h:mm a")
  const theirs = m.direction === 'in' ? m.fromAddress : m.toAddress
  const them = m.writer ? (m.writer.name === theirs ? theirs : `${m.writer.name} <${theirs ?? ''}>`) : `${contact.name} <${theirs ?? contact.email ?? ''}>`, me = m.direction === 'out' && m.fromAddress?.includes('@') ? m.fromAddress : myEmail ?? 'me'
  const from = escape(m.direction === 'in' ? them : me)
  return forward
    ? `<br><div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: ${from}<br>Date: ${when}<br>Subject: ${escape(m.subject ?? '')}<br>To: ${escape(m.direction === 'in' ? m.toAddress ?? me : them)}<br></div><br>${original}</div>`
    : `<br><div class="gmail_quote"><div class="gmail_attr">On ${when}, ${from} wrote:<br></div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${original}</blockquote></div>`
}

const bare = (s: string | null) => (s ?? '').replace(/^\s*((re|fwd?|aw)\s*:\s*)+/i, '').trim()
const list = (s: string | null | undefined) => (s ?? '').split(',').map(a => a.trim()).filter(Boolean)
const address = (a: string) => (/<([^<>]+)>/.exec(a)?.[1] ?? a).toLowerCase()
/** One of yours that went to somebody else, such as a forward. What you write next is not for them. */
export const wentElsewhere = (m: MessageView, contact: Pick<ContactView, 'email' | 'additionalEmails'>) => {
  const theirs = [contact.email, ...contact.additionalEmails].filter(a => a != null).map(a => a.toLowerCase())
  return m.direction === 'out' && !!m.toAddress && theirs.length > 0 && !list(m.toAddress).some(a => theirs.includes(address(a)))
}
/** Who a reply goes to and its subject, before anything is changed by hand. `ours` are all your addresses. */
export function replyDefaults(m: MessageView, mode: 'reply' | 'all' | 'forward', contact: ContactView, myEmail: string | null | undefined, ours: string[] = []) {
  const subject = bare(m.subject) === '(no subject)' ? '' : bare(m.subject)
  if (mode === 'forward') return { to: '', cc: '', subject: `Fwd: ${subject}` }
  const to = (m.direction === 'in' ? m.fromAddress : m.toAddress) ?? contact.email ?? ''
  // An email that came in to one address came to mine.
  const mine = [...ours, myEmail ?? (list(m.toAddress).length === 1 ? m.toAddress : null), m.direction === 'in' ? null : m.fromAddress].filter(a => a != null).map(address)
  const others = [...(m.direction === 'in' ? list(m.toAddress) : []), ...list(m.cc)].filter(a => address(a) !== address(to) && !mine.includes(address(a)))
  return { to: address(to), cc: mode === 'all' ? [...new Set(others)].join(', ') : '', subject: subject ? `Re: ${subject}` : '' }
}
/** Whether "Reply all" would reach anyone besides the sender. */
export const hasOthers = (m: MessageView, contact: ContactView, myEmail: string | null | undefined, ours?: string[]) => !!replyDefaults(m, 'all', contact, myEmail, ours).cc
