import { startBooking } from '../services/booking.ts'
import { startBlueboxSync } from './bluebox-sync.ts'
import { startPhone } from './twilio-sync.ts'
import { startGoogle } from './google-sync.ts'
import { startCloud } from './cloud.ts'
import { startMailboxes } from '../services/mailboxes.ts'
import { startWidget } from '../services/widget.ts'
import { startRegistration } from '../services/registration.ts'
import { resumeInboxChecks } from '../services/inbox-check.ts'
import { onDuty } from '../lib/duty.ts'

export function startProviders() {
  startPhone()
  startBlueboxSync()
  startGoogle()
  startBooking()
  startMailboxes()
  startWidget()
  startRegistration()
  onDuty(resumeInboxChecks)
  startCloud()
}
