import { CircleAlert, ExternalLink, Info, KeyRound, Laptop, Terminal } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { COMPANIES, COMPANY, companyOf, priceWords, unfit, type CompanyKey, type CompanyState, type ModelsView } from '@shared/models'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { closest, connected, disconnect, shortName, switchTo, useConnect, useModels, useRefresh, useSignin } from '@/features/models/data'
import { lineOf } from '@/features/models/picker'
import { api } from '@/lib/api'
import { dateTime, plural } from '@/lib/format'
import { cn } from '@/lib/utils'

/** The inside of the card of one AI company: connect it, or see what it brings and how it is paid. */
export function AiCompany({ company }: { company: CompanyKey }) {
  const { data: view, error, refetch } = useModels(), [changing, setChanging] = useState(false)
  const state = view?.companies.find(c => c.key === company)
  if (error && !view) return <div className="flex items-center gap-3"><p className="flex-1 text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  if (!view || !state) return <div className="space-y-3" role="status" aria-label="Checking"><Skeleton className="h-16" /><Skeleton className="h-9 w-48" /></div>
  if (!state.connected) return <Setup state={state} />
  return (
    <div className="space-y-5">
      {state.problem && <Problem state={state} onChange={() => setChanging(true)} />}
      <Way state={state} view={view} changing={changing} setChanging={setChanging} />
      {changing && <div className="rounded-lg bg-muted/50 p-4"><Setup state={state} onDone={() => setChanging(false)} /></div>}
      <DefaultLine view={view} company={company} />
      <Models view={view} state={state} />
    </div>
  )
}

/** What is inside each of these cards, for the list in connections.tsx. */
export const AI_INSIDE = Object.fromEntries(COMPANIES.map(company => [company, () => <AiCompany company={company} />])) as Record<CompanyKey, () => ReactNode>

// ---- Connecting ----

