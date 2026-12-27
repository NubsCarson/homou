import { Fragment } from 'react'

export type LinkifiedPart =
  | { type: 'text'; value: string }
  | { type: 'link'; href: string }

const URL_RE = /https?:\/\/[^\s<>()]+/g
const TRAILING_PUNCT_RE = /[.,;:!?\)\]}]+$/

function safeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? raw : null
  } catch {
    return null
  }
}

/** Splits plain text into safe text and http(s) link segments, stripping trailing sentence punctuation cleanly. */
export function splitLinkifiedText(text: string): LinkifiedPart[] {
  const parts: LinkifiedPart[] = []
  let last = 0
  URL_RE.lastIndex = 0
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0
    if (index > last) parts.push({ type: 'text', value: text.slice(last, index) })
    const raw = match[0]
    const trailing = raw.match(TRAILING_PUNCT_RE)?.[0] ?? ''
    const candidate = trailing ? raw.slice(0, -trailing.length) : raw
    const href = safeHttpUrl(candidate)
    if (href) {
      parts.push({ type: 'link', href })
      last = index + candidate.length
    } else {
      parts.push({ type: 'text', value: raw })
      last = index + raw.length
    }
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) })
  return parts
}

/** XSS-safe plain-text renderer that turns http(s) URLs into clickable external links. */
export function LinkifiedText({ text, className }: { text: string; className?: string }) {
  const parts = splitLinkifiedText(text)
  const nodes = parts.map((part, i) =>
    part.type === 'link' ? (
      <a
        key={i}
        href={part.href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={e => e.stopPropagation()}
        className="text-brand underline underline-offset-2 break-all hover:opacity-80"
      >
        {part.href}
      </a>
    ) : (
      <Fragment key={i}>{part.value}</Fragment>
    ),
  )
  return className ? <span className={className}>{nodes}</span> : <>{nodes}</>
}
