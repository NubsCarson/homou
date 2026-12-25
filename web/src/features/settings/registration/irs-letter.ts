/** What a CP 575 or 147C letter says. Read in this browser tab, so the letter and the tax ID go nowhere. */
export type Letter = { taxId: string; legalName: string; street: string; city: string; state: string; postal: string }
const PLACE = /^([A-Z][A-Z .'-]+?),?\s+([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/i, STREET = /^(\d+\S*\s+\S|p\.?\s*o\.?\s*box)/i
/** Null when it is no such letter, or only a scan. */
export function readLetter(text: string): Letter | null {
  const taxId = /\b\d{2}-\d{7}\b/.exec(text)?.[0]
  if (!taxId) return null
  const lines = text.split(/\n+/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  // The first address on it belongs to the IRS and has no street.
  const at = lines.findIndex((l, i) => PLACE.test(l) && i > 1 && STREET.test(lines[i - 1])), [, city = '', state = '', postal = ''] = PLACE.exec(lines[at] ?? '') ?? []
  const names: string[] = []
  for (let i = at - 2; i >= 0 && names.length < 3 && !/[:]|\bCP ?575|\bSS-?4\b|treasury|revenue|^\d|^for assistance/i.test(lines[i]); i--) names.unshift(lines[i])
  // The person behind it stands below the company, after a % or with their role.
  const company = names.filter((n, i) => !i || !/^%|\b(sole mbr|mbr|member|ptr|pres|president|owner)\b/i.test(n))
  return { taxId, legalName: company[0] ?? '', street: at > 0 ? lines[at - 1] : '', city, state: state.toUpperCase(), postal }
}
export async function openLetter(file: File): Promise<Letter | null> {
  const { extractText } = await import('unpdf')
  const { text } = await extractText(new Uint8Array(await file.arrayBuffer()), { mergePages: false })
  return readLetter(text.slice(0, 2).join('\n'))
}
