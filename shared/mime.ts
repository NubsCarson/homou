/**
 * Zero-dependency RFC 5322 & MIME parser shared between Node (IMAP) and Cloudflare Workers / webhooks.
 * Uses only standard Web APIs (Uint8Array, TextDecoder) so it bundles cleanly everywhere.
 */

export type MimeHeader = { name: string; value: string }
export type MimeAddress = { name: string; address: string }
export type MimeAttachment = { filename?: string; contentType: string; contentId?: string; size: number; data: Uint8Array }
export type MimePart = {
  contentType: string
  mimeType: string
  charset: string
  encoding: string
  disposition: string
  filename?: string
  contentId?: string
  headers: MimeHeader[]
  body: Uint8Array
  parts?: MimePart[]
}
export type ParsedMime = {
  headers: MimeHeader[]
  from: MimeAddress[]
  to: MimeAddress[]
  cc: MimeAddress[]
  replyTo: MimeAddress[]
  subject: string
  messageId?: string
  inReplyTo?: string
  references: string[]
  date?: number
  text: string
  html?: string
  attachments: MimeAttachment[]
  reportText: string
  copiedHeaders: string
  root: MimePart
}

const latin1Decoder = new TextDecoder('latin1')

function decodeBytes(bytes: Uint8Array, charset = 'utf-8'): string {
  const clean = charset.trim().replace(/^["']|["']$/g, '') || 'utf-8'
  if (!/^iso-2022/i.test(clean)) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { /* fall through to declared charset */ }
  }
  try { return new TextDecoder(clean).decode(bytes) } catch { return new TextDecoder('utf-8').decode(bytes) }
}

function base64ToBytes(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/=]/g, '')
  if (!clean) return new Uint8Array(0)
  const bin = atob(clean)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function quotedPrintableToBytes(input: string, headerMode = false): Uint8Array {
  const soft = headerMode ? input.replace(/_/g, ' ') : input.replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < soft.length; i++) {
    if (soft[i] === '=' && i + 2 < soft.length && /^[0-9a-f]{2}$/i.test(soft.slice(i + 1, i + 3))) {
      out.push(parseInt(soft.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      out.push(soft.charCodeAt(i) & 0xff)
    }
  }
  return new Uint8Array(out)
}

/** Decodes RFC 2047 encoded words (=?charset?B?...?= and =?charset?Q?...?=). */
export function decodeMimeWords(input: string): string {
  return input
    .replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1')
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (all, charset: string, how: string, text: string) => {
      try {
        const bytes = how.toLowerCase() === 'b' ? base64ToBytes(text) : quotedPrintableToBytes(text, true)
        return new TextDecoder(charset).decode(bytes)
      } catch {
        return all
      }
    })
}

export function getHeader(headers: MimeHeader[], name: string): string | undefined {
  const low = name.toLowerCase()
  const raw = headers.find(h => h.name.toLowerCase() === low)?.value
  return raw === undefined ? undefined : decodeMimeWords(raw)
}

export function getRawHeader(headers: MimeHeader[], name: string): string | undefined {
  const low = name.toLowerCase()
  return headers.find(h => h.name.toLowerCase() === low)?.value
}

