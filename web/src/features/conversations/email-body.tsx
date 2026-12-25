import { Ellipsis, ImageOff } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { frameDocument, hasRemoteImages, isStyled, splitHtml, splitText } from './email-html'

/** Turns web addresses in plain text into links. */
export function Linkify({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{part}</a> : part))
}

/** Outside HTML in a frame with no scripts. It has our origin only so its height can be measured. */
function Frame({ html, images, title }: { html: string; images: boolean; title: string }) {
  const { resolvedTheme } = useTheme()
  const [height, setHeight] = useState(60)
  const observer = useRef<ResizeObserver>(null)
  const doc = useMemo(() => {
    const css = getComputedStyle(document.documentElement)
    return frameDocument(html, { images, dark: resolvedTheme === 'dark', color: css.getPropertyValue('--foreground'), link: css.getPropertyValue('--brand') })
  }, [html, images, resolvedTheme])
  const onLoad = (e: React.SyntheticEvent<HTMLIFrameElement>) => {
    const inside = e.currentTarget.contentDocument
    if (!inside) return
    const measure = () => setHeight(Math.ceil(inside.body.getBoundingClientRect().height) + (inside.documentElement.scrollWidth > inside.documentElement.clientWidth ? 14 : 0))
    observer.current?.disconnect()
    observer.current = new ResizeObserver(measure)
    observer.current.observe(inside.body)
    measure()
    // Shortcuts keep working after a click inside the email.
    inside.addEventListener('keydown', k => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k.key, metaKey: k.metaKey, ctrlKey: k.ctrlKey, altKey: k.altKey, shiftKey: k.shiftKey, bubbles: true })))
  }
  return <iframe title={title} srcDoc={doc} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" onLoad={onLoad} style={{ height }} className={cn('block w-full', isStyled(html) && 'rounded-md border')} />
}

export function EmailBody({ html, text, title = 'Email' }: { html: string | null; text: string; title?: string }) {
  const [images, setImages] = useState(false)
  const [quote, setQuote] = useState(false)
  const { full, own } = useMemo(() => (html ? splitHtml(html) : splitText(text)), [html, text])
  const shown = own && !quote ? own : full
  return (
    <div className="space-y-2">
      {html && !images && hasRemoteImages(shown) && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground"><ImageOff className="size-3.5" />Images are hidden so the sender cannot see you opened this.<Button variant="outline" size="xs" onClick={() => setImages(true)}>Show images</Button></div>
      )}
      {html ? <Frame html={shown} images={images} title={title} /> : <div className="leading-relaxed wrap-anywhere whitespace-pre-wrap"><Linkify text={shown} /></div>}
      {own && <Button variant="secondary" size="xs" className="h-4 px-1.5" aria-expanded={quote} aria-label={quote ? 'Hide earlier emails' : 'Show earlier emails'} title={quote ? 'Hide earlier emails' : 'Show earlier emails'} onClick={() => setQuote(!quote)}><Ellipsis /></Button>}
    </div>
  )
}
