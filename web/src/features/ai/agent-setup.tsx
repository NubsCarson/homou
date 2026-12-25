import { useMutation } from '@tanstack/react-query'
import { BookOpen, Briefcase, Clock, Gauge, Lightbulb, MessageCircleReply, Paperclip, ShieldCheck, Sparkles, Undo2, type LucideIcon } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import TextareaAutosize from 'react-textarea-autosize'
import type { AgentView } from '@shared/ai'
import type { AgentToolSetting } from '@shared/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { NameInput } from '@/features/contacts/name-input'
import { AskBox } from '@/features/knowledge/ask-box'
import { KINDS, useKnowledge } from '@/features/knowledge/data'
import { Sources, useOpenSource } from '@/features/knowledge/sources'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { LONG } from './action-view'
import { Autopilot, useAskAlone } from './agent-autopilot'
import { AgentAnswers, AgentVoice } from './agent-replies'
import { AgentShares } from './agent-shares'
import type { AgentPatch } from './agent-switch'
import { sendsAlone } from './agent-text'
import { AgentTools } from './agent-tools'
import { AgentWhen } from './agent-when'
import { ModelPicker } from '@/features/models/picker'
import { useAiConnected, usd } from './data'
import { AgentModelProblem } from './agent-model'
import { AiNotice, asProblem, NOT_CONNECTED } from './notice'
import { useAutoSave } from './use-auto-save'

type Save = (patch: AgentPatch) => Promise<boolean>
type Props = { agent: AgentView; onChange: Save }
export const SECTIONS: { key: string; label: string; icon: LucideIcon; hint: string; body: (p: Props) => ReactNode }[] = [
  { key: 'job', label: 'Job', icon: Briefcase, hint: 'What it is for and how it should go about it.', body: Job },
  { key: 'when', label: 'When it runs', icon: Clock, hint: 'What sets it to work.', body: ({ agent, onChange }) => <AgentWhen value={agent.trigger} onChange={trigger => void onChange({ trigger })} /> },
  { key: 'replies', label: 'How it replies', icon: MessageCircleReply, hint: 'How it sounds, and which messages it answers.', body: Replies },
  { key: 'knowledge', label: 'Knowledge', icon: BookOpen, hint: 'What it can look things up in. Only this agent uses what you add here.', body: Knowledge },
  { key: 'shares', label: 'What it may share', icon: Paperclip, hint: 'Files and links it can put in a message, and when. It cannot attach anything else.', body: ({ agent, onChange }) => <AgentShares value={agent.shares} onChange={shares => onChange({ shares })} /> },
  { key: 'tools', label: 'What it may do', icon: ShieldCheck, hint: 'Do it means by itself. Ask me means it waits under For review until you say yes.', body: Tools },
  { key: 'limits', label: 'Model and limits', icon: Gauge, hint: 'Which model it uses, and how much of it.', body: Limits },
]

