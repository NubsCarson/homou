import { z } from 'zod'
import { isWebLink } from './booking.ts'
import { EMAIL_STATUSES, INTERESTS } from './campaigns.ts'

/** Input rules shared by the API routes and the AI tools, so both accept exactly the same thing. */
const text = z.string().max(20_000)
const short = z.string().max(500)
const maybe = short.nullish()
const id = z.string().min(1).max(64)
const maybeId = id.nullish()
const ms = z.number().int().positive()
const custom = z.record(z.string(), z.unknown())
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const conditionGroup = z.object({
  match: z.enum(['all', 'any']),
  conditions: z.array(z.object({
    field: short,
    op: z.enum(['is', 'is_not', 'contains', 'not_contains', 'starts_with', 'is_empty', 'is_not_empty', 'gt', 'lt', 'gte', 'lte', 'includes_any', 'includes_all', 'includes_none', 'before', 'after', 'in_last_days', 'not_in_last_days', 'in_next_days', 'is_true', 'is_false', 'between', 'not_between']),
    value: z.unknown().optional(),
  })).max(50),
})

export const dndInput = z.object({ all: z.boolean(), sms: z.boolean(), email: z.boolean(), call: z.boolean() }).partial()
export const contactInput = z.object({
  name: short, firstName: short, lastName: short, email: maybe, phone: maybe, additionalEmails: z.array(short).max(20), additionalPhones: z.array(short).max(20),
  companyId: maybeId, companyName: short, jobTitle: maybe, emailStatus: z.enum(EMAIL_STATUSES).nullish(), type: z.enum(['lead', 'customer', 'cold', 'other']), source: maybe, website: maybe,
  address1: maybe, city: maybe, state: maybe, postalCode: maybe, country: maybe, timezone: maybe, dateOfBirth: maybe,
  dnd: dndInput, aiMode: z.enum(['off', 'suggest']), custom, tags: z.array(short).max(100),
}).partial()
/** A line of an imported file. `texts` is what it says about agreeing to texts: which kind, when, where and for which number. */
export const importRow = contactInput.extend({ texts: z.object({ info: z.boolean(), marketing: z.boolean(), stopped: z.boolean(), at: z.number().int(), where: short, phone: short }).partial({ stopped: true, at: true, where: true, phone: true }).optional() })
export const contactQuery = z.object({
  search: short, filters: conditionGroup, sort: short, dir: z.enum(['asc', 'desc']), limit: z.number().int().min(1).max(500), offset: z.number().int().min(0), companyId: id,
}).partial()
export const companyInput = z.object({
  name: short, website: maybe, phone: maybe, email: maybe, industry: maybe, description: text.nullish(), address1: maybe, city: maybe, state: maybe, postalCode: maybe, country: maybe, custom,
}).partial()
export const tagInput = z.object({ name: short.min(1), color, description: maybe }).partial()

export const fieldInput = z.object({
  object: z.enum(['contact', 'company', 'opportunity']), name: short.min(1),
  type: z.enum(['text', 'longtext', 'number', 'money', 'date', 'select', 'multiselect', 'checkbox', 'url', 'email', 'phone']), options: z.array(short.min(1)).max(200), position: z.number().int(), key: short.optional(),
})
export const valueInput = z.object({ name: short.min(1), value: text, key: short.optional() })

export const pipelineInput = z.object({
  name: short.min(1), position: z.number().int(),
  stages: z.array(z.object({ id: id.optional(), name: short, color: color.optional(), probability: z.number().int().min(0).max(100).optional(), staleDays: z.number().int().min(1).max(365).nullish() })).min(1).max(50),
  /** Where the opportunities of a removed stage go: removed stage id to new stage id. */
  moveTo: z.record(id, id),
}).partial()
export const opportunityInput = z.object({
  name: short, contactId: maybeId, companyId: maybeId, pipelineId: id, stageId: id, status: z.enum(['open', 'won', 'lost', 'abandoned']), valueCents: z.number().int().min(0),
  source: maybe, lostReason: maybe, expectedCloseAt: ms.nullish(), position: z.number(), custom,
}).partial()
export const taskInput = z.object({
  title: short, description: text.nullish(), type: z.enum(['todo', 'call', 'sms', 'email']), priority: z.enum(['none', 'low', 'medium', 'high']), dueAt: ms.nullish(), completedAt: ms.nullish(),
  contactId: maybeId, companyId: maybeId, opportunityId: maybeId,
  repeat: z.object({ every: z.enum(['day', 'weekday', 'week', 'month', 'year']), n: z.number().int().min(1).max(52) }).nullish(),
}).partial()
/** Several at once, each with its own values, so Undo can put every one of them back. */
export const taskChanges = z.object({ changes: z.array(taskInput.extend({ id })).min(1).max(5000) })
export const noteInput = z.object({ body: text, pinned: z.boolean(), contactId: maybeId, companyId: maybeId, opportunityId: maybeId }).partial()
export const fileInput = z.object({ name: short.min(1), folder: maybe, contactId: maybeId, companyId: maybeId, opportunityId: maybeId }).partial()