const Why = ({ children }: { children: ReactNode }) => <p role="alert" className="flex items-start gap-1.5 text-[13px] text-pretty text-destructive"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />{children}</p>
function Setup({ state, onDone }: { state: CompanyState; onDone?: () => void }) {
  const { note } = COMPANY[state.key]
  if (state.key === 'ollama') return <WithOllama state={state} onDone={onDone} />
  const two = state.key === 'claude' || !!state.signin
  return (
    <div className="@container space-y-4">
      {note && <p className="flex items-start gap-2 text-[13px] text-pretty"><Info className="mt-0.5 size-3.5 shrink-0 text-warning" />{note}</p>}
      <div className={cn(two && 'grid gap-4 @lg:grid-cols-2 @lg:gap-6')}>
        {two && <WithSignin state={state} onDone={onDone} />}
        <WithKey company={state.key} primary={!state.signin} beside={two} onDone={onDone} />
      </div>
    </div>
  )
}
const SIGNIN: Partial<Record<CompanyKey, { title: string; text: string; button: string }>> = {
  claude: { title: 'Your Claude sign-in', text: "Uses the Claude plan you already pay for, so there is nothing extra to pay. Shares that plan's limits. Best for everyday use.", button: 'Use my Claude sign-in' },
  openai: { title: 'Your ChatGPT plan', text: "Uses the ChatGPT plan you already pay for, so there is nothing extra to pay. Shares that plan's limits. A page of OpenAI opens, where you say yes. OpenAI does not say whether it learns from this. To be safe, switch off 'Improve the model for everyone' in ChatGPT first, under Data controls.", button: 'Continue with ChatGPT' },
  openrouter: { title: 'Your OpenRouter account', text: 'A page of OpenRouter opens, where you say yes. The key is made for you, so there is nothing to copy.', button: 'Sign in with OpenRouter' },
}
function WithSignin({ state, onDone }: { state: CompanyState; onDone?: () => void }) {
  const connect = useConnect(state.key, onDone), open = useSignin(state.key), look = useRefresh(state.key), words = SIGNIN[state.key]!
  const go = state.signin === 'here' ? connect : open, using = state.mode === 'signin' && !state.problem
  return (
    <section className="flex flex-col items-start gap-2.5">
      <h5 className="flex items-center gap-2 font-medium"><Terminal className="size-4 text-muted-foreground" />{words.title}</h5>
      <p className="text-[13px] text-pretty text-muted-foreground">{words.text}</p>
      {using ? <p className="text-[13px]">In use now.</p> : state.signin ? (
        <Button disabled={go.isPending} onClick={() => (state.signin === 'here' ? connect.mutate({ mode: 'signin' }) : open.mutate())}>{go.isPending && <Spinner />}{connect.isPending ? 'Trying it out' : words.button}{state.signin === 'browser' && <ExternalLink />}</Button>
      ) : (
        <>
          <p className="text-[13px] text-pretty">Not found on this computer yet. It comes with Claude Code, a program from Anthropic. <a href="https://code.claude.com" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">Get Claude Code</a>, open a terminal, type <code className="rounded bg-muted px-1 py-0.5">claude</code>, sign in, then check again.</p>
          <Button variant="outline" size="sm" disabled={look.isPending} onClick={() => look.mutate(undefined, { onSuccess: v => { if (!v.companies.find(c => c.key === state.key)?.signin) toast('Still no sign-in found on this computer') } })}>{look.isPending && <Spinner />}Check again</Button>
        </>
      )}
      {open.isSuccess && !using && <p role="status" className="text-[13px] text-pretty text-muted-foreground">A page has opened. Say yes there, then come back. This changes by itself. <button type="button" className="font-medium text-foreground underline-offset-4 hover:underline" onClick={() => open.mutate()}>Open it again</button></p>}
      {go.isError && <Why>{go.error.message}</Why>}
    </section>
  )
}
function WithKey({ company, primary, beside, onDone }: { company: CompanyKey; primary: boolean; beside: boolean; onDone?: () => void }) {
  const id = useId(), { by, billed = `Billed by ${by} for what you use.`, keyUrl, billingUrl, keyLooks, steps } = COMPANY[company], connect = useConnect(company, onDone), [key, setKey] = useState('')
  return (
    <form className={cn('flex flex-col items-start gap-3', beside && '@max-lg:border-t @max-lg:pt-4 @lg:border-l @lg:pl-6')} onSubmit={e => { e.preventDefault(); if (key.trim() && !connect.isPending) connect.mutate({ mode: 'key', key: key.trim() }) }}>
      {beside && <h5 className="flex items-center gap-2 font-medium"><KeyRound className="size-4 text-muted-foreground" />An API key</h5>}
      <p className="text-[13px] text-pretty text-muted-foreground">{billed}</p>
      <Steps steps={steps} links={billingUrl && billingUrl !== keyUrl ? [[billingUrl, 'Open billing'], [keyUrl!, 'Open API keys']] : [[keyUrl!, 'Open it']]} />
      <label htmlFor={id} className="sr-only">{by} API key</label>
      <div className="flex w-full max-w-lg gap-2">
        <Input id={id} type="password" autoComplete="off" spellCheck={false} data-1p-ignore placeholder={keyLooks} value={key} onChange={e => { setKey(e.target.value); connect.reset() }} className="min-w-0 flex-1" />
        <Button type="submit" variant={primary && key.trim() ? 'default' : 'outline'} disabled={key.trim().length < 10 || connect.isPending}>{connect.isPending && <Spinner />}{connect.isPending ? 'Trying it out' : 'Connect'}</Button>
      </div>
      {connect.isError ? <Why>{connect.error.message}</Why> : <p className="text-xs text-pretty text-muted-foreground">It is tried once with a tiny question and kept on this computer.</p>}
    </form>
  )
}
/** What to do elsewhere, each with the page where it is done. */
function Steps({ steps, links }: { steps: string[]; links: [url: string, label: string][] }) {
  return (
    <ol className="space-y-2 text-[13px]">
      {steps.map((s, i) => <li key={s} className="flex min-h-6 items-start gap-2.5"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-medium text-muted-foreground tabular-nums">{i + 1}</span><span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 pt-0.5 text-pretty">{s}{links[i] && <Button asChild size="xs" variant="outline" className="-my-0.5"><a href={links[i][0]} target="_blank" rel="noreferrer">{links[i][1]}<ExternalLink /></a></Button>}</span></li>)}
    </ol>
  )
}
const OLLAMA = 'http://localhost:11434'
function WithOllama({ state, onDone }: { state: CompanyState; onDone?: () => void }) {
  const id = useId(), connect = useConnect('ollama', onDone), { steps, note } = COMPANY.ollama, [address, setAddress] = useState(state.address ?? '')
  return (
    <form className="flex flex-col items-start gap-3" onSubmit={e => { e.preventDefault(); connect.mutate({ mode: 'local', ...(address.trim() ? { address: address.trim() } : {}) }) }}>
      <Steps steps={steps} links={[['https://ollama.com/download', 'Get Ollama']]} />
      <p className="flex items-start gap-2 text-[13px] text-pretty text-muted-foreground"><Info className="mt-0.5 size-3.5 shrink-0" />{note}</p>
      <Button type="submit" disabled={connect.isPending}>{connect.isPending && <Spinner />}{connect.isPending ? 'Looking for it' : 'Connect'}</Button>
      {connect.isError && <Why>{connect.error.message}</Why>}
      <Collapsible className="w-full" defaultOpen={!!state.address && state.address !== OLLAMA}>
        <CollapsibleTrigger className="rounded text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">More options</CollapsibleTrigger>
        <CollapsibleContent className="space-y-1.5 pt-3"><label htmlFor={id} className="block text-[13px]">Where it answers, if you changed that</label><Input id={id} type="url" placeholder={OLLAMA} value={address} onChange={e => { setAddress(e.target.value); connect.reset() }} className="max-w-xs" /></CollapsibleContent>
      </Collapsible>
    </form>
  )
}

