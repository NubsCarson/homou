import Database from 'better-sqlite3'
import { getTableColumns, is } from 'drizzle-orm'
import { toSnakeCase } from 'drizzle-orm/casing'
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import * as schema from '../server/db/schema.ts'
import { STEPS, take, type Step } from '../server/db/update.ts'
import type { WorkflowGraph } from '../shared/types.ts'
import { eachStep } from '../shared/workflows.ts'

const NOW = 1_790_000_000_000, OLD = '{"allowReentry":true,"stopOnResponse":false}', CHANGED = '{"allowReentry":false,"stopOnResponse":true}'
/** A database that stopped at this migration. All in one go, and with foreign keys on, so that it would show if something took other records along. */
function open(upTo: string) {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  const run = (steps: Step[]) => db.transaction(() => take(db, steps))()
  const at = Number(upTo) + 1
  run(STEPS.slice(0, at))
  const add = (table: string, row: Record<string, unknown>) => { db.prepare(`insert into ${table} (${Object.keys(row).join(', ')}) values (${Object.keys(row).map(k => `@${k}`).join(', ')})`).run(row) }
  const all = (sql: string) => db.prepare(sql).all() as Record<string, any>[]
  const person = (id: string, email: string | null = null) => { add('contacts', { id, email, created_at: NOW, updated_at: NOW }); add('conversations', { id: `v${id}`, contact_id: id, created_at: NOW }) }
  const flow = (id: string, row: Record<string, unknown> = {}, graph = '{"triggers":[],"steps":[]}') => {
    add('workflows', { id, name: id, draft: graph, settings: OLD, created_at: NOW, updated_at: NOW, ...row })
    add('workflow_versions', { id: `${id}-1`, workflow_id: id, version: 1, graph, settings: OLD, created_at: NOW })
  }
  const go = (id: string, workflow: string, contact: string | null, status: string, more: Record<string, unknown> = {}) => add('workflow_runs', { id, workflow_id: workflow, version_id: `${workflow}-1`, contact_id: contact, status, created_at: NOW, ...more })
  return { db, add, all, person, flow, go, finish: () => run(STEPS.slice(at)) }
}

describe('from before campaigns to automations', () => {
  const o = open('0002')
  o.person('c1'); o.person('c2'); o.person('c3')
  // Changed since it was turned on, and never made live.
  o.flow('w1', { status: 'published', version_id: 'w1-1', settings: CHANGED }); o.flow('w2', { settings: CHANGED })
  o.go('r1', 'w1', 'c1', 'completed', { created_at: NOW - 9000 }); o.go('r2', 'w1', 'c1', 'waiting', { created_at: NOW - 5000, step_id: 'wait_1', resume_at: NOW + 5000, wait_for: '{"type":"time"}' }); o.go('r3', 'w1', 'c1', 'removed', { created_at: NOW - 1000 })
  o.go('r4', 'w1', 'c2', 'completed', { created_at: NOW - 3000 }); o.go('r5', 'w1', 'c2', 'failed', { created_at: NOW - 2000 }); o.go('r6', 'w2', 'c3', 'completed', { test: 1 }); o.go('r7', 'w1', null, 'completed')
  o.add('workflow_logs', { id: 'l1', run_id: 'r2', workflow_id: 'w1', step_id: 'send_sms_1', type: 'send_sms', name: 'x', status: 'done', created_at: NOW })
  const text = (id: string, more: Record<string, unknown>) => o.add('messages', { id, conversation_id: 'vc1', contact_id: 'c1', channel: 'sms', direction: 'out', status: 'sent', created_at: NOW, ...more })
  text('m1', { source: 'workflow', run_id: 'r2' }); text('m2', { source: 'me' }); text('m3', { source: 'agent', run_id: 'an-ai-run' })
  o.add('calls', { id: 'k1', message_id: 'm2', contact_id: 'c1', direction: 'out', status: 'completed', started_at: NOW }); o.add('files', { id: 'f1', name: 'x', mime: 'x', size: 1, path: 'x', message_id: 'm1', created_at: NOW })
  const runs = 'select id, status, step_id, resume_at, wait_for, vars, reason from workflow_runs order by id', before = o.all(runs)
  o.finish()

  it('loses no run, log, message, call or file', () => {
    expect(o.all(runs)).toEqual(before)
    expect(['workflow_logs', 'messages', 'calls', 'files', 'workflow_versions'].map(t => o.all(`select count(*) n from ${t}`)[0].n)).toEqual([1, 3, 1, 1, 2])
    expect(o.db.pragma('foreign_key_check')).toEqual([])
  })
  it('keeps the settings that really run, and those of a draft', () => {
    expect(o.all('select id, settings, status, practice, wordings_off from workflows order by id')).toEqual([{ id: 'w1', settings: OLD, status: 'published', practice: 0, wordings_off: '[]' }, { id: 'w2', settings: CHANGED, status: 'draft', practice: 0, wordings_off: '[]' }])
  })
  it('makes one row per person, with the run that is going, or else the newest', () => {
    expect(o.all('select workflow_id, contact_id, run_id, started_at from workflow_people order by contact_id')).toEqual([{ workflow_id: 'w1', contact_id: 'c1', run_id: 'r2', started_at: NOW - 9000 }, { workflow_id: 'w1', contact_id: 'c2', run_id: 'r5', started_at: NOW - 3000 }])
  })
  it('knows which automation wrote what, and from when on steps are counted', () => {
    expect(o.all('select id, workflow_id from messages order by id')).toEqual([{ id: 'm1', workflow_id: 'w1' }, { id: 'm2', workflow_id: null }, { id: 'm3', workflow_id: null }])
    // The last thing that happened before.
    expect(Number(o.all("select value from settings where key = 'stats_since'")[0].value)).toBe(NOW)
  })
})

