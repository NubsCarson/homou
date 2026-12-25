import { Hono } from 'hono'
import { z } from 'zod'
import { body } from '../lib/http.ts'
import { choosePipeline, finishSetup, setupView } from '../services/setup.ts'

export const setupRoutes = new Hono()
setupRoutes.get('/', c => c.json(setupView()))
setupRoutes.post('/pipeline', async c => { choosePipeline((await body(c, z.object({ key: z.string() }))).key); return c.json(setupView()) })
setupRoutes.post('/finish', c => { finishSetup(); return c.json(setupView()) })
