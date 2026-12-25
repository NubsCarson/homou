import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronRight, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { MailboxView } from '@shared/campaigns'
import type { GoogleStatus } from '@shared/views'
import { GoogleLogo } from '@/components/app/brand-logo'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ByItself } from '@/features/needs/by-itself'
import { useNow } from '@/hooks/use-now'
import { api, showError } from '@/lib/api'
import { ago } from '@/lib/format'
import { queryClient as qc } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { AccountUses, Choice, Disconnect, endsText, patchMailbox, PublishApp } from './google-account'
import { GoogleSetup, NewSecret } from './google-setup'
import { CopyLine, openGoogle, SignInStatus, WorkspaceDialog, useGoogle } from './google-sign-in'

export function GoogleSettings() {
  const { data: google, error, refetch } = useGoogle(), { data: accounts } = useQuery({ queryKey: ['mailboxes', 'list'], queryFn: () => api.get<MailboxView[]>('/mailboxes'), refetchInterval: 60_000 })
  const [replacing, setReplacing] = useState(false)
  if (error && !google) return <div className="flex items-center gap-3"><p className="flex-1 text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  if (!google || !accounts) return <Skeleton className="h-40" />
  const { app } = google, broken = !app.ready && accounts.length > 0
  return (
    <div className="space-y-5">
      {broken && !replacing && <NewSecret app={app} onReplace={() => setReplacing(true)} />}
      <SignInStatus />
      {replacing ? <GoogleSetup app={app} replace onDone={() => setReplacing(false)} onCancel={() => setReplacing(false)} />
        : !accounts.length ? (
          <GoogleSetup key={app.clientId} app={app}>
            <p>Google asks for permission to use your email and calendar. Tick every box and choose <b className="font-medium text-foreground">Allow</b>.{!app.personal && <> It first warns that it has not checked your app. That is normal for your own: choose <b className="font-medium text-foreground">Advanced</b>, then <b className="font-medium text-foreground">Go to</b> its name.</>}</p>
            <div className="mt-3 flex flex-wrap gap-2"><Button type="button" size="sm" onClick={() => openGoogle({ calendar: true })}><GoogleLogo className="size-4" />Connect Google</Button><Button type="button" size="sm" variant="ghost" onClick={() => setReplacing(true)}>Use another app</Button></div>
          </GoogleSetup>
        ) : <Connected google={google} accounts={accounts} onReplace={() => setReplacing(true)} />}
      <ByItself by="email" />
    </div>
  )
}

