/** Changes that are on their way to the server, by the id of the record. What comes back meanwhile does not know of them yet, so they are laid over it. Otherwise a field you just changed would jump back for a moment. */
type Change = (row: any) => any
const onTheWay = new Map<string, Change[]>()
export const withChanges = <T extends { id: string }>(row: T): T => (onTheWay.get(row.id) ?? []).reduce((r, change) => change(r), row)
/** Returns what takes it off again, once the server has answered. */
export function sendingChange(id: string, change: Change) {
  onTheWay.set(id, [...(onTheWay.get(id) ?? []), change])
  return () => { const left = onTheWay.get(id)?.filter(c => c !== change); if (left?.length) onTheWay.set(id, left); else onTheWay.delete(id) }
}
