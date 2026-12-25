import { useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert, CircleCheck, Clock, RefreshCw, TriangleAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { dollars, FEES, movesOver, pathOf, priceOf, STEPS, TWILIO_PAGES, useCaseLabel, type CopyList, type RegistrationCheck, type RegistrationTexts, type RegistrationView, type StageView } from '@shared/registration'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { showError } from '@/lib/api'
import { ago, dateTime, phoneText, plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CopyText } from '../widget-install'
import { CopyRows, Facts, Heading, More, Note, OpenTwilio, Reasons } from './parts'
import { useAct, useWizard } from './use-registration'

const cost = (cents: number) => `$${(cents / 100).toFixed(2)}`

// ---- The check ----

const LOOKS = { ok: <CircleCheck className="text-success" />, fix: <CircleAlert className="text-destructive" />, warn: <TriangleAlert className="text-warning" />, waiting: <Clock className="text-muted-foreground" /> }, SAYS = { ok: 'Passed', fix: 'Failed', warn: 'Look yourself', waiting: 'Waiting' }
function CheckRow({ check: c, onGo }: { check: RegistrationCheck; onGo: () => void }) {
  return (
    <li className="flex gap-3 px-1 py-2.5 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
      {LOOKS[c.state]}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-3"><p className={cn('min-w-0 flex-1 text-pretty', c.state !== 'ok' && 'font-medium')}>{c.title}</p><span className={cn('shrink-0 text-[13px]', c.state === 'fix' ? 'text-destructive' : 'text-muted-foreground')}>{SAYS[c.state]}</span></div>
        {c.text && <p className="text-[13px] text-pretty text-muted-foreground wrap-anywhere">{c.text}</p>}
        {c.copy && c.state !== 'ok' && <div className="flex items-start gap-2 rounded-md bg-muted/60 py-1.5 pr-1.5 pl-2.5"><p className="min-w-0 flex-1 py-0.5 text-[13px] wrap-anywhere">{c.copy}</p><CopyText text={c.copy} variant="ghost" size="xs" /></div>}
        {(c.state === 'fix' || c.state === 'warn') && c.place && <Button type="button" size="xs" variant="outline" onClick={onGo}>{c.state === 'fix' ? 'Fix this' : 'Take me there'}</Button>}
      </div>
    </li>
  )
}
/** One row for each thing reviewers look at. What is wrong comes first. */
function CheckDialog({ open, onOpenChange, busy, onAgain }: { open: boolean; onOpenChange: (open: boolean) => void; busy: boolean; onAgain: () => void }) {
  const { view, go } = useWizard(), list = view.checks?.list ?? [], bad = list.filter(c => c.state === 'fix').length, unsure = list.filter(c => c.state === 'warn').length, order = { fix: 0, warn: 1, waiting: 2, ok: 3 }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88svh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b p-5 pr-12"><DialogTitle>{busy ? 'Checking your application' : bad ? `${plural(bad, 'thing')} to fix` : unsure ? 'Nothing to fix' : 'Everything passed'}</DialogTitle><DialogDescription>{busy ? 'The CRM reads your texts, your website, your form and your policies the way a reviewer does. This takes up to a minute.' : bad ? 'Nothing is sent before these are right. That saves you being turned down.' : unsure ? `Nothing stops it. ${unsure === 1 ? 'One point is' : `${unsure} points are`} worth a look first, because reviewers are stricter than the CRM.` : 'Reviewers should find what they look for.'}</DialogDescription></DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2" aria-busy={busy}>
          {busy ? <div className="space-y-4 py-3">{Array.from({ length: 9 }, (_, i) => <div key={i} className="flex gap-3"><Skeleton className="size-4 rounded-full" /><Skeleton className="h-4" style={{ width: `${45 + ((i * 17) % 40)}%` }} /></div>)}</div>
            : <ul className="divide-y">{[...list].sort((a, b) => order[a.state] - order[b.state]).map(c => <CheckRow key={c.key} check={c} onGo={() => { onOpenChange(false); if (c.place) go(c.place) }} />)}</ul>}
        </div>
        <DialogFooter className="border-t p-4"><Button variant="ghost" onClick={() => onOpenChange(false)}>{bad ? 'Close' : 'Cancel'}</Button>{bad || busy ? <Button disabled={busy} onClick={onAgain}>{busy ? <Spinner /> : <RefreshCw />}Check again</Button> : <Button onClick={() => onOpenChange(false)}>Go on</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
export function useCheck() {
  const { flush } = useWizard(), act = useAct('/check'), [open, setOpen] = useState(false)
  const run = async (): Promise<RegistrationView | null> => { setOpen(true); await flush(); try { return await act.mutateAsync() } catch { setOpen(false); return null } }
  return { run, busy: act.isPending, open, setOpen, dialog: <CheckDialog open={open} onOpenChange={setOpen} busy={act.isPending} onAgain={() => void run()} /> }
}

// ---- After it was sent ----

const DOT = { none: 'border-muted-foreground/40', waiting: 'border-warning bg-warning', reply: 'border-warning bg-warning', approved: 'border-success bg-success', failed: 'border-destructive bg-destructive', suspended: 'border-destructive bg-destructive' }
function Stop({ name, stage: s, last, children }: { name: string; stage: StageView; last?: boolean; children?: ReactNode }) {
  return (
    <li className="relative flex gap-3.5 pb-6 last:pb-0">
      {!last && <span aria-hidden className="absolute top-5 bottom-0 left-[7px] w-px bg-border" />}
      <span aria-hidden className={cn('mt-1 size-[15px] shrink-0 rounded-full border-2', DOT[s.stage])} />
      <div className="min-w-0 flex-1 space-y-3"><div><p className="text-[13px] text-muted-foreground">{name}</p><p className="font-medium">{s.says}</p>{s.next && <p className="text-pretty text-muted-foreground">{s.next}</p>}{s.since && s.stage !== 'none' && <p className="text-[13px] text-muted-foreground" title={dateTime(s.since)}>Since {ago(s.since)}</p>}</div>{children}</div>
    </li>
  )
}
/** What was ticked off stays while the owner walks from one reason to the next. */
const ticked = new Map<string, ReadonlySet<number>>()
/** Every reason has to be ticked off before it can go again. */
function Fixing({ reasons, note, children }: { reasons: StageView['reasons']; note?: ReactNode; children: (ready: boolean) => ReactNode }) {
  const { go } = useWizard(), key = reasons.map(r => r.code).join(), [, redraw] = useState(0), on = ticked.get(key) ?? new Set<number>()
  const todo = reasons.map((r, i) => ({ r, i })).filter(({ r }) => r.again !== 'wait' && r.again !== 'no' && r.code !== 30752)
  return (
    <div className="space-y-3">
      {reasons.length > 0 ? <Reasons reasons={reasons} onGo={go} done={on} onDone={(i, yes) => { ticked.set(key, new Set(yes ? [...on, i] : [...on].filter(x => x !== i))); redraw(n => n + 1) }} /> : <Note>Twilio gave no reason. Open it on Twilio's site, or ask their support.</Note>}
      {note}
      <div className="flex flex-wrap items-center gap-2">{children(todo.every(({ i }) => on.has(i)))}</div>
    </div>
  )
}
function Paused({ reasons }: { reasons: StageView['reasons'] }) {
  const { go } = useWizard()
  return <>{reasons.length > 0 && <Reasons reasons={reasons} onGo={go} />}<OpenTwilio href={TWILIO_PAGES.support} variant="outline">Write to Twilio Support</OpenTwilio></>
}
function BusinessActions() {
  const { view, form } = useWizard(), b = view.business, confirm = useConfirm(), again = useAct('/business/again'), text = useAct('/business/text'), email = useAct<number>('/business/email', price => ({ price })), over = useAct('/start-over')
  if (b.stage === 'reply') return <Button type="button" variant="outline" size="sm" disabled={text.isPending} onClick={() => text.mutate(undefined, { onSuccess: () => { toast.success('The text is on its way') } })}>{text.isPending && <Spinner />}Send the text again</Button>
  if (b.stage === 'suspended') return <Paused reasons={b.reasons} />
  if (b.stage !== 'failed') return null
  const wrongWay = b.reasons.some(r => r.code === 30903 || r.code === 30915), late = b.reasons.some(r => r.code === 30752), mail = b.reasons.some(r => r.code !== null && r.code >= 21736 && r.code <= 21741)
  // Sent again too early, it would be compared with the old details.
  const sole = pathOf(form) === 'sole', checking = !sole && view.profile.stage === 'waiting', bad = !sole && view.profile.stage === 'failed'
  return (
    <Fixing reasons={b.reasons} note={checking ? <Note><p className="font-medium">Twilio is checking your correction</p><p>That takes one to three days. The CRM tells you when it is done, and then you can send your business again here.</p></Note> : <p className="text-[13px] text-pretty text-muted-foreground">{late ? 'Was the mobile number wrong? Correct it in the step "Business details", then send your business again.' : sole ? 'Correct your details in the steps before. The CRM sends them along.' : mail ? 'Correct the contact under "Business details". The CRM sends the new address along.' : bad ? 'Twilio turned the correction down. Open your profile there and see what is missing.' : 'Correct your business profile on Twilio\'s site and send it for review there. Nothing on that site has to be deleted. Then come back and tick it off.'}</p>}>
      {ready => <>
        {late && <Button type="button" disabled={text.isPending} onClick={() => text.mutate(undefined, { onSuccess: () => { toast.success('The text is on its way. Reply YES within 24 hours') } })}>{text.isPending && <Spinner />}Send the text again</Button>}
        {b.triesLeft > 0 && !wrongWay && <Button type="button" variant={late ? 'outline' : 'default'} disabled={!ready || checking || bad || again.isPending} onClick={() => again.mutate(undefined, { onSuccess: () => { toast.success('Your business is on its way again') } })}>{again.isPending && <Spinner />}Send my business again</Button>}
        {b.triesLeft > 0 && !wrongWay && <span className="text-[13px] text-muted-foreground">Free, {b.triesLeft} of 3 tries left</span>}
        {(b.triesLeft === 0 || b.reasons.some(r => r.code === 30799)) && <OpenTwilio href={TWILIO_PAGES.support} variant="outline">Write to Twilio Support</OpenTwilio>}
        {mail && <Button type="button" variant="outline" disabled={email.isPending} onClick={async () => { if (await confirm({ title: `Send the email again for ${cost(FEES.emailCheck)}?`, description: 'Twilio charges this to the card on your account.', action: `Send it, ${cost(FEES.emailCheck)}` })) email.mutate(FEES.emailCheck, { onSuccess: () => { toast.success(`The email to ${form.listedEmail || 'your contact'} is on its way`) } }) }}>Send the email again, {cost(FEES.emailCheck)}</Button>}
        {wrongWay && <Button type="button" onClick={async () => { if (await confirm({ title: 'Start over with your tax ID?', description: `What you filled in stays. Registering again costs ${cost(FEES.business.low)} for the business.`, action: 'Start over' })) over.mutate() }}>Start over with a tax ID</Button>}
      </>}
    </Fixing>
  )
}
function CampaignActions({ check }: { check: ReturnType<typeof useCheck> }) {
  const { view, form } = useWizard(), c = view.campaign, confirm = useConfirm(), again = useAct('/campaign/again', undefined, err => { if (err.code !== 'edit_there') showError(err) }), fresh = useAct<number>('/campaign/new', price => ({ price })), over = useAct('/start-over'), { go } = useWizard()
  if (c.stage === 'suspended') return <Paused reasons={c.reasons} />
  if (c.stage !== 'failed') return null
  const final = c.reasons.some(r => r.again === 'no'), business = c.reasons.some(r => r.again === 'over'), needsNew = c.reasons.some(r => r.again === 'new') || c.kind !== view.price.kind, there = c.canEdit === false || view.way.kind !== 'automatic', busy = again.isPending || fresh.isPending || check.busy
  // Paying for the same kind again only buys the same answer.
  const sameKind = c.reasons.some(r => r.code === 30900) && c.kind === view.price.kind
  const passed = async () => { const v = await check.run(); if (!v?.checks?.passed) return false; check.setOpen(false); return true }
  const send = async () => { if (await passed()) again.mutate(undefined, { onSuccess: () => { toast.success('Your campaign is with the reviewers again') } }) }
  const replace = async () => {
    if (!await passed() || !await confirm({ title: `Make a new campaign for ${dollars(FEES.review)}?`, description: `The one that was turned down is deleted at Twilio, and a new one goes to review. Twilio charges ${dollars(FEES.review)} for that, also when it is turned down again, and ${cost(view.price.monthly)} a month from approval.`, action: `Make a new one, ${dollars(FEES.review)}` })) return
    fresh.mutate(FEES.review, { onSuccess: () => { toast.success('Your new campaign is with the reviewers') } })
  }
  return (
    <Fixing reasons={c.reasons} note={sameKind ? <p className="text-[13px] text-pretty text-muted-foreground">You registered "{useCaseLabel(c.kind!)}". Choose another kind first, or you pay for the same answer.</p> : form.setup === 'chat' && !final && !business && !needsNew ? <p className="text-[13px] text-pretty text-muted-foreground">The wording is written to fit your chat form, so look at your website first.</p> : undefined}>
      {ready => <>
        {business && !final && <Button type="button" disabled={!ready || over.isPending} onClick={async () => { if (await confirm({ title: 'Start over with your business?', description: `Your business and its campaign are registered once more. What you filled in stays, and nothing is charged before you send it. Then it is ${cost(priceOf(form).once)} again.`, action: 'Start over' })) over.mutate(undefined, { onSuccess: () => go('start') }) }}>{over.isPending && <Spinner />}Start over</Button>}
        {!final && !business && !needsNew && !there && <><Button type="button" disabled={!ready || busy} onClick={() => void send()}>{busy && <Spinner />}Check and send again</Button><span className="text-[13px] text-muted-foreground">Free</span></>}
        {!final && !business && !needsNew && there && <div className="w-full space-y-3"><Note><p className="font-medium">Paste the corrected texts on Twilio's site</p><p>Twilio does not let the CRM change a campaign on your account. There it is free, as often as you need. On the tab "A2P Campaigns", open the one that failed, choose "Edit Campaign", paste, and click "Update". The CRM sees it by itself.</p></Note><OpenTwilio href={view.copy.campaign.url} /><CopyRows list={{ ...view.copy.campaign, rows: view.copy.campaign.rows.filter(r => !r.once) }} /></div>}
        {(needsNew || c.canEdit === false) && !final && !business && view.way.kind === 'automatic' && <Button type="button" variant={needsNew ? 'default' : 'outline'} disabled={busy || sameKind || (needsNew && !ready)} onClick={() => void replace()}>{busy && <Spinner />}Make a new campaign, {dollars(FEES.review)}</Button>}
        {needsNew && !final && !business && view.way.kind !== 'automatic' && <OpenTwilio href={view.copy.campaign.url}>Make a new campaign at Twilio, {dollars(FEES.review)}</OpenTwilio>}
        {final && <OpenTwilio href={TWILIO_PAGES.support} variant="outline">Ask Twilio Support for an appeal</OpenTwilio>}
      </>}
    </Fixing>
  )
}
/** Twilio never answered. Nothing is paid twice without the owner saying so. */
function Lost() {
  const { view, form } = useWizard(), confirm = useConfirm(), what = view.lost!, price = what === 'campaign' ? FEES.review : FEES.business[pathOf(form) === 'sole' ? 'sole' : form.volume]
  const again = useAct<number | null>('/ask-again', p => ({ price: p }))
  return (
    <Note tone="warn">
      <p className="font-medium">Twilio did not answer when your {what} was sent</p>
      <p>It is not on your Twilio account, so most likely nothing was charged. Look once more. If it is still not there, you can send it again.</p>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={again.isPending} onClick={() => again.mutate(null, { onSuccess: v => { toast(v.lost ? 'It is still not there' : 'Found it. Nothing more to pay.') } })}>{again.isPending && <Spinner />}Look again</Button><Button type="button" size="sm" variant="outline" disabled={again.isPending} onClick={async () => { if (await confirm({ title: `Send your ${what} again for ${cost(price)}?`, description: 'The CRM looks first. Only if Twilio really has nothing is it sent, and charged, again.', action: `Send again, ${cost(price)}` })) again.mutate(price) }}>Send again, {cost(price)}</Button></div>
    </Note>
  )
}

// ---- Sending ----

function Summary({ texts: t }: { texts: RegistrationTexts }) {
  const { view, form } = useWizard(), b = view.twilioBusiness, sole = pathOf(form) === 'sole'
  return <Facts rows={[['Business', <>{sole ? form.soleName : b?.legalName ?? form.legalName}{form.tradeName && <span className="text-muted-foreground"> also known as {form.tradeName}</span>}</>], ['Volume', sole ? 'One number' : form.volume === 'low' ? 'Low volume, about 6,000 texts a day' : 'High volume'], ['Kind of campaign', useCaseLabel(t.kind)], ['Description', t.description], ...t.samples.map((s, i): [string, ReactNode] => [`Sample ${i + 1}`, s]), ['How people agree', t.flow], ['Confirmation text', t.confirmation], ['Privacy policy', t.privacyUrl], ['Terms', t.termsUrl], ['Numbers', view.numbers.length ? (sole ? view.numbers.slice(0, 1) : view.numbers).map(n => phoneText(n.number)).join(', ') : 'None yet. Get one first, because Twilio wants a number in the campaign when it is reviewed.']]} />
}
const named = (numbers: string[]) => new Intl.ListFormat('en').format(numbers.map(n => phoneText(n)))
function SendIt() {
  const { view, form } = useWizard(), qc = useQueryClient(), confirm = useConfirm(), { price, sent, leftBehind: left } = view
  const send = useAct<{ price: number; move: boolean }>('/send', v => v, err => { showError(err); void qc.invalidateQueries({ queryKey: ['registration'] }) })
  const go = async () => {
    if (left.length && !await confirm({ title: `Move ${left.length > 1 ? 'your numbers' : named(left)} to the new registration?`, description: movesOver(named(left), left.length > 1), action: `Move and send, ${cost(price.once)}` })) return
    send.mutate({ price: price.once, move: left.length > 0 }, { onSuccess: v => { if (!v.lost && !v.trouble) toast.success('Your registration is on its way') } })
  }
  const parts = [!sent.business && `${cost(price.business)} now.`, `${dollars(price.review)} when your campaign is reviewed, not refunded if it's turned down.`, `${cost(price.monthly)} a month from approval. Charged to your Twilio account.`, !sent.business && form.listed && pathOf(form) !== 'sole' && `Twilio may add ${cost(FEES.emailCheck)} for the email check of a company on a stock exchange.`].filter(Boolean).join(' ')
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <Button type="button" size="lg" className="max-sm:w-full" disabled={send.isPending} onClick={() => void go()}>{send.isPending && <Spinner />}{send.isPending ? 'Sending it to Twilio' : `Send registration, ${cost(price.once)}`}</Button>
      <p className="text-[13px] text-pretty text-muted-foreground">{parts}</p>
      {!sent.business && <p className="text-[13px] text-pretty text-muted-foreground">Your business goes out now. The campaign goes out by itself when the business is approved. Your CRM has to be open for that. If it's closed, it happens the next time you open it.</p>}
    </div>
  )
}
function Guided() {
  const { view } = useWizard(), again = useAct('/rehearse'), look = useAct('/look'), release = useAct('/numbers/release'), left = view.leftBehind, first = view.business.stage === 'none', { price } = view
  const List = ({ list, n }: { list: CopyList; n: number }) => <section className="space-y-3"><h3 className="font-medium">{n}. {list.title}</h3><p className="text-pretty">{list.how} Then copy each line below into the field with the same name.</p><OpenTwilio href={list.url} variant={n === 1 ? 'default' : 'outline'} /><CopyRows list={list} /></section>
  return (
    <div className="space-y-6">
      <Note><p className="font-medium">You send this on Twilio's site</p><p>{view.way.says}</p><p className="text-[13px] text-muted-foreground">Twilio charges {first ? `${cost(price.business)} for the business, ` : ''}{dollars(price.review)} for the review, not refunded if it's turned down, and {cost(price.monthly)} a month from approval.</p></Note>
      {left.length > 0 && <Note tone="warn"><p>{named(left)} still {left.length > 1 ? 'belong' : 'belongs'} to the registration you started over from. Twilio only takes {left.length > 1 ? 'them' : 'it'} into the new one after {left.length > 1 ? 'they are' : 'it is'} out of the old one. Calls and incoming texts go on as before.</p><Button type="button" size="sm" variant="outline" disabled={release.isPending} onClick={() => release.mutate(undefined, { onSuccess: () => { toast.success('Free for the new registration') } })}>{release.isPending && <Spinner />}Take {left.length > 1 ? 'them' : 'it'} out</Button></Note>}
      {first ? <List n={1} list={view.copy.business} /> : null}
      {first ? <More label="Then the campaign, when the business is approved"><List n={2} list={view.copy.campaign} /></More> : <List n={1} list={view.copy.campaign} />}
      <div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" size="sm" disabled={look.isPending} onClick={() => look.mutate()}>{look.isPending && <Spinner />}I sent it, look now</Button><Button type="button" variant="ghost" size="sm" disabled={again.isPending} onClick={() => again.mutate(undefined, { onSuccess: v => { toast(v.way.kind === 'automatic' ? 'The CRM can send it for you now' : 'Twilio still does not take it from here') } })}>{again.isPending && <Spinner />}Let the CRM try again</Button></div>
    </div>
  )
}

export function Review() {
  const { view, go } = useWizard(), check = useCheck(), look = useAct('/look'), { checks: c, sent, way } = view
  const missing = STEPS.filter(s => s.key !== 'review' && s.key !== 'verify' && !view.done.includes(s.key)), good = !!c?.passed && c.current, verified = view.profile.stage === 'approved', sending = sent.business || view.agreed, toLook = c?.list.filter(x => x.state === 'warn').length ?? 0, waitingForYes = !sent.campaign && !view.agreed
  const broken = view.campaign.stage === 'failed' || view.business.stage === 'failed', title = view.lost ? 'One thing is not clear yet' : sent.campaign && view.campaign.stage === 'approved' ? 'Your registration is approved' : broken ? 'See what to fix' : view.campaign.stage === 'suspended' || view.business.stage === 'suspended' ? 'Carriers paused your registration' : sending ? 'Your registration is on its way' : 'Review and send'
  // The rehearsal ends by itself, and the page should notice.
  const qc = useQueryClient()
  useEffect(() => { if (!way.running) return; const t = setInterval(() => void qc.invalidateQueries({ queryKey: ['registration'] }), 5_000); return () => clearInterval(t) }, [way.running, qc])
  return (
    <>
      <Heading title={title}>{sending && broken ? 'What Twilio said, what it means and what helps.' : sending ? 'The CRM follows it and tells you about every change.' : 'The CRM looks at everything the way a reviewer does, before anything is sent. This is free.'}</Heading>
      {view.lost && <Lost />}
      {view.trouble && <Note tone="bad">{view.trouble}</Note>}
      {sending && (
        <>
          <ol>
            <Stop name="Your business" stage={view.business}>{view.business.stage === 'approved' && view.business.score !== null && <p className="text-[13px] text-muted-foreground">Carriers give it a trust score of {view.business.score} out of 100.{view.form.volume === 'high' && ' It decides how many texts a day T-Mobile takes.'}</p>}<BusinessActions /></Stop>
            <Stop name="Your campaign" stage={view.campaign} last><CampaignActions check={check} /></Stop>
          </ol>
          <div className="flex items-center gap-3"><Button type="button" variant="outline" size="sm" disabled={look.isPending} onClick={() => look.mutate()}>{look.isPending ? <Spinner /> : <RefreshCw />}Check now</Button>{view.lastLookAt && <span className="text-[13px] text-muted-foreground">Checked {ago(view.lastLookAt)}</span>}</div>
          {view.agreed && <p className="-mt-3 text-[13px] text-muted-foreground">You agreed to {cost(view.agreed.once)} once and {cost(view.agreed.monthly)} a month ({dateTime(view.agreed.at)}).</p>}
          {view.registered && !broken && <div className="space-y-2"><h3 className="font-medium">{sent.campaign ? 'What you registered' : 'What goes out for you'}</h3><Summary texts={view.registered} /></div>}
        </>
      )}
      {!sent.campaign && (waitingForYes || view.trouble) && !view.lost && view.business.stage !== 'failed' && view.business.stage !== 'suspended' && (
        <>
          {missing.length > 0 && <Note tone="warn"><p>Not finished yet: {missing.map((s, i) => <span key={s.key}>{i > 0 && ', '}<button type="button" className="underline underline-offset-4" onClick={() => go(s.key)}>{view.form.setup === 'manual' && 'manual' in s ? s.manual : s.label}</button></span>)}</p></Note>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="button" variant={good ? 'outline' : 'default'} disabled={check.busy || missing.length > 0} onClick={() => void check.run()}>{check.busy && <Spinner />}{c ? 'Check again' : 'Check my application'}</Button>
            {c && <button type="button" className="flex items-center gap-1.5 rounded text-left text-[13px] underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => check.setOpen(true)}>{good ? <Check className="size-4 text-success" /> : <CircleAlert className="size-4 text-warning" />}{!c.current ? 'Something changed since the last check' : c.passed ? `${toLook ? `Nothing to fix, ${plural(toLook, 'point')} to look at` : `All ${c.list.length} checks passed`}, ${ago(c.at)}` : `${plural(c.list.filter(x => x.state === 'fix').length, 'thing')} to fix`}</button>}
            {!c && <span className="text-[13px] text-muted-foreground">Free</span>}
          </div>
          {good && <>{verified && !view.numbers.length && <Note tone="warn"><p>Get a US or Canadian number first. Twilio wants one in your campaign when it is reviewed.</p><Button asChild size="sm" variant="outline"><Link to="/settings/phone">Get a number</Link></Button></Note>}{!verified ? <Note tone="warn"><p>Ready to go. You can send it as soon as Twilio has verified your business.</p><Button type="button" size="sm" variant="outline" onClick={() => go('verify')}>{view.profile.stage === 'none' ? 'Verify with Twilio' : 'See how it stands'}</Button></Note> : way.kind === 'automatic' ? <SendIt /> : way.kind === 'guided' ? <Guided /> : <Note><p className="flex items-center gap-2"><Spinner />{way.says}</p></Note>}{!(verified && way.kind === 'guided') && <div className="space-y-2"><h3 className="font-medium">This is sent, word for word</h3><Summary texts={view.texts} /></div>}</>}
        </>
      )}
      {check.dialog}
    </>
  )
}
