import { ArrowLeft, ArrowRight, Check, Clock, Lock, Phone, X } from 'lucide-react'
import { Fragment, useRef } from 'react'
import { Link } from 'react-router'
import { outcome, STEPS, type RegistrationView, type StepKey } from '@shared/registration'
import { EmptyState, Page } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useWide } from '@/hooks/use-wide'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { WidgetPreview } from '../widget-preview'
import { Address, Business, Person, Start, Verify } from './business'
import { Note } from './parts'
import { Review } from './review'
import { Texts, Volume, Wording } from './texts'
import { useRegistration, useWizardState, WizardProvider } from './use-registration'

const SCREENS: Record<StepKey, () => React.ReactNode> = { start: Start, business: Business, address: Address, person: Person, verify: Verify, volume: Volume, texts: Texts, wording: Wording, review: Review }
const MARKS = {
  approved: { look: 'border-success/40 bg-success/10 text-success', icon: <Check className="size-3" aria-label="Finished" /> },
  waiting: { look: 'border-warning/40 bg-warning/10 text-warning', icon: <Clock className="size-3" aria-label="Not approved yet" /> },
  failed: { look: 'border-destructive/40 bg-destructive/10 text-destructive', icon: <X className="size-3" aria-label="Turned down" /> },
}
const PARTS = [[1, 'Your business'], [2, 'Your texts']] as const

