import { useMutation, useQuery } from '@tanstack/react-query'
import { Search, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { lookUp } from '@shared/needs'
import type { NumberKind, PhoneCountry, PhoneOffer, PhoneOwned, PhoneStatus, Price } from '@shared/views'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { trip } from '@/features/needs/ask'
import { useSleepNote } from '@/features/needs/sleep'
import { api, qs, type ApiError } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Notice, Out, useChange } from './phone'
import { BuyingOrder } from './registration/card'

export const priceText = ({ amount, currency }: Price) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)
const abilities = (n: { sms: boolean; voice: boolean }) => (n.sms ? 'Texts and calls' : 'Calls only')

/** Numbers already on the account come first, because they cost nothing more. Below that, new ones to buy. */
export function GetNumber({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onOpenChange={o => { if (!busy) onOpenChange(o) }}>
      <DialogContent className="flex max-h-[90svh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="border-b p-4 pr-12"><DialogTitle>Get a number</DialogTitle><DialogDescription>Search for a new one, or use one you already have at Twilio.</DialogDescription></DialogHeader>
        <Body onBusy={setBusy} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
function Body({ onBusy, onDone }: { onBusy: (busy: boolean) => void; onDone: () => void }) {
  const confirm = useConfirm(), sleep = useSleepNote()
  const [problem, setProblem] = useState<ApiError | null>(null), [taken, setTaken] = useState<string[]>([])
  const { data: owned } = useQuery({ queryKey: ['connections', 'phone', 'owned'], queryFn: () => api.get<PhoneOwned[]>('/phone/owned'), staleTime: 0 })
  const failed = (err: Error) => setProblem(err as ApiError)
  const use = useChange((v: { sid: string; phoneNumber: string; takeOver: boolean }) => api.post<PhoneStatus>('/phone/use', { sid: v.sid, takeOver: v.takeOver }), failed)
  const buy = useChange((v: PhoneOffer) => api.post<PhoneStatus>('/phone/buy', { phoneNumber: v.phoneNumber, monthly: v.monthly }), (err, v) => { failed(err); if ((err as ApiError).code === 'taken') setTaken(t => [...t, v.phoneNumber]) })
  const working = use.isPending ? use.variables.phoneNumber : buy.isPending ? buy.variables.phoneNumber : null
  useEffect(() => onBusy(!!working), [working, onBusy])
  // Two clicks in a row reach this before the screen has changed.
  const started = useRef(false)
  const once = (number: string, go: (then: { onSuccess: () => void; onSettled: () => void }) => void) => {
    if (started.current) return
    started.current = true
    setProblem(null)
    go({ onSuccess: () => { const description = lookUp(trip.get()?.name)?.key === 'phone' ? undefined /* said with the news that takes you back */ : sleep('phone'); toast.success(`${phoneText(number)} is in your CRM now`, { id: 'connected', ...(description && { description, duration: 15_000 }) }); onDone() }, onSettled: () => { started.current = false } })
  }
  const take = async (n: PhoneOwned) => {
    if (n.usedBy && !await confirm({ title: `Take ${phoneText(n.phoneNumber)} from ${n.usedBy}?`, description: `Its calls will ring here instead of in ${n.usedBy}. The old settings are saved and put back when you stop using it here.`, action: 'Use it here' })) return
    once(n.phoneNumber, then => use.mutate({ ...n, takeOver: !!n.usedBy }, then))
  }
  const usable = owned?.filter(n => n.voice) ?? []
  return (
    <>
      {working && <div role="status" className="flex items-center gap-3 p-6"><Spinner className="text-muted-foreground" /><p>Setting up {phoneText(working)}. This takes up to a minute.</p></div>}
      {/* Stays there, so a search is not lost when something goes wrong. */}
      <div className={cn('min-h-0 flex-1 space-y-6 overflow-y-auto p-4', working && 'hidden')}>
        {problem && <Notice>{problem.message}{problem.data?.link && <p className="mt-1"><Out href={problem.data.link}>Open Twilio</Out></p>}</Notice>}
        {usable.length > 0 && (
          <section aria-labelledby="owned">
            <h3 id="owned" className="mb-2 text-[13px] font-medium">Already on your Twilio account</h3>
            <ul className="divide-y rounded-md border">{usable.map(n => (
              <li key={n.sid} className="flex items-center gap-3 py-2 pr-2 pl-3">
                <span className="min-w-0 flex-1"><span className="block font-medium tabular-nums">{phoneText(n.phoneNumber)}</span><span className="block text-[13px] text-muted-foreground">{n.usedBy ? <><TriangleAlert className="mr-1 mb-0.5 inline size-3.5 text-warning" />Used by {n.usedBy}</> : abilities(n)}</span></span>
                <Button variant="outline" size="sm" aria-label={`Use ${phoneText(n.phoneNumber)} here`} onClick={() => void take(n)}>Use here</Button>
              </li>
            ))}</ul>
          </section>
        )}
        <Shop title={usable.length > 0} taken={taken} onBuy={offer => once(offer.phoneNumber, then => buy.mutate(offer, then))} />
      </div>
    </>
  )
}

const KIND: Record<NumberKind, string> = { local: 'Local', mobile: 'Mobile', national: 'Whole country', toll_free: 'Toll-free' }
type By = 'areaCode' | 'place' | 'contains'
const BY: Record<By, { label: string; hint: string }> = { areaCode: { label: 'Area code', hint: 'Like 415' }, place: { label: 'City or state', hint: 'Like Austin, or TX' }, contains: { label: 'Digits or word', hint: 'Like 2255, or CALL' } }
const US: PhoneCountry = { code: 'US', name: 'United States', kinds: ['local', 'toll_free'] }
/** `taken`: found in this search, and gone when they were about to be bought. */
function Shop({ title, taken, onBuy }: { title: boolean; taken: string[]; onBuy: (offer: PhoneOffer) => void }) {
  const id = useId(), results = useRef<HTMLDivElement>(null)
  const { data: countries = [US] } = useQuery({ queryKey: ['connections', 'phone', 'countries'], queryFn: () => api.get<PhoneCountry[]>('/phone/countries') })
  const [code, setCode] = useState('US'), [kind, setKind] = useState<NumberKind>('local'), [wantedBy, setBy] = useState<By>('areaCode'), [text, setText] = useState(''), [pick, setPick] = useState('')
  const country = countries.find(c => c.code === code) ?? US, american = code === 'US' || code === 'CA'
  const ways: By[] = kind === 'toll_free' ? ['contains'] : american ? ['areaCode', 'place', 'contains'] : ['place', 'contains'], by = ways.includes(wantedBy) ? wantedBy : ways[0]
  const search = useMutation({ mutationFn: () => api.get<PhoneOffer[]>(`/phone/available${qs({ country: code, kind, [by]: text.trim() })}`), onError: () => {}, onSuccess: found => { setPick(found[0]?.phoneNumber ?? ''); requestAnimationFrame(() => results.current?.scrollIntoView({ block: 'nearest' })) } })
  const choose = (next: { code?: string; kind?: NumberKind; by?: By }) => {
    if (next.code) { setCode(next.code); setKind(countries.find(c => c.code === next.code)?.kinds[0] ?? 'local') }
    if (next.kind) setKind(next.kind)
    if (next.by) setBy(next.by)
    setText(''); search.reset()
  }
  const offers = search.data?.filter(n => !taken.includes(n.phoneNumber)), chosen = offers?.find(n => n.phoneNumber === pick), first = ['US', 'CA']
  const ordered = [...countries.filter(c => first.includes(c.code)).sort((a, b) => first.indexOf(a.code) - first.indexOf(b.code)), ...countries.filter(c => !first.includes(c.code))]
  // Outside North America any number will do. There, an empty search would only show numbers from anywhere.
  const enough = by === 'areaCode' ? text.length === 3 : by === 'contains' && american && kind !== 'toll_free' ? text.trim().length > 1 : text.trim().length !== 1 && (!!text.trim() || !american || kind === 'toll_free')
  return (
    <section aria-label="Buy a new number" className="space-y-3">
      {title && <h3 className="text-[13px] font-medium">Buy a new one</h3>}
      <div className="flex gap-2">
        <Select value={code} onValueChange={v => choose({ code: v })}>
          <SelectTrigger aria-label="Country" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent position="popper" className="max-h-80">{ordered.map(c => <SelectItem key={c.code} value={c.code}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
        {country.kinds.length > 1 && <Select value={kind} onValueChange={v => choose({ kind: v as NumberKind })}><SelectTrigger aria-label="Kind of number" className="w-36"><SelectValue /></SelectTrigger><SelectContent position="popper">{country.kinds.map(k => <SelectItem key={k} value={k}>{KIND[k]}</SelectItem>)}</SelectContent></Select>}
      </div>
      {ways.length > 1 && <ToggleGroup type="single" variant="outline" size="sm" aria-label="Search by" className="w-full" value={by} onValueChange={v => v && choose({ by: v as By })}>{ways.map(w => <ToggleGroupItem key={w} value={w} className="flex-1 px-1 font-normal data-[state=on]:font-medium">{BY[w].label}</ToggleGroupItem>)}</ToggleGroup>}
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (enough) search.mutate() }}>
        <Input id={id} aria-label={BY[by].label} placeholder={BY[by].hint} inputMode={by === 'areaCode' ? 'numeric' : undefined} maxLength={by === 'areaCode' ? 3 : by === 'contains' ? 16 : 80} autoComplete="off" className="min-w-0 flex-1" value={text} onChange={e => setText(by === 'areaCode' ? e.target.value.replace(/\D/g, '') : e.target.value)} />
        <Button type="submit" variant="outline" disabled={search.isPending || !enough}>{search.isPending ? <Spinner /> : <Search />}Search</Button>
      </form>
      {search.error && <Notice>{search.error.message}</Notice>}
      {offers?.length === 0 && <p className="text-pretty text-muted-foreground">{american ? `Nothing free there right now. Try ${by === 'areaCode' ? 'an area code nearby' : by === 'place' ? 'a bigger city nearby' : 'fewer digits'}.` : <>Nothing you can buy right away. In some countries phone companies ask for papers first. Get one on <Out href="https://1console.twilio.com">Twilio's own site</Out>, then it shows up here.</>}</p>}
      {!!offers?.length && (
        <div ref={results} className="space-y-3">
          <RadioGroup aria-label="Numbers you can buy" value={pick} onValueChange={setPick} className={cn('max-h-64 gap-0 divide-y overflow-y-auto rounded-md border transition-opacity', search.isPending && 'opacity-50')}>
            {offers.map(n => <label key={n.phoneNumber} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/50"><RadioGroupItem value={n.phoneNumber} /><span className="min-w-0 flex-1"><span className="block font-medium tabular-nums">{phoneText(n.phoneNumber)}</span><span className="block truncate text-[13px] text-muted-foreground">{n.label}{!n.sms && ', calls only'}</span></span><span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{priceText(n.monthly)} a month</span></label>)}
          </RadioGroup>
          {chosen && <BuyingOrder american={american && kind !== 'toll_free'} />}
          {chosen && <Button className="h-auto min-h-9 w-full whitespace-normal" onClick={() => onBuy(chosen)}>Buy {phoneText(chosen.phoneNumber)} for {priceText(chosen.monthly)} a month, charged by Twilio</Button>}
        </div>
      )}
    </section>
  )
}
