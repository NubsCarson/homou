import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, CircleAlert, FileJson } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import type { GoogleAppView, GoogleStatus } from '@shared/views'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Away, consoleUrl, CopyLine } from './google-sign-in'

/** One link does both, and offers to make a project when there is none. */
const ENABLE = 'apis/enableflow?apiid=gmail.googleapis.com,calendar-json.googleapis.com'
const b = (text: string) => <b className="font-medium text-foreground">{text}</b>
const textLink = 'rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50'

function useSaveApp(onDone?: () => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { pasted?: string; clientId?: string; clientSecret?: string; personal?: boolean }) => api.post<GoogleAppView>('/google/app', input), onError: () => {},
    onSuccess: app => { qc.setQueryData<GoogleStatus>(['google', 'status'], old => old && { ...old, app }); onDone?.() },
  })
}

/**
 * The Google app that every account signs in with, made once. Steps that are known to be done fold up. `children` is the last step, once the
 * app is here. `replace` starts over with another app.
 */
export function GoogleSetup({ app, replace, onDone, onCancel, children }: { app: GoogleAppView; replace?: boolean; onDone?: () => void; onCancel?: () => void; children?: ReactNode }) {
  const [short, setShort] = useState(app.personal && !replace), here = app.ready && !replace, id = here ? app.clientId : null
  const known = (key: keyof GoogleAppView['done']) => (here ? app.done[key] : null)
  const enable = (n: number, done: boolean | null, before: ReactNode) => (
    <Step n={n} title="Turn on Gmail and Calendar" done={done} fold={here && done !== false} action={<Away about="Open Google to turn on Gmail and Calendar" href={consoleUrl(ENABLE, id)}>Open</Away>} warn={done === false && 'One of them is still off. Turn both on, wait a minute, then connect again.'}>{before}</Step>
  )
  const address = known('address'), missing = address === false && 'The file does not have this address yet. Add it to your client and save, then go on.'
  const uri = <CopyLine text={app.redirectUri} label="Copy the address" />
  const bring = (n: number) => <Step n={n} title="Bring it here" done={here || null} fold={here}><Drop personal={short} onDone={onDone} /></Step>
  return (
    <section>
      <div className="mb-5 flex flex-wrap items-start gap-x-4 gap-y-2">
        <p className="min-w-60 flex-1 text-pretty text-muted-foreground">{short
          ? <>This lets in the one Gmail account that makes it, and no other. More inboxes later need <button type="button" className={textLink} onClick={() => setShort(false)}>the longer way</button>.</>
          : <>Your accounts sign in through a small Google app of your own. You make it once, for free, in about 10 minutes. {!here && !replace && 'A sign-in that is ready to click is only for companies Google has checked, and there is none behind this CRM. So Google warns you once about your own app. '}{!here && !replace && <>Only your own Gmail? <button type="button" className={textLink} onClick={() => setShort(true)}>There is a shorter way</button>.</>}</>}</p>
        {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
      <ol className="space-y-5">
        {short ? (
          <>
            <Step n={1} title="Make your app" done={address ?? (here || null)} fold={here && address !== false} warn={missing} action={<Away about="Open Google to make your app" href={here ? consoleUrl('auth/clients', id) : consoleUrl('auth/overview/personal')}>Open</Away>}>
              {missing ? <>Open your client, add this under {b('Authorized redirect URIs')} and choose {b('Save')}:{uri}</> : <>Sign in with the Gmail account you want to use. Google wants 2-Step Verification switched on for it first. Pick {b('Web application')} and add this address under {b('Authorized redirect URIs')}:{uri}
              <span className="mt-2 block">Then agree to the terms, choose {b('Continue')} and {b('Download JSON')}. Google shows the secret only this once.</span></>}
            </Step>
            {enable(2, known('apis'), <>Pick the project you just made, then choose {b('Next')} and {b('Enable')}.</>)}
            {bring(3)}
          </>
        ) : (
          <>
            {enable(1, known('apis'), <>Sign in with the account that should own the app. Google wants 2-Step Verification switched on for it first. Make a project when Google asks, with any name, then choose {b('Next')} and {b('Enable')}. Stay in that project for all steps.</>)}
            <Step n={2} title="Name it" done={here || null} fold={here} action={<Away about="Open Google to name it" href={consoleUrl('auth/overview', id)}>Open</Away>}>
              Choose {b('Get started')}, type any name without “Google” in it, and pick your own email address where it asks for one. Under Audience pick {b('External')}, so that every account can use it, and finish with {b('Create')}.
            </Step>
            <Step n={3} title="Publish it" done={known('published')} fold={here && known('published') !== false} warn={known('published') === false && 'Not published yet, so Google signs you out after 7 days.'} action={<Away about="Open Google to publish it" href={consoleUrl('auth/audience', id)}>Open</Away>}>
              {known('published') === false ? <>Choose {b('Publish app')}, then connect again.</> : <>Choose {b('Publish app')} and confirm. Otherwise Google signs you out every 7 days. What it says there about verification does not matter for an app of your own.</>}
            </Step>
            <Step n={4} title="Make the sign-in" done={address ?? (here || null)} fold={here && address !== false} warn={missing} action={<Away about="Open Google to make the sign-in" href={consoleUrl(here ? 'auth/clients' : 'auth/clients/create', id)}>Open</Away>}>
              {missing ? <>Open your client, add this under {b('Authorized redirect URIs')} and choose {b('Save')}:{uri}</> : <>Pick {b('Web application')}. Under {b('Authorized redirect URIs')} choose {b('Add URI')} and paste this address:{uri}<span className="mt-2 block">Then choose {b('Create')} and {b('Download JSON')}. Google shows the secret only this once.</span></>}
            </Step>
            {bring(5)}
          </>
        )}
        {here && children && <Step n={short ? 4 : 6} title="Connect your account" done={null}>{children}</Step>}
      </ol>
    </section>
  )
}
/** `done`: true is known to be right, false known to be wrong, and null is not known. A folded step is only its title. */
function Step({ n, title, done, fold, warn, action, children }: { n: number; title: string; done: boolean | null; fold?: boolean; warn?: string | false; action?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={cn('grid size-5 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums', done ? 'bg-success/15 text-success' : warn ? 'bg-destructive/10 text-destructive' : 'bg-muted')}>{done ? <Check aria-label="Done" className="size-3" /> : <span aria-hidden>{n}</span>}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-60 flex-1 space-y-1">
          <h4 className={cn('leading-5 font-medium', done && 'text-muted-foreground')}>{title}</h4>
          {warn && <p className="text-[13px] text-pretty text-destructive">{warn}</p>}
          {!fold && <div className="text-[13px] text-pretty text-muted-foreground">{children}</div>}
        </div>
        {action && !(fold && done) && <div className="flex flex-wrap gap-2">{action}</div>}
      </div>
    </li>
  )
}

/** Takes the file Google offers to download, dropped or chosen, or the two values by hand. */
function Drop({ personal, onDone }: { personal: boolean; onDone?: () => void }) {
  const id = useId(), save = useSaveApp(onDone), [over, setOver] = useState(false), [byHand, setByHand] = useState(false), [clientId, setClientId] = useState(''), [secret, setSecret] = useState('')
  const take = (file: File | undefined) => { if (file && !save.isPending) void file.slice(0, 20_000).text().then(pasted => save.mutate({ pasted, personal: personal || undefined })) }
  const ready = !!clientId.trim() && !!secret.trim(), whole = [clientId, secret].find(v => v.includes('{'))
  const error = save.error && <p role="alert" className="flex items-start gap-1.5 text-[13px] text-pretty text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{save.error.message}</p>
  if (byHand) return (
    <form className="max-w-lg space-y-3 pt-1 text-foreground" onSubmit={e => { e.preventDefault(); if ((ready || whole) && !save.isPending) save.mutate({ ...(whole ? { pasted: whole } : { clientId, clientSecret: secret }), personal: personal || undefined }) }}>
      <div className="space-y-1.5"><label htmlFor={`${id}-id`} className="font-medium">Client ID</label><Input id={`${id}-id`} autoFocus autoComplete="off" spellCheck={false} data-1p-ignore placeholder="1234567890-abc.apps.googleusercontent.com" value={clientId} onChange={e => { setClientId(e.target.value); save.reset() }} /></div>
      <div className="space-y-1.5"><label htmlFor={`${id}-secret`} className="font-medium">Client secret</label><Input id={`${id}-secret`} type="password" autoComplete="off" spellCheck={false} data-1p-ignore placeholder="GOCSPX-..." value={secret} onChange={e => { setSecret(e.target.value); save.reset() }} /></div>
      {error}
      <div className="flex gap-2"><Button type="submit" size="sm" variant={ready || whole ? 'default' : 'outline'} disabled={(!ready && !whole) || save.isPending}>{save.isPending && <Spinner />}Save</Button><Button type="button" size="sm" variant="ghost" onClick={() => { setByHand(false); save.reset() }}>Use the file</Button></div>
    </form>
  )
  return (
    <div className="max-w-lg space-y-2 pt-1">
      <label onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]) }}
        className={cn('flex cursor-pointer items-center gap-3 rounded-lg border border-dashed px-4 py-4 transition-colors hover:border-foreground/25 hover:bg-muted/40 has-focus-visible:border-ring has-focus-visible:ring-[3px] has-focus-visible:ring-ring/40', over && 'border-brand bg-brand-soft')}>
        <input type="file" accept=".json,application/json" className="sr-only" aria-label="The file from Google" disabled={save.isPending} onChange={e => { take(e.target.files?.[0]); e.target.value = '' }} />
        {save.isPending ? <Spinner className="size-5" /> : <FileJson className="size-5 shrink-0" />}
        <span className="min-w-0"><span className="block font-medium text-foreground">{save.isPending ? 'Asking Google about it' : 'Drop the file here, or choose it'}</span><span className="block wrap-anywhere">It is in your downloads and starts with client_secret_</span></span>
      </label>
      {error}
      <p>No file? <button type="button" className={textLink} onClick={() => { setByHand(true); save.reset() }}>Type the two values</button></p>
    </div>
  )
}

