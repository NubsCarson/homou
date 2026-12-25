import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { BookingSettings } from '../../shared/booking.ts'
import type { DnsHealth, InboxCheck, Interest } from '../../shared/campaigns.ts'
import type { Widget } from '../../shared/metrics.ts'
import type { Duration } from '../../shared/workflows.ts'
import type { AgentScope, AgentShare, AgentToolSetting, AgentTrigger, Availability, ConditionGroup, Dnd, WorkflowGraph, WorkflowSettings, WaitFor, AiStep, KnowledgeConfig } from '../../shared/types.ts'
import type { ModelChoice } from '../../shared/models.ts'

const id = () => text().primaryKey().$defaultFn(() => crypto.randomUUID())
const createdAt = () => integer().notNull().$defaultFn(() => Date.now())
const updatedAt = () => integer().notNull().$defaultFn(() => Date.now()).$onUpdateFn(() => Date.now())
const bool = () => integer({ mode: 'boolean' }).notNull().default(false)
const json = <T>() => text({ mode: 'json' }).$type<T>()

export const settings = sqliteTable('settings', {
  key: text().primaryKey(),
  value: json<unknown>(),
  secret: bool(),
  updatedAt: updatedAt(),
})

export const companies = sqliteTable('companies', {
  id: id(),
  name: text().notNull(),
  website: text(),
  phone: text(),
  email: text(),
  industry: text(),
  description: text(),
  address1: text(),
  city: text(),
  state: text(),
  postalCode: text(),
  country: text(),
  custom: json<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const contacts = sqliteTable('contacts', {
  id: id(),
  firstName: text().notNull().default(''),
  lastName: text().notNull().default(''),
  email: text(),
  phone: text(),
  additionalEmails: json<string[]>().notNull().default([]),
  additionalPhones: json<string[]>().notNull().default([]),
  companyId: text().references(() => companies.id, { onDelete: 'set null' }),
  jobTitle: text(),
  /** What the file they came from says about the address in `email`, or `invalid` after a hard bounce. Null: nobody said anything. */
  emailStatus: text({ enum: ['valid', 'catch_all', 'unknown', 'invalid'] }),
  /** `cold`: only here because an automation writes to them. Becomes a lead when they answer. */
  type: text({ enum: ['lead', 'customer', 'cold', 'other'] }).notNull().default('lead'),
  source: text(),
  website: text(),
  address1: text(),
  city: text(),
  state: text(),
  postalCode: text(),
  country: text(),
  timezone: text(),
  dateOfBirth: text(),
  dnd: json<Dnd>().notNull().default({}),
  aiMode: text({ enum: ['off', 'suggest'] }).notNull().default('suggest'),
  brief: json<{ text: string; createdAt: number }>(),
  custom: json<Record<string, unknown>>().notNull().default({}),
  sample: bool(),
  lastActivityAt: integer(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, t => [index('contacts_email').on(t.email), index('contacts_phone').on(t.phone), index('contacts_company').on(t.companyId)])

export const tags = sqliteTable('tags', {
  id: id(),
  name: text().notNull().unique(),
  color: text().notNull().default('#64748B'),
  description: text(),
  createdAt: createdAt(),
})

export const contactTags = sqliteTable('contact_tags', {
  contactId: text().notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  tagId: text().notNull().references(() => tags.id, { onDelete: 'cascade' }),
}, t => [primaryKey({ columns: [t.contactId, t.tagId] })])

export const customFields = sqliteTable('custom_fields', {
  id: id(),
  object: text({ enum: ['contact', 'company', 'opportunity'] }).notNull(),
  key: text().notNull(),
  name: text().notNull(),
  type: text({ enum: ['text', 'longtext', 'number', 'money', 'date', 'select', 'multiselect', 'checkbox', 'url', 'email', 'phone'] }).notNull().default('text'),
  options: json<string[]>().notNull().default([]),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
}, t => [uniqueIndex('custom_fields_key').on(t.object, t.key)])

export const customValues = sqliteTable('custom_values', {
  id: id(),
  name: text().notNull(),
  key: text().notNull().unique(),
  value: text().notNull().default(''),
  updatedAt: updatedAt(),
})

export const pipelines = sqliteTable('pipelines', {
  id: id(),
  name: text().notNull(),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
})

export const stages = sqliteTable('stages', {
  id: id(),
  pipelineId: text().notNull().references(() => pipelines.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  color: text().notNull().default('#64748B'),
  probability: integer().notNull().default(0),
  position: integer().notNull().default(0),
})

export const opportunities = sqliteTable('opportunities', {
  id: id(),
  name: text().notNull(),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  companyId: text().references(() => companies.id, { onDelete: 'set null' }),
  pipelineId: text().notNull().references(() => pipelines.id, { onDelete: 'cascade' }),
  stageId: text().notNull().references(() => stages.id, { onDelete: 'cascade' }),
  status: text({ enum: ['open', 'won', 'lost', 'abandoned'] }).notNull().default('open'),
  valueCents: integer().notNull().default(0),
  source: text(),
  lostReason: text(),
  expectedCloseAt: integer(),
  position: real().notNull().default(0),
  stageChangedAt: integer().notNull().$defaultFn(() => Date.now()),
  closedAt: integer(),
  custom: json<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, t => [index('opps_stage').on(t.stageId), index('opps_contact').on(t.contactId)])

export const conversations = sqliteTable('conversations', {
  id: id(),
  contactId: text().notNull().unique().references(() => contacts.id, { onDelete: 'cascade' }),
  status: text({ enum: ['open', 'closed'] }).notNull().default('open'),
  unread: integer().notNull().default(0),
  starred: bool(),
  snoozedUntil: integer(),
  lastMessageAt: integer(),
  lastInboundAt: integer(),
  lastOutboundAt: integer(),
  lastPreview: text(),
  lastChannel: text(),
  lastDirection: text({ enum: ['in', 'out'] }),
  createdAt: createdAt(),
}, t => [index('conversations_last').on(t.lastMessageAt)])

export const messages = sqliteTable('messages', {
  id: id(),
  conversationId: text().notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  contactId: text().notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  channel: text({ enum: ['sms', 'email', 'call', 'comment'] }).notNull(),
  direction: text({ enum: ['in', 'out'] }).notNull(),
  status: text({ enum: ['scheduled', 'queued', 'sending', 'sent', 'delivered', 'failed', 'received'] }).notNull(),
  subject: text(),
  body: text().notNull().default(''),
  html: text(),
  fromAddress: text(),
  toAddress: text(),
  cc: text(),
  bcc: text(),
  provider: text(),
  providerId: text(),
  threadId: text(),
  rfcMessageId: text(),
  error: text(),
  source: text({ enum: ['me', 'workflow', 'agent', 'sync', 'contact', 'campaign'] }).notNull().default('me'),
  runId: text(),
  /** The connected mailbox it goes out from or came in to. Null is the main one. */
  mailboxId: text(),
  /** The automation and the step that wrote it. */
  workflowId: text(),
  stepId: text(),
  simulated: bool(),
  /** A text that offers something. By itself it only goes to people who said yes to marketing. */
  offer: bool(),
  scheduledAt: integer(),
  createdAt: createdAt(),
}, t => [
  index('messages_conversation').on(t.conversationId, t.createdAt),
  uniqueIndex('messages_provider').on(t.provider, t.providerId),
  index('messages_status').on(t.status, t.scheduledAt),
  index('messages_contact').on(t.contactId),
  index('messages_workflow').on(t.workflowId, t.stepId),
  // Every email that comes in asks for its conversation this way.
  index('messages_thread').on(t.threadId),
  index('messages_rfc').on(t.rfcMessageId),
])

/** Twilio ids of the texts and calls of deleted contacts, so the next look at recent ones does not bring the person back. */
export const forgotten = sqliteTable('forgotten', { sid: text().primaryKey() })

export const calls = sqliteTable('calls', {
  id: id(),
  messageId: text().notNull().references(() => messages.id, { onDelete: 'cascade' }),
  contactId: text().notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  direction: text({ enum: ['in', 'out'] }).notNull(),
  status: text({ enum: ['ringing', 'in_progress', 'completed', 'missed', 'voicemail', 'failed', 'busy', 'no_answer', 'canceled'] }).notNull(),
  providerSid: text().unique(),
  fromNumber: text(),
  toNumber: text(),
  startedAt: integer().notNull().$defaultFn(() => Date.now()),
  durationSec: integer().notNull().default(0),
  outcome: text(),
  notes: text(),
  recordingFileId: text(),
  transcript: text(),
  summary: text(),
}, t => [index('calls_message').on(t.messageId), index('calls_contact').on(t.contactId)])

export const files = sqliteTable('files', {
  id: id(),
  name: text().notNull(),
  mime: text().notNull(),
  size: integer().notNull(),
  path: text().notNull(),
  folder: text(),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  companyId: text().references(() => companies.id, { onDelete: 'cascade' }),
  opportunityId: text().references(() => opportunities.id, { onDelete: 'cascade' }),
  messageId: text().references(() => messages.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
}, t => [index('files_contact').on(t.contactId), index('files_message').on(t.messageId), index('files_opportunity').on(t.opportunityId)])

export const notes = sqliteTable('notes', {
  id: id(),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  companyId: text().references(() => companies.id, { onDelete: 'cascade' }),
  opportunityId: text().references(() => opportunities.id, { onDelete: 'cascade' }),
  body: text().notNull(),
  pinned: bool(),
  source: text({ enum: ['me', 'workflow', 'agent'] }).notNull().default('me'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, t => [index('notes_contact').on(t.contactId), index('notes_opportunity').on(t.opportunityId)])

export const tasks = sqliteTable('tasks', {
  id: id(),
  title: text().notNull(),
  description: text(),
  type: text({ enum: ['todo', 'call', 'sms', 'email'] }).notNull().default('todo'),
  priority: text({ enum: ['none', 'low', 'medium', 'high'] }).notNull().default('none'),
  dueAt: integer(),
  completedAt: integer(),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  companyId: text().references(() => companies.id, { onDelete: 'cascade' }),
  opportunityId: text().references(() => opportunities.id, { onDelete: 'cascade' }),
  source: text({ enum: ['me', 'workflow', 'agent'] }).notNull().default('me'),
  /** The automation and the step that added it. */
  workflowId: text(),
  stepId: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, t => [index('tasks_due').on(t.completedAt, t.dueAt), index('tasks_contact').on(t.contactId), index('tasks_opportunity').on(t.opportunityId), index('tasks_workflow').on(t.workflowId, t.stepId)])

export const calendars = sqliteTable('calendars', {
  id: id(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  description: text(),
  color: text().notNull().default('#2563EB'),
  durationMin: integer().notNull().default(30),
  intervalMin: integer().notNull().default(30),
  bufferBeforeMin: integer().notNull().default(0),
  bufferAfterMin: integer().notNull().default(0),
  minNoticeMin: integer().notNull().default(0),
  maxDaysAhead: integer().notNull().default(60),
  perSlot: integer().notNull().default(1),
  locationType: text({ enum: ['google_meet', 'phone', 'custom'] }).notNull().default('google_meet'),
  locationValue: text(),
  titleTemplate: text().notNull().default('{{calendar.name}} with {{contact.name}}'),
  notesTemplate: text(),
  confirmationMessage: text(),
  autoConfirm: integer({ mode: 'boolean' }).notNull().default(true),
  availability: json<Availability>().notNull(),
  active: integer({ mode: 'boolean' }).notNull().default(true),
  booking: json<Partial<BookingSettings>>().notNull().default({}),
  /** The Google calendar new appointments go to. Null is the main calendar of the main account. */
  googleCalendarId: text(),
  /** Google calendars whose events block times here. Null is every one that is switched on. */
  conflictIds: json<string[]>(),
  createdAt: createdAt(),
})

/** Calendars found in the connected Google accounts. */
export const googleCalendars = sqliteTable('google_calendars', {
  /** Account id, a slash, then Google's own id. */
  id: text().primaryKey(),
  accountId: text().notNull(),
  calendarId: text().notNull(),
  name: text().notNull(),
  color: text(),
  primary: bool(),
  /** Whether the owner may add events to it. */
  canWrite: bool(),
  /** Its events are brought in and block times. */
  on: bool(),
  /** Where Google's change list was last read up to. */
  syncToken: text(),
})

export const appointments = sqliteTable('appointments', {
  id: id(),
  calendarId: text().notNull().references(() => calendars.id, { onDelete: 'cascade' }),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  opportunityId: text().references(() => opportunities.id, { onDelete: 'set null' }),
  title: text().notNull(),
  startAt: integer().notNull(),
  endAt: integer().notNull(),
  status: text({ enum: ['unconfirmed', 'confirmed', 'showed', 'no_show', 'cancelled', 'invalid'] }).notNull().default('confirmed'),
  location: text(),
  notes: text(),
  source: text({ enum: ['me', 'workflow', 'agent', 'google', 'booking'] }).notNull().default('me'),
  /** The google_calendars row its event is in. */
  googleCalendarId: text(),
  googleEventId: text(),
  /** Lets the person who booked move or cancel it. */
  manageToken: text().unique(),
  /** What they filled in, as label and answer. */
  answers: json<{ label: string; value: string }[]>(),
  guestTimezone: text(),
  syncError: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, t => [index('appointments_start').on(t.startAt), index('appointments_contact').on(t.contactId), index('appointments_opportunity').on(t.opportunityId)])

export const googleEvents = sqliteTable('google_events', {
  id: text().primaryKey(),
  title: text().notNull().default('Busy'),
  startAt: integer().notNull(),
  endAt: integer().notNull(),
  allDay: bool(),
  busy: integer({ mode: 'boolean' }).notNull().default(true),
  link: text(),
  attendees: json<string[]>().notNull().default([]),
  /** The google_calendars row it came from. Null is the main one. */
  calendarId: text(),
}, t => [index('google_events_start').on(t.startAt)])

export const activities = sqliteTable('activities', {
  id: id(),
  type: text().notNull(),
  title: text().notNull(),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  companyId: text().references(() => companies.id, { onDelete: 'cascade' }),
  opportunityId: text().references(() => opportunities.id, { onDelete: 'cascade' }),
  actor: text({ enum: ['me', 'workflow', 'agent', 'sync', 'contact', 'campaign'] }).notNull().default('me'),
  meta: json<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, t => [index('activities_contact').on(t.contactId, t.createdAt), index('activities_type').on(t.type, t.createdAt), index('activities_opportunity').on(t.opportunityId)])

export const smartLists = sqliteTable('smart_lists', {
  id: id(),
  object: text({ enum: ['contact', 'company', 'opportunity'] }).notNull().default('contact'),
  name: text().notNull(),
  filters: json<ConditionGroup>().notNull(),
  columns: json<string[]>(),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
})

export const templates = sqliteTable('templates', {
  id: id(),
  name: text().notNull(),
  channel: text({ enum: ['sms', 'email'] }).notNull(),
  subject: text(),
  body: text().notNull().default(''),
  updatedAt: updatedAt(),
})

export const workflows = sqliteTable('workflows', {
  id: id(),
  name: text().notNull(),
  description: text(),
  /** `paused` holds everybody where they are. */
  status: text({ enum: ['draft', 'published', 'paused'] }).notNull().default('draft'),
  draft: json<WorkflowGraph>().notNull(),
  /** Count at once, for everyone in it. Only the steps have versions. */
  settings: json<WorkflowSettings>().notNull(),
  versionId: text(),
  /** Nothing leaves this computer. Only for an automation nobody has gone through for real. */
  practice: bool(),
  /** Why it was paused, when the CRM did it. */
  pausedReason: text(),
  launchedAt: integer(),
  /** Everyone is through and nothing starts it by itself. Cleared when someone is added. */
  finishedAt: integer(),
  /** Wordings that are switched off, as "<step id>/<wording id>". Not in the steps, so an open builder never switches one back on. */
  wordingsOff: json<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const workflowVersions = sqliteTable('workflow_versions', {
  id: id(),
  workflowId: text().notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  version: integer().notNull(),
  graph: json<WorkflowGraph>().notNull(),
  /** As they were on that day. The ones that count are in `workflows`. */
  settings: json<WorkflowSettings>().notNull(),
  createdAt: createdAt(),
})

export const workflowRuns = sqliteTable('workflow_runs', {
  id: id(),
  workflowId: text().notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  versionId: text().notNull().references(() => workflowVersions.id, { onDelete: 'cascade' }),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  opportunityId: text().references(() => opportunities.id, { onDelete: 'cascade' }),
  appointmentId: text().references(() => appointments.id, { onDelete: 'set null' }),
  status: text({ enum: ['active', 'waiting', 'completed', 'removed', 'failed'] }).notNull().default('active'),
  stepId: text(),
  resumeAt: integer(),
  waitFor: json<WaitFor>(),
  /** In line for an email, not before this time. Null: not in line. */
  turnAt: integer(),
  vars: json<Record<string, unknown>>().notNull().default({}),
  trigger: json<Record<string, unknown>>().notNull().default({}),
  depth: integer().notNull().default(0),
  test: bool(),
  reason: text(),
  /** Why it ended early. */
  outcome: text({ enum: ['replied', 'bounced', 'unsubscribed', 'stopped'] }),
  createdAt: createdAt(),
  finishedAt: integer(),
}, t => [index('runs_status').on(t.status, t.resumeAt), index('runs_workflow').on(t.workflowId, t.createdAt), index('runs_turn').on(t.workflowId, t.turnAt), index('runs_contact').on(t.contactId), index('runs_opportunity').on(t.opportunityId), index('runs_appointment').on(t.appointmentId)])

/** One row for every person of an automation, however often they go through it. Where they are is only in their run. */
export const workflowPeople = sqliteTable('workflow_people', {
  id: id(),
  workflowId: text().notNull().references(() => workflows.id, { onDelete: 'cascade' }),
  contactId: text().notNull().references(() => contacts.id, { onDelete: 'cascade' }),
  /** Their newest run. Null: on the list, not started. */
  runId: text(),
  /** File or list they came from. Null: a trigger started them. */
  source: text(),
  /** Own columns of the import, {{lead.x}}. */
  vars: json<Record<string, string>>().notNull().default({}),
  /** Not before this time. */
  startAt: integer(),
  /** They start a few at a time, together with everyone who has the same id. */
  batch: json<{ id: string; size: number; every: Duration }>(),
  startedAt: integer(),
  /** Why they never started. */
  leftOut: text(),
  pausedAt: integer(),
  pausedReason: text(),
  /** Sends them every email of this automation, and since when. */
  mailboxId: text(),
  mailboxAt: integer(),
  /** Out of office until then. */
  awayUntil: integer(),
  firstEmailAt: integer(),
  lastEmailAt: integer(),
  firstAnswerAt: integer(),
  lastAnswerAt: integer(),
  /** What their answer means, and since when it says so. */
  interest: text().$type<Interest>(),
  interestAt: integer(),
  createdAt: createdAt(),
}, t => [uniqueIndex('workflow_people_once').on(t.workflowId, t.contactId), index('workflow_people_start').on(t.workflowId, t.runId, t.startAt), index('workflow_people_contact').on(t.contactId)])

export const workflowLogs = sqliteTable('workflow_logs', {
  id: id(),
  runId: text().notNull().references(() => workflowRuns.id, { onDelete: 'cascade' }),
  workflowId: text().notNull(),
  stepId: text().notNull(),
  type: text().notNull(),
  name: text().notNull(),
  status: text({ enum: ['done', 'waiting', 'skipped', 'failed'] }).notNull(),
  detail: text(),
  output: json<unknown>(),
  createdAt: createdAt(),
}, t => [index('logs_run').on(t.runId, t.createdAt), index('logs_step').on(t.workflowId, t.stepId)])

export const agents = sqliteTable('agents', {
  id: id(),
  name: text().notNull(),
  description: text(),
  instructions: text().notNull().default(''),
  model: text().$type<ModelChoice>().notNull().default('smart'),
  tools: json<AgentToolSetting[]>().notNull().default([]),
  trigger: json<AgentTrigger>().notNull().default({ type: 'manual' }),
  maxSteps: integer().notNull().default(12),
  monthlyCapUsd: real().notNull().default(5),
  tone: text({ enum: ['friendly', 'neutral', 'direct', 'professional', 'playful'] }),
  length: text({ enum: ['short', 'normal', 'thorough'] }).notNull().default('normal'),
  /** Files and links it may send to people, and when. */
  shares: json<AgentShare[]>().notNull().default([]),
  scope: json<AgentScope>().notNull().default({}),
  enabled: bool(),
  lastRunAt: integer(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const aiRuns = sqliteTable('ai_runs', {
  id: id(),
  kind: text({ enum: ['assistant', 'agent', 'workflow', 'reply', 'brief', 'summary', 'other'] }).notNull(),
  agentId: text().references(() => agents.id, { onDelete: 'cascade' }),
  threadId: text(),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  title: text(),
  status: text({ enum: ['running', 'needs_approval', 'done', 'failed', 'skipped'] }).notNull().default('running'),
  prompt: text().notNull().default(''),
  steps: json<AiStep[]>().notNull().default([]),
  output: text(),
  /** Files the owner added to a question. */
  fileIds: json<string[]>().notNull().default([]),
  model: text(),
  inputTokens: integer().notNull().default(0),
  outputTokens: integer().notNull().default(0),
  /** What was billed. Zero while the owner's Claude plan covers it. */
  costUsd: real().notNull().default(0),
  /** What the same use costs at API prices, for per-agent limits. */
  valueUsd: real().notNull().default(0),
  error: text(),
  createdAt: createdAt(),
  finishedAt: integer(),
}, t => [index('ai_runs_kind').on(t.kind, t.createdAt), index('ai_runs_agent').on(t.agentId, t.createdAt), index('ai_runs_contact').on(t.contactId)])

export const approvals = sqliteTable('approvals', {
  id: id(),
  runId: text().references(() => aiRuns.id, { onDelete: 'cascade' }),
  agentId: text().references(() => agents.id, { onDelete: 'cascade' }),
  contactId: text().references(() => contacts.id, { onDelete: 'cascade' }),
  tool: text().notNull(),
  args: json<Record<string, unknown>>().notNull(),
  title: text().notNull(),
  status: text({ enum: ['pending', 'approved', 'denied', 'failed', 'expired'] }).notNull().default('pending'),
  result: text(),
  createdAt: createdAt(),
  decidedAt: integer(),
}, t => [index('approvals_status').on(t.status, t.createdAt), index('approvals_contact').on(t.contactId), index('approvals_run').on(t.runId)])

/** The name and pin of an Ask AI chat. Its questions are the ai_runs with the same threadId. */
export const aiThreads = sqliteTable('ai_threads', {
  id: text().primaryKey(),
  title: text(),
  pinnedAt: integer(),
  createdAt: createdAt(),
})

export const knowledge = sqliteTable('knowledge', {
  id: id(),
  title: text().notNull(),
  kind: text({ enum: ['note', 'link', 'file', 'repo'] }).notNull().default('note'),
  /** The text of a note. Everything else keeps its text in knowledge_chunks. */
  body: text().notNull().default(''),
  /** Null: the whole company, so every agent. Otherwise only these agents. */
  agentIds: json<string[]>(),
  config: json<KnowledgeConfig>().notNull().default({}),
  status: text({ enum: ['ready', 'working', 'failed'] }).notNull().default('ready'),
  error: text(),
  /** Pages or files read. */
  itemCount: integer().notNull().default(0),
  syncedAt: integer(),
  enabled: integer({ mode: 'boolean' }).notNull().default(true),
  updatedAt: updatedAt(),
})

/** Searchable pieces of a link, file or repository. knowledge_fts follows this table through triggers. */
export const knowledgeChunks = sqliteTable('knowledge_chunks', {
  id: integer().primaryKey({ autoIncrement: true }),
  sourceId: text().notNull().references(() => knowledge.id, { onDelete: 'cascade' }),
  /** Web address, or path inside the repository. */
  path: text().notNull(),
  title: text().notNull().default(''),
  part: integer().notNull().default(0),
  /** First line of this piece, for code. */
  line: integer(),
  text: text().notNull(),
}, t => [index('knowledge_chunks_source').on(t.sourceId, t.path, t.part)])

export const dashboards = sqliteTable('dashboards', {
  id: id(),
  name: text().notNull(),
  description: text(),
  widgets: json<Widget[]>().notNull().default([]),
  /** A preset such as "30d". What is picked on screen lives in the address. */
  range: text().notNull().default('30d'),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** Google accounts that can send. "main" is the one that also does the calendar and everyday email. */
export const mailboxes = sqliteTable('mailboxes', {
  id: id(),
  email: text().notNull().unique(),
  /** The name people see. */
  name: text().notNull().default(''),
  signature: text(),
  paused: bool(),
  /** Most automation emails a day, once it is warmed up. */
  dailyLimit: integer().notNull().default(30),
  /** Starts low and sends a little more each day. */
  rampUp: integer({ mode: 'boolean' }).notNull().default(true),
  /** Emails on the first day, and how many more after every day it sent. */
  rampStart: integer().notNull().default(5),
  rampStep: integer().notNull().default(3),
  /** Least minutes between two automation emails, and how many more there may be. The extra is different every time. */
  gapMin: integer().notNull().default(8),
  gapExtra: integer().notNull().default(4),
  /** To sort many of them, and to pick them for an automation together. */
  tags: json<string[]>().notNull().default([]),
  /** Answers go there instead. Null is back to the mailbox itself. */
  replyTo: text(),
  /** Why it is paused, when the CRM did it. */
  pausedReason: text(),
  /** Google said it sent too much. It goes on by itself after this. */
  restUntil: integer(),
  /** The owner carried on after too many emails came back. Only later ones count from then on. */
  bouncesFrom: integer(),
  inboxCheck: json<InboxCheck>(),
  /** Emails with one of these in them never come in: the code a warm-up tool puts in its mail. */
  skipWords: json<string[]>().notNull().default([]),
  /** Only people who are already in the CRM. For mailboxes that send to lists. The main account has a switch of its own. */
  knownOnly: bool(),
  /** How many days of older email with people who are not in the CRM came in when it was added. 0 is from then on. */
  importDays: integer().notNull().default(0),
  dns: json<DnsHealth>(),
  createdAt: createdAt(),
})

/**
 * One row for every tracked email that really went out, from an automation or by hand. All email numbers are counted
 * from here. It has no foreign keys on purpose: deleting a contact must not change what was reported.
 */
export const emailSends = sqliteTable('email_sends', {
  messageId: text().primaryKey(),
  /** Stands for this email in the pixel and links. Says nothing about who it is. */
  token: text().notNull().unique(),
  contactId: text(),
  workflowId: text(),
  runId: text(),
  stepId: text(),
  variantId: text(),
  mailboxId: text(),
  sentAt: integer().notNull(),
  practice: bool(),
  /** Went out in its turn from the sender, not right away. */
  paced: bool(),
  tracksOpens: bool(),
  tracksClicks: bool(),
  links: json<string[]>().notNull().default([]),
  /** First time each happened, by a person. Null is never. */
  openedAt: integer(),
  clickedAt: integer(),
  repliedAt: integer(),
  autoRepliedAt: integer(),
  bouncedAt: integer(),
  unsubscribedAt: integer(),
  /** The answer was a good one. Copied from the person, so it can be counted per step. */
  positive: bool(),
}, t => [index('email_sends_flow').on(t.workflowId, t.sentAt), index('email_sends_workflow').on(t.workflowId, t.stepId), index('email_sends_mailbox').on(t.mailboxId, t.sentAt), index('email_sends_contact').on(t.contactId, t.sentAt), index('email_sends_run').on(t.runId)])

export const emailEvents = sqliteTable('email_events', {
  id: id(),
  messageId: text().notNull(),
  type: text({ enum: ['open', 'click', 'reply', 'auto_reply', 'bounce', 'unsubscribe'] }).notNull(),
  at: integer().notNull(),
  /** Opened by a mail scanner or a privacy proxy, not by a person. Never counted. */
  machine: bool(),
  url: text(),
  detail: text(),
  /** Where it came from: the tracker's own number or the message that arrived. The same one is never stored twice. */
  ref: text().unique(),
}, t => [index('email_events_message').on(t.messageId, t.type), index('email_events_at').on(t.type, t.at)])

/** Addresses and whole domains that no automation may write to by email. */
export const blocklist = sqliteTable('blocklist', {
  id: id(),
  value: text().notNull().unique(),
  reason: text({ enum: ['unsubscribed', 'bounced', 'manual'] }).notNull().default('manual'),
  createdAt: createdAt(),
})

export const notifications = sqliteTable('notifications', {
  id: id(),
  title: text().notNull(),
  body: text(),
  link: text(),
  readAt: integer(),
  createdAt: createdAt(),
}, t => [index('notifications_created').on(t.createdAt)])

// ---- Supabase ----

/** Every change that still has to go to the connected Supabase project. Triggers fill it (server/sync/tables.ts), so no service has to know. */
export const syncLog = sqliteTable('sync_log', {
  seq: integer().primaryKey({ autoIncrement: true }),
  tbl: text().notNull(),
  /** The id, or the parts of the key as a JSON list. */
  pk: text().notNull(),
  at: integer().notNull(),
  /** Supabase did not take this row. It is tried again after this time, or when it changes. */
  heldUntil: integer(),
  error: text(),
}, t => [index('sync_log_row').on(t.tbl, t.pk)])

/** Which project, how far it was read and who does the work. Belongs to this computer and never leaves it. */
export const syncState = sqliteTable('sync_state', { key: text().primaryKey(), value: json<unknown>() })

/** What happened to the bytes of each file: here and in Supabase, too big for the plan, or not there yet. */
export const syncFiles = sqliteTable('sync_files', {
  path: text().primaryKey(),
  state: text({ enum: ['done', 'too_big', 'missing'] }).notNull(),
  triedAt: integer().notNull(),
})

/** Versions that lost against a newer one from another computer. */
export const syncConflicts = sqliteTable('sync_conflicts', {
  id: id(),
  tbl: text().notNull(),
  rowId: text().notNull(),
  lost: json<Record<string, unknown>>().notNull(),
  /** newer: changed in two places. same: made twice. parent: what it belonged to was deleted. */
  why: text({ enum: ['newer', 'same', 'parent'] }).notNull().default('newer'),
  createdAt: createdAt(),
}, t => [index('sync_conflicts_created').on(t.createdAt)])

/** What happened on a computer that does not run the automations, for the one that does. */
export const waitingEvents = sqliteTable('waiting_events', {
  id: id(),
  event: json<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
})
