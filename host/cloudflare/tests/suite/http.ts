/** Servers a test starts for itself. There is no port to listen on, so requests to them are handed over directly. */
import { Readable } from 'node:stream'
type Handler = (req: any, res: any) => void
const servers: Map<number, Handler> = ((globalThis as any).__servers ??= new Map())
const broken = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) })
export function createServer(handler: Handler) {
  let port = 0
  const s: any = { listening: false, listen(p: number, host: any, done?: any) { port = p || 40_000 + Math.floor(Math.random() * 20_000); servers.set(port, handler); s.listening = true; queueMicrotask(typeof host === 'function' ? host : done ?? (() => {})); return s }, address: () => ({ port, address: '127.0.0.1' }), close(cb?: any) { servers.delete(port); s.listening = false; cb?.(); return s }, closeAllConnections() {}, on() { return s }, once() { return s }, unref() { return s } }
  return s
}
async function ask(handler: Handler, r: Request): Promise<Response> {
  const url = new URL(r.url), body = Buffer.from(await r.arrayBuffer())
  return new Promise((resolve, reject) => {
    const req: any = Readable.from(body.length ? [body] : [])
    Object.assign(req, { method: r.method, url: url.pathname + url.search, headers: { host: url.host, ...Object.fromEntries(r.headers) }, socket: { destroy: () => reject(broken('ECONNRESET')) } })
    const chunks: Buffer[] = [], heads = new Headers()
    const put = (h: any) => { for (const [k, v] of Object.entries(h ?? {})) for (const x of [v].flat()) heads.append(k, String(x)) }
    const res: any = { statusCode: 200, headersSent: false, setHeader: (k: string, v: any) => heads.set(k, String(v)), writeHead(status: number, a?: any, b?: any) { res.statusCode = status; put(typeof a === 'string' ? b : a); return res }, write(d: any) { chunks.push(Buffer.from(d)); return true }, on() { return res }, once() { return res }, flushHeaders() {}, destroy: () => reject(broken('ECONNRESET')), socket: req.socket,
      end(d?: any) { if (d !== undefined && d !== null && typeof d !== 'function') chunks.push(Buffer.from(d)); const data = Buffer.concat(chunks); resolve(new Response([101, 204, 304].includes(res.statusCode) ? null : data, { status: res.statusCode, headers: heads })) } }
    r.signal?.addEventListener('abort', () => reject(r.signal.reason))
    try { handler(req, res) } catch (e) { reject(e) }
  })
}
export const loopback = async (input: any, init?: any): Promise<Response> => {
  const r = new Request(input, init), url = new URL(r.url)
  if (init?.signal?.aborted) throw init.signal.reason
  const s = ['127.0.0.1', 'localhost'].includes(url.hostname) ? servers.get(Number(url.port)) : undefined
  if (!s) throw broken(['127.0.0.1', 'localhost'].includes(url.hostname) ? 'ECONNREFUSED' : 'ENOTFOUND')
  let answer = await Promise.race([ask(s, r), new Promise<never>((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal.reason)))])
  if ([301, 302, 303, 307, 308].includes(answer.status) && (init?.redirect ?? 'follow') === 'follow' && answer.headers.has('location')) answer = await loopback(new URL(answer.headers.get('location')!, r.url).href, { headers: init?.headers })
  return answer
}
export function request(url: any, options: any, done: (res: any) => void) {
  const on: Record<string, ((v: any) => void)[]> = {}, tell = (k: string, v: any) => (on[k] ?? []).forEach(f => f(v))
  let over = false
  const req: any = { on(k: string, f: any) { (on[k] ??= []).push(f); return req }, once(k: string, f: any) { return req.on(k, f) }, destroy(err?: any) { over = true; if (err) tell('error', err); return req }, end(body?: any) {
    loopback(String(url), { method: options.method, headers: options.headers, body: body || undefined, redirect: 'manual', signal: options.signal }).then(async r => { if (over) return; const res: any = Readable.from([Buffer.from(await r.arrayBuffer())].filter(b => b.length)); Object.assign(res, { statusCode: r.status, headers: Object.fromEntries(r.headers) }); done(res) }).catch(e => tell('error', e?.cause ?? e))
    return req
  } }
  return req
}
export const Agent = class {}, STATUS_CODES = {}
export default { createServer, request, Agent, STATUS_CODES }
