import { useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { api, showError } from '@/lib/api'
import { plural } from '@/lib/format'

/** For people who agreed somewhere the CRM did not see. Without it nothing automatic texts them. */
export function ConsentForList({ ids, open, onOpenChange }: { ids: string[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = useId(), [how, setHow] = useState(''), [marketing, setMarketing] = useState(false), ready = how.trim().length >= 10
  const save = useMutation({
    mutationFn: () => api.post<{ noted: number; had: number; stopped: number; declined: number; noPhone: number }>('/phone/registration/consent', { ids, how, marketing }), onError: showError,
    onSuccess: r => {
      toast.success(r.noted ? `Kept for ${plural(r.noted, 'person', 'people')}` : 'Nothing to add', { description: [r.had && `${r.had} had agreed already`, r.stopped && `${r.stopped} texted STOP and stay out`, r.declined && `${r.declined} left the box on your form empty and stay out`, r.noPhone && `${r.noPhone} without a phone number`].filter(Boolean).join(', ') || undefined })
      onOpenChange(false); setHow('')
    },
  })
  return (
    <Dialog open={open} onOpenChange={o => { if (!save.isPending) onOpenChange(o) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Did {ids.length === 1 ? 'this person' : `these ${ids.length.toLocaleString()} people`} agree to texts?</DialogTitle><DialogDescription>Nothing automatic texts people nobody asked. If they said yes somewhere else, write down where. It is kept with each of them as your proof.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (ready && !save.isPending) save.mutate() }}>
          <div className="space-y-1.5"><Label htmlFor={id}>Where and when did they agree?</Label><Textarea id={id} rows={2} autoFocus maxLength={500} placeholder="Signed the list at our open house on May 3" value={how} onChange={e => setHow(e.target.value)} /><p className="text-[13px] text-pretty text-muted-foreground">Only write what really happened. A list you bought or got from somebody else does not count, and carriers pause numbers for it.</p></div>
          <label className="flex w-fit items-center gap-2"><Switch size="sm" checked={marketing} onCheckedChange={setMarketing} />They agreed to offers too</label>
          <DialogFooter><Button type="button" variant="ghost" disabled={save.isPending} onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={!ready || save.isPending}>{save.isPending && <Spinner />}Yes, they agreed</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
