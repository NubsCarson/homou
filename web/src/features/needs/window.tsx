import { useQuery } from '@tanstack/react-query'
import { Building2, CalendarDays, Globe, Link, Mail, MapPin, Phone, Sparkles, UserRound, UsersRound, type LucideIcon } from 'lucide-react'
import { useRef } from 'react'
import { lookUp, wayTo, type NeedKey } from '@shared/needs'
import { BrandLogo, CONNECTION_BRAND, type Brand } from '@/components/app/brand-logo'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NEED_STATES } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { asked, type Asked } from './ask'
import { useGo, useWhomToAsk } from './use-need'

const ICONS: Partial<Record<NeedKey, LucideIcon>> = { ai: Sparkles, online: Globe, way_in: UsersRound, calendar: CalendarDays, business_name: Building2, address: MapPin, your_name: UserRound, your_email: Mail, your_phone: Phone, website: Link }
/** The logo of what is needed, or an icon when it is nobody's. */
export function NeedMark({ need, className }: { need: NeedKey; className?: string }) {
  const Icon = ICONS[need]
  if (Icon) return <Icon aria-hidden className={cn('size-4 shrink-0', className)} />
  return <BrandLogo brand={need === 'us_texts' ? 'twilio' : need === 'google_calendar' ? 'google' : (CONNECTION_BRAND as Partial<Record<NeedKey, Brand>>)[need]} className={cn('size-4', className)} />
}
const NeedTile = ({ need, className }: { need: NeedKey; className?: string }) => <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg border bg-background', className)}><NeedMark need={need} className="size-5" /></span>

/** Opens when somebody uses something that is not connected yet. Says what it needs, why, what it costs, and leads there. */
export function NeedWindow() {
  const now = asked.use(), last = useRef<Asked | null>(now), close = () => asked.set(null)
  // What it says stays there while it closes.
  if (now) last.current = now
  return <Dialog open={!!now} onOpenChange={open => { if (!open) close() }}><DialogContent className="sm:max-w-md">{last.current && <Inside asked={last.current} onClose={close} />}</DialogContent></Dialog>
}
function Inside({ asked: a, onClose }: { asked: Asked; onClose: () => void }) {
  const { data: states } = useQuery(NEED_STATES), go = useGo(), need = lookUp(a.name)!, to = a.to ?? wayTo(need, states?.[need.key]).to, whom = useWhomToAsk(to)
  const soon = states?.[need.key] === 'soon' && !a.why ? need.soon : undefined
  const rows = [['Costs', need.costs], ['Takes', need.takes], ['Until then', need.without]].filter(([, text]) => text)
  const next = soon ? need.next : undefined, leave = () => { onClose(); go(a.name, a.to) }
  return (
    <>
      <DialogHeader>
        <NeedTile need={need.key} className="mb-1" />
        <DialogTitle className="leading-snug text-pretty">{soon ? `${need.name[0].toUpperCase()}${need.name.slice(1)} is almost ready` : need.title}</DialogTitle>
        {/* The server's messages have no full stop, because they mostly stand alone. */}
        <DialogDescription className="text-pretty">{soon ?? a.why?.replace(/[^.!?]$/, '$&.') ?? need.why}</DialogDescription>
      </DialogHeader>
      {!soon && whom && <p className="text-sm text-pretty text-muted-foreground">Ask {whom} to set it up. Until then: {need.without}</p>}
      {!soon && !a.why && to && !whom && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-muted/60 px-3.5 py-3 text-[13px]">{rows.map(([label, text]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="text-pretty">{text}</dd></div>)}</dl>}
      {!to && <p className="text-sm text-pretty text-muted-foreground">{need.without}</p>}
      <DialogFooter>
        {!to || whom ? <Button variant="outline" onClick={onClose}>Close</Button>
          : soon && !next ? <><Button variant="ghost" onClick={leave}>See how it is going</Button><Button variant="outline" onClick={onClose}>Close</Button></>
          : <><Button variant="ghost" onClick={onClose}>Not now</Button><Button onClick={leave}>{next?.action ?? (a.to ? 'Open it' : need.action)}</Button></>}
      </DialogFooter>
    </>
  )
}
