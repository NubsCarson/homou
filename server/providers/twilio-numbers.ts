import parsePhoneNumber from 'libphonenumber-js'
import type { NumberKind, PhoneCountry, PhoneOffer, Price } from '../../shared/views.ts'
import { AppError } from '../lib/errors.ts'
import { formatPhone, normalizePhone } from '../lib/phone.ts'
import { TwilioError, account, can, getState, timing, twilio, type Json, type Line, type PhoneState } from './twilio-api.ts'
import { CONSOLE, alone, forgetLine, lineOf, linked, message, numberUrl, setUp } from './twilio-setup.ts'

/** What Twilio calls them in its search and in its prices. */
const KINDS: Record<NumberKind, { path: string; key: string; price: string }> = {
  local: { path: 'Local', key: 'local', price: 'local' }, mobile: { path: 'Mobile', key: 'mobile', price: 'mobile' },
  national: { path: 'National', key: 'national', price: 'national' }, toll_free: { path: 'TollFree', key: 'toll_free', price: 'toll free' },
}
const DAY = 86_400_000, MINUTE = 60_000

// ---- Prices ----
type Prices = Partial<Record<NumberKind, Price>>
const prices = new Map<string, { at: number; job: Promise<Prices> }>()
/** What this account pays a month in a country, straight from Twilio. */
function pricesIn(s: PhoneState, country: string, maxAge: number): Promise<Prices> {
  const key = `${s.keySid} ${country}`, known = prices.get(key)
  if (known && Date.now() - known.at < maxAge) return known.job
  const job = twilio(s, 'GET', `https://pricing.twilio.com/v1/PhoneNumbers/Countries/${country}`).then(({ phone_number_prices: rows, price_unit: currency }) =>
    Object.fromEntries((rows as Json[] ?? []).flatMap(row => { const kind = (Object.keys(KINDS) as NumberKind[]).find(k => KINDS[k].price === String(row.number_type).toLowerCase()), amount = Number(row.current_price ?? row.base_price); return kind && Number.isFinite(amount) ? [[kind, { amount, currency }]] : [] })) as Prices)
  prices.set(key, { at: Date.now(), job })
  // Without an answer it is asked again in a minute.
  job.catch(() => { setTimeout(() => prices.delete(key), MINUTE).unref() })
  return job
}
const kindOf = (l: Line): NumberKind => (/^\+18(00|33|44|55|66|77|88)/.test(l.number) || /toll/i.test(l.original.type) ? 'toll_free' : /mobile/i.test(l.original.type) ? 'mobile' : /national/i.test(l.original.type) ? 'national' : 'local')
/** Null when Twilio does not say within a moment, because a list of numbers must never wait for a price. */
export function monthlyPrice(s: PhoneState, line: Line): Promise<Price | null> {
  const parsed = parsePhoneNumber(line.number), country = parsed?.country ?? parsed?.getPossibleCountries()[0]
  return !country ? Promise.resolve(null) : Promise.race([pricesIn(s, country, DAY).then(p => p[kindOf(line)] ?? null, () => null), new Promise<null>(resolve => setTimeout(resolve, 2_500, null).unref())])
}

// ---- Searching ----
let countryList: { key: string; at: number; job: Promise<PhoneCountry[]> } | null = null
/** Where Twilio sells numbers, and which kinds. */
export function countries(): Promise<PhoneCountry[]> {
  const s = linked()
  if (countryList?.key === s.keySid && Date.now() - countryList.at < DAY) return countryList.job
  const job = twilio(s, 'GET', `${account(s)}/AvailablePhoneNumbers.json?PageSize=1000`).then(({ countries: rows = [] }) => (rows as Json[])
    .map(c => ({ code: c.country_code as string, name: c.country as string, kinds: (Object.keys(KINDS) as NumberKind[]).filter(k => c.subresource_uris?.[KINDS[k].key]) })).filter(c => c.kinds.length).sort((a, b) => a.name.localeCompare(b.name, 'en')))
  countryList = { key: s.keySid, at: Date.now(), job }
  job.catch(() => { countryList = null })
  return job
}

const REGIONS: Record<string, Record<string, string>> = {
  US: { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'puerto rico': 'PR', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY' },
  CA: { alberta: 'AB', 'british columbia': 'BC', manitoba: 'MB', 'new brunswick': 'NB', 'newfoundland and labrador': 'NL', newfoundland: 'NL', 'northwest territories': 'NT', 'nova scotia': 'NS', nunavut: 'NU', ontario: 'ON', 'prince edward island': 'PE', quebec: 'QC', saskatchewan: 'SK', yukon: 'YT' },
}
/** "Austin", "TX", "Texas" or "Austin, TX", as the searches worth trying, the closest first. */
function whereabouts(place: string, country: string): Record<string, string>[] {
  const regionOf = (text: string) => { const t = text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''), known = REGIONS[country] ?? {}; return known[t] ?? Object.values(known).find(code => code.toLowerCase() === t) }
  const [first, ...rest] = place.split(','), city = first.trim(), region = rest.length ? regionOf(rest.join(',')) : undefined
  if (region) return [{ InLocality: city, InRegion: region }]
  const whole = regionOf(place)
  // "New York" is usually the city.
  if (whole) return [...(whole === 'NY' && city.length > 2 ? [{ InLocality: city, InRegion: whole }] : []), { InRegion: whole }]
  return [{ InLocality: city }]
}

