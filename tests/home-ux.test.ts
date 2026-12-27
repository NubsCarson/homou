import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { app } from '../server/app.ts'
import { stageApproval, deny } from '../server/ai/approvals.ts'
import { apiTokens, approvals, db, mailboxes, tasks } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { setSecret, removeSetting, setSetting } from '../server/lib/settings.ts'
import { createContact } from '../server/services/contacts.ts'
import { todayView } from '../server/services/reports.ts'
import { createToken, revokeToken } from '../server/services/tokens.ts'
import { FIRST_ID } from '../shared/team.ts'

const HOUR = 3_600_000
const DAY = 86_400_000
const NOW = Date.parse('2026-06-10T17:00:00Z') // 10:00 AM America/Los_Angeles

const req = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`http://localhost:4747/api${path}`, {
    method,
    headers: { host: 'localhost:4747', 'x-crm': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }, { door: 'home' })
  return { status: res.status, body: await res.json() as any }
}

beforeAll(() => {
  seed()
  setSetting('account', { timezone: 'America/Los_Angeles', businessName: 'Test Co', ownerName: 'Ada', ownerEmail: 'ada@example.com', ownerPhone: '', website: '', address: '', currency: 'USD', emailSignature: '', aboutBusiness: '', aiVoice: '' })
})

afterEach(() => {
  db.delete(tasks).run()
  db.delete(approvals).run()
  db.delete(apiTokens).run()
  db.delete(mailboxes).run()
  removeSetting('bluebox_enabled')
  removeSetting('mailbox_secret_resend-box')
  removeSetting('mailbox_secret_smtp-box')
})

describe('Home /api/reports/today upcoming tasks and pending approvals', () => {
  it('returns the next 5 open tasks due in the next 14 days ordered by due date and priority', async () => {
    const tomorrow = NOW + DAY
    db.insert(tasks).values([
      { title: 'Due in 20 days (outside horizon)', dueAt: NOW + 20 * DAY, priority: 'high' },
      { title: 'Completed tomorrow', dueAt: tomorrow, priority: 'high', completedAt: NOW - HOUR },
      { title: 'Tomorrow low', dueAt: tomorrow + HOUR, priority: 'low' },
      { title: 'Tomorrow high', dueAt: tomorrow + HOUR, priority: 'high' },
      { title: 'Day 3 task', dueAt: NOW + 3 * DAY, priority: 'medium' },
      { title: 'Day 5 task', dueAt: NOW + 5 * DAY, priority: 'none' },
      { title: 'Day 7 task', dueAt: NOW + 7 * DAY, priority: 'high' },
      { title: 'Day 10 task', dueAt: NOW + 10 * DAY, priority: 'low' },
      { title: 'Undated task ignored while dated upcoming exist', priority: 'high' },
    ]).run()

    const view = todayView(NOW, 'America/Los_Angeles')
    expect(view.tasks).toEqual([])
    expect(view.upcomingTasksTotal).toBe(6)
    expect(view.upcomingTasks.map(t => t.title)).toEqual([
      'Tomorrow high',
      'Tomorrow low',
      'Day 3 task',
      'Day 5 task',
      'Day 7 task',
    ])

    const http = await req('GET', '/reports/today?timezone=America/Los_Angeles')
    expect(http.status).toBe(200)
    expect(Array.isArray(http.body.upcomingTasks)).toBe(true)
    expect(typeof http.body.upcomingTasksTotal).toBe('number')
    expect(typeof http.body.pendingApprovals).toBe('number')
  })

  it('falls back to the next 5 undated open tasks prioritized by high priority when none have due dates', () => {
    db.insert(tasks).values([
      { title: 'Low backlog', priority: 'low', createdAt: NOW - 5_000 },
      { title: 'High #1', priority: 'high', createdAt: NOW - 4_000 },
      { title: 'None backlog', priority: 'none', createdAt: NOW - 3_000 },
      { title: 'Medium #1', priority: 'medium', createdAt: NOW - 2_000 },
      { title: 'High #2', priority: 'high', createdAt: NOW - 1_000 },
      { title: 'Medium #2', priority: 'medium', createdAt: NOW },
      { title: 'Completed high', priority: 'high', completedAt: NOW },
    ]).run()

    const view = todayView(NOW, 'America/Los_Angeles')
    expect(view.tasks).toEqual([])
    expect(view.upcomingTasksTotal).toBe(6)
    expect(view.upcomingTasks.map(t => t.title)).toEqual([
      'High #2',
      'High #1',
      'Medium #2',
      'Medium #1',
      'Low backlog',
    ])
  })

  it('reports pendingApprovals count accurately and drops it once decided', () => {
    const c = createContact({ name: 'Grace Hopper', email: 'grace@example.com' })
    expect(todayView(NOW).pendingApprovals).toBe(0)

    const staged = stageApproval({
      tool: 'add_note',
      input: { contactId: c.id, body: 'Follow up about rollout' },
      summary: 'Add note for Grace Hopper',
      contactId: c.id,
    })
    expect(todayView(NOW).pendingApprovals).toBe(1)

    deny(staged.id)
    expect(todayView(NOW).pendingApprovals).toBe(0)
  })
})

describe('Home setup checklist accuracy for Resend/SMTP, Bluebox, and MCP API tokens', () => {
  it('recognizes Resend/SMTP mailboxes, Bluebox calling, and active personal API tokens', async () => {
    const step = (key: string) => todayView(NOW).setup.find(s => s.key === key)!

    expect(step('email').done).toBe(false)
    expect(step('texts').done).toBe(false)
    expect(step('ai').done).toBe(false)

    // 1. Resend mailbox marks Email ready without Google OAuth
    db.insert(mailboxes).values({ id: 'resend-box', email: 'hello@resend.example', provider: 'resend', name: 'Hello', inbound: 'webhook' }).run()
    setSecret('mailbox_secret_resend-box', { apiKey: 're_test_12345678901234567890' })
    expect(step('email')).toMatchObject({ done: true, detail: 'Resend' })
    expect((await req('GET', '/setup')).body.connected.google).toBe(true)

    // Also recognizes SMTP mailbox
    db.delete(mailboxes).run()
    removeSetting('mailbox_secret_resend-box')
    db.insert(mailboxes).values({
      id: 'smtp-box',
      email: 'ops@proton.example',
      provider: 'smtp',
      name: 'Ops',
      inbound: 'imap',
      config: { smtp: { host: '127.0.0.1', port: 1025, secure: false, user: 'ops@proton.example' } },
    }).run()
    setSecret('mailbox_secret_smtp-box', { smtpPass: 'bridge-pass-123' })
    expect(step('email')).toMatchObject({ done: true, detail: 'SMTP / IMAP' })

    // 2. Bluebox enabled marks Texts and calls ready
    setSetting('bluebox_enabled', true)
    expect(step('texts')).toMatchObject({ done: true, detail: 'Bluebox' })
    expect((await req('GET', '/setup')).body.connected.phone).toBe(true)

    // 3. Active Personal API / MCP token marks AI models step done until revoked
    const tok = createToken(FIRST_ID, { name: 'Codex MCP', outboundMode: 'always_ask' })
    expect(step('ai')).toMatchObject({ done: true, detail: 'MCP / API token' })

    revokeToken(FIRST_ID, tok.id)
    expect(step('ai').done).toBe(false)
  })
})
