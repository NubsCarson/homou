import type { Availability } from './types.ts'

export type Role = 'owner' | 'admin' | 'member'
export type Sees = 'all' | 'open' | 'own'
/** `guest`: somebody else looks through them (See it as). Then nothing personal is there. */
export type Eyes = { id: string; sees: Sees; guest?: true }

export const RIGHTS = {
  calls: 'Call people', ai: 'Use AI', reports: 'See reports', give: 'Give things to teammates',
  // Off for members. One that is added later starts off as well, and admins get a notice that it is there.
  delete: 'Delete and merge', export: 'Export', import: 'Import', bulk: 'Write to many people at once', automations: 'Automations and AI agents', setup: 'Pipelines, fields, templates, calendars and website chat', leads: 'Find leads',
} as const
export type Right = keyof typeof RIGHTS
/** What a member may do until somebody changes it. Owners and admins may do all of it, always. */
export const MEMBER_RIGHTS: readonly Right[] = ['calls', 'ai', 'reports', 'give']

export type MemberLite = { id: string; name: string; color: string; photoId: string | null; status: 'invited' | 'active' | 'paused' | 'leaving' | 'left'; away: boolean }
export type MemberView = MemberLite & {
  email: string | null; phone: string | null; role: Role; sees: Sees; rights: Record<Right, boolean>
  numbers: string[]; number: string | null; mailboxes: string[]; mailboxId: string | null
  timezone: string | null; hours: Availability | null; daysOff: { from: string; to: string }[]; awayUntil: number | null
  signature: string; ringPhone: boolean; notices: Notices; lastSeenAt: number | null; joinedAt: number | null; twoStep: boolean; todo: string[]
}
export type Me = MemberView & {
  alone: boolean; team: MemberLite[]; door: 'home' | 'team'; online: boolean
  /** Looking at it as somebody else. Nothing can be changed then. */
  lookingAs: { id: string; name: string } | null
}

/** Whom a step, a notice or a question is for. */
export type Who = { kind: 'assigned' | 'deal' | 'host' | 'followers' | 'admins' | 'everyone' } | { kind: 'members'; ids: string[] } | { kind: 'field'; path: string }
export type Share = { id: string; share: number; priority?: 1 | 2 | 3 }
/** Who somebody new, a contact or a meeting goes to. `path`: an own field of the type Teammate, or `call.answered_by`. */
export type Give = { kind: 'member'; id: string } | { kind: 'shared'; people: Share[]; skipAway: boolean } | { kind: 'field'; path: string } | { kind: 'nobody' }
/** Who a message goes out from. `usual` is the rule from before there was a team. */
export type SendAs = { kind: 'usual' } | { kind: 'assigned'; otherwise: 'usual' | 'skip' | { id: string } } | { kind: 'member'; id: string; otherwise: 'usual' | 'skip' }
export type CalendarTeam = {
  mode: 'one' | 'shared' | 'together'; people: (Share & { place?: string })[]; shareBy: 'free' | 'even'
  /** The contact's own person first. */
  assignedFirst: boolean
  /** Whoever is booked becomes their person, never over somebody else. */
  assignContact: boolean
  /** Moved by the guest: same person. */
  keepPerson: boolean
  guestPicks: boolean
}
export type NoticeKind = 'given' | 'message' | 'task' | 'meeting' | 'mention' | 'question' | 'trouble' | 'summary'
export type Notices = Partial<Record<NoticeKind, { crm?: boolean; email?: boolean; text?: boolean }>>
export type Leaving = { to: Give; mailbox: 'keep' | 'disconnect'; messages: 'send' | 'stop'; todo: ('automations' | 'messages' | 'meetings' | 'numbers' | 'page' | 'mailbox')[]; problem?: string }
/** Sent along when something is saved as a whole. */
export type Stale = { by: string; at: number }
