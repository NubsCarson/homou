import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, FilePlus2, Users } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate } from 'react-router'
import { toast } from 'sonner'
import type { AccountSettings } from '@shared/types'
import type { SetupView } from '@shared/views'
import { Wordmark } from '@/components/app/logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Stored } from '@/features/needs/stored'
import { tellApp, useAppAbout } from '@/features/leads/app'
import { Currency, TimeZone } from '@/features/settings/business'
import { ConnectCards } from '@/features/setup/connect'
import { usePending, useSetup } from '@/features/setup/first-run'
import { PipelineChoice } from '@/features/setup/pipeline'
import { useSearchParams } from '@/hooks/use-search-params'
import { api, showError } from '@/lib/api'
import { SETUP, useAccount, useLiveUpdates, type Account } from '@/lib/queries'
import { cn } from '@/lib/utils'

const STEPS = [
  { key: 'you', title: 'Welcome to Homou', about: 'This takes two minutes. Skip what you like, you can change all of it later.' },
  { key: 'pipeline', title: 'What should it keep track of?', about: 'Pick the closest one. The stages are yours to rename, and you can add more pipelines later.' },
  { key: 'connect', title: 'Connect what you use', about: 'All of it is optional. The CRM tells you when something needs one of these.' },
  { key: 'start', title: 'How do you want to start?', about: 'You can change your mind at any time.' },
] as const
type Details = Pick<AccountSettings, 'ownerName' | 'businessName' | 'aboutBusiness' | 'timezone' | 'currency'>

export default function SetupPage() {
  useLiveUpdates()
  const { data: setup, error } = useSetup(), { data: account } = useAccount(), pending = usePending()
  if (error) return <div className="grid h-svh place-items-center p-6 text-center"><p className="text-muted-foreground">{error.message}</p></div>
  if (!setup || !account) return null
  if (!pending) return <Navigate to="/" replace />
  return <Setup setup={setup} account={account} />
}

function Setup({ setup, account }: { setup: SetupView; account: Account }) {
  const app = useAppAbout()
  const qc = useQueryClient(), [params, setParams] = useSearchParams()
  const at = Math.max(0, STEPS.findIndex(s => s.key === params.get('step'))), step = STEPS[at]
  const [details, setDetails] = useState<Details>({ ownerName: account.ownerName, businessName: account.businessName, aboutBusiness: account.aboutBusiness, timezone: account.timezone, currency: account.currency })
  const [sample, setSample] = useState(true), [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null), page = useRef<HTMLDivElement>(null), opened = useRef(at)
  // The news that something is connected is on its card here, and would lie on top of the button that goes on.
  useEffect(() => { document.title = 'Set up Homou'; toast.dismiss() }, [])
  // Screen readers hear the new step, and the keyboard carries on from its top. The first one puts you in the first box instead.
  useEffect(() => { if (opened.current !== at) { opened.current = at; page.current?.scrollTo({ top: 0 }); if (at) heading.current?.focus() } }, [at])
  const go = (n: number) => setParams(n ? { step: STEPS[n].key } : {})
  const saveDetails = async () => {
    const changes = Object.fromEntries(Object.entries(details).filter(([k, v]) => v.trim() !== account[k as keyof Details]))
    if (Object.keys(changes).length) { await api.patch('/account', changes); qc.setQueryData<Account>(['settings', 'account'], old => old && { ...old, ...changes }) }
  }
  const finish = async (withSample: boolean) => {
    await saveDetails()
    if (withSample) await api.post('/account/sample')
    const done = await api.post<SetupView>('/setup/finish')
    await qc.invalidateQueries()
    qc.setQueryData(SETUP.queryKey, done)
  }
  const run = async (work: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await work() } catch (err) { showError(err) } setBusy(false) }
  const next = () => run(async () => { if (step.key === 'start') return finish(sample); if (step.key === 'you') await saveDetails(); go(at + 1) })
  return (
    <div className="flex h-svh flex-col">
      <header className="top-row glass-pane flex h-(--top-h) shrink-0 items-center gap-2 pr-[calc(1rem+var(--room-right))] pl-[max(1rem,var(--room-left))] sm:pr-[calc(1.5rem+var(--room-right))] sm:pl-[max(1.5rem,var(--room-left))]">
        <Wordmark />
        <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={busy} onClick={() => run(() => finish(false))}>Skip setup</Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:in-[.glass]:pl-2"><div ref={page} className="glass-work min-h-0 flex-1 overflow-y-auto"><main className="mx-auto w-full max-w-2xl px-4 pt-6 pb-12 sm:px-6 sm:pt-[8vh]">
        <div role="progressbar" aria-label="Setup" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={at + 1} aria-valuetext={`Step ${at + 1} of ${STEPS.length}`} className="mb-8 flex gap-1.5">
          {STEPS.map((s, i) => <span key={s.key} className={cn('h-1 w-10 rounded-full transition-colors', i <= at ? 'bg-brand' : 'bg-muted')} />)}
        </div>
        <form key={step.key} onSubmit={e => { e.preventDefault(); void next() }} className="motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">{step.title}</h1>
          <p className="mt-1.5 mb-8 text-[15px] text-pretty text-muted-foreground">{step.about}</p>
          {step.key === 'you' && <You details={details} onChange={patch => setDetails(d => ({ ...d, ...patch }))} />}
          {step.key === 'pipeline' && <PipelineChoice setup={setup} />}
          {step.key === 'connect' && <><ConnectCards connected={setup.connected} /><Stored className="mt-6" /></>}
          {step.key === 'start' && <Start sample={sample} onChange={setSample} />}
          {/* Only in the app people download. Whoever ran the CRM from its folder before gets their data here (desktop/inside.ts). */}
          {step.key === 'you' && app && <p className="mt-6 text-[13px] text-muted-foreground">Used the CRM from a folder on this computer before? <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => void tellApp({ do: 'bring' })}>Take your data along</button></p>}
          {/* In view on every screen, however long the list above is. */}
          <div className="sticky bottom-0 mt-6 flex items-center gap-2 bg-background py-4">
            {at > 0 && <Button type="button" variant="ghost" onClick={() => go(at - 1)}><ArrowLeft />Back</Button>}
            <Button type="submit" className="ml-auto min-w-28" disabled={busy}>{busy && <Spinner />}{step.key === 'start' ? 'Open my CRM' : 'Continue'}</Button>
          </div>
        </form>
      </main></div></div>
    </div>
  )
}