it('shows under Settings what the emails of an old one did: where they go out from, and what they count', () => {
  const o = open('0005'), email = (n: number, config: object) => ({ id: `send_email_${n}`, type: 'send_email', config: { subject: 'x', html: '<p>Say "track":"both" to me</p>', ...config } }), flow = (...steps: object[]) => JSON.stringify({ triggers: [], steps })
  for (const id of ['main', 'b']) o.add('mailboxes', { id, email: `${id}@example.com`, created_at: NOW })
  o.flow('w1', { status: 'published', version_id: 'w1-1' }, flow(email(1, { mailboxId: 'b', track: 'opens' }), { id: 'if_else_1', type: 'if_else', config: {}, branches: [{ id: 'x', name: 'x', steps: [email(2, { mailboxId: 'b', track: 'clicks' })] }] }))
  // Changed since, and not live yet: what runs counts.
  o.db.prepare("update workflows set draft = ? where id = 'w1'").run(flow(email(1, { track: 'none' })))
  o.flow('w2', {}, flow(email(1, { track: 'both', mailboxId: 'gone' }))); o.flow('w3', {}, flow(email(1, { track: 'none', mailboxId: '' }))); o.flow('w4', {}, flow({ id: 'send_sms_1', type: 'send_sms', config: { body: 'x' } }))
  o.finish()
  expect(o.all('select settings from workflows order by id').map(w => JSON.parse(w.settings).email)).toEqual([{ mailboxes: ['b'], trackOpens: true, trackClicks: true }, { mailboxes: [], trackOpens: true, trackClicks: true }, undefined, undefined])
})

it('has nothing to count from in a new copy', () => { const o = open('0002'); o.finish(); expect(o.all("select * from settings where key = 'stats_since'")).toEqual([]) })