// ---- Once connected ----

/** Where you see how much of a plan is used up. */
const USAGE: Partial<Record<CompanyKey, string>> = { claude: 'https://claude.ai/settings/usage', openai: 'https://chatgpt.com/settings/usage' }
/** The same as "Test it" at the end of the card, which shows how it goes. An answer is what takes the problem away. */
const useTest = (company: CompanyKey) => useMutation({ mutationFn: () => api.post(`/connections/${company}/test`) })
/** What is wrong, in words, with the one thing that solves it. */
function Problem({ state: { key, problem, mode }, onChange }: { state: CompanyState; onChange: () => void }) {
  const connect = useConnect(key), again = useTest(key), { code, message, until } = problem!, credits = mode === 'key' ? COMPANY[key].billingUrl : USAGE[key]
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-destructive/10 px-3 py-2.5">
      <CircleAlert className="size-4 shrink-0 text-destructive" />
      <p className="min-w-48 flex-1 text-pretty">{message}{until ? ` It works again ${dateTime(until).replace(/^To/, 'to')}.` : ''}{connect.isError && connect.error.message !== message ? ` ${connect.error.message}` : ''}</p>
      {code === 'credits' && credits ? <Button asChild size="sm" variant="outline"><a href={credits} target="_blank" rel="noreferrer">Add credit<ExternalLink /></a></Button>
        : code === 'signin' && key === 'claude' ? <Button size="sm" disabled={connect.isPending} onClick={() => connect.mutate({ mode: 'signin' })}>{connect.isPending && <Spinner />}Connect again</Button>
        : code === 'key' || code === 'signin' ? <Button size="sm" variant="outline" onClick={onChange}>{code === 'key' ? 'Paste a new key' : 'Sign in again'}</Button>
        : <Button size="sm" variant="outline" disabled={again.isPending} onClick={() => again.mutate()}>{again.isPending && <Spinner />}Try now</Button>}
    </div>
  )
}
/** How it is connected stands at the top of the card, and here what that means. */
function Way({ state, view, changing, setChanging }: { state: CompanyState; view: ModelsView; changing: boolean; setChanging: (on: boolean) => void }) {
  const confirm = useConfirm(), { name, by } = COMPANY[state.key], Icon = state.mode === 'signin' ? Terminal : state.mode === 'local' ? Laptop : KeyRound
  const others = connected(view).filter(c => c.key !== state.key), next = view.uses.smart && companyOf(view.uses.smart) === state.key ? others[0] : undefined
  const leave = async () => {
    if (await confirm({ title: `Disconnect ${name}?`, description: !others.length ? 'Suggested replies, Ask AI and your agents stop until you connect an AI again. Nothing you have saved is lost.' : `${next ? `Everything that uses your default goes on with ${COMPANY[next.key].name}. ` : ''}Agents and automations that were told to use ${name} stop until you choose another model for them.`, action: 'Disconnect' })) void disconnect(state.key)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="mr-auto flex min-w-48 items-center gap-2 wrap-anywhere max-sm:w-full"><Icon className="size-4 shrink-0 text-muted-foreground" />{state.mode === 'signin' ? 'Nothing extra to pay. It shares the limits of your plan.' : state.mode === 'local' ? `It answers at ${state.address ?? OLLAMA}` : `Billed by ${by} for what you use`}</p>
      {state.mode === 'signin' && USAGE[state.key] && <Button asChild size="sm" variant="ghost"><a href={USAGE[state.key]} target="_blank" rel="noreferrer">Manage usage<ExternalLink /></a></Button>}
      <Button size="sm" variant="ghost" onClick={() => setChanging(!changing)}>{changing ? 'Keep it' : 'Change'}</Button>
      <Button size="sm" variant="ghost" onClick={() => void leave()}>Disconnect</Button>
    </div>
  )
}
/** Whether this is the one used by default, and the click that makes it that. */
function DefaultLine({ view, company }: { view: ModelsView; company: CompanyKey }) {
  const [busy, setBusy] = useState(false), used = view.uses.smart ? companyOf(view.uses.smart) : null, { name } = COMPANY[company]
  const more = <Link to="/settings/ai" className="font-medium text-foreground underline-offset-4 hover:underline">AI settings</Link>
  if (used === company) return <p className="text-[13px] text-pretty text-muted-foreground">{name} is your default. Which model is used for what, your monthly limit and more are in {more}.</p>
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-muted/50 px-3.5 py-3">
      <p className="min-w-52 flex-1 text-[13px] text-pretty text-muted-foreground">{used ? `${COMPANY[used].name} is your default. ` : ''}You can choose {name} for any chat, agent or step, or use it for everything. More in {more}.</p>
      {!view.companies.find(c => c.key === company)?.problem && closest(view, company) && <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); await switchTo(company); setBusy(false) }}>{busy && <Spinner />}Use for everything</Button>}
    </div>
  )
}
const FEW = 6
function Models({ view, state }: { view: ModelsView; state: CompanyState }) {
  const [all, setAll] = useState(false), again = useRefresh(state.key), mine = view.models.filter(m => m.company === state.key), top = mine.filter(m => m.top)
  if (!mine.length) return <div className="flex items-center gap-3"><p className="flex-1 text-[13px] text-pretty text-muted-foreground">{state.key === 'ollama' ? 'No model is installed in Ollama yet. Download one there, then look again.' : 'Its list of models has not come in yet.'}</p><Button size="sm" variant="outline" disabled={again.isPending} onClick={() => again.mutate()}>{again.isPending && <Spinner />}Look again</Button></div>
  const few = (top.length ? top : mine).slice(0, FEW), shown = all ? mine.slice(0, 100) : few
  return (
    <div>
      <h5 className="font-medium">Models</h5>
      <ul className="mt-1 divide-y">
        {shown.map(m => <li key={m.id} className="flex items-baseline gap-4 py-2"><div className="min-w-0 flex-1"><p className="wrap-anywhere">{shortName(m)}</p><p className="text-[13px] text-pretty text-muted-foreground">{lineOf(m) || unfit(m, 'tools')}</p></div>{state.mode === 'key' && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{priceWords(m)}</span>}</li>)}
      </ul>
      {mine.length > few.length && <Button size="sm" variant="ghost" className="-ml-2.5 text-muted-foreground" onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : mine.length > 100 ? `Show 100 of ${mine.length} models` : `Show all ${plural(mine.length, 'model')}`}</Button>}
      {state.mode === 'key' && <p className="mt-1 text-xs text-pretty text-muted-foreground">Prices are a guide, for an ordinary question about your CRM. What a chat or an agent really used is shown with it.</p>}
    </div>
  )
}
