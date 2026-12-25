import { useId, useState } from 'react'
import { toast } from 'sonner'
import type { AppointmentNews } from '@shared/booking'
import type { AppointmentView } from '@shared/types'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { api, qs, showError } from '@/lib/api'

export type Tell = { on: boolean; body: string }
export type Change = { startAt?: number; cancelled?: boolean }
/** What they would be told. Null when Google tells them, or nobody can. Never in the way: without an answer it is as if there was nothing to tell. */
export const newsOf = (id: string, change: Change) => api.get<AppointmentNews | null>(`/appointments/${id}/news${qs(change)}`).catch(() => null)
/** On, unless a workflow says it already. */
export const startTell = (news: AppointmentNews): Tell => ({ on: !news.also, body: news.body })
export const firstName = (a: Pick<AppointmentView, 'contactName'>) => a.contactName?.split(' ')[0] || 'them'
export async function sendNews(a: Pick<AppointmentView, 'id' | 'contactName'>, news: AppointmentNews, tell: Tell) {
  try { const { simulated } = await api.post<{ simulated: boolean }>(`/appointments/${a.id}/tell`, { channel: news.channel, subject: news.subject, body: tell.body }); toast.success(simulated ? 'Practice message saved, not sent' : `${firstName(a)} was told by ${news.channel === 'sms' ? 'text' : 'email'}`) } catch (err) { showError(err) }
}

/** One tick, and the message it sends, ready to change. */
export function TellBox({ news, name, value, onChange }: { news: AppointmentNews; name: string; value: Tell; onChange: (tell: Tell) => void }) {
  const [tell, setTell] = useState(value), id = useId()
  const set = (patch: Partial<Tell>) => { const next = { ...tell, ...patch }; setTell(next); onChange(next) }
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3 text-left">
      <label htmlFor={id} className="flex items-center gap-2 font-medium"><Checkbox id={id} checked={tell.on} onCheckedChange={on => set({ on: on === true })} />Tell {name} by {news.channel === 'sms' ? 'text' : 'email'}</label>
      {news.also && <p className="text-[13px] text-pretty text-muted-foreground">Your automation "{news.also}" already writes to them about this.</p>}
      {tell.on && news.practice && <p className="text-[13px] text-pretty text-muted-foreground">This is practice: it is saved in the conversation, and {name} does not get it.</p>}
      {tell.on && <>{news.subject && <p className="truncate text-[13px] text-muted-foreground">{news.subject}</p>}<Textarea aria-label="Message" value={tell.body} onChange={e => set({ body: e.target.value })} className="max-h-56 min-h-24 text-[13px]" /></>}
    </div>
  )
}
