/** Rounds down and hands what is left to the largest remainders, so it always adds up to 100. */
function toHundred(raw: [string, number][]): Record<string, number> {
  const sum = raw.reduce((n, [, x]) => n + x, 0), all = raw.map(([id, x]) => { const exact = sum ? (x / sum) * 100 : 100 / raw.length; return { id, n: Math.floor(exact), rest: exact % 1 } })
  let left = 100 - all.reduce((n, x) => n + x.n, 0)
  for (const x of all.toSorted((a, b) => b.rest - a.rest)) if (left-- > 0) x.n++
  return Object.fromEntries(all.map(x => [x.id, x.n]))
}
export const evenSplit = (ids: string[]) => toHundred(ids.map(id => [id, 1]))
/** The same split after a mailbox was ticked or unticked. A new one gets what an even split would give it, and the others keep their proportions. */
export function splitFor(ids: string[], shares: Record<string, number>): Record<string, number> {
  const kept = ids.filter(id => shares[id] != null), sum = kept.reduce((n, id) => n + shares[id], 0)
  if (!sum) return evenSplit(ids)
  const fresh = 100 / ids.length, room = 100 - fresh * (ids.length - kept.length)
  return toHundred(ids.map(id => [id, shares[id] != null ? (shares[id] / sum) * room : fresh]))
}
