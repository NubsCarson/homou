import { Hono } from 'hono'
import { z } from 'zod'
import { isRange, DEFAULT_RANGE } from '../../shared/metrics.ts'
import { AppError } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { alone } from '../services/members.ts'
import { createDashboard, dashboardData, dashboardInput, deleteDashboard, duplicateDashboard, getDashboard, listDashboards, orderDashboards, previewData, queryInput, updateDashboard, widgetInput } from '../services/dashboards.ts'
import { catalogInfo, workOf } from '../services/metrics.ts'

/** Whose numbers, as in every list. Nothing of it while you work alone. */
export const whose = (who: string | undefined) => (who && who !== 'all' && !alone() ? who : undefined)
export const dashboardsRoutes = new Hono()
dashboardsRoutes.get('/', c => c.json(listDashboards()))
dashboardsRoutes.post('/', async c => { const { position, ...input } = await body(c, dashboardInput.extend({ position: z.number().int().min(0).optional() })); return c.json(createDashboard(input, position), 201) })
dashboardsRoutes.get('/catalog', c => c.json(catalogInfo()))
/** What is behind a number of a teammate: `what` is a kind of the source "team". */
dashboardsRoutes.get('/work', c => { const { member = '', what = '', range = DEFAULT_RANGE } = c.req.query(); return c.json(workOf(member, what, range)) })
dashboardsRoutes.post('/order', async c => { orderDashboards((await body(c, z.object({ ids: z.array(z.string()).max(500) }))).ids); return c.json({ ok: true }) })
/** The numbers for a widget that is still being made. */
dashboardsRoutes.post('/run', async c => {
  const { query, type, range, who } = await body(c, z.object({ query: queryInput, type: widgetInput.shape.type, range: z.string().max(40).optional(), who: z.string().max(64).optional() }))
  if (range && !isRange(range)) throw new AppError('Pick dates from the menu', { code: 'invalid' })
  return c.json(previewData({ query, type }, range ?? DEFAULT_RANGE, whose(who)))
})
dashboardsRoutes.get('/:id', c => c.json(getDashboard(c.req.param('id'))))
dashboardsRoutes.patch('/:id', async c => c.json(updateDashboard(c.req.param('id'), await body(c, dashboardInput.omit({ id: true }).partial()))))
dashboardsRoutes.delete('/:id', c => { deleteDashboard(c.req.param('id')); return c.json({ ok: true }) })
dashboardsRoutes.post('/:id/duplicate', c => c.json(duplicateDashboard(c.req.param('id')), 201))
dashboardsRoutes.get('/:id/data', async c => c.json(await dashboardData(c.req.param('id'), c.req.query('range'), whose(c.req.query('who')))))
