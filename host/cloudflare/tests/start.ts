// Starts what scripts/build-cloudflare.mjs makes in Cloudflare's own runtime, on this computer. Nothing leaves it: every request to the outside ends in `outside`.
// The runtime is no part of this project. Install it anywhere with `npm install miniflare` and say where: CRM_MINIFLARE=/path/to/node_modules/miniflare
import './folder.ts'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

type Any = any
/** A plain script, without types. */
export const tools = (): Promise<Any> => import(String(new URL('../../../scripts/build-cloudflare.mjs', import.meta.url)))

const at = process.env.CRM_MINIFLARE
export const here = !!at
export const runtime = (): Promise<Any> => import(pathToFileURL(path.join(at!, 'dist/src/index.js')).href)
export const MASTER = Buffer.alloc(32, 7).toString('base64'), KEY = 'k'.repeat(43)
let made: Any
type Options = { port: number; data?: string; outside?: (request: Request) => Promise<Response>; bindings?: Record<string, string>; /** What make() gave. */ built?: Any; loud?: boolean; /** A port to look into the memory. */ inspect?: number; /** The folder with the screens, as `npm run build` makes it. */ screens?: string }
export async function start({ port, data, outside, bindings = {}, built, loud = false, inspect, screens }: Options) {
  const { Miniflare, convertV4MiniflareOptions, Response, Log, LogLevel } = await runtime()
  const { modules, compatible, flags } = built ?? (made ??= await (await tools()).make({ worker: path.join(import.meta.dirname, 'worker.ts'), minify: false }))
  const flare = new Miniflare({
    ...convertV4MiniflareOptions({
      cf: false, name: 'crm', port, host: '127.0.0.1', ...(inspect && { inspectorPort: inspect }), log: new Log(loud ? LogLevel.INFO : LogLevel.ERROR),
      modulesRoot: '/w', modules: modules.map((m: Any) => ({ type: 'ESModule', path: `/w/${m.name}`, contents: m.code })), compatibilityDate: compatible, compatibilityFlags: flags,
      durableObjects: { CRM: { className: 'Crm', useSQLite: true }, READER: { className: 'Reader', useSQLite: true } },
      bindings: { CRM_HOST: 'cloudflare', CRM_HOST_KEY: KEY, CRM_MASTER_KEY: MASTER, CRM_DOORS: 'team', CRM_CLIENT_IP: 'x-homou-from', CRM_MAX_FILE_MB: '40', ...bindings },
      ...(screens && { assets: { directory: screens, routerConfig: { has_user_worker: true }, assetConfig: { html_handling: 'none', not_found_handling: 'none' } } }),
      outboundService: outside ?? (() => new Response('nobody there', { status: 503 })),
    }), telemetry: { enabled: false }, ...(data && { resourcePersistencePath: data }),
  })
  await flare.ready
  const base = `http://127.0.0.1:${port}`
  const call = async (method: string, p: string, body?: Any, headers: Record<string, string> = {}) => {
    const plain = body === undefined || typeof body === 'string' || body instanceof Uint8Array
    const r = await fetch(base + p, { method, headers: { 'x-crm': '1', ...(!plain && { 'content-type': 'application/json' }), ...headers }, body: plain ? body : JSON.stringify(body) }), text = await r.text()
    let json: Any; try { json = JSON.parse(text) } catch { /* not every answer is */ }
    return { status: r.status, json, text, headers: r.headers }
  }
  return { flare, base, call, sql: async (q: string): Promise<Any[]> => { const r = await call('POST', '/__sql', q); if (r.status !== 200) throw new Error(r.text); return r.json }, count: async (top = 0, reset = false): Promise<Any> => (await call('GET', `/__count?top=${top}${reset ? '&reset' : ''}`)).json, stop: (): Promise<void> => flare.dispose() }
}

export type Running = Awaited<ReturnType<typeof start>>