it('keeps what a deleted campaign sent, and turns what pointed to campaigns around', () => {
  const o = open('0005')
  o.person('c1', 'gone@example.com')
  const graph = JSON.stringify({ triggers: [{ id: 't1', type: 'email_opened', config: {} }, { id: 't2', type: 'link_clicked', config: { workflowId: 'w9', contains: 'pricing' } }, { id: 't3', type: 'campaign_event', config: { what: 'replied' } }, { id: 't4', type: 'campaign_event', config: { campaignId: 'k1', what: 'interested' } }],
    steps: [{ id: 's1', type: 'add_to_campaign', config: { campaignId: 'k1' } }, { id: 's2', type: 'if_else', config: {}, branches: [{ id: 'b1', name: 'Yes', steps: [{ id: 's3', type: 'stop_campaign', config: {} }, { id: 's4', type: 'stop_campaign', config: { campaignId: null } }] }, { id: 'b2', name: 'No', steps: [{ id: 's5', type: 'stop_campaign', config: { campaignId: 'k1' }, name: 'Enough' }] }] }] })
  o.flow('w1', { status: 'published', version_id: 'w1-1' }, graph)
  o.go('r1', 'w1', 'c1', 'waiting')
  o.add('messages', { id: 'm1', conversation_id: 'vc1', contact_id: 'c1', channel: 'email', direction: 'out', status: 'sent', source: 'workflow', run_id: 'r1', created_at: NOW })
  for (const s of [{ message_id: 'm1', workflow_id: 'w1', step_id: 'send_email_1' }, { message_id: 'm2', campaign_id: 'k1', lead_id: 'l1' }, { message_id: 'm3' }]) o.add('email_sends', { token: s.message_id, sent_at: NOW, ...s })
  for (const m of ['m1', 'm2']) o.add('email_events', { id: m, message_id: m, type: 'open', at: NOW })
  o.add('blocklist', { id: 'b1', value: 'gone@example.com', reason: 'bounced', created_at: NOW })
  o.add('agents', { id: 'a1', name: 'x', tools: '[{"name":"set_lead_interest","mode":"auto"},{"name":"launch_campaign","mode":"auto"}]', scope: '{"channels":["email"],"campaignIds":["k1"]}', created_at: NOW, updated_at: NOW }); o.add('agents', { id: 'a2', name: 'y', scope: '{"skipCampaigns":true}', created_at: NOW, updated_at: NOW })
  o.add('dashboards', { id: 'd1', name: 'x', widgets: '[{"query":{"source":"emails","groupBy":{"field":"email.campaign_id"}}},{"query":{"source":"campaign_results"}},{"query":{"source":"campaign_people","groupBy":{"field":"person.campaign_id"}}}]', created_at: NOW, updated_at: NOW })
  o.add('settings', { key: 'protection', value: '{"bounceLimit":4,"defaults":{"days":["mon"],"start":"10:00","dailyLimit":20}}', updated_at: NOW })
  o.finish()
  expect(o.all('select message_id, workflow_id, run_id, paced from email_sends order by message_id')).toEqual([{ message_id: 'm1', workflow_id: 'w1', run_id: 'r1', paced: 0 }, { message_id: 'm2', workflow_id: 'k1', run_id: null, paced: 1 }, { message_id: 'm3', workflow_id: null, run_id: null, paced: 0 }])
  expect(o.all('select id from email_events order by id')).toEqual([{ id: 'm1' }, { id: 'm2' }])
  expect(o.all('select email_status from contacts')).toEqual([{ email_status: 'invalid' }])
  const graphs = o.all('select draft g from workflows union all select graph from workflow_versions').map(({ g }) => JSON.parse(g) as WorkflowGraph)
  expect(graphs).toHaveLength(2)
  for (const { steps } of graphs) {
    const all: unknown[] = []
    eachStep(steps, s => { if (s.type !== 'if_else') all.push([s.id, s.type, s.config]) })
    expect(all).toEqual([['s1', 'add_to_workflow', { workflowId: 'k1' }], ['s3', 'remove_from_workflow', { scope: 'campaigns' }], ['s4', 'remove_from_workflow', { scope: 'campaigns' }], ['s5', 'remove_from_workflow', { scope: 'one', workflowId: 'k1' }]])
  }
  for (const { triggers } of graphs) expect(triggers).toEqual([
    { id: 't1', type: 'automation_event', config: { what: 'opened' } }, { id: 't2', type: 'automation_event', config: { what: 'clicked', workflowId: 'w9', contains: 'pricing' } }, { id: 't3', type: 'automation_event', config: { lists: true, what: 'replied' } },
    // Without its id it would start for every automation.
    { id: 't4', type: 'automation_event', config: { lists: true, workflowId: 'k1', what: 'interested' } },
  ])
  expect(o.all('select scope from agents order by id').map(a => JSON.parse(a.scope))).toEqual([{ channels: ['email'], workflowIds: ['k1'] }, { skipCampaigns: true }])
  // Switching on is more than launching was, so it is not handed over.
  expect(JSON.parse(o.all("select tools from agents where id = 'a1'")[0].tools)).toEqual([{ name: 'label_answer', mode: 'auto' }, { name: 'launch_campaign', mode: 'auto' }])
  expect(JSON.parse(o.all('select widgets from dashboards')[0].widgets)).toEqual([{ query: { source: 'emails', groupBy: { field: 'email.workflow_id' } } }, { query: { source: 'automation_results', filters: { match: 'all', conditions: [{ field: 'result.list', op: 'is_true' }] } } }, { query: { source: 'automation_people', groupBy: { field: 'person.workflow_id' }, filters: { match: 'all', conditions: [{ field: 'person.list', op: 'is_true' }] } } }])
  expect(JSON.parse(o.all("select value from settings where key = 'protection'")[0].value)).toEqual({ bounceLimit: 4, defaults: { dailyLimit: 20, windows: [{ days: ['mon'], start: '10:00', end: '17:00' }] } })
})

