import { ArrowLeft, History, Maximize2, Sparkles, SquarePen, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Conversation } from '@/features/chat/conversation'
import { chatPath, openThread, useCurrentThread } from '@/features/chat/store'
import { ThreadList } from '@/features/chat/thread-list'
import { setAskRoom } from '@/lib/ask-room'
import { keys } from '@/lib/keys'
import { usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { windowRoom } from '@/lib/window-room'

const MAX = 720

/** Opens and closes the panel. It is part of the frame and not of a screen, so it stays put wherever you go, and the panel opens underneath it. Top bars keep its place free with `--top-end`. */
export function AskButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const label = open ? 'Close Ask AI' : 'Ask AI about this'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" data-ask-button aria-label={label} aria-expanded={open} className="absolute top-1.5 right-[calc(0.5rem+var(--room-right))] z-41 sm:right-[calc(0.75rem+var(--room-right))] text-brand hover:text-brand aria-expanded:text-brand lg:aria-expanded:bg-brand-soft print:hidden" onClick={onClick}>
          {/* Where the panel covers the screen, what you look for is a way out. */}
          <Sparkles className={cn(open && 'hidden lg:block')} />{open && <X className="text-foreground lg:hidden" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-1.5">{label}<Kbd>{keys('⌘J')}</Kbd></TooltipContent>
    </Tooltip>
  )
}

/** Ask AI, docked beside whatever you are doing. It shows the same chat as the page under Ask AI in the menu. */
export function AssistantPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { pathname, search } = useLocation(), navigate = useNavigate()
  const threadId = useCurrentThread()
  const [past, setPast] = useState(false)
  const show = useCallback((id: string | null) => { openThread(id); setPast(false) }, [])
  const close = useRef(onOpenChange)
  close.current = onOpenChange
  // Over the screen instead of beside it: following a link should show where it goes.
  const onNavigate = useCallback(() => { if (innerWidth < 1024) close.current(false) }, [])
  const [width, setWidth] = usePref('ai_panel_width', 384)
  const [drag, setDrag] = useState<number | null>(null)
  // Its bar also has to hold the window's own buttons, where they are on this side.
  const [min] = useState(() => Math.max(320, 236 + windowRoom('right')))
  // The screen behind got wider or narrower. Boxes that grow with their text only look again when they hear this.
  useEffect(() => { window.dispatchEvent(new Event('resize')) }, [open, width])
  const size = Math.min(MAX, Math.max(min, drag ?? width))
  // Side sheets make room for it, but only where it stands beside the screen.
  useLayoutEffect(() => {
    const tell = () => setAskRoom(open && innerWidth >= 1024 ? Math.min(size, innerWidth / 2) : 0)
    tell()
    window.addEventListener('resize', tell)
    return () => { window.removeEventListener('resize', tell); setAskRoom(0) }
  }, [open, size])
  if (!open) return null
  return (
    <aside aria-label="Ask AI" style={{ '--ask': `${size}px` } as React.CSSProperties} onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) { e.preventDefault(); if (past) setPast(false); else onOpenChange(false) } }}
      className="glass-pane absolute inset-y-0 right-0 z-40 flex w-full flex-col bg-background md:w-(--ask) md:border-l md:shadow-lg lg:relative lg:z-0 lg:max-w-[50vw] lg:shrink-0 lg:shadow-none">
      {/* Messages at the bottom right would cover the box you type in. */}
      <style>{`@media (min-width: 768px) { [data-sonner-toaster][data-x-position=right] { right: ${size + 24}px !important } }`}</style>
      <div role="separator" aria-orientation="vertical" aria-label="Panel width" aria-valuenow={size} aria-valuemin={min} aria-valuemax={MAX} tabIndex={0} className="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-brand/40 focus-visible:after:bg-brand md:block"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(size) }} onPointerMove={e => { if (drag !== null) setDrag(innerWidth - e.clientX) }}
        onPointerUp={() => { if (drag !== null) { setWidth(size); setDrag(null) } }} onKeyDown={e => { const step = { ArrowLeft: 24, ArrowRight: -24 }[e.key]; if (step) { e.preventDefault(); setWidth(Math.min(MAX, Math.max(min, size + step))) } }} />
      <header className="top-row flex h-(--top-h) shrink-0 items-center gap-0.5 border-b pr-[calc(2.75rem+var(--room-right))] pl-[max(1rem,var(--room-left))] sm:pr-[calc(3rem+var(--room-right))] md:pl-4">
        {past ? <Button variant="ghost" size="icon-sm" aria-label="Back to the chat" className="mr-1 -ml-2" onClick={() => setPast(false)}><ArrowLeft /></Button> : null}
        <h2 className="mr-auto font-semibold">{past ? 'Past chats' : 'Ask AI'}</h2>
        {!past && <Button variant="ghost" size="icon-sm" aria-label="Past chats" title="Past chats" onClick={() => setPast(true)}><History /></Button>}
        <Button variant="ghost" size="icon-sm" aria-label="New chat" title="New chat" disabled={!threadId && !past} onClick={() => show(null)}><SquarePen /></Button>
        <Button variant="ghost" size="icon-sm" aria-label="Open as a page" title="Open as a page" onClick={() => void navigate(chatPath(threadId))}><Maximize2 /></Button>
      </header>
      {past ? <ThreadList autoFocus current={threadId} onOpen={show} className="flex-1" />
        : <Conversation threadId={threadId} onThread={show} path={(pathname + search).slice(0, 4000)} onNavigate={onNavigate} start={<p className="text-pretty text-muted-foreground">Ask about what you see, anyone in your CRM, or anything else. Nothing is sent or deleted without your yes.</p>} />}
    </aside>
  )
}
