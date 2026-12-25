import { Hono } from 'hono'
import { z } from 'zod'
import { isRange, DEFAULT_RANGE } from '../../shared/metrics.ts'
import { AppError } from '../lib/errors.ts'
import { body } from '../lib/http.ts'
import { createDashboard, dashboardData, dashboardInput, deleteDashboard, duplicateDashboard, getDashboard, listDashboards, orderDashboards, previewData, queryInput, updateDashboard, widgetInput } from '../services/dashboards.ts'
import { catalogInfo } from '../services/metrics.ts'

export const dashboardsRoutes = new Hono()
dashboardsRoutes.get('/', c => c.json(listDashboards()))
dashboardsRoutes.post('/', async c => { const { position, ...input } = await body(c, dashboardInput.extend({ position: z.number().int().min(0).optional() })); return c.json(createDashboard(input, position), 201) })
dashboardsRoutes.get('/catalog', c => c.json(catalogInfo()))
dashboardsRoutes.post('/order', async c => { orderDashboards((await body(c, z.object({ ids: z.array(z.string()).max(500) }))).ids); return c.json({ ok: true }) })
/** The numbers for a widget that is still being made. */
dashboardsRoutes.post('/run', async c => {
  const { query, type, range } = await body(c, z.object({ query: queryInput, type: widgetInput.shape.type, range: z.string().max(40).optional() }))
  if (range && !isRange(range)) throw new AppError('Pick dates from the menu', { code: 'invalid' })
  return c.json(previewData({ query, type }, range ?? DEFAULT_RANGE))
})
dashboardsRoutes.get('/:id', c => c.json(getDashboard(c.req.param('id'))))
dashboardsRoutes.patch('/:id', async c => c.json(updateDashboard(c.req.param('id'), await body(c, dashboardInput.omit({ id: true }).partial()))))
dashboardsRoutes.delete('/:id', c => { deleteDashboard(c.req.param('id')); return c.json({ ok: true }) })
dashboardsRoutes.post('/:id/duplicate', c => c.json(duplicateDashboard(c.req.param('id')), 201))
dashboardsRoutes.get('/:id/data', async c => c.json(await dashboardData(c.req.param('id'), c.req.query('range'))))