/** Google stopped taking the secret, so everything waits for a new one. */
export function NewSecret({ app, onReplace }: { app: GoogleAppView; onReplace: () => void }) {
  const id = useId(), save = useSaveApp(), [secret, setSecret] = useState('')
  return (
    <section className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-56 flex-1"><h3 className="font-medium">Google needs a new secret</h3><p className="text-[13px] text-pretty text-muted-foreground">The one that was saved does not work any more. Open your client, choose {b('Add secret')} and paste the new one here. Email and calendar wait until then.</p></div>
        <Away href={consoleUrl(`auth/clients/${app.clientId ?? ''}`, app.clientId)}>Open client</Away>
      </div>
      <form className="flex max-w-lg gap-2" onSubmit={e => { e.preventDefault(); if (secret.trim() && !save.isPending) save.mutate(secret.includes('{') ? { pasted: secret } : { clientId: app.clientId ?? '', clientSecret: secret }) }}>
        <Input id={id} type="password" autoComplete="off" spellCheck={false} data-1p-ignore aria-label="Client secret" placeholder="GOCSPX-..." className="min-w-0 flex-1 bg-background" value={secret} onChange={e => { setSecret(e.target.value); save.reset() }} />
        <Button type="submit" variant={secret.trim() ? 'default' : 'outline'} disabled={!secret.trim() || save.isPending}>{save.isPending && <Spinner />}Save</Button>
      </form>
      {save.error && <p role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{save.error.message}</p>}
      <p className="text-[13px] text-muted-foreground">Is the app gone? <button type="button" className={textLink} onClick={onReplace}>Make another one</button></p>
    </section>
  )
}
