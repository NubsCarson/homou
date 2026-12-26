import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DASHBOARD_TEMPLATES } from '../shared/dashboard-templates.ts'
import type { Query, WidgetType } from '../shared/metrics.ts'
import { findTool, parseArgs } from '../server/ai/all-tools.ts'
import { lookAt } from '../server/ai/screen.ts'
import { app } from '../server/app.ts'
import { contacts, customFields, dashboards, db } from '../server/db/index.ts'
import { addSampleData } from '../server/db/sample.ts'
import { seed } from '../server/db/seed.ts'
import { setAccount } from '../server/lib/settings.ts'
import { checkWidget, createDashboard, dashboardData, deleteDashboard, describeDashboard, duplicateDashboard, getDashboard, listDashboards, orderDashboards, updateDashboard, type WidgetInput } from '../server/services/dashboards.ts'
import { catalogInfo } from '../server/services/metrics.ts'
import { createContact } from '../server/services/contacts.ts'
import { createField, deleteField } from '../server/services/fields.ts'
import { shape } from '../web/src/features/dashboards/shape.ts'

const call = async (method: string, path: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api/dashboards${path}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, { door: 'home' }); return { status: res.status, json: await res.json() } }
const tool = async (name: string, args: unknown) => { const t = findTool(name)!, input = parseArgs(t, args); return { title: t.title(input), text: await t.run(input) } }
const count: Query = { source: 'contacts', measures: [{ metric: 'contacts' }] }, bySource: Query = { ...count, groupBy: { field: 'contact.source' } }
const number: WidgetInput = { title: 'New contacts', type: 'number', query: count }
const why = (fn: () => unknown) => { try { fn(); return 'fine' } catch (err) { return (err as Error).message } }

beforeAll(() => { seed(); setAccount({ timezone: 'America/Los_Angeles' }); addSampleData() })
beforeEach(() => { db.delete(dashboards).run() })

describe('pages', () => {
  it('are made, changed, copied, ordered and deleted, and an undo brings one back as it was', async () => {
    const a = (await call('POST', '', { name: ' Sales ', widgets: [number, { title: 'Sources', type: 'bar', w: 8, query: bySource }] })).json, b = (await call('POST', '', { name: 'Other' })).json
    expect(a).toMatchObject({ name: 'Sales', range: '30d', position: 0, widgets: [{ type: 'number', w: 3, h: 2 }, { type: 'bar', w: 8, h: 5 }] })
    const patched = (await call('PATCH', `/${a.id}`, { name: 'Money', widgets: [{ ...a.widgets[1], title: 'Where from' }, a.widgets[0]] })).json
    expect([patched.name, patched.widgets.map((w: any) => [w.id, w.title])]).toEqual(['Money', [[a.widgets[1].id, 'Where from'], [a.widgets[0].id, 'New contacts']]])
    const copy = duplicateDashboard(a.id)
    expect(listDashboards().map(d => d.name)).toEqual(['Money', 'Money copy', 'Other'])
    orderDashboards([b.id, copy.id, a.id])
    expect(listDashboards().map(d => d.name)).toEqual(['Other', 'Money copy', 'Money'])
    const gone = getDashboard(copy.id)
    expect((await call('DELETE', `/${copy.id}`)).json).toEqual({ ok: true })
    await call('POST', '', { id: gone.id, name: gone.name, description: null, range: gone.range, widgets: gone.widgets, position: gone.position })
    expect({ ...getDashboard(copy.id), createdAt: 0, updatedAt: 0 }).toEqual({ ...gone, createdAt: 0, updatedAt: 0 })
    expect(listDashboards().map(d => d.name)).toEqual(['Other', 'Money copy', 'Money'])
    expect((await call('GET', '/nope')).status).toBe(404)
  })
  it('all starting points work as they are', async () => {
    for (const t of DASHBOARD_TEMPLATES) {
      const d = createDashboard({ name: t.name, range: t.range, widgets: t.widgets }), data = await dashboardData(d.id)
      expect([t.name, d.widgets.length, Object.values(data).filter(x => x.error)]).toEqual([t.name, t.widgets.length, []])
      // The first row is always full, and nothing is wider than the page.
      expect(d.widgets.slice(0, 4).reduce((n, w) => n + w.w, 0)).toBe(12)
    }
    expect((await call('GET', '/catalog')).json.length).toBe(catalogInfo().length)
  })
  it('follow the dates they are given, and a widget can have its own', async () => {
    db.delete(contacts).run()
    createContact({ name: 'Today' }); db.insert(contacts).values({ firstName: 'Long ago', createdAt: Date.now() - 200 * 86_400_000 }).run()
    const d = createDashboard({ name: 'x', widgets: [number, { ...number, query: { ...count, range: 'all' } }] }), get = async (range?: string) => { const { json } = await call('GET', `/${d.id}/data${range ? `?range=${range}` : ''}`); return d.widgets.map(w => json[w.id]).map((x: any) => x.columns[0].total) }
    expect(await get()).toEqual([1, 2])
    expect(await get('12m')).toEqual([2, 2])
    expect(await get('nonsense')).toEqual([1, 2])
    // Asked at the same moment as a change, it never answers with what was there before.
    const [, after] = await Promise.all([get('7d'), (async () => { createContact({ name: 'New' }); return get('7d') })()])
    expect(after).toEqual([2, 3])
  })
  it('keep working when a field is deleted: only that widget says so, and the page can still be moved around', async () => {
    const f = createField({ object: 'contact', name: 'Shoe size', type: 'select', options: ['S', 'M'] }), d = createDashboard({ name: 'x', widgets: [number, { title: 'Sizes', type: 'bar', query: { ...count, groupBy: { field: `contact.${f.key}` } } }] })
    deleteField(f.id)
    expect(db.select().from(customFields).all().some(x => x.id === f.id)).toBe(false)
    const data = await dashboardData(d.id)
    expect(data[d.widgets[0].id].error).toBeUndefined()
    expect(data[d.widgets[1].id].error).toMatch(/There is no field on contacts "contact\.shoe_size"/)
    expect(updateDashboard(d.id, { widgets: [d.widgets[1], { ...d.widgets[0], w: 6 }] }).widgets.map(w => w.w)).toEqual([6, 6])
  })
})

