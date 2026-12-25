import { useMutation } from '@tanstack/react-query'
import { Plus, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import TextareaAutosize from 'react-textarea-autosize'
import { LOOKS, type AgentLook, type AgentTemplate, type AgentView } from '@shared/ai'
import type { AgentToolSetting } from '@shared/types'
import { StartCard } from '@/components/app/start-card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useNames } from '@/features/workflows/data'
import { api } from '@/lib/api'
import { LONG } from './action-view'
import { AgentFace } from './agent-face'
import { startsText } from './agent-text'
import { useAgents, useAgentTemplates, useAiConnected } from './data'
import { AiNotice, asProblem, NOT_CONNECTED } from './notice'

/** What an empty agent may do. It can write things down by itself, and asks before anything you would want to see first. */
const START: AgentToolSetting[] = [...['create_task', 'add_note', 'add_tag', 'set_do_not_disturb', 'notify_owner'].map(name => ({ name, mode: 'auto' as const })), ...['send_sms', 'send_email', 'book_appointment', 'update_contact', 'update_opportunity'].map(name => ({ name, mode: 'ask' as const }))]

/** The robot on a ready-made one is the one you get, unless you have it already. */
const faceOf = (i: number): AgentLook => ({ color: i % LOOKS.colors, face: (i * 5) % LOOKS.faces })

/** Three ways to get an agent: say what you want, start from a ready one, or start empty. It always begins turned off. */
export function NewAgent() {
  const navigate = useNavigate()
  const connected = useAiConnected()
  const { data: templates } = useAgentTemplates(), names = useNames(), { data: agents } = useAgents()
  const [wish, setWish] = useState('')
  const make = async (t: Partial<AgentTemplate> & { look?: AgentLook }) => {
    const { key: _, ...rest } = t
    const agent = await api.post<AgentView>('/ai/agents', { name: 'New agent', ...rest })
    void navigate(`/agents/${agent.id}?tab=setup`)
  }
  const create = useMutation({ mutationFn: make })
  const draft = useMutation({ onError: () => {}, mutationFn: async () => make(await api.post<AgentTemplate>('/ai/agents/draft', { prompt: wish.trim() })) })
  const busy = create.isPending || draft.isPending
  return (
    <div className="space-y-6">
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); if (wish.trim() && !busy) draft.mutate() }}>
        <label htmlFor="agent-wish" className="flex items-center gap-1.5 text-[13px] font-medium"><Sparkles className="size-3.5 text-brand" />Say what it should do</label>
        {connected === false ? <AiNotice problem={NOT_CONNECTED} use="have agents written for you" className="rounded-lg border px-3 py-2.5" /> : (
          <>
            <TextareaAutosize id="agent-wish" minRows={2} maxRows={8} disabled={draft.isPending} placeholder="For example: when someone misses their appointment, text them a kind note and offer two new times" value={wish} onChange={e => setWish(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} className={LONG} />
            {draft.isError && <AiNotice problem={asProblem(draft.error)} use="have agents written for you" onRetry={() => draft.mutate()} className="rounded-lg border p-3" />}
            <div className="flex items-start gap-3"><p className="flex-1 text-xs text-muted-foreground">You check it before it does anything.</p><Button type="submit" size="sm" disabled={!wish.trim() || busy}>{draft.isPending ? <><Spinner />Building</> : 'Build it'}</Button></div>
          </>
        )}
      </form>
      <section aria-labelledby="agent-ready" className="space-y-2">
        <div className="flex items-center justify-between gap-2"><h3 id="agent-ready" className="text-[13px] font-medium">Or start from one of these</h3><Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" disabled={busy} onClick={() => create.mutate({ tools: START })}><Plus />Start empty</Button></div>
        <div className="grid gap-2 sm:grid-cols-2">
          {!templates ? [0, 1, 2, 3].map(i => <Skeleton key={i} className="h-20" />) : templates.map((t, i) => <StartCard key={t.key} face={<AgentFace look={faceOf(i)} className="size-11" />} name={t.name} description={t.description} note={startsText(t, names)} disabled={busy} onClick={() => create.mutate({ ...t, look: agents?.some(a => a.look.color === faceOf(i).color && a.look.face === faceOf(i).face) ? undefined : faceOf(i) })} />)}
        </div>
      </section>
    </div>
  )
}
