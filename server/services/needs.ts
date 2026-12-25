import { COMPANIES, COMPANY } from '../../shared/models.ts'
import { lookUp, NEEDS, SLEEP, STORED, STORED_TWICE, type NeedKey, type NeedState, type NeedStates, type UseKey } from '../../shared/needs.ts'
import { anyConnected, isConnected } from '../ai/companies.ts'
import { sqlite } from '../db/index.ts'
import { changed, onTopics } from '../lib/bus.ts'
import type { AppError } from '../lib/errors.ts'
import { getAccount } from '../lib/settings.ts'
import { cloudReady, cloudStatus } from '../providers/cloud.ts'
import { githubStatus } from '../providers/github.ts'
import { connectionStatus } from '../providers/index.ts'
import { getState } from '../providers/twilio-api.ts'
import { link } from '../sync/state.ts'
import { listCalendars } from './calendars.ts'
import { registrationView } from './registration.ts'

/** Texts to US phones, as far as your own numbers go. Numbers from elsewhere need no registration. */
function toUs(): NeedState {
  if (!connectionStatus().phone.connected) return 'off'
  const { numbers } = registrationView()
  return !numbers.length || numbers.some(n => n.state === 'ready') ? 'on' : numbers.some(n => n.state !== 'out') ? 'soon' : 'off'
}
const is = (yes: unknown): NeedState => (yes ? 'on' : 'off'), filled = (key: 'businessName' | 'address' | 'ownerEmail' | 'ownerName' | 'ownerPhone' | 'website') => () => is(getAccount()[key].trim())
const STATE: Record<NeedKey, () => NeedState> = {
  ai: () => is(anyConnected()), google: () => is(connectionStatus().google.connected), cloud: () => (cloudReady() ? 'on' : cloudStatus().starting ? 'soon' : 'off'), phone: () => (connectionStatus().phone.connected ? 'on' : getState() ? 'soon' : 'off'), us_texts: toUs, supabase: () => is(link()), github: () => is(githubStatus().connected), google_calendar: () => is(connectionStatus().google.calendar),
  online: () => 'off', calendar: () => is(listCalendars().some(c => c.active)), business_name: filled('businessName'), address: filled('address'), your_email: filled('ownerEmail'), your_name: filled('ownerName'), your_phone: filled('ownerPhone'), website: filled('website'),
}
/** What is there already of everything the CRM can need. From what is known here, nobody is asked. */
export const needStates = () => Object.fromEntries(Object.entries(STATE).map(([key, state]) => [key, state()])) as NeedStates
/** The same for one of them. */
export const isThere = (name: UseKey | NeedKey) => STATE[lookUp(name)!.key]() === 'on'
let known = ''
/** Open tabs only hear of it when something really is there now, or gone. */
onTopics(topics => {
  // The last news of a day can come right after the database was closed.
  if (!sqlite.open || !topics.some(t => ['connections', 'settings', 'cloud', 'google', 'mailboxes', 'ai', 'supabase', 'knowledge', 'registration', 'calendars'].includes(t))) return
  const now = JSON.stringify(needStates()), before = known
  known = now
  if (before !== now) changed('needs')
})

const SAYS: Record<NeedState, string> = { on: 'connected', soon: 'set up, but not ready yet', off: 'not connected' }
/** The same for Ask AI, so it can say what is missing, why, and where to go. */
export function needsForAi() {
  const states = needStates(), ais = COMPANIES.filter(isConnected).map(c => COMPANY[c].name).join(', '), list = (keys: NeedKey[]) => keys.map(k => { const n = NEEDS[k]; return `- ${n.name}${k === 'ai' && ais ? ` (${ais})` : ''}: ${n.to ? SAYS[states[k]] : 'not possible yet'}. ${n.adds}${states[k] === 'on' ? '' : ` ${states[k] === 'soon' && 'soon' in n ? [n.soon, 'next' in n && `[${n.next.action}](${n.next.to})`].filter(Boolean).join(' ') : [n.why, n.costs && `Costs: ${n.costs}.`, n.takes && `Takes: ${n.takes}.`, `Without it: ${n.without}`, n.to && `[${n.action}](${n.to})`].filter(Boolean).join(' ')}`}` })
  return [...list(['ai', 'google', 'cloud', 'phone', 'us_texts', 'supabase', 'github', 'online']), states.supabase === 'on' ? STORED_TWICE : STORED, SLEEP.general, 'Only the owner can connect or disconnect something, on the screen the link leads to.'].join('\n')
}
/** What Ask AI adds to an error that is only something missing, so the owner hears why, what it costs and where to go. */
export function missingForAi({ code, data }: AppError) {
  const { need: name, link } = typeof data === 'object' && data ? data as { need?: unknown; link?: string } : { need: data, link: undefined }, need = ['not_connected', 'not_set_up'].includes(code) && lookUp(name)
  return need && need.to ? `. ${[need.why, need.costs && `Costs: ${need.costs}.`, `Until then: ${need.without}`, `[${link ? 'Open it' : need.action}](${link ?? need.to})`].filter(Boolean).join(' ')}` : ''
}
