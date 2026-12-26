import { LOOKING_RIGHTS, MEMBER_RIGHTS, RIGHTS, type AssignWhat, type Has, type Me, type MemberView, type Right, type Role, type Sees } from './team.ts'

/** `hasPassword`: they can sign in from somewhere else. */
export type MeNow = Me & { hasPassword: boolean }
/** Whoever is away: what waits for them, and what of theirs somebody else looks after meanwhile. */
export type Cover = { waiting: { appointments: number; tasks: number; contacts: number }; given: number }

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name
/** "kim.lee@example.com" is Kim Lee. Good enough to start with, and one click corrects it. */
export const nameFromEmail = (email: string) => email.split('@')[0].replace(/\+.*$/, '').split(/[._-]+/).filter(w => /\p{L}/u.test(w)).map(w => w[0].toUpperCase() + w.slice(1)).join(' ') || email

export type NewPerson = { name: string; email?: string }
const ADDRESS = /[^\s<>,;"'()]+@[^\s<>,;"'()]+\.[^\s<>,;"'()]+/
/** What somebody typed or pasted: addresses, "Kim Lee <kim@example.com>", or only names, one per line or with commas. */
export function readPeople(text: string): NewPerson[] {
  return text.split(/[\n,;]+/).flatMap((part): NewPerson[] => {
    // Several addresses with nothing but spaces in between.
    const found = part.match(new RegExp(ADDRESS, 'g')) ?? []
    if (found.length > 1) return found.map(e => ({ email: e.toLowerCase(), name: nameFromEmail(e) }))
    const email = found[0]?.toLowerCase(), name = part.replace(ADDRESS, '').replace(/[<>()"\t]+/g, ' ').replace(/\s+/g, ' ').trim()
    return email ? [{ email, name: name || nameFromEmail(email) }] : name && !name.includes('@') ? [{ name }] : []
  })
}

export const ROLES: Record<Role, string> = { member: 'Member', admin: 'Admin', owner: 'Owner' }
export const SEES: Record<Sees, string> = { all: "Everyone's contacts", open: 'Theirs and unassigned', own: 'Only theirs' }
/** In the order they are shown, and how each stands in a sentence. */
const SAYS: Record<Right, string> = {
  write: 'write', calls: 'call', ai: 'use AI', reports: 'see reports', give: 'give things to teammates', leads: 'find leads', bulk: 'write to many people at once', import: 'import', export: 'export', delete: 'delete and merge', automations: 'change automations and AI agents', setup: 'change pipelines, fields, templates, calendars and website chat',
}
export const RIGHTS_IN_ORDER = Object.keys(SAYS) as Right[]
export const rightLabel = (r: Right) => RIGHTS[r]
/** Without a comma before the last one, as everywhere else in the CRM. */
const and = new Intl.ListFormat('en-GB'), or = new Intl.ListFormat('en-GB', { type: 'disjunction' })
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
/** "Call, use AI and see reports". */
export const canSay = (rights: Right[]) => (rights.length ? capital(and.format(RIGHTS_IN_ORDER.filter(r => rights.includes(r)).map(r => SAYS[r]))) : 'Only write to people one by one')
/** What a new teammate may do, in one sentence instead of questions. */
export function sentence(who: string, several: boolean, { role, sees, rights }: { role: Role; sees: Sees; rights: Right[] }): string {
  const s = several ? '' : 's'
  if (role !== 'member') return `${who} see${s} everything and may do everything${role === 'admin' ? ', except connect accounts and make other admins' : ''}.`
  const what = { all: "everyone's contacts", open: `${several ? 'their' : 'their own'} contacts and the unassigned ones`, own: 'only their own contacts' }[sees]
  const may = RIGHTS_IN_ORDER.filter(r => rights.includes(r) && (rights.includes('write') || LOOKING_RIGHTS.includes(r))), can = and.format(may.map(r => SAYS[r]))
  if (!rights.includes('write')) return may.length ? `${who} see${s} ${what} and can ${can}, but not write to anybody or change anything.` : `${who} see${s} ${what}, and cannot write to anybody or change anything.`
  const not = (['delete', 'export', 'setup'] as const).filter(r => !rights.includes(r)).map(r => ({ delete: 'delete', export: 'export', setup: 'change settings' })[r])
  return `${who} see${s} ${what} and can ${can}${not.length ? `, but not ${or.format(not)}` : ''}.`
}
export const rightsOf = (p: Pick<MemberView, 'rights'>) => RIGHTS_IN_ORDER.filter(r => p.rights[r])
/** The way the server wants them: every one of them said. */
export const asRights = (list: readonly Right[]) => Object.fromEntries(RIGHTS_IN_ORDER.map(r => [r, list.includes(r)])) as Record<Right, boolean>
/** Only the ones that were ticked or unticked, so what was off along with "Write and change things" is there again with it. */
export const changedRights = (p: Pick<MemberView, 'rights'>, list: readonly Right[]) => Object.fromEntries(RIGHTS_IN_ORDER.filter(r => list.includes(r) !== p.rights[r]).map(r => [r, list.includes(r)])) as Partial<Record<Right, boolean>>
export { MEMBER_RIGHTS }

const counted = (parts: [n: number | undefined, one: string, many: string][]) => and.format(parts.filter(([n]) => n).map(([n, one, many]) => `${n!.toLocaleString('en-US')} ${n === 1 ? one : many}`))
/** "24 contacts, 3 tasks". */
export const itemsText = (n: Partial<Record<AssignWhat, number>>) => counted([[n.contacts, 'contact', 'contacts'], [n.companies, 'company', 'companies'], [n.opportunities, 'opportunity', 'opportunities'], [n.tasks, 'task', 'tasks'], [n.appointments, 'meeting', 'meetings']])
/** `who`: "you have", or "Lee has". */
export const clashText = (n: number, who: string) => (n ? `${n} meeting${n === 1 ? ' is' : 's are'} at a time when ${who} another one` : '')
/** What goes on by itself and is theirs or names them: "2 automations and 1 AI agent". */
export const namedText = (n: Pick<Has, 'automations' | 'agents' | 'calendars'>) => counted([[n.automations, 'automation', 'automations'], [n.agents, 'AI agent', 'AI agents'], [n.calendars, 'appointment type', 'appointment types']])
