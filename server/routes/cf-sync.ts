import { Hono } from 'hono'
import { z } from 'zod'
import { body } from '../lib/http.ts'
import { clearCloudflareSync, configureCloudflareSync, getCloudflareSyncConfig, getCloudflareSyncStatus, pullFromCloudflare, pushToCloudflare } from '../sync/cloudflare-do.ts'

export const cfSyncRoutes = new Hono()

const configSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  secretKey: z.string().trim().min(1).max(500).optional(),
  url: z.string().trim().max(500).optional(),
  e2e: z.boolean().optional(),
})

cfSyncRoutes.get('/config', c => c.json(getCloudflareSyncConfig()))
cfSyncRoutes.post('/config', async c => c.json(configureCloudflareSync(await body(c, configSchema))))
cfSyncRoutes.delete('/config', c => c.json(clearCloudflareSync()))
cfSyncRoutes.get('/status', c => c.json(getCloudflareSyncStatus()))
cfSyncRoutes.post('/push', async c => c.json(await pushToCloudflare()))
cfSyncRoutes.post('/pull', async c => c.json(await pullFromCloudflare()))