function Connected({ google, accounts, onReplace }: { google: GoogleStatus; accounts: MailboxView[]; onReplace: () => void }) {
  useNow()
  // The ones that only send to lists are looked after under Automations.
  const [all, setAll] = useState(false), here = accounts.filter(m => all || m.main || m.syncCalendar || m.id === 'main'), more = accounts.length - here.length
  const [open, setOpen] = useState<string | null>(accounts.length === 1 ? accounts[0].id : null), [allow, setAllow] = useState(false)
  // With one account there is nothing to choose from, so what it does is in view.
  useEffect(() => { if (accounts.length === 1) setOpen(accounts[0].id) }, [accounts.length])
  const set = (patch: Partial<Pick<GoogleStatus, 'signatureFromCrm' | 'inviteGuests'>>) => {
    qc.setQueryData<GoogleStatus>(['google', 'status'], old => old && { ...old, ...patch })
    api.patch('/google/settings', patch).catch(err => { showError(err); void qc.invalidateQueries({ queryKey: ['google', 'status'] }) })
  }
  return (
    <>
      <ul className="divide-y rounded-lg border">
        {here.map(m => <Account key={m.id} account={m} alone={accounts.length === 1} open={open === m.id} onOpen={() => setOpen(open === m.id ? null : m.id)} />)}
        {more > 0 && <li><button type="button" onClick={() => setAll(true)} className="w-full rounded-b-lg px-3.5 py-2.5 text-left text-[13px] text-muted-foreground outline-none hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">Show {more} more that only {more === 1 ? 'does' : 'do'} email</button></li>}
      </ul>
      {google.app.ready && (google.app.personal
        ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><p className="min-w-56 flex-1 text-[13px] text-pretty text-muted-foreground">Your Google app only lets in the account that made it. For more inboxes, make one that lets everyone in.</p><Button size="sm" variant="outline" onClick={onReplace}>Make another app</Button></div>
        : <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={() => openGoogle({ calendar: true })}><Plus />Add account</Button><Button asChild size="sm" variant="ghost" className="text-muted-foreground"><Link to="/workflows?tab=mailboxes">Mailboxes for automations</Link></Button></div>)}
      <Collapsible className="border-t pt-4">
        <CollapsibleTrigger className="group -mx-1 flex items-center gap-1 rounded-md px-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"><ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />More options</CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-4">
          <Choice label="Add my signature" hint={<>Goes under every email you send from here, unless a mailbox has its own. <Link to="/settings/business#signature" className="text-foreground underline-offset-4 hover:underline">Edit signature</Link></>} checked={google.signatureFromCrm} onChange={signatureFromCrm => set({ signatureFromCrm })} />
          <Choice label="Email calendar invitations" hint="Google emails people when you book, move or cancel their appointment. They never see your notes. Your own reminders work either way." checked={google.inviteGuests} disabled={!google.syncCalendar} onChange={inviteGuests => set({ inviteGuests })} />
          {google.app.clientId && (
            <div className="space-y-2.5">
              <div><p className="font-medium">Your Google app</p><p className="text-[13px] text-pretty text-muted-foreground">Every account signs in with it. {google.app.personal ? 'It is in Personal mode, for one account.' : 'A Workspace that blocks it has to allow this client ID once.'}</p><CopyLine text={google.app.clientId} label="Copy the client ID" /></div>
              <div className="flex flex-wrap gap-2">{!google.app.personal && <Button size="sm" variant="outline" onClick={() => setAllow(true)}>Allow it in a Workspace</Button>}<Button size="sm" variant="ghost" onClick={onReplace}>Use another app</Button></div>
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
      <WorkspaceDialog open={allow} onOpenChange={setAllow} />
    </>
  )
}

function Account({ account: m, alone, open, onOpen }: { account: MailboxView; alone: boolean; open: boolean; onOpen: () => void }) {
  const check = useMutation({ mutationFn: () => api.post('/google/sync') })
  const text = m.problem ?? endsText(m) ?? (m.importing ? 'Bringing in the last 90 days of email' : [m.syncMail && 'Email', m.syncCalendar && 'calendar'].filter(Boolean).join(' and ').replace(/^c/, 'C') || 'Only sends')
  const tone = m.problem ? 'bg-destructive' : m.endsAt ? 'bg-warning' : 'bg-success'
  return (
    <li>
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 hover:bg-muted/40">
        <div className="min-w-48 flex-1">
          <p className="flex min-w-0 items-center gap-2">
            {alone ? <span className="truncate font-medium" title={m.email}>{m.email}</span> : <button type="button" aria-expanded={open} onClick={onOpen} title={m.email} className="truncate font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">{m.email}</button>}
            {m.main && !alone && <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs leading-5 text-muted-foreground" title="Email to someone new goes out from here">Main</span>}
          </p>
          <p className="flex items-start gap-1.5 text-[13px] text-pretty text-muted-foreground"><span aria-hidden className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', tone)} />{text}</p>
        </div>
        {(m.fix || m.endsAt) && <div className="relative z-10 flex flex-wrap gap-2">
          {m.endsAt && <PublishApp />}
          {m.fix === 'sign_in' || (m.endsAt && !m.fix) ? <Button size="sm" variant={m.fix ? 'default' : 'outline'} onClick={() => openGoogle({ account: m.id, email: m.email })}>Sign in again</Button> : m.fix ? <Button asChild size="sm" variant="outline"><a href={m.fix.url} target="_blank" rel="noreferrer">{m.fix.label}</a></Button> : null}
        </div>}
        {!alone && <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />}
      </div>
      {open && (
        <div className="space-y-4 border-t px-3.5 py-4">
          <AccountUses account={m} />
          <div className="flex flex-wrap items-center gap-2">
            <p className="w-full text-[13px] text-muted-foreground sm:mr-auto sm:w-auto">{m.lastSyncAt ? `Last checked ${ago(m.lastSyncAt)}` : 'Not checked yet'}</p>
            <Button size="sm" variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>{check.isPending && <Spinner />}Check now</Button>
            {!m.main && <Button size="sm" variant="outline" title="Email to someone new goes out from the main account" onClick={() => void patchMailbox(m.id, { main: true })}>Make it the main one</Button>}
            <Disconnect account={m} />
          </div>
        </div>
      )}
    </li>
  )
}
