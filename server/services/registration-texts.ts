import { z } from 'zod'
import { EMPTY_FORM, kindOf, LIMITS, pathOf, useCaseLabel, WAYS, asLink, domainOf, type RegistrationForm, type RegistrationTexts, type TwilioBusiness } from '../../shared/registration.ts'
import { DEFAULT_WIDGET, refusedBecause, type OptInFacts } from '../../shared/widget.ts'
import { askJson, claudeReady } from '../ai/client.ts'
import { fence, inline } from '../ai/voice.ts'
import { AppError, notConnected } from '../lib/errors.ts'
import { normalizePhone } from '../lib/phone.ts'
import { getAccount } from '../lib/settings.ts'
import { takeApart, getWeb, whyNot } from '../providers/web.ts'
import { optInFacts, widgetSettings } from './widget.ts'

/** What is filled in for the owner, and the words that are sent. */

const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '), PROVINCES = 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ')
/** "12 Main St, Suite 4, Austin, TX 78701" in its parts, as far as they can be told apart. */
export function splitAddress(text: string): Partial<Pick<RegistrationForm, 'street' | 'suite' | 'city' | 'state' | 'postal' | 'addressCountry'>> {
  const parts = text.split(/[,\n]+/).map(p => p.trim()).filter(Boolean)
  if (/^(usa?|u\.s\.a?\.?|united states( of america)?|canada)$/i.test(parts.at(-1) ?? '')) parts.pop()
  const [, state = '', postal = ''] = /^([a-z]{2})\.?\s+(\d{5}(?:-\d{4})?|[a-z]\d[a-z] ?\d[a-z]\d)$/i.exec(parts.at(-1) ?? '') ?? [], code = state.toUpperCase()
  if (!state || ![...STATES, ...PROVINCES].includes(code)) return {}
  const rest = parts.slice(0, -1), city = rest.length > 1 ? rest.pop()! : '', loose = rest.findIndex((p, i) => i > 0 && /^(suite|ste|unit|apt|apartment|floor|fl|#)\b|^#/i.test(p)), suite = loose > 0 ? rest.splice(loose, 1)[0] : ''
  return { street: rest.join(', '), suite, city, state: code, postal: postal.slice(0, STATES.includes(code) ? 5 : 7).toUpperCase(), addressCountry: STATES.includes(code) ? 'US' : 'CA' }
}
/** What the CRM knows already. Shown for the owner to confirm. */
function prefill(business: TwilioBusiness | null, country: RegistrationForm['country']): Partial<RegistrationForm> {
  const a = getAccount(), w = widgetSettings(), [first = '', ...last] = a.ownerName.trim().split(/\s+/), phone = normalizePhone(a.ownerPhone) ?? '', at = splitAddress(a.address)
  const legalName = business?.legalName || w.legalName || a.businessName
  return {
    legalName, tradeName: a.businessName !== legalName ? a.businessName : '', email: a.ownerEmail, soleName: a.ownerName || a.businessName, mobile: phone.startsWith('+1') ? phone : '', ...at, addressCountry: at.addressCountry ?? (country === 'US' || country === 'CA' ? country : ''),
    idType: country === 'US' ? 'EIN' : country === 'CA' ? 'CBN' : '', firstName: first, lastName: last.join(' '), personEmail: a.ownerEmail || business?.personEmail || '', personPhone: phone, website: asLink(a.website || business?.website || ''), privacyUrl: w.privacyUrl, termsUrl: w.termsUrl,
    ...(business && { businessType: business.businessType, industry: business.industry, ...(business.regions.length && { regions: business.regions }) }),
  }
}
/** What Twilio verified counts more than what was typed here before, because carriers compare it with that. */
export const fullForm = (saved: Partial<RegistrationForm>, business: TwilioBusiness | null = null): RegistrationForm => ({ ...EMPTY_FORM, ...prefill(business, saved.country ?? ''), ...saved, ...(business && saved.hasTaxId !== 'no' && { legalName: business.legalName, businessType: business.businessType, industry: business.industry }) })

// ---- The words for the chat form, from fixed templates ----

const flat = (t: string) => t.trim().replace(/\s+/g, ' ').replace(/[.,;]+$/, '')
/** What stands next to the box is said by the customer: "answers to my questions". */
const about = (t: string, whose: string) => flat(t).replace(/\bmy\b/g, whose).replace(/\bme\b/g, whose === 'your' ? 'you' : 'them')
const name = (t: string) => t.trim().replace(/\s+/g, ' ')
export const legalOf = (f: RegistrationForm) => name(pathOf(f) === 'sole' ? f.soleName : f.legalName)
export const tradeOf = (f: RegistrationForm) => name(f.tradeName) || legalOf(f)
const SAMPLES: Record<string, (t: string, service: string, site: string) => string[]> = {
  ACCOUNT_NOTIFICATION: (t, s) => [`${t}: Hi [First name], your ${s} appointment is on [date] at [time]. Reply HELP for help or STOP to opt out.`, `${t}: [First name], there is an update on your account: [status]. Reply with any questions, or STOP to opt out.`],
  DELIVERY_NOTIFICATION: (t, s, site) => [`${t}: Hi [First name], your order is on its way and arrives on [date]. Details: ${site}. Reply STOP to opt out.`, `${t}: [First name], your ${s} order was delivered at [time]. Reply HELP for help or STOP to opt out.`],
  '2FA': t => [`${t}: Your sign-in code is [code]. It works for 10 minutes. Reply HELP for help or STOP to opt out.`, `${t}: Use [code] to set a new password. If you did not ask for this, ignore it. Reply STOP to opt out.`],
  SECURITY_ALERT: (t, _s, site) => [`${t}: There was a new sign-in to your account on [date] at [time]. Was that you? Details: ${site}. Reply STOP to opt out.`, `${t}: [First name], your password was changed on [date]. If that was not you, contact us. Reply STOP to opt out.`],
  FRAUD_ALERT: t => [`${t}: We noticed something unusual on your account on [date]. Was this you? Reply YES or NO, or STOP to opt out.`, `${t}: [First name], a payment of [amount] was held back. Contact us to confirm it. Reply STOP to opt out.`],
  HIGHER_EDUCATION: (t, _s, site) => [`${t}: Hi [First name], registration for [term] closes on [date]. Details: ${site}. Reply STOP to opt out.`, `${t}: [First name], your class on [date] moved to [room]. Reply HELP for help or STOP to opt out.`],
  POLLING_VOTING: (t, s) => [`${t}: Hi [First name], how was your ${s} visit? Reply with a number from 1 to 5, or STOP to opt out.`, `${t}: [First name], which day suits you best? Reply A for [day] or B for [day]. Reply STOP to opt out.`],
  PUBLIC_SERVICE_ANNOUNCEMENT: (t, _s, site) => [`${t}: Hi [First name], free health checks are at [place] on [date]. Details: ${site}. Reply STOP to opt out.`, `${t}: [First name], a storm is expected on [date]. Our office is closed that day. Reply HELP for help or STOP to opt out.`],
}
const reminder = (t: string, s: string) => `${t}: Hi [First name], your ${s} appointment is on [date] at [time]. Reply HELP for help or STOP to opt out.`
const offer = (t: string, s: string, site: string) => `${t}: Hi [First name], [offer] on ${s} until [date]. Details: ${site}. Reply STOP to opt out.`

const LINK = /https?:\/\/\S+/i, PHONE = /(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]\d{3}[ .-]\d{4}\b|\[(?:phone|phone number)\]/i
export const showsLink = (samples: string[]) => samples.some(t => LINK.test(t)), showsPhone = (samples: string[]) => samples.some(t => PHONE.test(t))

/** Everything that is sent, word for word. In the manual way it is what the owner wrote. */
export function textsFor(f: RegistrationForm, facts: OptInFacts | null = optInFacts()): RegistrationTexts {
  const kind = kindOf(f), base = { kind, ageGated: f.ageGated, lending: f.lending }
  if (f.setup === 'manual') return { ...base, description: f.description.trim(), samples: f.samples.map(s => s.trim()).filter(Boolean), flow: withLinks(f), confirmation: f.confirmation.trim(), privacyUrl: f.privacyUrl.trim(), termsUrl: f.termsUrl.trim(), formUrl: f.formUrl.trim(), website: f.website.trim(), links: f.links, phones: f.phones, keyword: f.ways.includes('keyword') ? f.keyword.trim() : '' }
  const w = widgetSettings(), legal = legalOf(f), trade = tradeOf(f), service = flat(f.service).toLowerCase() === f.service.trim() ? flat(f.service) : flat(f.service).replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase()), site = `https://${domainOf(f.website)}`
  const topics = w.topics || DEFAULT_WIDGET.topics, offers = w.offers || DEFAULT_WIDGET.offers, who = `${legal}${trade !== legal ? `, doing business as ${trade},` : ''}`
  const sends = f.about === 'both' ? `We send ${about(topics, 'their')} and, only to people who ticked the separate marketing box, ${about(offers, 'their')}.` : f.about === 'offers' ? `We send ${about(offers, 'their')}, only to people who ticked the separate marketing box.` : `We send ${about(topics, 'their')}. This campaign carries no marketing.`
  const samples = f.about === 'both' ? [offer(trade, service, site), reminder(trade, service)] : f.about === 'offers' ? [offer(trade, service, site), `${trade}: [First name], new times for ${service} are open in [month]. Book yours at ${site}. Reply STOP to opt out.`]
    : (SAMPLES[f.infoType] ?? ((t, s) => [reminder(t, s), `${t}: Hi [First name], thanks for asking about ${s}. Is [day] at [time] good for a short call? Reply STOP to opt out.`]))(trade, service, site)
  const say = (what: string) => `${trade}: You're signed up for texts${what && ` about ${what}`}. Message frequency varies. Message and data rates may apply. Reply HELP for help, STOP to opt out.`
  const what = [...(f.about !== 'offers' ? [about(topics, 'your')] : []), ...(f.about !== 'info' ? [about(offers, 'your')] : [])].join(', and ')
  const only = f.about === 'both' ? '' : ` This campaign only texts people who check the ${f.about === 'info' ? 'first' : 'second'} box.`, flow = facts?.flow ?? ''
  return {
    ...base, description: `${who} texts people who asked for ${service} and agreed to texts at ${facts?.formUrl ?? site}. ${sends} We do not text purchased lists or promote other companies.`, samples,
    flow: flow && flow.length + only.length <= LIMITS.flow[1] ? flow + only : flow, confirmation: [say(what), say(f.about === 'offers' ? about(offers, 'your') : about(topics, 'your')), say('')].find(t => t.length <= LIMITS.confirmation[1])!,
    privacyUrl: facts?.privacyUrl ?? '', termsUrl: facts?.termsUrl ?? '', formUrl: facts?.formUrl ?? '', website: f.website || facts?.website || '', links: showsLink(samples), phones: showsPhone(samples), keyword: '',
  }
}
/** Reviewers only see this one field, and Twilio's site has no other one for the policies, so all three links have to be in it. */
const withLinks = (f: RegistrationForm) => [['The form can be seen at', f.formUrl], ['Privacy policy:', f.privacyUrl], ['Terms:', f.termsUrl]].reduce((t, [label, link]) => {
  const url = link.trim(), more = `${t.replace(/([^.!?])$/, '$1.')} ${label} ${url}`
  return !t || !url || t.includes(url) || more.length > LIMITS.flow[1] ? t : more
}, f.flow.trim())

// ---- Written by Claude, for the manual way and for a few words ----

const WAY: Record<string, string> = Object.fromEntries(WAYS.map(w => [w.value, w.label.toLowerCase()]))
const RULES = `These texts are read by the people who approve business texting at US phone companies.
- Write in plain, natural English. Use only facts you are given and never make up a price, a date, an address or a product.
- Where something changes from text to text, write it in square brackets, like [First name] or [date]. Never use curly braces.
- Never mention partners, affiliates, bought lists or sharing numbers. Never use a shortened link, and only links you are given.
- Every text to a customer names the business and ends with "Reply STOP to opt out."`
/** Never goes to AI: the tax ID, the contact person, and the address. */
async function known(f: RegistrationForm) {
  const { aboutBusiness } = getAccount()
  const page = f.website ? await getWeb(f.website).then(async r => (whyNot(r) ? '' : (await takeApart({ what: 'site', data: r.body, type: r.type, url: r.url.href })).text.slice(0, 4_000)), () => '') : ''
  return [`Legal name: ${inline(legalOf(f))}`, `Name customers know: ${inline(tradeOf(f))}`, `Website: ${inline(f.website)}`, f.service && `What it does: ${inline(f.service)}`, aboutBusiness && fence('About the business, from its owner', aboutBusiness, 4_000), page && fence('Words on its website', page, 4_000)].filter(Boolean).join('\n')
}
const claude = () => { if (!claudeReady()) throw notConnected('claude') }
const tidy = (t: string, max: number) => t.trim().replace(/\{+([^{}]*)\}+/g, '[$1]').slice(0, max)

export type DraftField = 'description' | 'samples' | 'flow' | 'confirmation'
/** `why`: what a reviewer said about the last version, for writing only those fields again. */
export async function writeDraft(f: RegistrationForm, fields: DraftField[], why: string[] = []): Promise<Partial<Pick<RegistrationForm, DraftField>>> {
  claude()
  const shape = z.object({ description: z.string(), samples: z.array(z.string()), flow: z.string(), confirmation: z.string() }).pick(Object.fromEntries(fields.map(k => [k, true])) as Record<DraftField, true>)
  const { data } = await askJson({
    kind: 'other', title: 'Texts for the registration', schema: shape,
    system: `You write parts of a US business texting registration (A2P 10DLC).\n${RULES}
- description: 40 to 600 characters. Who texts, who gets the texts, why, and how they agreed. Name the legal name, and "doing business as" the other name when they differ.
- samples: two different texts of 20 to 300 characters that this business would really send. ${kindOf(f) === 'LOW_VOLUME' || kindOf(f) === 'MIXED' || kindOf(f) === 'SOLE_PROPRIETOR' ? 'The first is an offer, the second a reminder or an answer.' : `Both of the kind "${useCaseLabel(kindOf(f))}".`}
- flow: 40 to 1500 characters. Where people see the form, what it says next to the box, what they do and what happens next. Say that the box is empty, optional and only for texts, and include the links to the form, the privacy policy and the terms you are given.
- confirmation: 20 to 300 characters, the first text people get. Business name, what the texts are about, "Message frequency varies. Message and data rates may apply. Reply HELP for help, STOP to opt out."`,
    prompt: [await known(f), `Kind of texts: ${useCaseLabel(kindOf(f))}`, `How people agree: ${f.ways.map(w => WAY[w]).join(', ') || 'a form on the website'}`, `Link to the form: ${inline(f.formUrl)}`, `Privacy policy: ${inline(f.privacyUrl)}`, `Terms: ${inline(f.termsUrl)}`,
      ...(why.length ? [fence('What reviewers did not like about the last version', why.join('\n')), fence('The last version', JSON.stringify(Object.fromEntries(fields.map(k => [k, f[k]]))))] : []), `Write: ${fields.join(', ')}.`].join('\n'),
  })
  const d = data as Partial<Pick<RegistrationForm, DraftField>>
  return { ...(d.description && { description: tidy(d.description, LIMITS.description[1]) }), ...(d.samples?.length && { samples: d.samples.slice(0, 5).map(s => tidy(s, LIMITS.sample[1])) }), ...(d.flow && { flow: tidy(d.flow, LIMITS.flow[1]) }), ...(d.confirmation && { confirmation: tidy(d.confirmation, LIMITS.confirmation[1]) }) }
}
/** The few words the fixed wording is built from. Thrown away when carriers would not take them. */
export async function writeWords(f: RegistrationForm): Promise<{ service: string }> {
  claude()
  const { data } = await askJson({
    kind: 'other', title: 'What the business does', model: 'fast', schema: z.object({ service: z.string().describe('2 to 6 words in lower case that fit into "people who asked for ..." and "your ... appointment", such as "kitchen remodeling"') }),
    system: `You say in a few words what a business does.\n${RULES}`, prompt: `${await known(f)}\n\nWhat do customers ask this business for?`,
  })
  const service = flat(tidy(data.service, 80))
  if (!service || refusedBecause(service)) throw new AppError('AI found no words that fit. Write a few yourself, like "kitchen remodeling".')
  return { service }
}
