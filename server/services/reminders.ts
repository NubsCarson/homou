import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { and, gt, isNull, lte } from 'drizzle-orm'
import { db, tasks } from '../db/index.ts'
import { onDuty } from '../lib/duty.ts'
import { getAccount, getSetting, setSetting } from '../lib/settings.ts'
import { notify } from './activity.ts'
import { listAppointments } from './calendars.ts'

const CHECKED = 'reminders_checked', AHEAD = 10 * 60_000
/** After a night asleep, what was due hours ago is on Home as overdue. Alerting about each one then would only be noise. */
const LATEST = 60 * 60_000
let checked: number | null = null
// Another computer may have told since, so what is saved counts.
onDuty(() => { checked = null })
/** Tells the owner when a task comes due and shortly before an appointment. Each check covers the time since the last one, so everything is told once. */
export function remind(now = Date.now()) {
  const from = Math.max(checked ?? getSetting<number>(CHECKED) ?? now, now - LATEST)
  // Written down as 11:59 pm means "that day", without a time to be reminded at.
  const due = db.select().from(tasks).where(and(isNull(tasks.completedAt), gt(tasks.dueAt, from), lte(tasks.dueAt, now))).all().filter(t => { const at = new Date(t.dueAt!); return at.getHours() !== 23 || at.getMinutes() !== 59 })
  for (const t of due) notify(`Due now: ${t.title}`, { body: t.description ?? undefined, link: `/tasks?open=${t.id}` })
  // Time blocked without a person needs no reminder.
  const soon = listAppointments({ from: now, to: now + AHEAD + 1, upcoming: true }).filter(a => a.contactId && a.startAt > Math.max(from + AHEAD, now) && a.startAt <= now + AHEAD)
  for (const a of soon) notify(`${a.title} starts at ${format(new TZDate(a.startAt, getAccount().timezone), 'h:mm a')}`, { body: [a.contactName, a.location].filter(Boolean).join(' · ') || undefined, link: `/calendar?appointment=${a.id}` })
  if (due.length || soon.length) setSetting(CHECKED, now)
  checked = now
}