export default function RegistrationPage() {
  const { data: view, error, refetch } = useRegistration()
  return (
    <Page title="Business texting" back={{ to: '/settings/phone', label: 'Phone numbers' }} flush columns={!!view}>
      {!view ? error ? <EmptyState icon={Phone} title="This could not be opened" description={error.message}><Button onClick={() => void refetch()}>Try again</Button></EmptyState>
        : <div className="max-w-3xl space-y-5 p-4 md:p-8"><Skeleton className="h-6 w-72" /><Skeleton className="h-4 w-full" />{[0, 1, 2].map(i => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
        : <Wizard view={view} />}
    </Page>
  )
}
function Wizard({ view }: { view: RegistrationView }) {
  const w = useWizardState(view), { step, go, form, open } = w, at = STEPS.findIndex(s => s.key === step), Screen = SCREENS[step], pane = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null)
  const label = (s: (typeof STEPS)[number]) => (form.setup === 'manual' && 'manual' in s ? s.manual : s.label), done = (key: StepKey) => (key === step ? !Object.keys(open).length && view.done.includes(key) : view.done.includes(key)), left = Object.keys(open).length
  const mark = (key: StepKey) => { const now = key === 'review' ? outcome(view) : done(key) ? 'approved' : null; return now && MARKS[now] }
  const move = (by: number) => { go(STEPS[at + by].key); pane.current?.scrollTo({ top: 0 }) }
  // What was chosen for them counts as theirs once they go on.
  const next = () => { if (left) return w.point(); if (step === 'volume') w.set({ volume: form.volume }); if (step === 'business') w.set(form.hasTaxId === 'no' ? { soleName: form.soleName } : { legalName: form.legalName }); if (step === 'address') w.set({ addressCountry: form.addressCountry, state: form.state, street: form.street, suite: form.suite, city: form.city, postal: form.postal }); move(1) }
  const preview = useWide(frame, 1180) && step === 'texts' && form.setup === 'chat' && view.chat.online, fixed = !!view.twilioBusiness && form.hasTaxId !== 'no' && ['start', 'business', 'address', 'person'].includes(step)
  // What went out is what counts, so changing it here would only look like it did something.
  const part = STEPS[at].part, sent = step !== 'verify' && step !== 'review' && (part === 1 ? view.sent.business && view.business.stage !== 'failed' : (view.sent.campaign || !!view.agreed) && view.campaign.stage !== 'failed')
  return (
    <WizardProvider value={w}>
      <div ref={frame} className="flex h-full min-h-0">
        <nav aria-label="Steps" className="glass-pane hidden w-60 shrink-0 overflow-y-auto border-r p-3 pt-5 lg:block">
          {PARTS.map(([part, name]) => (
            <Fragment key={part}>
              <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{name}</p>
              <ol className="mb-5">{STEPS.map((s, i) => s.part === part && (
                <li key={s.key}><button type="button" aria-current={s.key === step ? 'step' : undefined} onClick={() => go(s.key)} className={cn('flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50', s.key === step && 'bg-accent font-medium')}>
                  <span className={cn('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] text-muted-foreground tabular-nums', mark(s.key)?.look)}>{mark(s.key)?.icon ?? i + 1}</span><span className="truncate">{label(s)}</span>
                </button></li>
              ))}</ol>
            </Fragment>
          ))}
        </nav>
        <form className="glass-work flex min-w-0 flex-1 flex-col overflow-clip" noValidate onSubmit={e => { e.preventDefault(); if (step !== 'review') next() }}>
          <div ref={pane} className="min-h-0 flex-1 overflow-y-auto">
            <div key={step} className="flex max-w-3xl flex-col gap-6 p-4 pb-12 md:p-8 md:pb-16">
              <Select value={step} onValueChange={v => go(v as StepKey)}>
                <SelectTrigger aria-label="Step" className="w-full lg:hidden"><SelectValue>{`Step ${at + 1} of ${STEPS.length}: ${label(STEPS[at])}`}</SelectValue></SelectTrigger>
                <SelectContent>{PARTS.map(([part, name]) => <SelectGroup key={part}><SelectLabel>{name}</SelectLabel>{STEPS.filter(s => s.part === part).map(s => <SelectItem key={s.key} value={s.key}>{label(s)}</SelectItem>)}</SelectGroup>)}</SelectContent>
              </Select>
              {sent && !fixed && <Note><p className="flex gap-2.5"><Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{part === 1 ? 'Your business was sent like this, so it can\'t be changed any more.' : view.campaign.stage === 'approved' ? 'This is approved. Your texts have to stay what you registered, so it can\'t be changed any more.' : view.sent.campaign ? 'This was sent, so it can\'t be changed while it is being reviewed.' : 'You said yes to this. It goes out by itself when your business is approved, so it can\'t be changed now.'}</p></Note>}
              <fieldset disabled={sent} className="contents"><Screen /></fieldset>
            </div>
          </div>
          {/* Continue stands where the form ends, not at the far edge. */}
          <footer className="flex shrink-0 items-center gap-3 border-t px-4 py-3 md:px-6 md:pr-[max(1.5rem,calc(100%-46rem))]">
            {at > 0 ? <Button type="button" variant="ghost" onClick={() => move(-1)}><ArrowLeft />Previous</Button> : <Button asChild variant="ghost"><Link to="/settings/phone"><ArrowLeft />Not now</Link></Button>}
            <span className="ml-auto text-right text-[13px] text-muted-foreground">{step !== 'review' && !fixed && !sent && left > 0 && `${plural(left, 'field')} left`}</span>
            {step !== 'review' && <Button type="submit" variant={step === 'verify' && view.profile.stage !== 'approved' ? 'outline' : 'default'} aria-disabled={left > 0 && !fixed && !sent} className="aria-disabled:opacity-50" onClick={fixed || sent ? e => { e.preventDefault(); move(1) } : undefined}>Continue<ArrowRight /></Button>}
          </footer>
        </form>
        {preview && <aside aria-label="Preview of the chat" className="flex w-[26rem] shrink-0 flex-col border-l p-5"><p className="mb-3 text-[13px] text-muted-foreground">What people see on your website</p><WidgetPreview version={JSON.stringify([view.chat.topics, view.chat.offers, view.form.legalName, view.form.soleName])} className="min-h-0 flex-1" /></aside>}
      </div>
    </WizardProvider>
  )
}
