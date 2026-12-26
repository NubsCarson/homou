import { ArrowRight, Check } from 'lucide-react'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { dollars, FEES, type RegisteredNumber } from '@shared/registration'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useFilm } from '@/features/opening/play'
import { api, qs, showError, type ApiError } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { useAccount, useMe } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Note, Pill } from './parts'
import { useAct, useRegistration } from './use-registration'

export const REGISTRATION = '/settings/phone/registration'
const GAINS = ['Your texts reach US phones instead of being blocked', 'Fewer of them end up as spam', 'Buy more numbers later, and they join by themselves']

/** On the page with the phone numbers: what registering is good for, how it stands, and which numbers are in it. */
export function BusinessTexting({ quiet }: { /** The screen has a main button of its own. */ quiet?: boolean }) {
  const { data: v } = useRegistration()
  if (!v?.account) return null
  const { business: b, campaign: c, profile: p } = v, stuck = [c, b, p].find(s => s.stage === 'failed' || s.stage === 'suspended'), failed = !!stuck, approved = c.stage === 'approved', under = v.sent.business || v.sent.campaign || !!v.agreed
  return (
    <section aria-labelledby="business-texting" className="rounded-lg border">
      <div className="space-y-4 p-4 sm:p-5">
        <div><h3 id="business-texting" className="font-medium">Business texting</h3><p className="text-[13px] text-pretty text-muted-foreground">{approved ? 'US phone companies know your business and let your texts through.' : p.stage === 'approved' ? 'US phone companies block texts from businesses that are not registered. Calls and incoming texts always work.' : 'US phone companies block texts from businesses that are not registered. On the way Twilio verifies who you are, for free, and from then on you can also call US and Canadian phones. People can always call and text you.'}</p></div>
        {!v.started ? (
          <>
            <ul className="space-y-1.5">{GAINS.map(g => <li key={g} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" />{g}</li>)}</ul>
            <div className="space-y-2.5"><Button asChild variant={quiet ? 'outline' : 'default'}><Link to={REGISTRATION}>Start registration</Link></Button><p className="text-[13px] text-pretty text-muted-foreground">${((FEES.business.low + FEES.review) / 100).toFixed(2)} once and {dollars(FEES.monthly.LOW_VOLUME)} a month for most businesses. You see the exact price before anything is charged.</p></div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">{!under && <Pill name="Twilio profile" stage={p.stage} says={p.says} />}<Pill name="Business" stage={b.stage} says={b.says} /><Pill name="Campaign" stage={c.stage} says={c.says} /></div>
            {!approved && <p className="text-pretty text-muted-foreground">{v.lost ? 'Twilio did not answer the last time something was sent.' : v.trouble ?? (stuck ? `${stuck.stage === 'failed' && stuck.reasons.length ? `${stuck.reasons[0].means}. ` : ''}${stuck.next}` : c.stage === 'waiting' && v.sent.campaign ? c.next : b.stage === 'reply' || b.stage === 'waiting' ? b.next : p.stage === 'waiting' ? p.next : p.stage === 'approved' ? 'Twilio has verified your business. Now check your application and send it.' : 'Everything you filled in is saved.')}</p>}
            {(!approved || v.trouble) && <Button asChild variant={!quiet && (failed || !under || b.stage === 'reply' || v.lost || v.trouble) ? 'default' : 'outline'} size="sm"><Link to={`${REGISTRATION}${failed || under ? '?step=review' : ''}`}>{failed ? 'See what to fix' : under ? 'See how it stands' : 'Continue'}<ArrowRight /></Link></Button>}
            {approved && <Link to={`${REGISTRATION}?step=review`} className="inline-block text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground">See what you registered</Link>}
          </>
        )}
      </div>
      {approved && v.numbers.length > 0 && <ul aria-label="Numbers in your registration" className="divide-y border-t">{v.numbers.map(n => <NumberRow key={n.sid} n={n} />)}</ul>}
    </section>
  )
}

const DOT = { ready: 'bg-success', getting_ready: 'bg-warning', waiting: 'bg-warning', out: 'bg-warning' }
function NumberRow({ n }: { n: RegisteredNumber }) {
  const confirm = useConfirm(), [trying, setTrying] = useState(false), number = phoneText(n.number)
  const add = useAct<{ swap?: boolean; move?: boolean }>(`/numbers/${n.sid}`, v => v, async (err: ApiError) => {
    if (err.code === 'only_one') { if (await confirm({ title: `Text from ${number} instead?`, description: err.message, action: 'Use this one' })) add.mutate({ swap: true }) }
    else if (err.code === 'elsewhere') { if (await confirm({ title: `Move ${number} here?`, description: err.message, action: 'Move it here' })) add.mutate({ move: true }) }
    else showError(err)
  })
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      <div className="min-w-52 flex-1"><p className="font-medium tabular-nums">{n.label ? `${n.label} · ` : ''}{number}</p><p className="flex items-start gap-1.5 text-[13px] text-pretty text-muted-foreground"><span aria-hidden className={cn('mt-[7px] size-1.5 shrink-0 rounded-full', DOT[n.state])} />{n.says}.</p></div>
      {n.state === 'out' && <Button size="sm" variant="outline" disabled={add.isPending} onClick={() => add.mutate({})}>{add.isPending && <Spinner />}Add to registration</Button>}
      {n.state !== 'out' && <Button size="sm" variant="ghost" onClick={() => setTrying(true)}>Text my phone</Button>}
      <TryIt n={n} open={trying} onOpenChange={setTrying} />
    </li>
  )
}
/** Asks first, because it costs about a cent. */
function TryIt({ n, open, onOpenChange }: { n: RegisteredNumber; open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = useId(), { data: account } = useAccount(), [typed, setTyped] = useState<string>(), phone = typed ?? phoneText(account?.ownerPhone)
  const send = useMutation({ mutationFn: () => api.post<{ ok: boolean; text: string }>(`/phone/registration/numbers/${n.sid}/test`, { phone }) })
  return (
    <Dialog open={open} onOpenChange={o => { if (!send.isPending) { onOpenChange(o); send.reset() } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Text your phone to test?</DialogTitle><DialogDescription>One text from {phoneText(n.number)}. Twilio charges about 1 cent for it.</DialogDescription></DialogHeader>
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (phone.trim() && !send.isPending) send.mutate() }}>
          <label htmlFor={id} className="block text-sm font-medium">Your phone number</label>
          <Input id={id} type="tel" autoComplete="tel" value={phone} onChange={e => setTyped(e.target.value)} />
          {send.data && <Note tone={send.data.ok ? 'good' : 'warn'}>{send.data.text}</Note>}{send.error && <Note tone="bad">{send.error.message}</Note>}
          <DialogFooter><Button type="button" variant="ghost" disabled={send.isPending} onClick={() => onOpenChange(false)}>{send.data?.ok ? 'Done' : 'Cancel'}</Button>{!send.data?.ok && <Button disabled={!phone.trim() || send.isPending}>{send.isPending && <Spinner />}{send.isPending ? 'Waiting for it to arrive' : 'Send it, about 1 cent'}</Button>}</DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Under a text that carriers would stop, before it is written for nothing. */
export function CarrierNotice({ from, to }: { from: string; to: string }) {
  const me = useMe(), owner = !me || me.role === 'owner'
  const { data } = useQuery({ queryKey: ['registration', 'carriers', from, to], queryFn: () => api.get<{ why: string; link: string } | null>(`/phone/registration/carriers${qs({ from, to })}`), staleTime: 60_000, placeholderData: prev => prev })
  return data ? <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-1.5 text-xs text-pretty text-muted-foreground"><span className="min-w-52 flex-1">{data.why}</span>{owner && <Link to={data.link} className="shrink-0 font-medium text-foreground underline underline-offset-4">{data.link === REGISTRATION ? 'Open registration' : 'Open phone numbers'}</Link>}</p> : null
}

/** Where numbers are bought: what works right away, and what waits. */
export function BuyingOrder({ american }: { american: boolean }) {
  // The opening keeps Home underneath, so nothing in it can lead to another page.
  const { data: v } = useRegistration(), film = useFilm()
  if (!american || !v) return null
  if (v.campaign.stage === 'approved') return <p className="text-[13px] text-pretty text-muted-foreground">{v.form.hasTaxId === 'no' ? 'Calls and incoming texts work right away. Without a tax ID only one number can text US phones, and you have that one.' : 'It joins your registration by itself. Calls work right away, and texts to US phones within about a day.'}</p>
  const verified = v.profile.stage === 'approved', steps = [
    { done: verified, text: verified ? 'Twilio has verified your business' : v.profile.stage === 'waiting' ? 'Twilio is verifying your business, which takes one to three days. Then you can call US and Canadian phones' : 'Twilio verifies your business once, for free. Until then it lets you call no US or Canadian phones, and it may refuse to sell you a number', to: verified ? null : v.profile.stage === 'none' ? '' : '?step=verify', link: v.profile.stage === 'none' ? 'Do it now' : 'See how it stands' },
    { done: false, text: 'You buy a number. No approval is needed for that. People can call and text it right away', to: null, link: '' },
    { done: false, text: 'Your registration is approved. From then on it can text US phones', to: '', link: v.started ? 'Open registration' : 'Start registration' },
  ]
  return (
    <ol aria-label="How it goes" className="space-y-1.5 rounded-md bg-muted/50 px-3 py-2.5 text-[13px]">{steps.map((s, i) => (
      <li key={s.text} className="flex gap-2.5"><span aria-hidden className={cn('mt-px grid size-4 shrink-0 place-items-center rounded-full border text-[10px] text-muted-foreground tabular-nums', s.done && 'border-success/40 bg-success/10 text-success')}>{s.done ? <Check className="size-2.5" /> : i + 1}</span><span className="text-pretty">{s.text}.{s.to !== null && (film ? ' That is for after this setup.' : <> <Link to={`${REGISTRATION}${s.to}`} className="font-medium underline underline-offset-4">{s.link}</Link></>)}</span></li>
    ))}</ol>
  )
}
