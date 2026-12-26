import { useMutation, useQuery } from '@tanstack/react-query'
import { Pause, Play, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { ManyView } from '@shared/views'
import { PersonName } from '@/components/app/person'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { useMay } from '@/features/records/assign'
import { api } from '@/lib/api'
import { dateTime, plural } from '@/lib/format'

/** Texts and emails to many people that are still going out. */
export function useGoingOut() { const may = useMay(); return useQuery({ queryKey: ['messages', 'going'], queryFn: () => api.get<ManyView[]>('/contacts/message/going'), enabled: may('bulk') }).data ?? [] }

/** How far one of them is, with a way to pause or stop it. */
export function GoingOut({ many: m }: { many: ManyView }) {
  const confirm = useConfirm(), what = m.channel === 'sms' ? 'text' : 'email', out = m.total - m.left - m.failed
  const change = useMutation({ mutationFn: (to: 'pause' | 'go' | 'stop') => api.post<{ stopped: number }>(`/contacts/message/going/${m.id}`, { do: to }), onSuccess: (r, to) => { if (to === 'stop') toast(`Stopped. ${plural(r.stopped, 'person gets', 'people get')} nothing`) } })
  const stop = async () => {
    // Nobody else gets it while you read the question.
    if (!m.paused) change.mutate('pause')
    if (await confirm({ title: `Stop this ${what}?`, description: `${plural(m.left, 'person has', 'people have')} not got it yet, and will not. ${out ? `It went out to ${plural(out, 'person', 'people')} already.` : ''}`.trim(), action: 'Stop it', destructive: true })) change.mutate('stop')
    else if (!m.paused) change.mutate('go')
  }
  // A gap of more than a few minutes means the next ones wait for the morning.
  const late = !m.paused && m.next > Date.now() + 300_000
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-[13px]">
      <Users className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-40">
        <p><span className="font-medium">{m.paused ? 'Paused' : m.stuck ? 'Waiting' : 'Going out'}: {out.toLocaleString()} of {m.total.toLocaleString()}</span><span className="text-muted-foreground">{m.practice && ' · Practice, not sent'}{m.failed > 0 && ` · ${m.failed.toLocaleString()} did not go through`}{!m.paused && !m.stuck && ` · ${late ? `the next ${dateTime(m.next).replace(/^To/, 'to')}, ` : ''}done ${dateTime(m.doneAt).replace(/^To/, 'to')}`}{m.why && !m.stuck && ` · ${m.why}`}</span></p>
        {m.stuck && <p className="text-pretty text-warning">{m.why?.replace(/\.?( and try again| Try again in a minute)?\.?$/, '.')} The CRM tries again every minute, and nobody is left out.</p>}
        <p className="truncate text-muted-foreground">{m.text}</p>
      </div>
      <PersonName id={m.memberId} />
      <Button variant="outline" size="xs" disabled={change.isPending} onClick={() => change.mutate(m.paused ? 'go' : 'pause')}>{m.paused ? <><Play />Go on</> : <><Pause />Pause</>}</Button>
      <Button variant="ghost" size="xs" disabled={change.isPending} onClick={() => void stop()}>Stop</Button>
    </div>
  )
}
/** Above the list of contacts, where it was started. Nothing when nothing is going out. */
export function GoingOutStrip() {
  const all = useGoingOut()
  return all.length ? <div role="status" aria-label="Going out" className="max-h-32 shrink-0 divide-y overflow-y-auto border-b bg-muted/40 px-4">{all.map(m => <GoingOut key={m.id} many={m} />)}</div> : null
}
