import { Hono } from 'hono'
import { periodFrom } from '../../shared/metrics.ts'
import { AppError } from '../lib/errors.ts'
import { getAccount } from '../lib/settings.ts'
import { todayIn } from '../services/metrics.ts'
import { overview, todayView } from '../services/reports.ts'
import { whose } from './dashboards.ts'

export const reportsRoutes = new Hono()
reportsRoutes.get('/today', c => c.json(todayView(undefined, c.req.query('timezone') || undefined, whose(c.req.query('who')))))
/** `range` is one from the date menu, such as "30d". Or give `from` and `to`, calendar days ("2026-03-01"), both included. All in the account timezone. */
reportsRoutes.get('/overview', c => {
  const { pipelineId, who, ...dates } = c.req.query(), period = periodFrom(dates, todayIn(getAccount().timezone))
  if (!period) throw new AppError('Pick a start and an end date', { code: 'invalid' })
  return c.json(overview({ ...period, pipelineId: pipelineId || undefined, who: whose(who) }))
})
