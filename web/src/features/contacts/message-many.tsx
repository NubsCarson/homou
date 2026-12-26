import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { Template } from '@shared/types'
import { useConfirm } from '@/components/app/confirm'
import { MergeField, useMergeFields } from '@/components/app/merge-field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { EmailEditor } from '@/features/conversations/email-editor'
import { askFor } from '@/features/needs/ask'
import { NeedNote, NeedsLine, WaitingNotes } from '@/features/needs/line'
import { useOnline } from '@/features/needs/sleep'
import { needsOfTags, useNeed, useWaiting } from '@/features/needs/use-need'
import { SendFrom, useCanPick } from '@/features/phone/numbers'
import { OfferHint } from '@/features/phone/offer-hint'
import { ConsentForList } from '@/features/settings/registration/consent-list'
import { api, showError } from '@/lib/api'
import { dateTime, plural } from '@/lib/format'
import { useAccount, useConnections } from '@/lib/queries'

type Check = { ready: string[]; optedOut: number; noAddress: number; notAgreed: number; blocked: number; wrong: number; same: number; unasked: number; needStop: number; night: { count: number; first: number } | null; practice: number; blanks: { tag: string; count: number }[]; example: { name: string; subject: string; body: string } | null }

/** One text or email to many people, each with their own name filled in. */
export function MessageManyDialog({ channel, ids, open, onOpenChange }: { channel: 'sms' | 'email'; ids: string[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const sms = channel === 'sms'
  const confirm = useConfirm(), online = useOnline()
  const fields = useMergeFields()
  const [subject, setSubject] = useState('')
  // One for each channel: an email is saved as HTML, and that must never end up in a text.
  const [texts, setTexts] = useState({ sms: '', email: '' }), text = texts[channel]
  const setText = (next: string) => setTexts(old => ({ ...old, [channel]: next }))
  const [fromNumbers, setFromNumbers] = useState<string[]>(), [sendId, setSendId] = useState<string>(() => crypto.randomUUID())
  const canPick = useCanPick(fromNumbers), [agreed, setAgreed] = useState(false), [offer, setOffer] = useState(false)
  const content = sms ? { body: text, offer } : { subject, body: '', html: text }, message = { ids, channel, ...content }
  // Each check fills the message in for everyone, so it waits for a pause in the typing.
  const typed = JSON.stringify(content)
  const [paused, setPaused] = useState(typed)
  useEffect(() => { const timer = setTimeout(() => setPaused(typed), 300); return () => clearTimeout(timer) }, [typed])
  const checked = JSON.stringify({ ids, channel, ...JSON.parse(paused) })
  // Never an old answer: what somebody just went away to set up changes who gets it.
  const { data: check } = useQuery({ queryKey: ['contacts', 'message-check', checked], queryFn: () => api.post<Check>('/contacts/message/check', JSON.parse(checked)), enabled: open, staleTime: 0, placeholderData: prev => prev })
  const { data: templates = [] } = useQuery({ queryKey: ['templates', channel], queryFn: () => api.get<Template[]>(`/templates?channel=${channel}`), enabled: open })
  const { data: connections } = useConnections()
  const { data: account } = useAccount()
  const connected = sms ? connections?.phone.connected : connections?.google.connected
  const n = check?.ready.length ?? 0, noun = sms ? 'text' : 'email', pretend = check?.practice ?? 0
  const practiceMode = !connected && account?.practiceMode
  const practice = practiceMode ? 'Practice mode is on, so nothing really goes out.' : n > 0 && pretend === n ? 'These are sample people, so nothing really goes out.' : pretend ? `${pretend} of them ${pretend === 1 ? 'is a sample person' : 'are sample people'}, so theirs do not really go out.` : ''
  const allPractice = practiceMode || pretend === n
  // Sample people never need a real phone or inbox; everyone else does.
  const missing = !!connections && !connected && !practiceMode && pretend < n
  const connect = useNeed(sms ? 'texts' : 'email'), waiting = useWaiting(sms ? text : `${subject} ${text}`)
  const send = useMutation({
    // The same id for a second try, so nobody gets it twice when the answer got lost.
    mutationFn: () => api.post<{ id: string; messageIds: string[]; skipped: { name: string; reason: string }[] }>('/contacts/message', { ...message, id: sendId, fromNumbers: sms ? fromNumbers : undefined }),
    onSuccess: ({ id, messageIds, skipped }) => {
      onOpenChange(false); setText(''); setSubject(''); setSendId(crypto.randomUUID())
      const time = messageIds.length > 30 && 'You see how far it is above your contacts. Pause or stop it there.'
      const leftOut = !!skipped.length && `Left out ${plural(skipped.length, 'person', 'people')}: ${skipped.slice(0, 3).map(s => `${s.name} (${s.reason})`).join(', ')}${skipped.length > 3 ? ' and more' : ''}.`
      toast.success(`${allPractice ? 'Practicing with' : 'Sending to'} ${plural(messageIds.length, 'person', 'people')}`, {
        description: [time, leftOut].filter(Boolean).join(' ') || undefined, duration: 15_000,
        action: { label: 'Stop', onClick: () => void api.post<{ stopped: number }>(`/contacts/message/going/${id}`, { do: 'stop' }).then(r => toast(`Stopped ${plural(r.stopped, noun)} that had not gone out yet`), showError) },
      })
    },
  })
  const ask = async () => {
    if (missing) return connect.ask()
    if (waiting.length) return askFor(waiting[0])
    if (await confirm({ title: `Send this ${noun} to ${plural(n, 'person', 'people')}?`, description: allPractice ? practice : `Each person gets their own ${noun}. ${sms ? 'Phone companies charge for each text.' : 'It goes out from your own email address.'} ${practice}`.trim(), action: `Send ${plural(n, noun)}` })) send.mutate()
  }
  const kind = offer ? 'offers by text' : 'texts'
  const skipped = [check?.optedOut && `${check.optedOut} asked not to get ${noun}s`, check?.notAgreed && `${check.notAgreed} did not agree to ${kind}`, check?.blocked && `${check.blocked} ${check.blocked === 1 ? 'is' : 'are'} on your never-email list`, check?.noAddress && `${check.noAddress} ${check.noAddress === 1 ? 'has' : 'have'} no ${sms ? 'phone number' : 'working email'}`, check?.wrong && `${check.wrong} ${check.wrong === 1 ? 'has' : 'have'} a wrong number`, check?.same && `${check.same} share a ${sms ? 'phone' : 'mailbox'} with somebody else on the list`].filter(Boolean)
  const quick = n - (check?.night?.count ?? 0), minutes = Math.ceil(quick / 60)
  /** How long it takes and who waits, said before anything goes out. */
  const when = [n > 30 && quick > 0 && `One goes out every second, so ${quick === n ? 'all of them take' : `${quick.toLocaleString()} take`} about ${minutes < 2 ? 'a minute' : minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`}.`, check?.night && `${check.night.count === n ? 'It is night where they are' : `For ${plural(check.night.count, 'person', 'people')} it is night`}, so ${check.night.count === 1 ? 'theirs waits' : 'theirs wait'} until 8 in the morning there, the first one ${dateTime(check.night.first).replace(/^To/, 'to')} your time.`,
    n > 30 && !online && 'If this computer sleeps or the CRM is closed, it goes on later where it stopped.', sms && !allPractice && n > 500 && 'T-Mobile takes only so many texts a day from one business. What is over that goes out the next day by itself.'].filter(Boolean)
  const blanks = check?.blanks.filter(b => !needsOfTags([b.tag]).length).map(b => `${b.count} without "${fields.find(f => f.path === b.tag)?.label ?? b.tag}"`) ?? []
  const empty = !text.trim() || (!sms && !subject.trim())
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{sms ? 'Text' : 'Email'} {plural(ids.length, 'person', 'people')}</DialogTitle>
          <DialogDescription>{!check ? 'Checking who can get this' : skipped.length ? `Goes to ${n.toLocaleString()} of them. ${skipped.join(', ')}.` : 'Each person gets their own copy.'}{practice && ` ${practice}`}</DialogDescription>
        </DialogHeader>
        <ConsentForList ids={ids} open={agreed} onOpenChange={setAgreed} />
        <div className="min-w-0 space-y-3">
          {sms && !!check?.notAgreed && <p className="rounded-lg border px-3 py-2 text-[13px] text-pretty">{check.notAgreed === 1 ? 'One of them has' : `${check.notAgreed.toLocaleString()} of them have`} not agreed to get {kind}, so they are left out. Phone companies insist on that. <button type="button" className="text-brand underline-offset-4 hover:underline" onClick={() => setAgreed(true)}>They agreed somewhere else</button></p>}
          {practiceMode && !!check?.unasked && <p className="text-[13px] text-pretty text-muted-foreground">Once it is real, a text to many only goes to people who agreed to get {kind}. {check.unasked === 1 ? 'One of them has' : `${check.unasked.toLocaleString()} of them have`} not yet. <button type="button" className="text-brand underline-offset-4 hover:underline" onClick={() => setAgreed(true)}>They agreed somewhere else</button></p>}
          {missing ? <NeedNote name={sms ? 'texts' : 'email'} /> : practiceMode ? <NeedsLine name={sms ? 'texts' : 'email'} full /> : sms && !(n > 0 && pretend === n) && <NeedsLine name="texts_to_us" full />}
          {!!templates.length && (
            <Select value="" onValueChange={id => { const t = templates.find(x => x.id === id); if (t) { setText(t.body); if (t.subject) setSubject(t.subject) } }}>
              <SelectTrigger size="sm" aria-label="Start from a template"><SelectValue placeholder="Start from a template" /></SelectTrigger>
              <SelectContent>{templates.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          {!sms && <div className="space-y-1.5"><Label htmlFor="many-subject">Subject</Label><MergeField id="many-subject" multiline={false} value={subject} onChange={setSubject} /></div>}
          {sms ? <div className="space-y-1.5"><Label htmlFor="many-body">Message</Label><MergeField id="many-body" value={text} onChange={setText} rows={5} placeholder="Hi {{contact.first_name | there}}, ..." /></div> : <EmailEditor value={text} onChange={setText} compact />}
          {sms && (
            <div className="space-y-1.5">
              <Label htmlFor="many-about">What it is</Label>
              <Select value={offer ? 'offer' : 'info'} onValueChange={v => setOffer(v === 'offer')}>
                <SelectTrigger id="many-about"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="info">Reminder or answer</SelectItem><SelectItem value="offer">Offer</SelectItem></SelectContent>
              </Select>
              <p className="text-xs text-pretty text-muted-foreground">An offer only goes to people who agreed to marketing, anything else to people who agreed to information.</p>
              <OfferHint text={text} offer={offer} onMark={() => setOffer(true)} />
            </div>
          )}
          {sms && canPick && connected && !(n > 0 && pretend === n) && <div className="space-y-1.5"><Label htmlFor="many-from">Send from</Label><SendFrom id="many-from" value={fromNumbers} onChange={setFromNumbers} /></div>}
          <WaitingNotes names={waiting} />
          {!!blanks.length && <p className="text-xs text-warning">Some people are missing a detail you used: {blanks.join(', ')}. That part will be blank. Add a backup like {'{{contact.first_name | there}}'}.</p>}
          {!sms && !empty && <p className="text-[13px] text-pretty text-muted-foreground">Each one ends with a way to get no more of these emails. Whoever uses it is left out from then on.</p>}
          {when.length > 0 && <p className="text-[13px] text-pretty text-muted-foreground">{when.join(' ')}</p>}
          {sms && !empty && !!check?.needStop && <p className="text-[13px] text-pretty text-muted-foreground">{check.needStop === n && n > 1 ? 'None of them was told yet' : `${plural(check.needStop, 'person was', 'people were')} not told yet`} how to stop your texts, so {check.needStop === n && n > 1 ? 'it ends' : 'theirs ends'} with "Reply STOP to opt out." You can also say it in your own words, like "Text STOP and I leave you alone".</p>}
          {sms && !empty && !waiting.length && check?.example && <div className="rounded-lg bg-muted/60 p-3 text-sm"><p className="mb-1 text-xs text-muted-foreground">What {check.example.name} will get</p><p className="whitespace-pre-wrap">{check.example.body}</p></div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={empty || !n || send.isPending} onClick={() => void ask()}>{send.isPending && <Spinner />}Send to {n.toLocaleString()}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
