import { serve } from '@hono/node-server'
import { PORT } from '../lib/paths.ts'
import { online } from './online.ts'

/** The online copy as a plain program that listens on a port, for a host that runs one, and for trying it all on a computer. */
const crm = await online({ restart: () => process.exit(0) })
const server = serve({ fetch: (request, env) => crm.fetch(request, env), port: PORT, hostname: process.env.CRM_LISTEN ?? '127.0.0.1' }, () => console.log(`The online copy listens on port ${PORT}`))
process.on('unhandledRejection', err => console.error('[unhandled]', err))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { server.close(); void crm.stop().finally(() => process.exit(0)) })
