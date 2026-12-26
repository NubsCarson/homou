import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, Check, CircleAlert, CircleCheck, Copy, FileJson, Info } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { GoogleAppView, GoogleStatus } from '@shared/views'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { useMe, usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Away, CopyLine, useConsole, useGoogle } from './google-sign-in'
import { addAddress, agentPrompt, consoleUrl, googleSteps, personalSteps, type GoogleStep, type Line } from './google-steps'

const textLink = 'rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50'
const words = (text: string) => text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <b key={i} className="font-medium text-foreground">{part}</b> : part))

function useSaveApp(onDone?: () => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { pasted?: string; clientId?: string; clientSecret?: string; personal?: boolean }) => api.post<GoogleAppView>('/google/app', input), onError: () => {},
    onSuccess: app => { qc.setQueryData<GoogleStatus>(['google', 'status'], old => old && { ...old, app }); onDone?.() },
  })
}

/** How far somebody is at Google. Kept, because it takes a while and a page can be loaded anew. `at`: the step that is open, '' for none. */
type Progress = { email?: string; done?: string[]; at?: string; short?: boolean }

/**
 * The Google app that every account signs in with, made once. One step is open at a time. Those that are known to be done fold up. `children` is the last
 * step, once the app is here: the way to one's own account. `replace` starts over with another app.
 */
