import { CalendarClock } from 'lucide-react'
import { useState } from 'react'
import type { AppointmentView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { BookDialog } from '@/features/calendar/book-dialog'
import { toMs, type Args } from './action-view'

/** For a suggested time that is gone by now: the same booking, open on that day so another time is one click away. */
export function OtherTime({ args, contactId, onBooked }: { args: Args; contactId?: string | null; onBooked: (a: AppointmentView) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" size="xs" variant="outline" className="h-7" onClick={() => setOpen(true)}><CalendarClock />Pick another time</Button>
      <BookDialog open={open} onOpenChange={setOpen} contactId={args.contactId ?? contactId} calendarId={args.calendarId} title={args.title} day={toMs(args.startAt)} onBooked={onBooked} />
    </>
  )
}
