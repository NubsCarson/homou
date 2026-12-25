import { Inbox } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { useApprovals } from './data'

/** A message to this person that still waits for a yes, so you do not answer them twice without knowing. */
export function WaitingDraft({ contactId, className }: { contactId: string; className?: string }) {
  const { data } = useApprovals('pending')
  const a = data?.find(x => x.contactId === contactId && (x.tool === 'send_sms' || x.tool === 'send_email'))
  if (!a) return null
  return (
    <div className={className}>
      <div className="flex items-center gap-2 text-[13px]">
        <Inbox className="size-3.5 shrink-0 text-brand" />
        <p className="min-w-0 flex-1 truncate"><span className="font-medium">{a.tool === 'send_sms' ? 'A text' : 'An email'} waits for your yes:</span> <span className="text-muted-foreground">{a.args.subject || a.args.body}</span></p>
        <Button asChild size="xs" variant="outline"><Link to="/review">Review</Link></Button>
      </div>
    </div>
  )
}