export function GoogleSetup({ app, replace, onDone, onCancel, children }: { app: GoogleAppView; replace?: boolean; onDone?: () => void; onCancel?: () => void; children?: ReactNode }) {
  const { data: google } = useGoogle(), me = useMe(), [progress, setProgress] = usePref<Progress>(replace ? 'google_steps_next' : 'google_steps', {}), [typed, setTyped] = useState<string>()
  const here = app.ready && !replace, id = here ? app.clientId : null, short = here ? app.personal : !!progress.short
  const address = typed ?? progress.email ?? google?.email ?? me?.email ?? '', email = /^\S+@\S+\.\S+$/.test(address.trim()) ? address.trim() : ''
  const save = (now: Progress) => setProgress({ ...progress, email: typed?.trim() ?? progress.email, ...now })
  // A second app next to the first one needs a project of its own.
  const project = short ? 'personal-mode-app' : replace && app.clientId && !app.personal ? 'Homou 2' : 'Homou'
  const steps = (short ? personalSteps : googleSteps)({ email, project, redirectUri: app.redirectUri })
  // What the file and Google say. The rest is what somebody ticked off themselves.
  const { address: hasAddress, apis, published } = app.done, known: Partial<Record<GoogleStep['key'], boolean | null>> = here ? { project: true, apis, name: true, links: published || null, publish: published, client: hasAddress ?? true } : {}
  const done = progress.done ?? [], next = (after: string[]) => steps.find(s => !after.includes(s.key))?.key ?? 'bring'
  const [looking, setLooking] = useState(''), open = here ? looking : progress.at ?? next(done)
  const show = (key: string) => { const at = key === open ? '' : key; if (here) setLooking(at); else save({ at }) }
  const goOn = useRef(false), list = useRef<HTMLOListElement>(null)
  // The step above has folded up, so the next one is brought to where the eyes are.
  useEffect(() => {
    if (!goOn.current) return
    goOn.current = false
    const title = list.current?.querySelector<HTMLElement>('[aria-expanded=true]')
    title?.focus({ preventScroll: true })
    title?.closest('li')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [open])
  const finish = (key: string) => { const all = [...new Set([...done, key])]; goOn.current = true; save({ done: all, at: next(all) }) }
  const choose = (short: boolean) => save({ short, done: [], at: undefined })
  return (
    <section className="max-w-3xl">
      {!here && (
        <div className="mb-3 space-y-5">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <div className="min-w-60 flex-1 space-y-1 text-pretty text-muted-foreground">
              <p>{words(short ? '**What you get:** your email and calendar in Homou, from one Gmail account.' : '**What you get:** your email and calendar in Homou, from as many Google accounts as you like.')}</p>
              <p>{words('**What it costs:** nothing. No card and no trial.')}</p>
              <p>{words('**Why it takes a while:** Google only lets in programs it knows. So you tell it about your Homou, once.')}{!short && ' It takes about 15 minutes.'}</p>
              <p>{words('**How it ends:** with a small file from Google. You drop it in here, and then you connect your own account.')}</p>
              <p className="pt-1">{short
                ? <>More than one inbox, now or later? <button type="button" className={textLink} onClick={() => choose(false)}>Take the longer way</button></>
                : <>Only one Gmail account, now and later? <button type="button" className={textLink} onClick={() => choose(true)}>There is a shorter way</button></>}</p>
            </div>
            {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
          </div>
          <Address hint={short ? 'Only this one gets in.' : 'You do all of this with one account. Other inboxes can join later.'} value={address} onChange={setTyped} onSave={() => { if (typed !== undefined) save({}) }} />
          <Agent prompt={agentPrompt(steps, { email, project, personal: short })} onCopied={() => save({ at: 'bring' })} />
          <h4 className="font-medium">Or do it yourself, click by click</h4>
        </div>
      )}
      <ol ref={list} className="space-y-1">
        {steps.map((s, i) => {
          const wrong = known[s.key] === false, fix = wrong && s.key === 'client' ? { ...s, ...addAddress(app.redirectUri) } : s
          return (
            <Step key={s.key} n={i + 1} title={s.title} done={known[s.key] ?? done.includes(s.key)} warn={wrong && WRONG[s.key]} open={wrong || open === s.key} onOpen={wrong ? undefined : () => show(s.key)}>
              {s.why && !wrong && <p className="text-muted-foreground">{words(s.why)}</p>}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Away about={`Open Google: ${s.title}`} href={consoleUrl(fix.path, id, email)}>{i || here ? 'Open the page' : 'Open Google'}</Away>{s.stay && !here && <p className="min-w-52 flex-1 text-[13px] text-pretty text-muted-foreground">{words(`Only if your page at Google is gone. Then the top left has to say **${project}**.`)}</p>}</div>
              <Lines lines={fix.lines} />
              {!wrong && <p className="flex items-start gap-2"><CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /><span>It worked when {words(s.worked)}</span></p>}
              {s.note && !wrong && <p className="flex items-start gap-2 text-[13px] text-muted-foreground"><Info aria-hidden className="mt-0.5 size-4 shrink-0" /><span>{words(s.note)}</span></p>}
              {!here && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1"><Button type="button" size="sm" onClick={() => finish(s.key)}>Done, next step</Button><p className="min-w-52 flex-1 text-[13px] text-muted-foreground">{words(s.next)}</p></div>}
            </Step>
          )
        })}
        <Step n={steps.length + 1} title="Bring the file here" done={here} open={open === 'bring'} onOpen={() => show('bring')}><Drop personal={short} onDone={() => { save({ at: undefined, ...(replace && { done: [] }) }); setLooking(''); onDone?.() }} /></Step>
        {here && children && <Step n={steps.length + 2} title="Connect your own account" done={false} open>{children}</Step>}
      </ol>
    </section>
  )
}
/** What is known to be wrong once the app is here. */
const WRONG: Partial<Record<GoogleStep['key'], string>> = {
  apis: 'One of them is still off. Turn both on, wait a minute, then connect again.',
  publish: 'Not published yet, so Google signs you out after 7 days. Publish it, then connect again.',
  client: 'Google does not know this address yet. Add it to your client and save, then go on.',
}

/** Every page at Google opens with this account. */
function Address({ value, hint, onChange, onSave }: { value: string; hint: string; onChange: (v: string) => void; onSave: () => void }) {
  const id = useId()
  return (
    <div className="max-w-sm space-y-1.5">
      <label htmlFor={id} className="block font-medium">Which Google account?</label>
      <Input id={id} type="email" autoComplete="email" spellCheck={false} placeholder="name@example.com" aria-describedby={`${id}-hint`} value={value} onChange={e => onChange(e.target.value)} onBlur={onSave} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} />
      <p id={`${id}-hint`} className="text-[13px] text-pretty text-muted-foreground">{hint}</p>
    </div>
  )
}

/** Hands all of it to an AI that can use a browser. */
function Agent({ prompt, onCopied }: { prompt: string; onCopied: () => void }) {
  const [last, setLast] = useState(''), [reading, setReading] = useState(false), copied = last === prompt
  const copy = async () => {
    try { await navigator.clipboard.writeText(prompt); setLast(prompt); onCopied() } catch { setReading(true); toast.error('Your browser did not let the CRM copy it. Select the text and copy it yourself.') }
  }
  return (
    <div className="rounded-lg border bg-muted/40 px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <Bot aria-hidden className="size-5 shrink-0" />
        <div className="min-w-52 flex-1">
          <h4 className="font-medium">Let your AI agent do it</h4>
          <p className="text-[13px] text-pretty text-muted-foreground">For an AI that can use your own browser, such as Claude or ChatGPT with their extension for Chrome.</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>{copied ? <Check className="text-success" /> : <Copy />}{copied ? 'Copy again' : 'Copy the instructions'}</Button>
      </div>
      {copied && (
        <div role="status" className="mt-3 border-t pt-3">
          <p className="mb-1.5 font-medium">Copied. Now:</p>
          <ol className="list-decimal space-y-1 pl-4.5 marker:text-muted-foreground marker:tabular-nums">
            <li>Open your AI in the browser where you use Google.</li>
            <li>Paste it there and send it.</li>
            <li>Stay close. It stops when Google wants a password or a yes to its rules.</li>
            <li>The last button and the download are yours, so the AI never sees the secret in the file.</li>
            <li>Drop the file in below, at “Bring the file here”.</li>
          </ol>
        </div>
      )}
      <button type="button" aria-expanded={reading} onClick={() => setReading(!reading)} className={cn(textLink, 'mt-2.5 text-[13px] font-normal text-muted-foreground hover:text-foreground')}>{reading ? 'Hide the instructions' : 'Read them first'}</button>
      {reading && <pre tabIndex={0} aria-label="Instructions for your AI agent" className="mt-2 max-h-72 overflow-y-auto rounded-md border bg-background p-3 font-sans text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">{prompt}</pre>}
    </div>
  )
}

/** One click a line, with the value to paste and what to do when it looks different. */
export function Lines({ lines }: { lines: Line[] }) {
  return (
    <ol className="space-y-2.5">
      {lines.map((l, i) => (
        <li key={i} className={cn(l.part && i > 0 && 'pt-1.5')}>
          {l.part && <p className="mb-2 border-b pb-1 text-[13px] text-muted-foreground">On the page: <b className="font-medium text-foreground">{l.part}</b></p>}
          <div className="flex gap-2">
            <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{i + 1}.</span>
            <div className="min-w-0 flex-1 text-pretty">
              <p className="wrap-anywhere">{words(l.do)}</p>
              {l.copy && <CopyLine text={l.copy} label={`Copy ${l.copy}`} />}
              {l.but && <div className="mt-1.5 space-y-1 border-l-2 pl-2.5 text-[13px] text-muted-foreground">{l.but.map(b => <p key={b}>{words(b)}</p>)}</div>}
            </div>
          </div>
        </li>
      ))}
    </ol>
  )
}

/** Without `onOpen` it stays open. */
function Step({ n, title, done, warn, open, onOpen, children }: { n: number; title: string; done: boolean; warn?: string | false; open: boolean; onOpen?: () => void; children: ReactNode }) {
  const inside = useId(), head = (
    <>
      <span className={cn('grid size-5 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums', done ? 'bg-success/15 text-success' : warn ? 'bg-destructive/10 text-destructive' : open ? 'bg-foreground text-background' : 'bg-muted')}>{done ? <Check aria-label="Done" className="size-3" /> : <span aria-hidden>{n}</span>}</span>
      <span className={cn('min-w-0 flex-1 leading-5 font-medium', !open && 'text-muted-foreground')}>{title}</span>
    </>
  )
  return (
    <li className="scroll-mt-6">
      <h4>{onOpen ? <button type="button" aria-expanded={open} aria-controls={inside} onClick={onOpen} className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-3 rounded-md px-1.5 py-1.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50">{head}</button> : <span className="flex items-center gap-3 py-1.5">{head}</span>}</h4>
      <div id={inside} hidden={!open}>{open && (
        <div className="space-y-4 pt-1 pb-5 sm:pl-8">
          {warn && <p className="text-[13px] text-pretty text-destructive">{warn}</p>}
          {children}
        </div>
      )}</div>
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
    <div className="max-w-lg space-y-2 text-[13px] text-muted-foreground">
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
  const id = useId(), at = useConsole(), save = useSaveApp(), [secret, setSecret] = useState('')
  return (
    <section className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-56 flex-1"><h3 className="font-medium">Google needs a new secret</h3><p className="text-[13px] text-pretty text-muted-foreground">The one that was saved does not work any more. Open your client, choose <b className="font-medium text-foreground">Add secret</b> and paste the new one here. Email and calendar wait until then.</p></div>
        <Away href={at(`auth/clients/${app.clientId ?? ''}`)}>Open client</Away>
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
