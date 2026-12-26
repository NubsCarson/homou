import { DurableObject } from 'cloudflare:workers'
import brought from './files.js'

/** One test file of the project, run inside an object with a database like the one the CRM has there. */
export class Crm extends DurableObject {
  async fetch() {
    const { ctx, env } = this
    globalThis.__place = { storage: ctx.storage, env, brought, read: async job => (await import('./reader.js')).read(job), breathe: async () => {}, restart: () => {} }
    globalThis.__real = {}
    globalThis.__mocks = {}
    Object.assign(process.env, { CRM_UNDO_MS: '0', TZ: 'America/Los_Angeles', VITEST: '1' })
    // Some tests look at how long the processor was busy.
    try { process.cpuUsage() } catch { process.cpuUsage = () => ({ user: performance.now() * 1_000, system: 0 }) }
    try {
      const t = await import('./test.js')
      globalThis.fetch = t.loopback
      return Response.json(await t.run())
    } catch (err) { return Response.json([{ name: 'loading the file', ok: false, error: err?.stack ?? String(err) }]) }
  }
}
export default { fetch: (request, env) => env.CRM.getByName('crm').fetch(request) }