describe('charts that would mislead are refused, with what to do instead', () => {
  const made = (type: WidgetType, query: Query) => why(() => checkWidget({ title: 'Chart', type, query }))
  it('per kind', () => {
    expect(made('line', bySource)).toMatch(/"Chart": a line needs dates/)
    expect(made('pie', { source: 'emails', measures: [{ metric: 'reply_rate' }], groupBy: { field: 'email.kind' } })).toMatch(/donut needs numbers that add up/)
    expect(made('pie', count)).toMatch(/one measure and a groupBy/)
    expect(made('number', { ...count, measures: [{ metric: 'contacts' }, { metric: 'customers' }] })).toMatch(/one number/)
    expect(made('bar', { source: 'opportunities', measures: [{ metric: 'won' }, { metric: 'won_value' }], groupBy: { field: 'date' } })).toMatch(/different kinds \(number and money\)\. Use a table/)
    expect(made('bar', count)).toMatch(/something to compare/)
    expect(made('table', { source: 'opportunities', measures: [{ metric: 'won' }, { metric: 'won_value' }], groupBy: { field: 'opportunity.source' } })).toBe('fine')
    expect(made('bar', { ...count, groupBy: { field: 'contact.sauce' } })).toMatch(/"Chart": There is no field on contacts "contact\.sauce"\. Did you mean "contact\.source"/)
  })
  it('and the preview says the same without failing', async () => {
    const { status, json } = await call('POST', '/run', { type: 'line', query: bySource })
    expect([status, json.error]).toEqual([200, expect.stringMatching(/^A line needs dates/)])
    expect((await call('POST', '/run', { type: 'number', query: count, range: '12m' })).json).toMatchObject({ columns: [{ label: 'New contacts', total: expect.any(Number) }], trend: expect.any(Array) })
    expect((await call('POST', '/run', { type: 'number', query: { source: 'contacts', measures: [] } })).status).toBe(400)
  })
  it('never splits people or companies up by their names on its own', () => {
    for (const s of catalogInfo()) for (const type of ['pie', 'funnel'] as const) {
      const field = shape({ source: s.key, measures: [{ metric: s.metrics[0].key }] }, type, s).groupBy?.field
      if (field) expect(s.fields.find(f => f.path === field && f.group), `${s.key} ${type} ${field}`).toBeTruthy()
      expect(field ?? '', s.key).not.toMatch(/\.name$/)
    }
  })
  it('and picking another kind in the editor always leaves something that can be shown', () => {
    const all = catalogInfo(), types: WidgetType[] = ['number', 'line', 'area', 'bar', 'pie', 'funnel', 'table']
    for (const s of all) for (const m of s.metrics) for (const type of types) for (const groupBy of [undefined, { field: 'date' }, { field: s.fields.find(f => f.group && f.kind !== 'date')!.path }]) {
      const q = shape({ source: s.key, measures: [{ metric: m.key }], ...(groupBy ? { groupBy } : {}) }, type, s), said = made(type, q)
      // A rate cannot be a donut, and what is true right now has no past. The editor shows those words.
      if (said !== 'fine') expect(said).toMatch(/donut needs numbers|cannot be shown over time/)
    }
  }, 20_000)
})