export const sendInput = z.object({
  id: z.uuid().optional(), contactId: id, channel: z.enum(['sms', 'email', 'comment']), body: text, subject: short.optional(), html: z.string().max(500_000).optional(), to: short.optional(), cc: short.optional(), bcc: short.optional(),
  threadId: short.optional(), fileIds: z.array(id).max(20).optional(), scheduledAt: ms.optional(), mailboxId: id.optional(), fromNumbers: z.array(short).max(100).optional(),
})
export const conversationPatch = z.object({ status: z.enum(['open', 'closed']), starred: z.boolean(), snoozedUntil: ms.nullable(), unread: z.number().int().min(0) }).partial()
export const templateInput = z.object({ name: short.min(1), channel: z.enum(['sms', 'email']), subject: maybe, body: z.string().max(500_000) }).partial()
export const smartListInput = z.object({ object: z.enum(['contact', 'company', 'opportunity']), name: short.min(1), filters: conditionGroup, columns: z.array(short).nullable(), position: z.number().int(), sort: z.object({ by: short, dir: z.enum(['asc', 'desc']) }).nullable() }).partial()

const hhmm = z.string().regex(/^([01]\d|2[0-4]):[0-5]\d$/)
export const day = z.enum(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])
const webLink = z.string().trim().max(2_000).refine(v => !v || isWebLink(v), 'This does not look like a web address')
/** The booking page of a type. What is left out stays as it is. */
export const bookingInput = z.object({
  on: z.boolean(), headline: short, thanks: z.string().max(2_000), redirectUrl: webLink, allowReschedule: z.boolean(), allowCancel: z.boolean(), tagIds: z.array(id).max(50),
  opportunity: z.object({ pipelineId: id, stageId: id }).nullable(),
  fields: z.array(z.object({
    id: z.string().regex(/^[\w-]{1,40}$/).refine(v => v !== 'name' && v !== 'email'), label: z.string().trim().min(1, 'Every question needs a text').max(300), type: z.enum(['text', 'longtext', 'phone', 'select', 'checkbox']), required: z.boolean(),
    options: z.array(z.string().trim().min(1).max(200)).max(50).optional(), saveTo: z.string().regex(/^contact\.[\w-]{1,80}$/).optional(),
  })).max(20),
}).partial()
export const calendarInput = z.object({
  name: short.min(1), slug: short, description: text.nullish(), color, durationMin: z.number().int().min(5).max(1440), intervalMin: z.number().int().min(5).max(1440),
  bufferBeforeMin: z.number().int().min(0).max(720), bufferAfterMin: z.number().int().min(0).max(720), minNoticeMin: z.number().int().min(0).max(100_000), maxDaysAhead: z.number().int().min(1).max(365), perSlot: z.number().int().min(1).max(100),
  locationType: z.enum(['google_meet', 'phone', 'custom']), locationValue: maybe, titleTemplate: short, notesTemplate: text.nullish(), confirmationMessage: text.nullish(), autoConfirm: z.boolean(), active: z.boolean(),
  availability: z.partialRecord(day, z.array(z.object({ start: hhmm, end: hhmm })).max(10)),
  booking: bookingInput, googleCalendarId: z.string().max(500).nullable(), conflictIds: z.array(z.string().max(500)).max(100).nullable(),
}).partial()
const dayText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
export const bookingRulesInput = z.object({
  /** Whole days nobody can book, first and last day included. */
  daysOff: z.array(z.object({ from: dayText, to: dayText, label: short.optional() }).refine(d => d.to >= d.from, 'The last day must be after the first')).max(200),
  /** Most appointments with people per day, by calendar id. A missing one has no limit. */
  dailyLimits: z.record(z.string(), z.number().int().min(1).max(100)),
  defaultId: id,
}).partial()
export type BookingRules = Required<z.infer<typeof bookingRulesInput>>
export const appointmentInput = z.object({
  calendarId: id, contactId: maybeId, opportunityId: maybeId, title: short, startAt: ms, endAt: ms, status: z.enum(['unconfirmed', 'confirmed', 'showed', 'no_show', 'cancelled', 'invalid']), location: maybe, notes: text.nullish(),
}).partial()
export const accountInput = z.object({
  businessName: short, ownerName: short, ownerEmail: short, ownerPhone: short, website: short, address: short,
  timezone: short.refine(tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false } }, 'Unknown timezone'),
  currency: z.string().length(3), emailSignature: text, aboutBusiness: text, aiVoice: text,
}).partial()

