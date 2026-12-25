import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { askLost, setDealStatus, useLosing } from './deals'

const COMMON = ['Too expensive', 'Bad timing', 'Did it themselves', 'Stopped replying', 'Not a good fit']

/** Asks why before marking a deal lost. Skip marks it lost without a reason; closing leaves the deal as it was. */
export function LostDialog() {
  const deal = useLosing(), onClose = () => askLost(null)
  // The name stays while the dialog fades out.
  const [last, setLast] = useState(deal)
  if (deal && deal !== last) setLast(deal)
  const [reason, setReason] = useState('')
  const { data: used = [] } = useQuery({ queryKey: ['opportunities', 'lost-reasons'], queryFn: () => api.get<string[]>('/opportunities/lost-reasons'), enabled: !!deal })
  const reasons = [...new Set([...used, ...COMMON])].slice(0, 7)
  const finish = (why: string | null) => { if (deal) setDealStatus(deal, 'lost', why); setReason(''); onClose() }
  return (
    <Dialog open={!!deal} onOpenChange={o => { if (!o) { setReason(''); onClose() } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="leading-snug">Why was {(deal ?? last)?.name} lost?</DialogTitle>
          <DialogDescription>Reasons add up in Reports, so you can see what to fix.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">{reasons.map(r => <Button key={r} variant="outline" size="sm" className="font-normal" onClick={() => finish(r)}>{r}</Button>)}</div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); finish(reason.trim() || null) }}>
          <Input aria-label="Another reason" placeholder="Something else" value={reason} onChange={e => setReason(e.target.value)} />
          <Button type="submit" variant={reason.trim() ? 'default' : 'ghost'}>{reason.trim() ? 'Mark lost' : 'Skip'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
