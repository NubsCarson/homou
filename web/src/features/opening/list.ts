import type { ConnectionKey } from '@shared/connections'
import { COMPANIES, isCompany, type CompanyKey } from '@shared/models'
import { lookUp } from '@shared/needs'
import type { AccountSettings } from '@shared/types'
import type { Look } from '@/lib/look'

/**
 * The scenes of the opening, in order. A new one is one entry here and its picture in scenes.tsx. `connect` stands for one scene per connection
 * that is needed for what somebody wants to do.
 */
const ORDER = ['name', 'business', 'look', 'about', 'pipeline', 'goals', 'connect', 'people'] as const
export type SceneKey = (typeof ORDER)[number] | 'all' | 'last'

/** The ones most people have an account with, and the one that has every other company in it. */
const FIRST: CompanyKey[] = ['claude', 'openai', 'openrouter']
/** Every company whose models the CRM can use. One of them is enough, so they share a scene, and each new one is in it by itself. */
export const AI = [...FIRST, ...COMPANIES.filter(c => !FIRST.includes(c))]
export type NeedKey = 'ai' | Exclude<ConnectionKey, CompanyKey>
/** The connections a scene is about. In the list of everything each one has a scene to itself. */
export const choicesOf = (key: string): readonly ConnectionKey[] => (key === 'ai' ? AI : [key as ConnectionKey])
export const needOf = (key: string): NeedKey => (isCompany(key) ? 'ai' : key as NeedKey)

/** What people want to do, what it needs, and which entries of the menu it is about. */
export const GOALS = [
  { key: 'customers', label: 'Keep track of customers', needs: [], menu: ['/contacts', '/companies', '/opportunities', '/tasks'] },
  { key: 'agents', label: 'Let AI agents work', needs: ['ai'], menu: ['/chat', '/agents', '/review'] },
  { key: 'email', label: 'Email and calendar', needs: ['google'], menu: ['/conversations', '/calendar'] },
  { key: 'texts', label: 'Texts and calls', needs: ['phone'], menu: ['/conversations'] },
  { key: 'booking', label: 'Booking links and website chat', needs: ['cloud'], menu: ['/calendar', '/conversations'] },
  { key: 'cold', label: 'Cold email', needs: ['google', 'cloud'], menu: ['/leads', '/workflows'] },
  { key: 'computers', label: 'Use it on several computers', needs: ['supabase'], menu: [] },
] as const satisfies readonly { key: string; label: string; needs: readonly NeedKey[]; menu: readonly string[] }[]
export type GoalKey = (typeof GOALS)[number]['key']

export const LOOKS = [
  { key: 'dark', label: 'Dark', theme: 'dark', glass: false }, { key: 'light', label: 'Light', theme: 'light', glass: false }, { key: 'glass', label: 'Glass', theme: 'dark', glass: true },
] as const satisfies readonly (Pick<Look, 'glass'> & { key: string; label: string; theme: 'dark' | 'light' })[]
export type LookKey = (typeof LOOKS)[number]['key']

export type Details = Pick<AccountSettings, 'ownerName' | 'businessName' | 'aboutBusiness' | 'timezone' | 'currency'>
/** Everything entered so far, kept in the CRM, so closing it in the middle loses nothing. */
export type Progress = { at: string; look: LookKey; goals: GoalKey[]; /** Wants to see every connection instead of the ones that fit. */ all: boolean; sample: boolean; details: Partial<Details> }
export const START: Progress = { at: ORDER[0], look: 'dark', goals: [], all: false, sample: true, details: {} }

/** What gives most at once comes first. */
const MOST: NeedKey[] = ['ai', 'google', 'phone', 'cloud', 'supabase', 'github']
export const needed = (goals: GoalKey[]) => MOST.filter(c => GOALS.some(g => goals.includes(g.key) && (g.needs as readonly NeedKey[]).includes(c)))
export const steps = (s: Pick<Progress, 'goals' | 'all'>): string[] => ORDER.flatMap(k => (k !== 'connect' ? [k] : s.all ? ['all'] : needed(s.goals).map(c => `connect:${c}`)))
/** One further or one back. From one connection in the whole list it goes back to the list. Null at either end. */
export function step(s: Pick<Progress, 'at' | 'goals' | 'all'>, by: 1 | -1): string | null {
  if (s.all && s.at.startsWith('connect:')) return 'all'
  const all = steps(s), at = all.indexOf(s.at)
  // A connection that is not needed any more, because the answer before it was changed.
  return all[at < 0 ? all.indexOf('goals') : at + by] ?? null
}
/** Past every connection. */
export const AFTER_CONNECTIONS: SceneKey = 'people'

const us = lookUp('texts_to_us')!
/** Why it is needed and how long it takes, as everywhere else. `note` is one more line that is only honest to say right away. */
export const about = (need: NeedKey) => { const { why, takes } = lookUp(need)!; return { why, takes, note: need === 'phone' ? `${us.title}. ${us.takes}. You can start it later.` : undefined } }
