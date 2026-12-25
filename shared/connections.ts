import { AI_CARDS } from './models.ts'

type Entry = { key: string; name: string; /** What it gives you, in one line. */ gives: string; costs: string; /** Other words people search for. */ words: string; /** Folded away until it is connected. */ more?: boolean }
/**
 * Everything the CRM can be connected to, by what a person wants it for, and the only place that says what each one gives and
 * costs. Settings, the first-time setup, Home and the search all show this list. The keys are in links that are already out there.
 */
const LIST = [
  { key: 'ai', name: 'AI models', about: 'Writes, answers and runs your agents. One is enough.', cards: AI_CARDS },
  { key: 'email', name: 'Email and calendar', about: 'Your inbox and your meetings in here.', cards: [
    { key: 'google', name: 'Google', gives: 'Gmail and Google Calendar, with all your inboxes.', costs: 'Free', words: 'email gmail calendar mailbox inbox workspace' },
  ] },
  { key: 'texts', name: 'Texts and calls', about: 'A phone number of your own.', cards: [
    { key: 'phone', name: 'Twilio', gives: 'Texts, calls and voicemail, on one number or many.', costs: 'About $1.15 a month, plus use', words: 'phone sms texts calls voicemail numbers' },
  ] },
  { key: 'website', name: 'Website and booking links', about: 'The part other people see.', cards: [
    { key: 'cloud', name: 'Cloudflare', gives: 'Booking links, website chat and who opened your email.', costs: 'Free', words: 'public page booking links website chat domain opens clicks tracking unsubscribe' },
  ] },
  { key: 'data', name: 'Data and backup', about: 'Optional. Everything is already saved on this computer.', cards: [
    { key: 'supabase', name: 'Supabase', gives: 'A second copy online, shared by all your computers.', costs: 'The free plan is enough to start', words: 'database data backup sync copy second computer' },
  ] },
  { key: 'knowledge', name: 'Knowledge for AI', about: 'Only for code. Notes, links and files need no connection.', cards: [
    { key: 'github', name: 'GitHub', gives: 'Lets AI look things up in your code. It only reads.', costs: 'Free', words: 'code knowledge repository' },
  ] },
] as const satisfies readonly { key: string; name: string; about: string; cards: readonly Entry[] }[]

export type ConnectionKey = (typeof LIST)[number]['cards'][number]['key']
export type Connection = Entry & { key: ConnectionKey }
export type Topic = { key: string; name: string; about: string; cards: readonly Connection[] }
export const TOPICS: readonly Topic[] = LIST
export const CARDS = TOPICS.flatMap(t => t.cards)
export const CONNECTIONS = CARDS.map(c => c.key)
export const cardLink = (key: ConnectionKey) => `/settings/connections#${key}`

/** What solves something. Without `url` it is solved inside the card. */
export type Fix = { label: string; url?: string; /** Sign this Google account in again. */ account?: { id: string; email: string } }
export type ConnectionCard = {
  key: ConnectionKey
  /** started: signed in, but something is left to do before it works. busy: connected and still getting ready. */
  state: 'off' | 'started' | 'busy' | 'on'
  /** What it is connected to, or what is left to do. */
  detail: string
  /** What it costs the way it is used now. Null: what is said about it in general. */
  costs: string | null
  /** What is not working right now, in plain words. */
  problem: { text: string; fix?: Fix; /** What is inside the card says it too, so it is not said twice while that is open. */ inside?: boolean } | null
  /** What "Test it" does, for whoever is about to click it. */
  tries: string
  /** Accounts to choose from when there is more than one. */
  accounts: { id: string; name: string }[]
  /** The last test since the CRM was started. */
  test: ConnectionTest | null
}

/** note: it works, with something worth knowing. skipped: not tried, because something before it failed. */
export type TestStep = { title: string; state: 'waiting' | 'running' | 'ok' | 'note' | 'failed' | 'skipped'; text: string; fix?: Fix }
export type ConnectionTest = { kind: TestKind; state: 'running' | 'ok' | 'note' | 'failed'; startedAt: number; finishedAt: number | null; steps: TestStep[] }
/** text and call go to the owner's own phone and cost money, so they only ever follow a click that says the price. */
export type TestKind = 'check' | 'text' | 'call'
