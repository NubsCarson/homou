import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'

/**
 * The part of 0006_automations.sql that is too much for SQL: every campaign becomes an automation under the same id, with everyone in it where they were.
 * It belongs to that migration and stays the way it is. So it uses nothing of the CRM, which goes on changing, and works every id and time out from the old
 * records, because each computer does this by itself and all of them have to end up with the same.
 */

type Wording = { id: string; subject: string; html: string; off?: boolean }
type Email = { id: string; waitDays: number; variants: Wording[] }
type Campaign = { id: string; name: string; status: string; steps: string; settings: string; mailbox_ids: string; practice: number; paused_reason: string | null; launched_at: number | null; created_at: number; updated_at: number }
type Lead = { id: string; contact_id: string; status: string; next_at: number | null; mailbox_id: string | null; vars: string; interest: string | null; reason: string | null; last_sent_at: number | null; replied_at: number | null; finished_at: number | null; created_at: number; labelled_at: number | null }
/** An email of a campaign. `sent_at` 0: written, and nobody knows yet that it went out. */
type Send = { message_id: string; contact_id: string | null; lead_id: string | null; step_id: string | null; sent_at: number; replied_at: number | null; written_at: number | null; subject: string | null }

const USUAL = {
  days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00', timezone: 'UTC', startDate: null, endDate: null, dailyLimit: 100, newPerDay: null, followUpsFirst: true, stopOnReply: true, stopOnAutoReply: false, stopForCompany: true,
  trackOpens: false, trackClicks: false, textOnly: 'first', optOut: 'line', optOutText: 'Not a fit? Just reply "stop" and I will not email again.', autoPick: null, pauseOnBounces: true, onInterested: null, includeCustomers: false, includeBusy: false, mailboxTags: [],
}
function settingsOf(c: Campaign) {
  const s: typeof USUAL = { ...USUAL, ...JSON.parse(c.settings) }
  return {
    allowReentry: false, stopOnResponse: s.stopOnReply, window: null,
    email: { mailboxes: JSON.parse(c.mailbox_ids), mailboxTags: s.mailboxTags, shares: null, sharesSince: 0, trackOpens: s.trackOpens, trackClicks: s.trackClicks, textOnly: s.textOnly, cc: [], bcc: [], optOut: s.optOut, optOutText: s.optOutText, optOutHeader: true, autoPick: s.autoPick },
    sending: {
      windows: [{ days: s.days, start: s.start, end: s.end }], timezone: s.timezone, startDate: s.startDate, endDate: s.endDate, dailyLimit: s.dailyLimit, newPerDay: s.newPerDay, followUpsFirst: s.followUpsFirst, gapMin: null, gapRandom: null, perCompanyDay: null,
      stopOnAutoReply: s.stopOnAutoReply, stopForCompany: s.stopForCompany, pauseOnBounces: s.pauseOnBounces, bounceLimit: null, onInterested: s.onInterested, includeCustomers: s.includeCustomers, includeBusy: s.includeBusy,
      // Campaigns wrote to info@ and the like too, so nobody who is in one is left out now.
      sharedAddresses: true,
    },
  }
}

/** The emails as steps, with a wait before each one that had days in front of it. `waits`: the id of that wait, by email. */
function stepsOf(emails: Email[]) {
  const steps: object[] = [], waits = new Map<string, string>()
  emails.forEach(({ id, waitDays, variants }, i) => {
    if (i && waitDays > 0) {
      waits.set(id, `wait_${waits.size + 1}`)
      steps.push({ id: waits.get(id), type: 'wait', config: { mode: 'duration', duration: { amount: waitDays, unit: 'days' }, time: '09:00', direction: 'before', offset: { amount: 1, unit: 'hours' }, ifPassed: 'continue' } })
    }
    const inUse = variants.filter(v => !v.off), [a, ...others] = variants.map(({ off: _, ...v }) => v)
    // Without a subject it went out as a reply. One that is switched off has no say in that.
    const thread = i && !(inUse.length ? inUse : variants).some(v => v.subject.trim()) ? 'reply' : 'new'
    steps.push({ id, type: 'send_email', config: { thread, approve: false, subject: a.subject, html: a.html, ...(a.id !== 'a' && { wordingId: a.id }), ...(others.length && { others }) } })
  })
  return { steps, waits, off: emails.flatMap(e => e.variants.filter(v => v.off).map(v => `${e.id}/${v.id}`)) }
}
const canGoOut = (e: Email) => e.variants.some(v => !v.off && (/<img/i.test(v.html) || v.html.replace(/<[^>]*>|&nbsp;/g, '').trim()))