it('ends up with exactly the tables and columns the code knows', () => {
  const o = open('0002'); o.finish()
  const tables = Object.values(schema).filter(v => is(v, SQLiteTable)) as SQLiteTable[]
  for (const t of tables) { const { name } = getTableConfig(t); expect(o.all(`pragma table_info(${name})`).map(c => c.name).sort(), name).toEqual(Object.values(getTableColumns(t)).map(c => (c.keyAsName ? toSnakeCase(c.name) : c.name)).sort()) }
  expect(o.all("select name from sqlite_master where type = 'table' and name like 'campaign%'")).toEqual([])
})

it('turns the steps about campaigns into the ones about automations, and never makes them do more than before', () => {
  const o = open('0005'), step = (id: string, config: object, more: object = {}) => ({ id, type: id.replace(/_\d+$/, ''), ...more, config })
  o.flow('w1', {}, JSON.stringify({ triggers: [{ id: 't1', type: 'campaign_event', config: { campaignId: 'k1', what: 'interested' } }], steps: [step('add_to_campaign_1', { campaignId: 'k1' }, { name: 'Into it' }), step('stop_campaign_1', {}), step('stop_campaign_2', {}, { name: 'All' }), step('stop_campaign_3', { campaignId: 'k1' })] }))
  o.finish()
  for (const { g } of o.all('select draft g from workflows union all select graph from workflow_versions')) expect(JSON.parse(g)).toEqual({
    // One campaign stays that one, also when it is gone, and does not become any automation.
    triggers: [{ id: 't1', type: 'automation_event', config: { lists: true, workflowId: 'k1', what: 'interested' } }],
    steps: [{ id: 'add_to_campaign_1', type: 'add_to_workflow', name: 'Into it', config: { workflowId: 'k1' } }, { id: 'stop_campaign_1', type: 'remove_from_workflow', config: { scope: 'campaigns' } }, { id: 'stop_campaign_2', type: 'remove_from_workflow', name: 'All', config: {} }, { id: 'stop_campaign_3', type: 'remove_from_workflow', config: { scope: 'one', workflowId: 'k1' } }],
  })
})

it.each(['0002', '0005'])('makes the same of the same data on every computer, whenever it runs there, from %s', async from => {
  const fill = (turned = false) => {
    const o = open(from), ids = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-dddddddddddd`
    for (let i = 0; i < 4; i++) o.person(ids(i), `p${i}@example.com`)
    o.flow(ids(8), { status: 'published', version_id: `${ids(8)}-1` }); o.flow(ids(9))
    for (const [i, w, c] of [[0, 8, 0], [1, 8, 0], [2, 8, 1], [3, 9, 1], [4, 9, 2]]) o.go(`run${i}`, ids(w), ids(c), i % 2 ? 'waiting' : 'completed', { created_at: NOW - 1000 * i })
    // Two at the very same moment. Which one counts as the newest must not depend on the order they were put in.
    for (const run of turned ? ['same1', 'same2'] : ['same2', 'same1']) o.go(run, ids(9), ids(3), 'completed')
    o.add('messages', { id: 'm1', conversation_id: `v${ids(0)}`, contact_id: ids(0), channel: 'email', direction: 'out', status: 'sent', source: 'workflow', run_id: 'run0', created_at: NOW + 5 }); if (from > '0002') o.add('email_sends', { message_id: 'm1', token: 't', sent_at: NOW, workflow_id: ids(8) })
    return o
  }
  const tables = (o: ReturnType<typeof open>) => Object.fromEntries(o.all("select name from sqlite_master where type = 'table'").map(({ name }) => [name, o.all(`select * from ${name} order by 1`)]))
  const one = fill(), two = fill(true)
  one.finish(); await new Promise(resolve => setTimeout(resolve, 1_100)); two.finish()
  expect(tables(two)).toEqual(tables(one))
  const people = one.all('select id from workflow_people')
  expect(people).toHaveLength(5); expect(people.every(p => p.id.length === 64)).toBe(true)
})
