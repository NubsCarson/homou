import parsePhoneNumber from 'libphonenumber-js'

/** "+14155550123", or null when it is not a usable number. US is assumed when there is no country code. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input?.trim()) return null
  const parsed = parsePhoneNumber(input, 'US')
  return parsed?.isPossible() ? parsed.number : null
}
/** "(415) 555-0123". A number from elsewhere keeps its country code, or it would be read back as an American one. */
export function formatPhone(e164: string | null | undefined) {
  const parsed = e164 ? parsePhoneNumber(e164) : null
  return (parsed?.countryCallingCode === '1' ? parsed.formatNational() : parsed?.formatInternational()) ?? e164 ?? ''
}
/** What somebody typed, written the usual way, with its extension if it has one. */
export function tidyPhone(typed: string) {
  const parsed = parsePhoneNumber(typed, 'US')
  return (parsed?.countryCallingCode === '1' ? parsed.formatNational() : parsed?.formatInternational()) ?? typed
}
export const normalizeEmail = (input: string | null | undefined) => input?.trim().toLowerCase() || null
