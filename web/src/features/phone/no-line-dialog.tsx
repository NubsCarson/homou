import { PhoneOutgoing } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useNeed } from '@/features/needs/use-need'
import { phoneText } from '@/lib/format'
import type { DialTarget } from './phone-provider'

/** Calling still works before a phone line is set up: it goes through the person's own iPhone or Mac. */
export function NoLineDialog({ target, onClose, onCalled }: { target: DialTarget | null; onClose: () => void; onCalled: (target: DialTarget) => void }) {
  const need = useNeed('calls')
  return (
    <Dialog open={!!target} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Call {target?.name ?? phoneText(target?.phone)}</DialogTitle>
          <DialogDescription>{target?.name ? `${phoneText(target.phone)}. ` : ''}Calls in the CRM need {need.name}, so this opens the call on this computer or your phone. You can write down how it went afterwards.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => { onClose(); need.ask() }}>{need.action}</Button>
          <Button asChild><a href={`tel:${target?.phone}`} onClick={() => { if (target) onCalled(target); onClose() }}><PhoneOutgoing />Call from my phone</a></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