/** The id an email of an automation has. With it, asking for the same one again never sends a second one. */
function messageId(runId: string, stepId: string) {
  const h = createHash('sha256').update(`${runId}:${stepId}:0`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const UPDATED = 'Updated. Look it over and carry on', OPEN = ['waiting', 'active', 'paused'], AWAY = 'Away until ', DAY = 86_400_000
const ENDED: Record<string, string> = { replied: 'They replied', bounced: 'The email came back', unsubscribed: 'They unsubscribed', stopped: 'It was stopped' }
/** "Away until March 3" as a time on the night after it. The year is not in there, but the next email is due soon after. */
function awayUntil({ reason, next_at }: Lead): number | null {
  if (!reason?.startsWith(AWAY) || !next_at) return null
  const year = new Date(next_at).getUTCFullYear(), [night] = [year, year - 1].map(y => Date.parse(`${reason.slice(AWAY.length)} ${y} UTC`) + DAY).filter(at => at <= next_at + DAY)
  return night ?? next_at
}

export function campaignsToAutomations(db: Database.Database) {
  const all = <T>(sql: string, ...args: unknown[]) => db.prepare(sql).all(...args) as T[]
  const adds = (table: string, ...columns: string[]) => {
    const add = db.prepare(`insert into ${table} (${columns.map(c => `"${c}"`).join(', ')}) values (${columns.map(c => `@${c}`).join(', ')})`), blank = Object.fromEntries(columns.map(c => [c, null]))
    return (row: Record<string, unknown>) => { add.run({ ...blank, ...Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v && typeof v === 'object' ? JSON.stringify(v) : v])) }) }
  }
  const addWorkflow = adds('workflows', 'id', 'name', 'status', 'draft', 'settings', 'version_id', 'practice', 'paused_reason', 'launched_at', 'finished_at', 'wordings_off', 'created_at', 'updated_at'), addVersion = adds('workflow_versions', 'id', 'workflow_id', 'version', 'graph', 'settings', 'created_at')
  const addRun = adds('workflow_runs', 'id', 'workflow_id', 'version_id', 'contact_id', 'status', 'step_id', 'resume_at', 'wait_for', 'turn_at', 'vars', 'trigger', 'depth', 'reason', 'outcome', 'created_at', 'finished_at'), addLog = adds('workflow_logs', 'id', 'run_id', 'workflow_id', 'step_id', 'type', 'name', 'status', 'detail', 'output', 'created_at')
  const addPerson = adds('workflow_people', 'id', 'workflow_id', 'contact_id', 'run_id', 'source', 'vars', 'start_at', 'started_at', 'left_out', 'paused_at', 'paused_reason', 'mailbox_id', 'mailbox_at', 'away_until', 'first_email_at', 'last_email_at', 'first_answer_at', 'last_answer_at', 'interest', 'interest_at', 'created_at')
  const tell = adds('notifications', 'id', 'title', 'body', 'link', 'created_at'), isHere = db.prepare('select 1 from contacts where id = ?').pluck()
  db.exec('create temp table sent_as (was text primary key, id text not null, run_id text)')
  const sentAs = db.prepare('insert into sent_as values (?, ?, ?)')

  for (const c of all<Campaign>('select * from campaigns order by created_at, id')) {
    const emails = (JSON.parse(c.steps) as Email[]).filter(e => e.variants?.length), { steps, waits, off } = stepsOf(emails), graph = { triggers: [], steps }, settings = settingsOf(c)
    // In the order they were added, which is the order they start in.
    const leads = all<Lead>(`select l.*, (select max(a.created_at) from activities a where a.contact_id = l.contact_id and a.type = 'campaign_interest' and json_extract(a.meta, '$.leadId') = l.id) labelled_at from campaign_leads l where l.campaign_id = ? order by l.created_at, l.rowid`, c.id)
    // What was tried out before it went live has nothing to do with where anyone is.
    const sends = Map.groupBy(all<Send>('select s.message_id, s.contact_id, s.lead_id, s.step_id, s.sent_at, s.replied_at, m.created_at written_at, m.subject from email_sends s left join messages m on m.id = s.message_id where s.campaign_id = ? and (s.practice = ? or s.sent_at = 0) order by s.sent_at = 0, s.sent_at, s.message_id', c.id, c.practice), s => s.contact_id)
    const known = new Set(leads.map(l => l.id)), people = new Set(leads.map(l => l.contact_id)), taken = new Set<string>(), runs: (() => void)[] = [], rows: Record<string, unknown>[] = []

    /** The emails of one run: the id each has from now on, and a line in the history for what went out. */
    const keepEmails = (runId: string, list: Send[]) => {
      for (const s of list) {
        // Two contacts that were merged can both have had the same email. Then the second one keeps the id it has.
        const id = s.step_id ? messageId(runId, s.step_id) : s.message_id, to = taken.has(id) ? s.message_id : id
        taken.add(id)
        // The next one answers what they got under this name, from this mailbox, and not what the other contact got.
        sentAs.run(s.message_id, to, s.lead_id !== runId && list.some(o => o.sent_at && o.lead_id === runId) ? null : runId)
        if (s.sent_at && s.step_id) addLog({ id: to, run_id: runId, workflow_id: c.id, step_id: s.step_id, type: 'send_email', name: 'Send email', status: 'done', detail: `Sent email: ${s.subject ?? ''}${c.practice ? ' (practice, not really sent)' : ''}`, output: { subject: s.subject }, created_at: s.sent_at })
      }
    }
    const common = { workflow_id: c.id, version_id: c.id, trigger: { type: 'manual', label: 'Added from your contacts' }, depth: 1 }

    for (const l of leads) {
      const got = (sends.get(l.contact_id) ?? []).filter(s => s.sent_at || s.lead_id === l.id), sent = got.filter(s => s.sent_at), had = new Set(sent.map(s => s.step_id))
      const next = emails.slice(emails.findLastIndex(e => had.has(e.id)) + 1).find(canGoOut), tried = got.find(s => !s.sent_at && s.step_id === next?.id)
      const last = sent.at(-1)?.sent_at ?? l.last_sent_at, first = sent[0]?.sent_at ?? last, began = Math.min(first ?? Infinity, tried?.written_at ?? Infinity), startedAt = began < Infinity ? began : l.created_at
      const going = OPEN.includes(l.status) && (!!next || !last), done = !going && (l.status === 'done' || OPEN.includes(l.status)), ended = going || done ? null : ENDED[l.status] ? l.status : 'stopped'
      // Whoever got nothing yet has not started. One that may have gone out counts, so that it is looked for before it is sent again.
      const started = !!(last || tried || (!going && ended !== 'stopped')), away = awayUntil(l), answers = sent.flatMap(s => s.replied_at ?? []), paused = going && l.status === 'paused'
      // Between two emails they stand at the wait. Past it, they are in line.
      // Merged with someone who had already heard from it, they wait from that email on. The engine works out until when, as it does with every wait that knows its beginning.
      const wait = next && waits.get(next.id), merged = l.status === 'waiting' && !!last, due = merged ? last : l.next_at, waiting = going && !!wait && !!last && !!due && !tried && (merged || !l.reason || !!away)
      if (started) runs.push(() => {
        const state = waiting ? { from: last, until: due } : going ? (l.reason && !paused ? { note: l.reason } : undefined) : wait && last ? { from: last } : undefined
        addRun({
          ...common, id: l.id, contact_id: l.contact_id, status: going ? 'waiting' : done ? 'completed' : 'removed', step_id: done || !next ? null : waiting || (ended && wait) ? wait : next.id,
          resume_at: waiting ? due : null, wait_for: going ? { type: waiting ? 'time' : 'turn' } : null, turn_at: going && !waiting ? l.next_at ?? last ?? startedAt : null,
          // An answer from before they were let carry on does not count against them.
          vars: { ...(state && { state }), ...(last && { sentAt: last }), ...(l.replied_at && { seen: l.replied_at }) },
          outcome: ended, reason: ended && (l.reason ?? ENDED[ended]), created_at: startedAt, finished_at: going ? null : l.finished_at ?? l.replied_at ?? last ?? l.created_at,
        })
        keepEmails(l.id, got)
      })
      rows.push({
        id: l.id, workflow_id: c.id, contact_id: l.contact_id, run_id: started ? l.id : null, source: 'your contacts', vars: l.vars, start_at: started || !going ? null : l.next_at, started_at: started ? startedAt : null, left_out: started || going ? null : l.reason ?? ENDED.stopped,
        paused_at: paused ? last ?? l.created_at : null, paused_reason: paused ? l.reason : null, mailbox_id: l.mailbox_id, mailbox_at: l.mailbox_id && startedAt, away_until: going ? away : null, first_email_at: first, last_email_at: last,
        first_answer_at: answers.length ? Math.min(...answers) : l.replied_at, last_answer_at: l.replied_at ?? (answers.length ? Math.max(...answers) : null), interest: l.interest, interest_at: l.interest && (l.labelled_at ?? l.replied_at ?? l.created_at), created_at: l.created_at,
      })
    }
    // Taken out of it after they got something. That stays known, or they could be added once more and get the first email again.
    for (const [contactId, got] of sends) {
      const sent = got.filter(s => s.sent_at), id = sent[0]?.lead_id
      if (!contactId || people.has(contactId) || !id || known.has(id) || !isHere.get(contactId)) continue
      known.add(id)
      runs.push(() => { addRun({ ...common, id, contact_id: contactId, status: 'removed', vars: { sentAt: sent.at(-1)!.sent_at }, outcome: 'stopped', reason: 'You took them out', created_at: sent[0].sent_at, finished_at: sent.at(-1)!.sent_at }); keepEmails(id, sent) })
    }

    // One that is running waits for a look at it, so nothing goes out that nobody has seen in its new place.
    const running = c.status === 'active' || (c.status === 'done' && leads.some(l => OPEN.includes(l.status))), status = running || c.status === 'paused' ? 'paused' : c.status === 'done' ? 'published' : 'draft', live = status !== 'draft' || runs.length > 0
    addWorkflow({
      id: c.id, name: c.name, status, draft: graph, settings, version_id: live ? c.id : null, practice: c.practice, paused_reason: running ? UPDATED : status === 'paused' ? c.paused_reason : null, launched_at: c.launched_at,
      finished_at: status === 'published' ? leads.reduce((at, l) => Math.max(at, l.finished_at ?? 0), 0) || c.updated_at : null, wordings_off: off, created_at: c.created_at, updated_at: c.updated_at,
    })
    // As always when it was the CRM that paused one. Without it, nobody would notice that the emails have stopped.
    if (running) tell({ id: c.id, title: `"${c.name}" was paused`, body: `${UPDATED}.`, link: `/workflows/${c.id}`, created_at: leads.reduce((at, l) => Math.max(at, l.last_sent_at ?? 0), c.updated_at) })
    if (live) addVersion({ id: c.id, workflow_id: c.id, version: 1, graph, settings, created_at: c.launched_at ?? c.created_at })
    for (const add of runs) add()
    for (const row of rows) addPerson(row)
  }

  db.exec(`update files set message_id = m.id from sent_as m where m.was = files.message_id;
    update email_events set message_id = m.id, ref = replace(ref, m.was, m.id) from sent_as m where m.was = email_events.message_id;
    update email_sends set message_id = m.id, run_id = m.run_id from sent_as m where m.was = email_sends.message_id;
    update messages set id = m.id, run_id = m.run_id from sent_as m where m.was = messages.id;
    update activities set meta = json_set(meta, '$.messageId', m.id) from sent_as m where m.was = json_extract(activities.meta, '$.messageId');
    update workflow_runs set vars = json_set(vars, '$.messageId', m.id) from sent_as m where m.was = json_extract(workflow_runs.vars, '$.messageId');
    update waiting_events set event = json_set(event, '$.messageId', m.id) from sent_as m where m.was = json_extract(waiting_events.event, '$.messageId');
    update waiting_events set event = json_set(event, '$.data.sendId', m.id) from sent_as m where m.was = json_extract(waiting_events.event, '$.data.sendId');
    update sync_log set pk = m.id from sent_as m where m.was = sync_log.pk and tbl in ('messages', 'email_sends');
    drop table sent_as`)
  onlyCampaigns(db)
}

/** Numbers on a dashboard that were about campaigns, and know every automation now. This way they go on counting the same people. */
const LISTS: Record<string, string> = { campaign_people: 'person.list', campaign_results: 'result.list' }
function onlyCampaigns(db: Database.Database) {
  for (const { id, widgets } of db.prepare(`select id, widgets from dashboards where widgets like '%"campaign_people"%' or widgets like '%"campaign_results"%'`).all() as { id: string; widgets: string }[]) {
    const all = JSON.parse(widgets) as { query?: { source: string; filters?: { match: string; conditions: object[] } } }[]
    for (const { query } of all) {
      const field = LISTS[query?.source ?? ''], { match, conditions = [] } = query?.filters ?? {}
      // "Any of these" cannot ask for one more thing on top.
      if (query && field && !(match === 'any' && conditions.length > 1)) query.filters = { match: 'all', conditions: [...conditions, { field, op: 'is_true' }] }
    }
    db.prepare('update dashboards set widgets = ? where id = ?').run(JSON.stringify(all), id)
  }
}
