import { Mail, Plus, Send, Server } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { Link, useLocation } from 'react-router'
import { CONNECTIONS, type ConnectionKey } from '@shared/connections'
import { Button } from '@/components/ui/button'
import { ConnectProviderDialog } from '@/features/mailboxes/connect-provider'
import { useOnline } from '@/features/needs/sleep'
import { useConnectionCards, useMailboxes } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { AI_INSIDE } from './ai-models'
import { BlueboxSettings } from './bluebox'
import { CloudSettings } from './cloud'
import { ConnectionCard } from './connection-card'
import { ConnectionTopics } from './connection-topics'
import { GithubSettings } from './github'
import { GoogleSettings } from './google'
import { OnlineSettings } from './online'
import { PhoneSettings } from './phone'
import { SupabaseSettings } from './supabase'
import { DataPlace, StoredOnline } from './data-place'
import { VercelSettings } from './vercel'

/** What is inside each card. The opening shows the same. */
export const INSIDE: Record<ConnectionKey, ComponentType> = { ...AI_INSIDE, supabase: SupabaseSettings, google: GoogleSettings, phone: PhoneSettings, cloud: CloudSettings, vercel: VercelSettings, github: GithubSettings }
const SPLIT = '@2xl:grid-cols-[11rem_minmax(0,1fr)] @2xl:gap-x-6 @4xl:grid-cols-[14rem_minmax(0,1fr)] @4xl:gap-x-8'
const keyIn = (hash: string) => CONNECTIONS.find(k => k === hash.slice(1))

export function ConnectionSettings() {
  const { data: cards, error, refetch } = useConnectionCards(), location = useLocation()
  const [open, setOpen] = useState(() => keyIn(location.hash)), [linked, setLinked] = useState<ConnectionKey>()
  const all = useRef<HTMLDivElement>(null), clicked = useRef<{ key: ConnectionKey; top: number }>(undefined)
  const card = (key: ConnectionKey) => cards?.find(c => c.key === key), known = !!cards || !!error
  // A link to a card opens it, also when it is clicked a second time, and it lights up for a moment.
  useEffect(() => {
    const key = keyIn(location.hash)
    if (!key || !known) return
    setOpen(key)
    setLinked(key)
    requestAnimationFrame(() => document.getElementById(key)?.scrollIntoView({ block: 'start' }))
    const timer = setTimeout(() => setLinked(undefined), 1_500)
    return () => clearTimeout(timer)
  }, [location, known])
  // The address follows without the router hearing of it, which would scroll the page under your hand.
  const toggle = (key: ConnectionKey) => {
    const next = open === key ? undefined : key
    clicked.current = { key, top: document.getElementById(key)!.getBoundingClientRect().top }
    setOpen(next)
    history.replaceState(history.state, '', `${window.location.pathname}${next ? `#${next}` : ''}`)
  }
  // The one above may have closed, so what you clicked is put back under your hand. What came out of it is brought into view.
  useLayoutEffect(() => {
    const { key, top } = clicked.current ?? {}, el = key && document.getElementById(key)
    if (!el) return
    clicked.current = undefined
    const off = () => el.getBoundingClientRect().top - top!
    el.closest('.overflow-y-auto')?.scrollBy(0, off())
    const left = off()
    if (open === key) el.lastElementChild!.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    // At the very top or bottom there is nothing left to scroll, so the rest of the way it glides.
    if (Math.abs(left) > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) all.current?.animate([{ transform: `translateY(${-left}px)` }, { transform: 'none' }], { duration: 200, easing: 'ease-out' })
  }, [open])
  return (
    <div ref={all}>
      {error && !cards && <div className="mb-6 flex items-center gap-3"><p className="flex-1 text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>}
      {/* All at once: connected ones come out of the fold and would push what is below them down. */}
      {known && <>
        <ConnectionTopics open={open} isOn={c => (card(c.key)?.state ?? 'off') !== 'off'} needsYou={c => !!card(c.key)?.problem} split={SPLIT} about={{ data: <DataPlace /> }} above={{ data: <StoredOnline className="border-b px-4 py-3" /> }} below={{ email: <OtherEmailProviders />, texts: <BlueboxSettings /> }}>
          {c => { const Inside = INSIDE[c.key]; return <ConnectionCard connection={c} card={card(c.key)} open={open === c.key} linked={linked === c.key} onToggle={() => toggle(c.key)}><Inside /></ConnectionCard> }}
        </ConnectionTopics>
        <div className="@container mt-7">
          <section aria-labelledby="online" className={cn('grid gap-y-2.5', SPLIT)}>
            <div className="pt-0.5"><h3 id="online" className="scroll-mt-6 font-medium">Run it online</h3><p className="text-[13px] text-pretty text-muted-foreground">Day and night, and for your team.</p></div>
            <div className="self-start overflow-clip rounded-lg border"><OnlineSettings /></div>
          </section>
        </div>
      </>}
    </div>
  )
}

/** Resend and SMTP / IMAP options shown directly under Email and calendar without requiring Google OAuth. */
function OtherEmailProviders() {
  const { data: mailboxes = [] } = useMailboxes()
  const online = useOnline()
  const [connect, setConnect] = useState<'resend' | 'smtp' | null>(null)
  const resendBoxes = mailboxes.filter(m => m.provider === 'resend')
  const smtpBoxes = mailboxes.filter(m => m.provider === 'smtp')

  return (
    <div className="divide-y border-t">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background"><Send className="size-4 text-muted-foreground" /></span>
        <div className="min-w-44 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="font-medium">Resend</p>
            <p className="text-xs text-muted-foreground">Free to start</p>
          </div>
          <p className="text-[13px] text-pretty text-muted-foreground">
            {resendBoxes.length
              ? `${resendBoxes[0].email}${resendBoxes.length > 1 ? ` and ${resendBoxes.length - 1} more` : ''}`
              : 'Send via Resend API and receive replies with Cloudflare Email Routing or webhooks.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {resendBoxes.length > 0 && <Button asChild size="sm" variant="ghost"><Link to="/workflows?tab=mailboxes"><Mail />Manage</Link></Button>}
          <Button type="button" size="sm" variant="outline" onClick={() => setConnect('resend')}>{resendBoxes.length ? <><Plus />Add</> : 'Connect'}</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background"><Server className="size-4 text-muted-foreground" /></span>
        <div className="min-w-44 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="font-medium">SMTP / IMAP</p>
            <p className="text-xs text-muted-foreground">{online ? 'Local computer only' : 'Free'}</p>
          </div>
          <p className="text-[13px] text-pretty text-muted-foreground">
            {smtpBoxes.length
              ? `${smtpBoxes[0].email}${smtpBoxes.length > 1 ? ` and ${smtpBoxes.length - 1} more` : ''}`
              : online
                ? 'Only available when Homou runs on your own computer. Use Resend online.'
                : 'Proton Mail Bridge, Fastmail, Zoho Mail, or any custom SMTP and IMAP server.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {smtpBoxes.length > 0 && <Button asChild size="sm" variant="ghost"><Link to="/workflows?tab=mailboxes"><Mail />Manage</Link></Button>}
          {!online && <Button type="button" size="sm" variant="outline" onClick={() => setConnect('smtp')}>{smtpBoxes.length ? <><Plus />Add</> : 'Connect'}</Button>}
        </div>
      </div>

      <ConnectProviderDialog open={connect !== null} onOpenChange={o => { if (!o) setConnect(null) }} initialProvider={connect ?? 'resend'} />
    </div>
  )
}
