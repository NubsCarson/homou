import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, CirclePause, CircleStop, Ellipsis, MessagesSquare, Play, RotateCcw, SkipForward, UserMinus, UserRoundX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import type { PersonAction, PersonView } from '@shared/campaigns'
import type { WorkflowSummary } from '@shared/views'
import { emailSteps } from '@shared/workflows'
import { ContactAvatar } from '@/components/app/contact'
import { EmptyState } from '@/components/app/page'
import { TabBar, TabButton } from '@/components/app/tab-bar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Thread } from '@/features/conversations/thread'
import { Activity } from '@/features/stats/activity'
import { api, showError } from '@/lib/api'
import { dateTime, phoneText, plural } from '@/lib/format'
import { useNames, useRun } from './data'
import { titleOf, withEmails } from './describe'
import { midSentence, varKey } from './email-text'
import { InterestMenu, noteOf, PersonState } from './parts'
import { getPeople, removePeople, updatePeople } from './people-data'
import { LogList, retryRun } from './run-log'
import { OVER } from './state'

/** One person in an automation: what each step did for them, the whole exchange, and what happens next. */
export function PersonSheet({ workflow, personId, row, onClose }: { workflow: WorkflowSummary; personId: string | null; row: PersonView | undefined; onClose: () => void }) {
  // Opened from a link, the person may be far down the list.
  const { data, isFetched } = useQuery({ queryKey: ['workflows', 'person', workflow.id, personId], queryFn: async () => (await getPeople(workflow.id, { ids: [personId!] })).rows[0] ?? null, enabled: !!personId && !row })
  const person = row ?? data ?? undefined
  // Keeps the content in place while the sheet slides out.
  const [last, setLast] = useState(person)
  useEffect(() => { if (person) setLast(person) }, [person])
  const shown = personId ? person ?? (last?.id === personId ? last : undefined) : last
  return (
    <Sheet open={!!personId} onOpenChange={o => { if (!o) onClose() }}>
      <SheetContent className="w-full gap-0 outline-none duration-200! sm:max-w-xl" onOpenAutoFocus={e => e.preventDefault()}>
        {shown ? <Details key={shown.id} workflow={workflow} person={shown} onGone={onClose} /> : <><SheetTitle className="sr-only">Person</SheetTitle><SheetDescription className="sr-only">Loading</SheetDescription>{isFetched ? <EmptyState icon={UserRoundX} title="Not in this automation any more" className="m-auto"><Button variant="outline" onClick={onClose}>Close</Button></EmptyState> : <div className="space-y-4 p-5"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-32" /></div>}</>}
      </SheetContent>
    </Sheet>
  )
}
function Details({ workflow, person: p, onGone }: { workflow: WorkflowSummary; person: PersonView; onGone: () => void }) {
  const [tab, setTab] = useState<'steps' | 'talk'>('steps'), over = OVER.includes(p.status), name = p.contact.name, first = name.split(' ')[0]
  const act = async (action: PersonAction, done: string, undo?: PersonAction) => { if (await updatePeople(workflow.id, [p.id], { action })) toast(done, undo ? { action: { label: 'Undo', onClick: () => void updatePeople(workflow.id, [p.id], { action: undo }) } } : {}) }
  const takeOut = async () => { if (await removePeople(workflow.id, [p.id])) { onGone(); toast(`${name} is taken out`) } }
  const facts = [p.emails > 0 && `${plural(p.emails, 'email')}`, p.opens > 0 && `opened ${plural(p.opens, 'time')}`, p.clicks > 0 && `clicked ${plural(p.clicks, 'time')}`, !over && p.nextAt && p.status !== 'paused' && workflow.status === 'published' && `next ${midSentence(dateTime(p.nextAt))}`, p.mailboxEmail?.includes('@') && `from ${p.mailboxEmail}`].filter(Boolean).join(', ')
  const blanks = p.status === 'paused' && /^Blank: (.+)$/.exec(p.pausedReason ?? '')?.[1].split(', ')
  return (
    <>
      <header className="shrink-0 space-y-3 px-5 pt-4 pb-3">
        <div className="flex items-start gap-3 pr-7">
          <ContactAvatar name={name} className="size-10" />
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate text-base leading-tight"><Link to={`/contacts/${p.contactId}`} className="underline-offset-4 hover:underline">{name}</Link></SheetTitle>
            <SheetDescription className="truncate text-[13px]">{[p.contact.jobTitle, p.contact.companyName].filter(Boolean).join(' at ') || p.contact.email || phoneText(p.contact.phone)}</SheetDescription>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" className="-mt-1" aria-label={`More for ${name}`}><Ellipsis /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!over && !['paused', 'failed'].includes(p.status) && <DropdownMenuItem onSelect={() => void act('pause', `${name} is paused`, 'resume')}><CirclePause />Pause</DropdownMenuItem>}
              {p.status === 'paused' && <DropdownMenuItem onSelect={() => void act('resume', `${name} carries on`)}><Play />Carry on</DropdownMenuItem>}
              {!over && <DropdownMenuItem onSelect={() => void act('stop', `Nothing more for ${name}`)}><CircleStop />Stop</DropdownMenuItem>}
              <DropdownMenuItem asChild><Link to={`/contacts/${p.contactId}`}><ArrowUpRight />Open contact</Link></DropdownMenuItem>
              {p.conversationId && <DropdownMenuItem asChild><Link to={`/conversations/${p.conversationId}?view=all`}><MessagesSquare />Open conversation</Link></DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void takeOut()}><UserMinus />Take out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
          <PersonState person={{ ...p, note: null }} />
          {(p.interest || p.lastAnswerAt) && <InterestMenu value={p.interest} name={name} onChange={interest => void updatePeople(workflow.id, [p.id], { interest })} />}
          {facts && <span className="text-muted-foreground">{facts}</span>}
        </div>
        {!blanks && noteOf(p) && <p className="text-[13px] text-pretty text-muted-foreground">{noteOf(p)}</p>}
        {blanks && <FillIn workflowId={workflow.id} person={p} blanks={blanks} first={first} />}
        {p.status === 'failed' && p.runId && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => void retryRun(p.runId!)}><RotateCcw />Try again</Button><Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void act('skip', `${first} carries on with the next step`)}><SkipForward />Skip this step</Button></div>}
      </header>
      <TabBar aria-label="Details" className="px-3"><TabButton active={tab === 'steps'} onClick={() => setTab('steps')}>Step by step</TabButton><TabButton active={tab === 'talk'} onClick={() => setTab('talk')}>Conversation</TabButton></TabBar>
      {tab === 'talk' ? <Thread contactId={p.contactId} className="flex-1" /> : <Steps workflow={workflow} person={p} />}
    </>
  )
}
function Steps({ workflow, person: p }: { workflow: WorkflowSummary; person: PersonView }) {
  const { data: run, error } = useRun(p.runId), names = useNames(), first = p.contact.name.split(' ')[0]
  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
      {!p.runId ? <p className="text-[13px] text-pretty text-muted-foreground">{p.leftOut ? `Never started: ${p.leftOut}` : `${first} has not started yet.`}</p> : error ? <p className="text-[13px] text-muted-foreground">{error.message}</p> : !run ? <Skeleton className="h-32" /> : run.logs.length ? <LogList logs={run.logs} nameOf={id => titleOf(id, workflow.draft, withEmails(names, workflow.draft))} times /> : <p className="text-[13px] text-muted-foreground">In line for the first step. Nothing has reached {first} yet.</p>}
      {p.emails > 0 && emailSteps(workflow.draft).length > 0 && <section className="space-y-1.5"><h3 className="text-[13px] font-medium">Emails</h3><Activity workflowId={workflow.id} personId={p.id} /></section>}
      {Object.keys(p.vars).length > 0 && <section className="space-y-1.5"><h3 className="text-[13px] font-medium">From the file{p.source ? ` ${p.source}` : ''}</h3><dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">{Object.entries(p.vars).map(([k, v]) => <div key={k} className="contents"><dt className="truncate text-muted-foreground first-letter:uppercase" title={k}>{k.replaceAll('_', ' ')}</dt><dd className="wrap-anywhere">{v}</dd></div>)}</dl></section>}
    </div>
  )
}