export type NumberSearch = { country?: string; kind?: NumberKind; areaCode?: string; place?: string; contains?: string }
/** What was shown with its price, for half an hour. Only that can be bought, and only for that price. */
const offers = new Map<string, { price: Price; at: number; key: string }>()
export async function searchNumbers(q: NumberSearch): Promise<PhoneOffer[]> {
  const s = linked(), country = q.country ?? 'US', kind = q.kind ?? 'local', northAmerica = country === 'US' || country === 'CA'
  const areaCode = q.areaCode?.trim(), place = q.place?.trim(), contains = q.contains?.replace(/[\s().-]/g, '')
  if (!/^[A-Z]{2}$/.test(country)) throw new AppError('Pick a country from the list')
  if (areaCode && !/^[2-9]\d{2}$/.test(areaCode)) throw new AppError('An area code has 3 digits, like 415')
  if (contains && !/^[a-z0-9*]{2,16}$/i.test(contains)) throw new AppError('Type 2 to 16 digits or letters, like 2255 or CALL')
  const query = new URLSearchParams({ VoiceEnabled: 'true', ExcludeAllAddressRequired: 'true', PageSize: '20' })
  if (northAmerica) query.set('SmsEnabled', 'true')
  if (areaCode) query.set('AreaCode', areaCode)
  if (contains) query.set('Contains', contains)
  // The price comes first: without it nothing may be offered.
  const monthly = (await pricesIn(s, country, 5 * MINUTE).catch(err => { throw new AppError(`Twilio did not tell its prices, so nothing can be bought right now. ${message(err)}`, { status: 502 }) }))[kind]
  if (!monthly) throw new AppError(`Twilio has no price for these numbers. Get one in Twilio, then use it here.`, { status: 409, data: { link: CONSOLE } })
  let found: Json[] = []
  for (const at of place && kind !== 'toll_free' ? whereabouts(place, country) : [{}]) {
    found = (await twilio(s, 'GET', `${account(s)}/AvailablePhoneNumbers/${country}/${KINDS[kind].path}.json?${new URLSearchParams([...query, ...Object.entries(at)])}`).catch(err => {
      // Some places have none of this kind at all.
      if (err instanceof TwilioError && err.twilioStatus === 404) return { available_phone_numbers: [] }
      throw err
    })).available_phone_numbers
    if (found.length) break
  }
  const now = Date.now()
  for (const [number, offer] of offers) if (now - offer.at > 30 * MINUTE) offers.delete(number)
  return found.map(n => {
    offers.set(n.phone_number, { price: monthly, at: now, key: s.keySid })
    return { phoneNumber: n.phone_number as string, label: kind === 'toll_free' ? 'Toll-free' : [n.locality, n.region].filter(Boolean).join(', ') || regionName(n.iso_country ?? country), sms: can(n, 'sms'), voice: can(n, 'voice'), monthly }
  })
}
const regionName = (code: string) => new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code

// ---- Buying and giving back ----
const onAccount = async (s: PhoneState, number: string) => ((await twilio(s, 'GET', `${account(s)}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number)}`)).incoming_phone_numbers as Json[]).find(n => n.phone_number === number)

/** Asks Twilio one single time. When no answer comes back, it looks on the account whether it was bought. */
async function order(s: PhoneState, number: string): Promise<Json> {
  try {
    return await twilio(s, 'POST', `${account(s)}/IncomingPhoneNumbers.json`, { PhoneNumber: number, FriendlyName: 'Homou' }, undefined, true)
  } catch (err) {
    if (!(err instanceof TwilioError) || !err.unsure) throw err
  }
  let looked = false
  for (const wait of [0, ...timing.lookups]) {
    await new Promise(resolve => setTimeout(resolve, wait))
    const row = await onAccount(s, number).then(found => { looked = true; return found }, () => undefined)
    if (row) return row
  }
  throw new AppError(looked ? `Twilio did not answer. ${formatPhone(number)} is not on your account, so it was not bought. Try again.` : `Twilio did not answer, so it is not clear whether ${formatPhone(number)} was bought. Try again once your internet is back. The CRM looks on your account first, so you cannot pay twice.`, { status: 502, code: 'not_bought' })
}
/** The only code that spends money. Reached only from POST /phone/buy, which the owner's click on the button with this number and this price calls. */
export const buyNumber = (input: string, price: Price) => alone(async () => {
  const number = normalizePhone(input), s = linked()
  if (!number) throw new AppError('Pick a number from the list')
  if (s.lines.some(l => l.number === number && l.readyAt)) throw new AppError(`${formatPhone(number)} is already in your CRM`, { status: 409, code: 'already_here' })
  // A purchase whose answer got lost shows up here, so trying again never buys twice.
  let row = await onAccount(s, number)
  if (!row) {
    const offer = offers.get(number)
    if (offer?.key !== s.keySid || Date.now() - offer.at > 30 * MINUTE) throw new AppError('This search is too old to buy from. Search again.', { status: 409, code: 'search_again' })
    if (offer.price.amount !== price.amount || offer.price.currency !== price.currency) throw new AppError('The price has changed. Search again to see the new one.', { status: 409, code: 'search_again' })
    row = await order(s, number)
  }
  try { await setUp(row) } catch (err) {
    throw new AppError(`${formatPhone(number)} is yours, but setup did not finish. Pick it from the numbers on your account to try again, you will not pay twice. ${message(err)}`, { status: 502, code: 'setup' })
  }
})

/** Cancels a number at Twilio. Reached only from the owner's click, after a question that names it. */
export const giveBack = (sid: string, number: string) => alone(async () => {
  const line = lineOf(sid), s = getState()!
  if (line.number !== number) throw new AppError('Pick the number again')
  try {
    await twilio(s, 'DELETE', numberUrl(s, sid), undefined, undefined, true)
  } catch (err) {
    if (!(err instanceof TwilioError)) throw err
    if (err.twilioStatus !== 404) {
      if (!err.unsure || await onAccount(s, number)) throw new AppError(`${formatPhone(number)} was not given back. It is still yours. ${message(err)}`, { status: 502 })
    }
  }
  await forgetLine(sid)
})
