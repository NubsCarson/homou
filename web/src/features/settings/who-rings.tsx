import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { FIRST_ID, type Ring, type TeamSettings } from '@shared/team'
import type { PhoneLine, PhoneStatus } from '@shared/views'
import { PeopleSelect, PersonAvatar, usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SortableList, SortableRow } from '@/features/contacts/sortable'
import { api, showError } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { useMe } from '@/lib/queries'
import { useChange, usePhoneStatus } from './phone'

type How = 'one' | 'then' | 'together' | 'turns' | 'voicemail'
/** Twilio rings ten at once, and nobody waits longer than for five in a row. */
const AT_ONCE = 10, IN_ROW = 5
const only = (group: Ring[number] | undefined, id: string) => Array.isArray(group) && group.length === 1 && group[0] === id
/** What the saved plan is called on the screen. `home`: who rings when nobody said anything. */
export function howOf({ toVoicemail, ring, memberId }: Pick<PhoneLine, 'toVoicemail' | 'ring' | 'memberId'>, home: string): How {
  if (toVoicemail) return 'voicemail'
  if (!ring) return 'one'
  if (ring.length === 1) return 'together'
  return memberId && ring.length === 2 && only(ring[0], home) ? 'then' : 'turns'
}
const listOf = (ring: Ring) => [...new Set(ring.flatMap(g => (g === 'everyone' ? [] : g)))]

/** When somebody calls: who rings, one group after the other. The same for an admin and for whoever changes their own number. */
export function WhoRings({ line: l, id, disabled, onSave }: { line: PhoneLine; id?: string; disabled?: boolean; onSave: (patch: { ring?: Ring | null; toVoicemail?: boolean }) => void }) {
  const { team, by, callIt } = usePeople(), home = l.memberId ?? FIRST_ID, how = howOf(l, home), name = callIt(home) === 'You' ? 'you' : callIt(home), ring = l.ring ?? [[home]]
  // Two in a row can be called two things, so it stays what it was called here. Nobody chosen yet is not saved, or it would ring nowhere.
  const [mode, setMode] = useState<How | null>(null), [empty, setEmpty] = useState(false), fits = mode === 'turns' ? l.ring?.every(g => g !== 'everyone' && g.length === 1) : mode === 'together' && l.ring?.length === 1
  const now = mode && !l.toVoicemail && (empty || fits) ? mode : how, others = team.filter(p => p.id !== home && (p.status === 'active' || p.status === 'invited')).map(p => p.id)
  const save = (next: Ring | null) => { setEmpty(false); onSave({ ring: next, ...(l.toVoicemail && { toVoicemail: false }) }) }
  const choose = (next: How) => {
    setMode(next)
    if (next === 'voicemail') { setEmpty(false); onSave({ toVoicemail: true }) }
    else save(next === 'one' ? null : next === 'then' ? [[home], 'everyone'] : next === 'together' ? ['everyone'] : [home, ...others].slice(0, IN_ROW).map(p => [p]))
  }
  const atMost = (ids: string[], n: number, text: string) => { if (ids.length > n) toast(text); return ids.slice(0, n) }
  const group = now === 'then' ? ring[1] ?? [] : now === 'together' ? ring[0] ?? [] : []
  const none = () => { setMode(now); setEmpty(true) }
  const pick = (v: string[] | 'everyone') => {
    if (v !== 'everyone' && !v.length) return none()
    const some = v === 'everyone' ? v : atMost(v, AT_ONCE, 'Ten can ring at once. Everybody in the team rings ten at a time')
    save(now === 'then' ? [[home], some] : [some])
  }
  const row = now === 'turns' && !empty ? listOf(ring) : [], inRow = (ids: string[]) => (ids.length ? save(atMost(ids, IN_ROW, 'Five can ring one after the other').map(p => [p])) : none())
  const p = by(home), hint = now !== 'one' ? (now === 'voicemail' ? '' : 'Then voicemail.') : p?.status === 'invited' ? `${callIt(home)} has not joined yet, so it rings ${home === FIRST_ID || callIt(FIRST_ID) === 'You' ? 'you' : callIt(FIRST_ID)} until then.` : p?.away ? `${callIt(home)} ${callIt(home) === 'You' ? 'are' : 'is'} away, so callers get voicemail.` : 'Then voicemail.'
  return (
    <div className="max-w-72 space-y-2">
      <Select value={now} disabled={disabled} onValueChange={v => choose(v as How)}>
        <SelectTrigger id={id} aria-label={id ? undefined : 'When somebody calls'} className="w-full bg-background"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="one">Ring {name}</SelectItem>
          {l.memberId && <SelectItem value="then">Ring {name}, then others</SelectItem>}
          <SelectItem value="together">Ring several at once</SelectItem>
          <SelectItem value="turns">Ring one after the other</SelectItem>
          <SelectItem value="voicemail">Straight to voicemail</SelectItem>
        </SelectContent>
      </Select>
      {(now === 'then' || now === 'together') && <PeopleSelect aria-label={now === 'then' ? 'Then ring' : 'Ring'} className="bg-background" value={empty ? [] : group} onChange={pick} />}
      {now === 'turns' && <PeopleSelect aria-label="Ring one after the other" className="bg-background" everyone={false} value={row} onChange={v => inRow(v === 'everyone' ? others : v)} />}
      {row.length > 0 && (
        <SortableList ids={row} onReorder={inRow}>
          {row.map(id => <SortableRow key={id} id={id} label={by(id)?.name ?? ''} className="min-h-9 gap-2"><PersonAvatar id={id} /><span className="min-w-0 flex-1 truncate">{callIt(id) === 'You' ? 'You' : by(id)?.name}</span><Button type="button" variant="ghost" size="icon-xs" aria-label={`Take ${by(id)?.name} out`} className="text-muted-foreground/70" onClick={() => inRow(row.filter(x => x !== id))}><X /></Button></SortableRow>)}
        </SortableList>
      )}
      {empty ? <p className="text-[13px] text-muted-foreground">Choose who rings. Until then it stays as it was.</p> : hint && <p className="text-[13px] text-pretty text-muted-foreground">{hint}</p>}
      {now === 'one' && !l.memberId && others.length > 0 && <Button type="button" variant="link" size="sm" className="h-auto p-0 text-[13px] text-foreground" disabled={disabled} onClick={() => choose('together')}>Ring the team too</Button>}
    </div>
  )
}

