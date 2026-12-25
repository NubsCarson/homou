import { format, isToday } from 'date-fns'
import type { MailboxView } from '@shared/campaigns'
import { endsText } from '@/features/settings/google-account'

export const DOT = { good: 'bg-success', watch: 'bg-warning', bad: 'bg-destructive', off: 'bg-muted-foreground/50' }
/** The one thing to know about a mailbox, and how serious it is. */
export function stateOf(m: MailboxView): { tone: keyof typeof DOT; text: string } {
  const ends = endsText(m)
  if (m.problem) return { tone: 'bad', text: m.problem }
  if (m.paused && m.pausedReason) return { tone: 'bad', text: m.pausedReason }
  if (ends) return { tone: 'watch', text: ends }
  if (m.paused) return { tone: 'off', text: 'Switched off. Answers still come in.' }
  if ((m.restUntil ?? 0) > Date.now()) return { tone: 'watch', text: `Google says it sent too much for now. The next try is ${format(m.restUntil!, isToday(m.restUntil!) ? "'at' h:mm a" : "EEEE 'at' h:mm a")}, by itself.` }
  if (m.healthNote) return { tone: m.health, text: m.healthNote }
  if (m.answersLost) return { tone: 'watch', text: `Answers go to ${m.replyTo}, where nobody counts them.` }
  return { tone: 'good', text: m.dns ? 'Healthy' : 'Connected' }
}