describe('what AI can do', () => {
  it('reads the catalogue in one go, or one source with its choices', async () => {
    const all = (await tool('list_metrics', {})).text
    for (const s of catalogInfo()) expect(all).toContain(`## ${s.key}:`)
    expect(all.length).toBeLessThan(20_000)
    expect((await tool('list_metrics', { source: 'opportunities' })).text).toContain('Meeting booked')
    await expect(tool('list_metrics', { source: 'deals' })).rejects.toThrow(/These exist: contacts, companies/)
  })
  it('works out numbers, with names instead of ids and words that say what was counted', async () => {
    db.delete(contacts).run()
    for (const source of ['Website', 'Website', 'Referral']) createContact({ name: `P ${Math.random()}`, source })
    const { title, text } = await tool('run_report', { source: 'contacts', measures: [{ metric: 'contacts' }], groupBy: { field: 'contact.source' }, range: 'month', compare: true })
    expect(title).toBe('Work out contacts for contacts')
    expect(text).toMatch(/^This month, \d{4}-\d\d-01 to .*compared with/)
    expect(text).toContain('Source | New contacts\nWebsite | 2 (before: 0)\nReferral | 1 (before: 0)\nAll together | 3 (before: 0)')
    expect(text).toContain('<from_outside')
    await expect(tool('run_report', { source: 'contacts', measures: [{ metric: 'contacts' }], filters: { match: 'all', conditions: [{ field: 'contact.stage', op: 'is', value: 'x' }] } })).rejects.toThrow(/Did you mean "contact\.state"/)
  })
  it('builds a page and changes it', async () => {
    const made = await tool('build_dashboard', { name: 'Leads', range: 'quarter', widgets: [number, { title: 'Sources', type: 'bar', query: bySource }] }), d = listDashboards()[0]
    expect(made.title).toBe('Build the dashboard "Leads" with 2 widgets')
    expect(made.text).toContain(`[Leads](/reports/${d.id})`)
    expect(d.range).toBe('quarter')
    const [a, b] = d.widgets
    const changed = await tool('update_dashboard', { dashboardId: 'leads', name: 'All leads', add: [{ title: 'Over time', type: 'line', before: b.id, query: { ...count, groupBy: { field: 'date' } } }], change: [{ id: b.id, type: 'table', w: 12 }] })
    expect(changed.title).toBe('Change the dashboard "Leads": rename it to "All leads", add "Over time", change 1 widget')
    const now = getDashboard(d.id)
    expect(now.widgets.map(w => [w.title, w.type, w.w])).toEqual([['New contacts', 'number', 3], ['Over time', 'line', 6], ['Sources', 'table', 12]])
    expect(now.widgets[2].query).toEqual(b.query)
    await tool('update_dashboard', { dashboardId: d.id, remove: [now.widgets[1].id], order: [b.id, a.id] })
    expect(getDashboard(d.id).widgets.map(w => w.id)).toEqual([b.id, a.id])
    await expect(tool('update_dashboard', { dashboardId: d.id, remove: ['zz'] })).rejects.toThrow(/There is no widget "zz" on this page/)
    // Nothing is half done: one bad widget and the page stays as it was.
    await expect(tool('update_dashboard', { dashboardId: d.id, add: [{ title: 'Good', type: 'number', query: count }, { title: 'Bad', type: 'line', query: bySource }] })).rejects.toThrow(/"Bad": a line needs dates/)
    expect(getDashboard(d.id).widgets).toHaveLength(2)
    expect((await tool('list_dashboards', {})).text).toContain(`[All leads](/reports/${d.id})`)
    deleteDashboard(d.id)
    await expect(tool('list_dashboards', { dashboardId: d.id })).rejects.toThrow(/There is no dashboard/)
  })
  it('sees the page and the dates the owner has open', () => {
    const d = createDashboard({ name: 'Leads', widgets: [number, { title: 'Sources', type: 'bar', query: bySource }] }), s = lookAt(`/reports/${d.id}?range=7d`)
    expect(s.label).toBe('Leads')
    expect(s.text).toContain('Last 7 days')
    expect(s.text).toContain(`[${d.widgets[1].id}] Sources, bar, 6 wide, 5 high`)
    expect(describeDashboard(d.id, '2026-01-01..2026-01-31')).toContain('Dates: 2026-01-01 to 2026-01-31')
    expect(lookAt('/reports?range=quarter').text).toContain(`[Leads](/reports/${d.id})`)
  })
})
