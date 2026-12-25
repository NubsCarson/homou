import { TZDate } from '@date-fns/tz'

const HOUR = 3_600_000
/** Where the clocks go back at midnight, as in Cuba and on the Azores, it is midnight twice. The day starts with the first one. */
export const firstMidnight = (at: number, timezone: string) => (new TZDate(at - HOUR, timezone).getDate() === new TZDate(at, timezone).getDate() ? at - HOUR : at)
/** When a calendar day, "YYYY-MM-DD", starts there. */
export function startOf(day: string, timezone: string) {
  const [y, m, d] = day.split('-').map(Number)
  return firstMidnight(new TZDate(y, m - 1, d, timezone).getTime(), timezone)
}
