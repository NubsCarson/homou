import type { MemberView } from '@shared/team'
import { ago, shortWhen } from '@/lib/format'

const MINUTE = 60_000
/** When somebody was last here, the shortest way. */
export function seenText(p: MemberView, isMe: boolean): string {
  if (isMe || (p.lastSeenAt && Date.now() - p.lastSeenAt < 2 * MINUTE)) return 'Here now'
  if (!p.lastSeenAt) return ''
  return Date.now() - p.lastSeenAt < 60 * MINUTE ? ago(p.lastSeenAt) : shortWhen(p.lastSeenAt)
}
/** What still keeps them from working, for an admin. Hours and a picture are up to them. */
export const GAPS = { sign_in: 'Mailbox signed out', mailbox: 'No mailbox', registration: 'Number not registered yet' } as const
export const gapOf = (p: MemberView, google: boolean) => (['sign_in', 'mailbox', 'registration'] as const).find(k => p.todo.includes(k) && (k !== 'mailbox' || google))