export function parseAddresses(raw: string | undefined): MimeAddress[] {
  if (!raw?.trim()) return []
  const items: string[] = []
  let cur = '', inQuotes = false, escape = false, angle = 0
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (escape) { cur += ch; escape = false; continue }
    if (ch === '\\' && inQuotes) { cur += ch; escape = true; continue }
    if (ch === '"') { inQuotes = !inQuotes; cur += ch; continue }
    if (!inQuotes) {
      if (ch === '<') angle++
      else if (ch === '>' && angle > 0) angle--
      else if (ch === ',' && angle === 0) { items.push(cur.trim()); cur = ''; continue }
    }
    cur += ch
  }
  if (cur.trim()) items.push(cur.trim())

  const out: MimeAddress[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const angleMatch = /^(.*?)<\s*([^\s<>@]+@[^\s<>@]+)\s*>/.exec(item)
    if (angleMatch) {
      let name = decodeMimeWords(angleMatch[1].trim().replace(/^["']|["']$/g, '').trim())
      // Handle unquoted "Last, First <addr>" split across two comma segments.
      if (i > 0 && !items[i - 1].includes('@') && !items[i - 1].includes('<') && items[i - 1].trim()) {
        const prev = decodeMimeWords(items[i - 1].trim().replace(/^["']|["']$/g, '').trim())
        if (prev && name) name = `${prev}, ${name}`
        else if (prev && !name) name = prev
      }
      out.push({ name, address: angleMatch[2].toLowerCase() })
    } else {
      const bare = /([^\s<>()"',;]+@[^\s<>()"',;]+)/.exec(item)
      if (bare) {
        const rest = item.replace(bare[0], '').replace(/[()]/g, '').trim()
        out.push({ name: decodeMimeWords(rest), address: bare[1].toLowerCase() })
      }
    }
  }
  return out
}

function findHeaderSplit(bytes: Uint8Array): { headerEnd: number; bodyStart: number } {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return { headerEnd: i, bodyStart: i + 4 }
    if (bytes[i] === 10 && bytes[i + 1] === 10) return { headerEnd: i, bodyStart: i + 2 }
  }
  return { headerEnd: bytes.length, bodyStart: bytes.length }
}

function parseHeaders(headerBytes: Uint8Array): MimeHeader[] {
  const raw = latin1Decoder.decode(headerBytes).replace(/\r?\n[ \t]+/g, ' ')
  const headers: MimeHeader[] = []
  for (const line of raw.split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    headers.push({ name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() })
  }
  return headers
}

function paramOf(headerValue: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"((?:\\\\.|[^"])*)"|([^;\\s]+))`, 'i')
  const m = re.exec(headerValue)
  if (!m) return undefined
  return (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]).trim()
}

function splitMultipart(bodyBytes: Uint8Array, boundary: string): Uint8Array[] {
  const text = latin1Decoder.decode(bodyBytes)
  const marker = `--${boundary}`
  const parts: Uint8Array[] = []
  let pos = text.indexOf(marker)
  while (pos !== -1) {
    let start = pos + marker.length
    if (text.slice(start, start + 2) === '--') break
    if (text[start] === '\r' && text[start + 1] === '\n') start += 2
    else if (text[start] === '\n') start += 1
    else {
      const nl = text.indexOf('\n', start)
      if (nl === -1) break
      start = nl + 1
    }
    const next = text.indexOf(`\n${marker}`, start)
    const nextCr = text.indexOf(`\r\n${marker}`, start)
    let end = -1
    if (nextCr !== -1 && (next === -1 || nextCr < next)) end = nextCr
    else if (next !== -1) end = next
    else break
    parts.push(bodyBytes.slice(start, end))
    pos = text.indexOf(marker, end)
  }
  return parts
}

function parseEntity(bytes: Uint8Array, depth = 0): MimePart {
  const { headerEnd, bodyStart } = findHeaderSplit(bytes)
  const headers = parseHeaders(bytes.slice(0, headerEnd))
  const rawBody = bytes.slice(bodyStart)
  const contentType = getRawHeader(headers, 'Content-Type') ?? 'text/plain; charset=utf-8'
  const mimeType = contentType.split(';')[0].trim().toLowerCase() || 'text/plain'
  const charset = paramOf(contentType, 'charset') ?? 'utf-8'
  const encoding = (getRawHeader(headers, 'Content-Transfer-Encoding') ?? '7bit').trim().toLowerCase()
  const disposition = getRawHeader(headers, 'Content-Disposition') ?? ''
  const rawFilename = paramOf(disposition, 'filename') ?? paramOf(contentType, 'name')
  const filename = rawFilename ? decodeMimeWords(rawFilename) : undefined
  const contentId = getRawHeader(headers, 'Content-ID')?.trim().replace(/^<|>$/g, '')

  if (mimeType.startsWith('multipart/') && depth < 10) {
    const boundary = paramOf(contentType, 'boundary')
    if (boundary) {
      const subparts = splitMultipart(rawBody, boundary).map(chunk => parseEntity(chunk, depth + 1))
      return { contentType, mimeType, charset, encoding, disposition, filename, contentId, headers, body: new Uint8Array(0), parts: subparts }
    }
  }

  let body: Uint8Array = rawBody
  if (encoding === 'base64') body = base64ToBytes(latin1Decoder.decode(rawBody))
  else if (encoding === 'quoted-printable') body = quotedPrintableToBytes(latin1Decoder.decode(rawBody))

  return { contentType, mimeType, charset, encoding, disposition, filename, contentId, headers, body }
}

function flattenParts(part: MimePart, enterRfc822 = false): MimePart[] {
  if (part.parts?.length && (enterRfc822 || part.mimeType !== 'message/rfc822')) {
    return part.parts.flatMap(p => flattenParts(p, enterRfc822))
  }
  return [part]
}

function allNodes(part: MimePart): MimePart[] {
  return [part, ...(part.parts ?? []).flatMap(allNodes)]
}

function extractMessageIds(value: string | undefined): string[] {
  return value?.match(/<[^<>\s]+>/g) ?? []
}

function stripHtmlBasic(html: string): string {
  return html
    .replace(/<(style|script)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^<>]+>/g, '')
    .replace(/&nbsp;|\u00a0/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Parses a raw RFC 5322 / MIME email into structured headers, bodies, attachments, and bounce report parts. */
export function parseMime(input: string | Uint8Array): ParsedMime {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const root = parseEntity(bytes)
  const leafParts = flattenParts(root)
  const nodes = allNodes(root)

  const isFile = (p: MimePart) =>
    /^attachment\b/i.test(p.disposition) ||
    !!p.filename ||
    (!p.mimeType.startsWith('text/') && !p.mimeType.startsWith('multipart/') && !p.mimeType.startsWith('message/'))

  let plainText: string | undefined
  let htmlText: string | undefined
  const attachments: MimeAttachment[] = []

  for (const p of leafParts) {
    if (p.mimeType === 'text/plain' && !isFile(p) && plainText === undefined) {
      plainText = decodeBytes(p.body, p.charset)
    } else if (p.mimeType === 'text/html' && !isFile(p) && htmlText === undefined) {
      htmlText = decodeBytes(p.body, p.charset)
    } else if (isFile(p) && p.body.byteLength > 0) {
      attachments.push({
        filename: p.filename,
        contentType: p.mimeType,
        contentId: p.contentId,
        size: p.body.byteLength,
        data: p.body,
      })
    }
  }

  const reportParts = leafParts
    .filter(p => /^(text\/(plain|html)|message\/(global-)?delivery-status)$/.test(p.mimeType))
    .map(p => decodeBytes(p.body, p.charset))
  const copiedParts = nodes
    .filter(p => /^(text\/rfc822-headers|message\/(global|rfc822)(-headers)?)$/.test(p.mimeType))
    .map(p => decodeBytes(p.body, p.charset))

  const dateRaw = getHeader(root.headers, 'Date')
  const parsedDate = dateRaw ? Date.parse(dateRaw) : NaN
  const inReplyToIds = extractMessageIds(getRawHeader(root.headers, 'In-Reply-To'))
  const refIds = extractMessageIds(getRawHeader(root.headers, 'References'))
  const messageId = extractMessageIds(getRawHeader(root.headers, 'Message-ID'))[0] ?? getRawHeader(root.headers, 'Message-ID')?.trim()

  return {
    headers: root.headers,
    from: parseAddresses(getRawHeader(root.headers, 'From')),
    to: parseAddresses(getRawHeader(root.headers, 'To')),
    cc: parseAddresses(getRawHeader(root.headers, 'Cc')),
    replyTo: parseAddresses(getRawHeader(root.headers, 'Reply-To')),
    subject: getHeader(root.headers, 'Subject') ?? '',
    messageId: messageId || undefined,
    inReplyTo: inReplyToIds[0],
    references: [...new Set([...inReplyToIds, ...refIds.toReversed()])],
    date: Number.isFinite(parsedDate) ? parsedDate : undefined,
    text: plainText ?? (htmlText ? stripHtmlBasic(htmlText) : ''),
    html: htmlText,
    attachments,
    reportText: reportParts.join('\n'),
    copiedHeaders: copiedParts.join('\n'),
    root,
  }
}
