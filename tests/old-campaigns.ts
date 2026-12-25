import { createHash } from 'node:crypto'
import { TZDate } from '@date-fns/tz'
import type Database from 'better-sqlite3'

/** Campaigns the way the CRM wrote them down until 0006, with somebody in every state there was. All of them are made up. */
export const ZONE = 'America/New_York', HOUR = 3_600_000, DAY = 24 * HOUR
export const at = (d: number, h = 9, min = 0) => new TZDate(2027, 5, d, h, min, 0, ZONE).getTime()
/** It is Wednesday, 10 in the morning, when the update comes. */
export const NOW = at(16, 10)
const DENVER = { days: ['mon', 'tue', 'wed', 'thu'], start: '08:30', end: '16:00', timezone: 'America/Denver', startDate: '2027-06-01', endDate: '2027-12-24', dailyLimit: 40, newPerDay: 12, followUpsFirst: false, stopOnReply: true, stopOnAutoReply: true, stopForCompany: false, trackOpens: true, trackClicks: false, textOnly: 'all', optOut: 'link', optOutText: 'No more of these', autoPick: 'replies', pauseOnBounces: false, onInterested: { pipelineId: 'pipe', stageId: 'stage' }, includeCustomers: true, includeBusy: true, mailboxTags: ['cold'] }
/** What a campaign had when nobody touched its settings. The newest three were not there from the start. */
const USUAL = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00', timezone: ZONE, startDate: null, endDate: null, dailyLimit: 100, newPerDay: null, followUpsFirst: true, stopOnReply: true, stopOnAutoReply: false, stopForCompany: false, trackOpens: true, trackClicks: true, textOnly: 'off', optOut: 'line', optOutText: 'Not a fit? Just reply "stop" and I will not email again.', autoPick: null, pauseOnBounces: true, onInterested: null }
const words = (id: string, subject: string, html: string, off?: true) => ({ id, subject, html, ...(off && { off }) })
export const EMAILS = [
  { id: 'one', waitDays: 0, variants: [words('one-a', 'Quick question', '<p>One A for {{contact.first_name}}</p>'), words('one-b', 'An idea', '<p>One B</p>'), words('one-c', 'Weak', '<p>One C</p>', true)] },
  { id: 'two', waitDays: 3, variants: [words('two-a', '', '<p>Two, about {{lead.color}}</p>')] },
  { id: 'three', waitDays: 5, variants: [words('three-a', 'Something new', '<p>Three</p>')] },
]
/** The id an email of a campaign had. */
export const oldId = (lead: string, step: string) => { const h = createHash('sha256').update(`${lead}:${step}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}` }

export function oldCampaigns(db: Database.Database, turned = false) {
  type Row = Record<string, unknown>
  const later: (() => void)[] = [], put = (table: string, row: Row) => { db.prepare(`insert into ${table} (${Object.keys(row).map(k => `"${k}"`).join(', ')}) values (${Object.keys(row).map(k => `@${k}`).join(', ')})`).run(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v && typeof v === 'object' ? JSON.stringify(v) : v]))) }
  // The order things were saved in differs from computer to computer.
  const add = (table: string, row: Row) => { if (turned) later.unshift(() => put(table, row)); else put(table, row) }
  const person = (id: string, more: Row = {}) => { put('contacts', { id, first_name: id, email: `${id}@${id}.example`, type: 'cold', created_at: at(1), updated_at: at(1), ...more }); put('conversations', { id: `v-${id}`, contact_id: id, created_at: at(1) }) }
  const campaign = (id: string, row: Row) => put('campaigns', { id, name: id, steps: EMAILS, settings: USUAL, mailbox_ids: ['a', 'b'], practice: 0, created_at: at(1), updated_at: at(2), ...row })
  type Sent = Row & { step: string; wording: string; at: number; subject?: string; events?: [type: string, at: number, more?: Row][]; message?: Row }
  let n = 0
  /** One email that went out, with everything that is kept about it. */
  const send = (k: string, lead: string | null, contact: string, { step, wording, at: sentAt, subject = 'Quick question', events = [], message, ...more }: Sent) => {
    const id = lead ? oldId(lead, step) : `mail-${++n}`, first = (type: string) => events.find(e => e[0] === type)?.[1] ?? null
    if (db.prepare('select 1 from contacts where id = ?').get(contact)) add('messages', { id, conversation_id: `v-${contact}`, contact_id: contact, channel: 'email', direction: 'out', status: 'sent', subject, body: 'Hi', provider: 'gmail', provider_id: `g-${id}`, thread_id: `t-${contact}`, rfc_message_id: `<${id}@example.com>`, source: 'campaign', mailbox_id: more.mailbox_id ?? 'a', campaign_id: k, created_at: sentAt, ...message })
    add('email_sends', { message_id: id, token: `token-${id}`, contact_id: contact, campaign_id: k, lead_id: lead, step_id: step, variant_id: wording, mailbox_id: 'a', sent_at: message?.status ? 0 : sentAt, practice: 0, tracks_opens: 1, tracks_clicks: 1, links: [], opened_at: first('open'), clicked_at: first('click'), replied_at: first('reply'), auto_replied_at: first('auto_reply'), bounced_at: first('bounce'), unsubscribed_at: first('unsubscribe'), ...more })
    for (const [type, when, extra] of events) add('email_events', { id: `e-${type}-${id}-${when}`, message_id: id, type, at: when, ref: `${type}:${id}:${when}`, ...extra })
    if (!message?.status && db.prepare('select 1 from contacts where id = ?').get(contact)) add('activities', { id: `act-${id}`, type: 'email_sent', title: `Email sent: ${subject}`, contact_id: contact, actor: 'campaign', meta: { messageId: id, preview: 'Hi' }, created_at: sentAt })
    return id
  }
  const lead = (k: string, id: string, row: Row = {}, sends: Sent[] = []) => {
    person(id)
    const own = `lead-${id}`
    for (const s of sends) send(k, own, id, s)
    const out = sends.filter(s => !s.message?.status)
    add('campaign_leads', { id: own, campaign_id: k, contact_id: id, step_id: 'one', vars: { color: `${id} blue` }, created_at: at(2), ...(out.length && { mailbox_id: 'a', thread_id: `t-${id}`, last_sent_at: out.at(-1)!.at }), ...row })
  }
  const one = (when: number, more: Partial<Sent> = {}): Sent => ({ step: 'one', wording: 'one-a', at: when, ...more }), two = (when: number, more: Partial<Sent> = {}): Sent => ({ step: 'two', wording: 'two-a', at: when, subject: 'Re: Quick question', ...more }), three = (when: number, more: Partial<Sent> = {}): Sent => ({ step: 'three', wording: 'three-a', at: when, subject: 'Something new', ...more })

  put('pipelines', { id: 'pipe', name: 'Sales', created_at: at(1) }); put('stages', { id: 'stage', pipeline_id: 'pipe', name: 'New', probability: 10 })
  if (db.prepare(`select 1 from pragma_table_info('mailboxes') where name = 'gap_extra'`).get()) for (const id of ['a', 'b']) put('mailboxes', { id, email: `${id}@send.example.com`, name: 'Sam Reed', daily_limit: 30, ramp_up: 0, gap_min: 8, created_at: at(1) })

  campaign('running', { name: 'Agencies', status: 'active', launched_at: at(7) })
  lead('running', 'fresh')
  lead('running', 'held', { next_at: at(17), reason: 'Waits until tomorrow. 2 people at their company got an email today' })
  lead('running', 'middle', { status: 'active', step_id: 'two', next_at: at(18), mailbox_id: 'b' }, [one(at(15, 11), { wording: 'one-b', subject: 'An idea', mailbox_id: 'b', events: [['open', at(15, 12)], ['open', at(15, 13)], ['open', at(15, 11, 1), { machine: 1 }]] })])
  lead('running', 'due', { status: 'active', step_id: 'three', next_at: at(16) }, [one(at(8)), two(at(11), { events: [['open', at(11, 12)], ['click', at(11, 12, 5), { url: 'https://example.com' }]] })])
  lead('running', 'away', { status: 'active', step_id: 'two', next_at: at(28), interest: 'out_of_office', reason: 'Away until June 25' }, [one(at(9), { events: [['auto_reply', at(9, 10)]] })])
  lead('running', 'blank', { status: 'paused', step_id: 'two', reason: 'Blank: lead.color', vars: {} }, [one(at(9, 11))])
  lead('running', 'resting', { status: 'paused', step_id: 'two', next_at: at(17) }, [one(at(14))])
  lead('running', 'waiting-pause', { status: 'paused' })
  lead('running', 'said-yes', { status: 'replied', step_id: 'two', interest: 'meeting', replied_at: at(10, 15), finished_at: at(10, 15) }, [one(at(9, 12), { positive: 1, events: [['open', at(10, 14)], ['reply', at(10, 14, 30), { ref: 'message:in-1' }], ['reply', at(10, 15), { ref: 'message:in-2' }]] })])
  lead('running', 'came-back', { status: 'bounced', step_id: 'two', reason: 'No such address', finished_at: at(8, 13) }, [one(at(8, 12), { events: [['bounce', at(8, 13), { detail: 'No such address' }]] })])
  lead('running', 'said-stop', { status: 'unsubscribed', step_id: 'three', interest: 'not_interested', finished_at: at(11, 16) }, [one(at(8, 14)), two(at(11, 14), { events: [['unsubscribe', at(11, 16)]] })])
  lead('running', 'through', { status: 'done', step_id: 'three', finished_at: at(15, 14) }, [one(at(7, 10)), two(at(10, 10)), three(at(15, 14))])
  lead('running', 'taken-off', { status: 'stopped', step_id: 'two', reason: 'You stopped it', finished_at: at(9, 16) }, [one(at(9, 14))])
  lead('running', 'never', { status: 'stopped', reason: 'Already a customer', finished_at: at(7, 9) })
  lead('running', 'went-on', { status: 'active', step_id: 'two', next_at: at(17), interest: 'later', replied_at: at(14, 15) }, [one(at(14, 13), { events: [['reply', at(14, 15), { ref: 'message:in-3' }]] })])
  // The CRM was closed while these were going out. The first one reached Gmail.
  lead('running', 'on-its-way', { status: 'active', mailbox_id: 'a' }, [one(NOW - 5 * 60_000, { message: { status: 'sending' } })])
  lead('running', 'not-gone', { status: 'waiting', next_at: NOW - 60_000 }, [one(NOW - HOUR, { message: { status: 'failed', provider_id: null, thread_id: null, rfc_message_id: null, error: 'No connection to Google. This email goes out by itself once you are back online.' } })])
  // Taken out of it by hand after the first email, and one whose contact was deleted.
  person('left'); send('running', 'lead-left', 'left', one(at(8, 10)))
  send('running', 'lead-deleted', 'deleted', one(at(8, 11)))
  for (const [i, id, more] of [[1, 'said-yes', { interest: 'interested' }], [2, 'said-yes', { interest: 'meeting', opportunityId: 'deal' }], [3, 'said-stop', { interest: 'not_interested' }]] as const) add('activities', { id: `label-${i}`, type: 'campaign_interest', title: 'Marked', contact_id: id, actor: i === 2 ? 'me' : 'campaign', meta: { campaignId: 'running', leadId: `lead-${id}`, ...more }, created_at: at(10, 15, i) })
  put('activities', { id: 'note', type: 'campaign_note', title: 'Switched off wording C of email 1', actor: 'campaign', meta: { campaignId: 'running' }, created_at: at(9, 9) })
  put('opportunities', { id: 'deal', name: 'Deal', contact_id: 'said-yes', pipeline_id: 'pipe', stage_id: 'stage', value_cents: 120_000, status: 'won', created_at: at(10, 16), updated_at: at(10, 16), stage_changed_at: at(10, 16), closed_at: at(14, 12) })

  // The very one the owner has: never started, nobody in it, and words in square brackets that are still to be filled in.
  campaign('draft', { name: 'Spring outreach', status: 'draft', settings: DENVER, steps: [
    { id: 'd1', waitDays: 0, variants: [words('d1-a', 'Question about [their product]', '<p>Hi {{contact.first_name | there}}, I saw [something specific].</p>')] }, { id: 'd2', waitDays: 3, variants: [words('d2-a', '', '<p>Following up. [One line about a result]</p>')] }, { id: 'd3', waitDays: 4, variants: [words('d3-a', '', '<p>Last one from me.</p>')] },
  ] })
  campaign('over', { name: 'Finished one', status: 'done', launched_at: at(3), steps: EMAILS.slice(0, 1) })
  lead('over', 'over-1', { status: 'done', finished_at: at(4) }, [one(at(4))])
  campaign('stopped', { name: 'Too many bounces', status: 'paused', launched_at: at(3), paused_reason: 'Too many emails came back, 5 of 50. Check the addresses before you carry on' })
  lead('stopped', 'stopped-1')
  campaign('played', { name: 'Only practice', status: 'active', practice: 1, launched_at: NOW - HOUR })
  lead('played', 'played-1', { status: 'active', step_id: 'two', next_at: NOW + 60_000, mailbox_id: 'a' }, [one(NOW - 60_000, { practice: 1, message: undefined })])
  // Of a campaign that was deleted. It still counts for the limits of its mailbox.
  person('earlier'); send('deleted-campaign', 'lead-earlier', 'earlier', one(at(14, 9)))

  put('agents', { id: 'agent', name: 'Answers', scope: { channels: ['email'], campaignIds: ['running', 'draft'] }, created_at: at(1), updated_at: at(1) })
  put('notifications', { id: 'bell', title: '"Finished one" is finished', link: '/campaigns/over', created_at: at(4) })
  put('settings', { key: 'campaign_bounces_from', value: { stopped: at(5) }, updated_at: at(5) })
  for (const job of later) job()
}