function You({ details: d, onChange }: { details: Details; onChange: (patch: Partial<Details>) => void }) {
  return (
    <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
      <Labelled id="setup-name" label="Your name"><Input id="setup-name" autoFocus autoComplete="name" maxLength={200} value={d.ownerName} onChange={e => onChange({ ownerName: e.target.value })} /></Labelled>
      <Labelled id="setup-business" label="Business name"><Input id="setup-business" autoComplete="organization" maxLength={200} value={d.businessName} onChange={e => onChange({ businessName: e.target.value })} /></Labelled>
      <Labelled id="setup-about" label="What do you do?" hint="AI reads this before it writes anything for you." wide><Textarea id="setup-about" rows={3} placeholder="We do the books for small restaurants. Most of them pay a fixed price per month." value={d.aboutBusiness} onChange={e => onChange({ aboutBusiness: e.target.value })} /></Labelled>
      <Labelled id="setup-zone" label="Time zone"><TimeZone id="setup-zone" value={d.timezone} onChange={timezone => onChange({ timezone })} /></Labelled>
      <Labelled id="setup-currency" label="Currency"><Currency id="setup-currency" value={d.currency} onChange={currency => onChange({ currency })} /></Labelled>
    </div>
  )
}
function Labelled({ id, label, hint, wide, children }: { id: string; label: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <div className={cn('min-w-0', wide && 'sm:col-span-2')}><label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">{label}</label>{children}{hint && <p className="mt-1.5 text-[13px] text-muted-foreground">{hint}</p>}</div>
}

const WAYS = [
  { value: 'sample', icon: Users, name: 'Look around with sample data', about: 'Made-up people, conversations, opportunities and automations. They never get a real message, and one click takes them out again.' },
  { value: 'empty', icon: FilePlus2, name: 'Start empty', about: 'Add your own contacts right away, one by one or from a file.' },
]
function Start({ sample, onChange }: { sample: boolean; onChange: (sample: boolean) => void }) {
  return (
    <RadioGroup value={sample ? 'sample' : 'empty'} onValueChange={v => onChange(v === 'sample')} aria-label="How to start" className="grid gap-3">
      {WAYS.map(({ value, icon: Icon, name, about }) => (
        <label key={value} className="flex cursor-pointer items-start gap-4 rounded-lg border p-4 transition-colors hover:bg-muted/40 has-data-[state=checked]:border-brand has-data-[state=checked]:bg-brand-soft/50">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><Icon className="size-4.5" /></span>
          <span className="min-w-0 flex-1"><span className="block font-medium">{name}</span><span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">{about}</span></span>
          <RadioGroupItem value={value} className="mt-0.5" />
        </label>
      ))}
    </RadioGroup>
  )
}