export function AgentSetup({ agent, onChange, section, onSection }: Props & { section: string | null; onSection: (key: string) => void }) {
  const now = SECTIONS.find(s => s.key === section) ?? SECTIONS[0], Body = now.body
  return (
    <div className="@3xl:grid @3xl:grid-cols-[12rem_minmax(0,1fr)]">
      <nav aria-label="Setup" className="sticky top-10 hidden self-start p-3 @3xl:block">
        {SECTIONS.map(({ key, label, icon: Icon }) => <button key={key} type="button" aria-current={key === now.key ? 'page' : undefined} onClick={() => onSection(key)} className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50', key === now.key && 'bg-accent font-medium')}><Icon className="size-4 text-muted-foreground" />{label}</button>)}
      </nav>
      <div className="mx-auto w-full max-w-2xl space-y-7 px-4 pt-4 pb-16 md:px-6">
        <Autopilot agent={agent} onChange={onChange} />
        <Select value={now.key} onValueChange={onSection}>
          <SelectTrigger aria-label="Part of the setup" className="w-full @3xl:hidden"><SelectValue /></SelectTrigger>
          <SelectContent>{SECTIONS.map(s => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
        </Select>
        <section key={now.key} aria-label={now.label} className="@container">
          <h2 className="text-base font-semibold tracking-tight">{now.label}</h2>
          <p className="mb-4 text-[13px] text-pretty text-muted-foreground">{now.hint}</p>
          <Body agent={agent} onChange={onChange} />
        </section>
      </div>
    </div>
  )
}
const Part = ({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) => <div><h3 className="font-medium">{title}</h3>{hint && <p className="text-[13px] text-pretty text-muted-foreground">{hint}</p>}<div className="mt-2.5">{children}</div></div>

// ---- Job ----

function Job({ agent, onChange }: Props) {
  return (
    <div className="space-y-5">
      <div className="-mx-2">
        <NameInput value={agent.name} label="Name" onSave={name => void onChange({ name })} className="h-9 w-full text-lg font-semibold tracking-tight md:text-lg" />
        <Description value={agent.description ?? ''} onSave={description => void onChange({ description: description || null })} />
      </div>
      <Instructions value={agent.instructions} onSave={instructions => onChange({ instructions })} />
    </div>
  )
}
function Description({ value, onSave }: { value: string; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return <TextareaAutosize aria-label="Description" placeholder="One line on what it is for" value={draft ?? value} onChange={e => setDraft(e.target.value.replace(/\n/g, ' '))} onBlur={() => { if (draft !== null && draft.trim() !== value) onSave(draft.trim()); setDraft(null) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} className="block w-full resize-none rounded-md border border-transparent bg-transparent px-2 py-0.5 text-muted-foreground outline-none hover:border-input focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" />
}
/** Lines people forget, which decide whether an agent is safe to leave alone. */
const LINES = ['If there is nothing useful to do, do nothing.', 'If you are not sure, notify me instead of answering.', 'Never talk about prices or discounts.', 'Send at most one message.', 'Do nothing if I wrote to them in the last two days.']
const IMPROVE = 'This is not a message but a job description for an AI agent in a CRM. Rewrite it as clear steps in plain words, one per line, spoken to the agent, without headings. Keep every fact and rule the owner wrote, and say what tools do in plain words instead of naming them. When the owner said nothing about when to do nothing or when to hand over to them, add one sensible line for each. Only write lines the agent can follow, and nothing about what is missing. Do not add prices, promises or tasks the owner did not ask for. Under 150 words.'
function Instructions({ value, onSave }: { value: string; onSave: (text: string) => Promise<boolean> }) {
  const id = useId()
  const connected = useAiConnected()
  const { text, type, done, replace } = useAutoSave(value, onSave)
  const [before, setBefore] = useState<string | null>(null)
  const improve = useMutation({
    onError: () => {},
    mutationFn: () => (connected === false ? Promise.reject(Object.assign(new Error(''), NOT_CONNECTED)) : api.post<{ text: string }>('/ai/rewrite', { text, how: IMPROVE })),
    onSuccess: r => { setBefore(text); replace(r.text) },
  })
  const add = (line: string) => replace(text.trim() ? `${text.trimEnd()}\n${line}` : line)
  const missing = LINES.filter(l => !text.includes(l))
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block font-medium">Instructions</label>
      <TextareaAutosize id={id} minRows={8} maxRows={26} readOnly={improve.isPending} placeholder={'Write it the way you would tell a new assistant. For example:\n\nWelcome the new lead with one short text.\nAsk what they need help with.\nIf they already wrote to us, do nothing.'} value={text} onChange={e => type(e.target.value)} onBlur={done} className={cn(LONG, improve.isPending && 'animate-pulse')} />
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="outline" disabled={!text.trim() || improve.isPending} onClick={() => improve.mutate()}>{improve.isPending ? <Spinner /> : <Sparkles className="text-brand" />}{improve.isPending ? 'Improving' : 'Improve with AI'}</Button>
        {before !== null && !improve.isPending && <Button size="sm" variant="ghost" onClick={() => { replace(before); setBefore(null) }}><Undo2 />Back to mine</Button>}
        {missing.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" className="text-muted-foreground"><Lightbulb />Add a rule</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-80">{missing.map(l => <DropdownMenuItem key={l} onSelect={() => add(l)}>{l}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {improve.isError && <AiNotice problem={asProblem(improve.error)} use="improve instructions" onRetry={() => improve.mutate()} className="rounded-lg border p-3" />}
    </div>
  )
}

// ---- The rest ----

function Replies(p: Props) {
  const { trigger } = p.agent
  return (
    <div className="space-y-8">
      <AgentVoice {...p} />
      {trigger.type === 'event' && trigger.event === 'customer_replied' ? <Part title="Which messages it answers"><AgentAnswers {...p} /></Part>
        : <p className="text-[13px] text-pretty text-muted-foreground">Which messages it answers is asked here once it runs "When someone replies". Change that under When it runs.</p>}
    </div>
  )
}
function Knowledge({ agent }: Props) {
  const { mine, company } = useKnowledge(agent.id), { open } = useOpenSource()
  if (!mine || !company) return <Skeleton className="h-40" />
  return (
    <div className="space-y-8">
      <Sources sources={mine} agentIds={[agent.id]} empty="Give it what it needs to answer well: your help center, a price list, the code of your product, or a note with the answers you like to give." />
      <Part title="Everyone knows this too" hint={<>From <Link to="/settings/knowledge" className="font-medium text-foreground underline-offset-4 hover:underline">Company knowledge</Link>. Every agent uses it.</>}>
        {!company.length ? <p className="text-muted-foreground">Nothing yet.</p> : <ul className="flex flex-wrap gap-1.5">{company.map(k => { const { icon: Icon } = KINDS[k.kind]; return <li key={k.id}><button type="button" onClick={() => open(k.id)} title={k.enabled ? k.title : `${k.title} is switched off`} className={cn('flex h-7 max-w-60 items-center gap-1.5 rounded-md border px-2 text-[13px] outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50', !k.enabled && 'text-muted-foreground line-through')}><Icon className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{k.title}</span></button></li> })}</ul>}
      </Part>
      {mine.length + company.length > 0 && <AskBox agentId={agent.id} onOpen={open} />}
    </div>
  )
}
function Tools({ agent, onChange }: Props) {
  const ask = useAskAlone(agent)
  // The same question as the switch above, wherever messages are let go.
  const change = async (tools: AgentToolSetting[]) => { if (sendsAlone({ tools }).length <= sendsAlone(agent).length || await ask()) void onChange({ tools }) }
  return <AgentTools value={agent.tools} onChange={tools => void change(tools)} />
}

function Limits({ agent, onChange }: Props) {
  // Says what the limit means in runs, once there is something to go by.
  const { runsThisMonth: runs, spentThisMonthUsd: spent, monthlyCapUsd: cap } = agent, more = cap && spent && runs > 2 ? Math.max(0, Math.floor((cap - spent) / (spent / runs))) : null
  return (
    <div className="space-y-8">
      <Part title="Which model it uses" hint="The default is right for most jobs, such as answering people. A quick one is enough for sorting, tagging and simple notes.">
        <ModelPicker value={agent.model} onChange={model => void onChange({ model })} follows={['smart', 'fast']} className="max-w-sm" />
        <AgentModelProblem agent={agent} className="mt-3" />
      </Part>
      <Part title="How much it may use">
        <div className="grid gap-5 @lg:grid-cols-2">
          <Limit label="Most per month" prefix="$" value={agent.monthlyCapUsd} min={0} max={10_000} onSave={monthlyCapUsd => void onChange({ monthlyCapUsd })} hint={`${usd(agent.spentThisMonthUsd)} so far this month, in ${plural(agent.runsThisMonth, 'run')}, counted at API prices${more === null ? '' : `. At this rate it has room for about ${plural(more, 'more run', 'more runs')}`}. It stops for the month when it gets there. On a plan you already pay for nothing is billed, but this keeps one agent from using it all up. 0 means no limit.`} />
          <Limit label="Most steps in one run" value={agent.maxSteps} min={1} max={50} whole onSave={maxSteps => void onChange({ maxSteps })} hint="Each look-up or action is a step. When they are used up, it has to finish with what it knows. Keeps it from going in circles." />
        </div>
      </Part>
    </div>
  )
}
function Limit({ label, hint, value, min, max, prefix, whole, onSave }: { label: string; hint: string; value: number; min: number; max: number; prefix?: string; whole?: boolean; onSave: (n: number) => void }) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => { if (draft !== null && draft.trim() !== '' && !Number.isNaN(Number(draft))) { const n = Math.min(max, Math.max(min, whole ? Math.round(Number(draft)) : Number(draft))); if (n !== value) onSave(n) } setDraft(null) }
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      <div className="relative mt-1.5 w-28">{prefix && <span className="absolute inset-y-0 left-3 flex items-center text-muted-foreground">{prefix}</span>}<Input id={id} type="number" min={min} max={max} value={draft ?? value} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} className={cn(prefix && 'pl-6')} /></div>
      <p className="mt-1.5 text-[13px] text-pretty text-muted-foreground">{hint}</p>
    </div>
  )
}