// ---- Automations ----

const zone = z.string().max(100).refine(tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false } }, 'Unknown timezone')
const between = (least: number, most: number, low: string, high: string) => z.number().int('Whole numbers only').min(least, low).max(most, high)
const address = z.string().trim().toLowerCase().max(320).pipe(z.email('That is not an email address'))
/** Settings are sent key by key, so everything may be left out. What does not fit together is refused by the server. */
export const sendingInput = z.object({
  windows: z.array(z.object({ days: z.array(day).max(7), start: hhmm, end: hhmm })).min(1, 'Keep at least one').max(20), timezone: zone, startDate: dayText.nullable(), endDate: dayText.nullable(),
  dailyLimit: between(1, 10_000, 'Send at least 1 a day', '10,000 is the most'), newPerDay: between(1, 10_000, 'At least 1 a day', '10,000 is the most').nullable(), followUpsFirst: z.boolean(),
  gapMin: between(1, 240, 'Leave at least 1 minute', 'Leave at most 4 hours').nullable(), gapRandom: between(0, 240, 'This cannot be less than 0', 'Add at most 4 hours').nullable(),
  perCompanyDay: between(0, 1000, 'This cannot be less than 0', '1,000 is the most').nullable(), bounceLimit: z.number().min(1, 'At least 1 percent').max(50, 'At most 50 percent').nullable(),
  stopOnAutoReply: z.boolean(), stopForCompany: z.boolean(), pauseOnBounces: z.boolean(), onInterested: z.object({ pipelineId: id, stageId: id }).nullable(), includeCustomers: z.boolean(), includeBusy: z.boolean(), sharedAddresses: z.boolean(),
}).partial()
export const emailSettingsInput = z.object({
  mailboxes: z.array(id).max(200), mailboxTags: z.array(z.string().trim().min(1).max(30)).max(50), shares: z.record(id, between(0, 100, 'This cannot be less than 0', '100 is the most')).nullable(),
  trackOpens: z.boolean(), trackClicks: z.boolean(), textOnly: z.enum(['off', 'first', 'all']), cc: z.array(address).max(10), bcc: z.array(address).max(10),
  optOut: z.enum(['line', 'link', 'none']), optOutText: z.string().max(500), optOutHeader: z.boolean(), autoPick: z.enum(['replies', 'opens', 'clicks']).nullable(),
}).partial()
export const settingsPatchInput = z.object({
  allowReentry: z.boolean(), stopOnResponse: z.boolean(), window: z.object({ start: hhmm, end: hhmm, days: z.array(day).max(7) }).nullable(), email: emailSettingsInput, sending: sendingInput.nullable(),
}).partial()

const duration = z.object({ amount: z.number().positive().max(10_000), unit: z.enum(['minutes', 'hours', 'days', 'weeks']) })
export const peopleInput = z.object({
  contactIds: z.array(id).max(100_000), rows: z.array(contactInput.extend({ vars: z.record(z.string().max(200), z.string().max(20_000)).optional() })).max(50_000), source: z.string().max(200),
  start: z.object({ at: ms, size: z.number().int().min(1).max(100_000), every: duration }).partial(), spread: z.boolean(), unsure: z.enum(['add', 'leave_out']),
}).partial()
export const peoplePatch = z.object({ ids: z.array(id).min(1).max(100_000), action: z.enum(['pause', 'resume', 'stop', 'skip']).optional(), interest: z.enum(INTERESTS).nullable().optional() })
/** Emails with days between them, for whoever makes an automation out of them. */
export const emailsInput = z.array(z.object({
  id: id.optional(), waitDays: z.number().int().min(0).max(365), thread: z.enum(['reply', 'new']).optional(), wordings: z.array(z.object({ id: id.optional(), subject: z.string().max(1_000), html: z.string().max(200_000) })).min(1).max(10),
})).min(1).max(20)