/** Where a blank goes when it is one of a contact's own fields. Anything else is a column of the file. */
const PLACES: Record<string, string> = { first_name: 'firstName', last_name: 'lastName', name: 'name', company_name: 'companyName', company: 'companyName', job_title: 'jobTitle', email: 'email', phone: 'phone', website: 'website', city: 'city', state: 'state', country: 'country', postal_code: 'postalCode', address1: 'address1' }
/** A tag in the next email is blank for them. Fill it in right here and they carry on. */
function FillIn({ workflowId, person: p, blanks, first }: { workflowId: string; person: PersonView; blanks: string[]; first: string }) {
  const [words, setWords] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), ready = blanks.every(b => words[b]?.trim())
  const save = async () => {
    setBusy(true)
    try {
      const contact: Record<string, string> = {}, custom: Record<string, string> = {}, vars: Record<string, string> = {}
      for (const b of blanks) { const [, from, key] = /^(?:(contact|lead)\.)?(.+)$/.exec(b)!, k = varKey(key), place = from !== 'lead' && PLACES[k]; if (place) contact[place] = words[b].trim(); else if (from === 'contact') custom[k] = words[b].trim(); else vars[k] = words[b].trim() }
      if (Object.keys(contact).length || Object.keys(custom).length) await api.patch(`/contacts/${p.contactId}`, { ...contact, ...(Object.keys(custom).length && { custom }) })
      if (Object.keys(vars).length) await api.post(`/workflows/${workflowId}/people`, { rows: [{ email: p.contact.email, phone: p.contact.phone, vars }] })
      await updatePeople(workflowId, [p.id], { action: 'resume' })
      toast(`${first} carries on`)
    } catch (err) { showError(err) }
    setBusy(false)
  }
  return (
    <form className="space-y-2 rounded-lg border border-warning/40 px-3 py-2.5 text-[13px]" onSubmit={e => { e.preventDefault(); if (ready && !busy) void save() }}>
      <p className="text-pretty">On hold, because the next email has a blank for {first}. Fill it in and {first} carries on.</p>
      {blanks.map(b => <div key={b} className="flex items-center gap-2"><label htmlFor={`fill-${b}`} className="w-28 shrink-0 truncate text-muted-foreground first-letter:uppercase">{b.replace(/^\w+\./, '').replaceAll('_', ' ')}</label><Input id={`fill-${b}`} className="h-7 text-[13px]" value={words[b] ?? ''} onChange={e => setWords({ ...words, [b]: e.target.value })} /></div>)}
      <div className="flex justify-end"><Button size="xs" variant="outline" disabled={!ready || busy}>Save</Button></div>
    </form>
  )
}