const ASK = ['team', 'settings']
/**
 * Asked once, when the first teammate may take calls: until somebody answers, everybody's numbers ring the first person only. Draws nothing without a reason to ask, so
 * it can stand on any page of an admin.
 */
export function AskWhoRings() {
  const me = useMe(), { team, callIt } = usePeople(), admin = !!me && !me.alone && me.role !== 'member', qc = useQueryClient(), { data: status } = usePhoneStatus()
  const { data } = useQuery({ queryKey: ASK, queryFn: () => api.get<TeamSettings>('/team/settings'), enabled: admin })
  const lines = status?.lines.filter(l => data?.ask.ring.includes(l.number)) ?? [], here = team.some(p => p.id !== FIRST_ID && p.status === 'active')
  const line = useChange((sid: string) => api.patch<PhoneStatus>(`/phone/lines/${sid}`, { ring: ['everyone'] }))
  const answer = useMutation({
    mutationFn: async (all: boolean) => { if (all) for (const l of lines) await line.mutateAsync(l.sid); return api.patch<TeamSettings>('/team/settings', { asked: 'ring' }) },
    onSuccess: next => qc.setQueryData(ASK, next), onError: showError,
  })
  if (!admin || !here || !lines.length) return null
  return (
    <section aria-label="Who rings" className="space-y-3 rounded-lg border p-4">
      <p className="font-medium">Who should ring when somebody calls?</p>
      <p className="text-[13px] text-pretty text-muted-foreground">Calls to {lines.length > 3 ? `${lines.length} numbers` : new Intl.ListFormat('en').format(lines.map(l => l.label || phoneText(l.number)))} ring only {me.id === FIRST_ID ? 'you' : callIt(FIRST_ID)} so far. You can change it for each number at any time.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={answer.isPending} onClick={() => answer.mutate(true)}>Everybody in the team</Button>
        <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate(false)}>Leave it as it is</Button>
      </div>
    </section>
  )
}
