import { useMutation } from '@tanstack/react-query'
import { Bot, Phone, Plus, Send, Sparkles, Trophy, UsersRound, Zap, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import TextareaAutosize from 'react-textarea-autosize'
import { DASHBOARD_TEMPLATES, TEAM_TEMPLATE } from '@shared/dashboard-templates'
import { useShell } from '@/components/app/shell'
import { StartCard } from '@/components/app/start-card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LONG } from '@/features/ai/action-view'
import { useAiConnected } from '@/features/ai/data'
import { AiNotice, NOT_CONNECTED } from '@/features/ai/notice'
import { useTeam } from '@/lib/queries'
import { createDashboard } from './data'

const ICONS: Record<string, LucideIcon> = { trophy: Trophy, send: Send, zap: Zap, bot: Bot, phone: Phone, users: UsersRound }

/** Say what you want to see and AI builds it, start from a ready page, or start empty. */
export function NewDashboard({ open, onClose, taken }: { open: boolean; onClose: () => void; /** Names that are in use. */ taken: string[] }) {
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>New dashboard</DialogTitle><DialogDescription className="sr-only">A page with the numbers you choose</DialogDescription></DialogHeader>
        <Ways onDone={onClose} taken={taken} />
      </DialogContent>
    </Dialog>
  )
}
function Ways({ onDone, taken }: { onDone: () => void; taken: string[] }) {
  const navigate = useNavigate(), { openAssistant } = useShell(), connected = useAiConnected(), ready = useTeam().length ? [TEAM_TEMPLATE, ...DASHBOARD_TEMPLATES] : DASHBOARD_TEMPLATES
  const [wish, setWish] = useState('')
  const free = (name: string) => { let n = 2, out = name; while (taken.includes(out)) out = `${name} ${n++}`; return out }
  const create = useMutation({ mutationFn: createDashboard, onSuccess: d => { onDone(); void navigate(`/reports/${d.id}`) } })
  const build = () => { const text = wish.trim(); if (!text) return; onDone(); openAssistant(`Build a dashboard: ${text}`) }
  return (
    <div className="space-y-6">
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); build() }}>
        <label htmlFor="dashboard-wish" className="flex items-center gap-1.5 text-[13px] font-medium"><Sparkles className="size-3.5 text-brand" />What do you want to see?</label>
        {connected === false ? <AiNotice problem={NOT_CONNECTED} use="have dashboards built for you" className="rounded-lg border px-3 py-2.5" /> : (
          <>
            <TextareaAutosize id="dashboard-wish" autoFocus minRows={2} maxRows={8} placeholder="For example: my cold email, with opens and replies per automation, and which mailbox does best" value={wish} onChange={e => setWish(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); build() } }} className={LONG} />
            <div className="flex items-start gap-3"><p className="flex-1 text-xs text-muted-foreground">Ask AI builds it next to you, and you can keep asking for changes.</p><Button type="submit" size="sm" disabled={!wish.trim()}>Build it</Button></div>
          </>
        )}
      </form>
      <section aria-labelledby="dashboard-ready" className="space-y-2">
        <div className="flex items-center justify-between gap-2"><h3 id="dashboard-ready" className="text-[13px] font-medium">Or start from one of these</h3><Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" disabled={create.isPending} onClick={() => create.mutate({ name: free('New dashboard') })}><Plus />Start empty</Button></div>
        <div className="grid gap-2 sm:grid-cols-2">{ready.map(t => <StartCard key={t.key} icon={ICONS[t.icon]} name={t.name} description={t.description} disabled={create.isPending} onClick={() => create.mutate({ name: free(t.name), range: t.range, widgets: t.widgets })} />)}</div>
      </section>
    </div>
  )
}
