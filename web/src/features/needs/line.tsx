import { ArrowLeft, Check } from 'lucide-react'
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { isOwn } from '@shared/campaigns'
import { lookUp, type NeedKey, type UseKey } from '@shared/needs'
import { Button } from '@/components/ui/button'
import { useAsking } from '@/features/mailboxes/data'
import { besideSend } from '@/lib/api'
import { NEED_STATES, useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { pageNumber, pathOf, trip } from './ask'
import { useSleepNote } from './sleep'
import { useGo, useNeed, useWhomToAsk } from './use-need'
import { NeedMark } from './window'

/** Said quietly before the click: "Needs Cloudflare", or with `full` also what does. Nothing at all once it works. A click says why. */
export function NeedsLine({ name, full, className }: { name: UseKey | NeedKey; full?: boolean; className?: string }) {
  const need = useNeed(name)
  if (!need.missing) return null
  return <button type="button" onClick={need.ask} className={cn('inline-flex w-fit items-center gap-1.5 rounded-sm text-left text-[13px] text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}><NeedMark need={need.key} className="size-3.5" />{need.state !== 'soon' ? (full ? need.title : `Needs ${need.name}`) : need.next?.action ?? 'Almost ready'}</button>
}
const BOX = 'flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-lg bg-muted px-3.5 py-3'
/** On the screen itself, where the thing it is about would be. Nothing once it works. `children` is another way out, next to the button. */
export function NeedNote({ name, className, children }: { name: UseKey | NeedKey; className?: string; children?: ReactNode }) {
  const need = useNeed(name), go = useGo(), whom = useWhomToAsk(need.to)
  if (!need.missing) return null
  const soon = need.state === 'soon'
  return (
    <div className={cn(BOX, className)}>
      <p className="min-w-52 flex-1 text-[13px] text-pretty">{soon ? need.soon : <>{need.title}. <button type="button" onClick={need.ask} className="rounded-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">Why?</button><span className="block text-muted-foreground">{whom ? `Ask ${whom} to set it up.` : [need.costs, need.takes].filter(Boolean).join(' · ')}</span></>}</p>
      <div className="flex flex-wrap items-center gap-2">
        {need.to && !whom && <Button type="button" size="sm" variant="outline" onClick={() => go(name)}>{soon && !need.next ? 'See how it is going' : need.action}</Button>}
        {children}
      </div>
    </div>
  )
}

/** Where details about you and about your business stand next to each other. */
const DETAILS = ['/settings/profile#', '/settings/business#']
/** For a text with {{tags}} that wait for something, from `useWaiting`. Details on the same page are added in one go. */
export function WaitingNotes({ names, className }: { names: (UseKey | NeedKey)[]; className?: string }) {
  const go = useGo(), together = DETAILS.map(page => names.filter(n => lookUp(n)!.to?.startsWith(page))).filter(some => some.length > 1)
  return (
    <>
      {names.filter(n => !together.flat().includes(n)).map(n => <NeedNote key={n} name={n} className={className} />)}
      {together.map(some => <div key={some[0]} className={cn(BOX, className)}><p className="min-w-52 flex-1 text-[13px] text-pretty">This needs {new Intl.ListFormat('en').format(some.map(n => lookUp(n)!.name))}.<span className="block text-muted-foreground">Filled in from your settings.</span></p><Button type="button" size="sm" variant="outline" onClick={() => go(some[0])}>Add them</Button></div>)}
    </>
  )
}

const typing = () => !!document.activeElement?.matches('input, textarea, [contenteditable=true]')
const onFocus = (fn: () => void) => { document.addEventListener('focusin', fn); document.addEventListener('focusout', fn); return () => { document.removeEventListener('focusin', fn); document.removeEventListener('focusout', fn) } }
/** Above the screen while you are away setting something up. Once it works, it takes you back by itself. */
export function WayBack() {
  const going = trip.use(), { data: states } = useQuery(NEED_STATES), location = useLocation(), navigate = useNavigate(), sleep = useSleepNote(), go = useGo()
  const need = going && lookUp(going.name), away = !!going && pathOf(location) !== going.from, state = need && states?.[need.key]
  // Your account that was just connected asks whose emails come in.
  const me = useMe(), asks = useAsking(away && !!need?.key.startsWith('google')).some(m => !!me && isOwn(m, me))
  // Details about you are next to each other. Whoever went on to the next one is not taken away from it.
  const more = useSyncExternalStore(onFocus, typing) && DETAILS.some(page => need?.to?.startsWith(page)), ready = away && !going.had && state === 'on' && !more && !asks
  const back = () => {
    if (!going) return
    // Back through the history, so that the Back button still knows the way from there.
    const pages = pageNumber() - going.at
    void (pages > 0 ? navigate(-pages) : navigate(going.from, { replace: true }))
  }
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => {
      back()
      // A number alone lets no text through to the US, and whoever came for texts has to hear that now.
      const us = going!.name === 'texts' && states!.us_texts !== 'on' ? lookUp('texts_to_us')! : null, off = states!.us_texts === 'off'
      const description = us ? (off ? `${us.title}. ${us.takes}.` : us.soon) : need!.key === 'phone' ? sleep('phone') : undefined
      // Whoever connects it without having asked for something yet would not know where it goes on.
      const action = us && off ? { label: us.action, onClick: () => go('texts_to_us') } : going!.name === 'cloud' ? { label: 'Get a booking link', onClick: () => void navigate('/calendar#booking-links') } : undefined
      toast.success(us ? 'Your number is ready' : need!.works, { id: 'connected', ...(description && { description }), ...((description || action) && { duration: 15_000 }), ...(action && { action }), ...(document.querySelector('[data-composer]') && { position: besideSend() }) })
    }, 1_200)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
  if (!away || !need) return null
  return (
    <div role="status" className="top-row flex min-h-(--room-top) shrink-0 items-center gap-3 border-b bg-brand-soft py-2 pr-[calc(1rem+var(--room-right))] pl-(--top-start)">
      {ready && <Check className="size-4 shrink-0 text-success" />}
      <p className="min-w-0 flex-1 text-[13px] text-pretty">{ready ? 'Done. Taking you back.' : asks && state === 'on' ? 'Connected. Answer the question here, and you are taken back.' : state === 'on' ? (going.had ? 'What you were doing waits, just as you left it.' : 'Saved. Go back when you are done here.') : state === 'soon' ? need.soon : `${need.action} here. What you were doing waits, just as you left it.`}</p>
      <Button size="sm" variant="outline" onClick={back}><ArrowLeft />Back</Button>
    </div>
  )
}
