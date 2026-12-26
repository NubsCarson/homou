import { Readable } from 'node:stream'
import { fetch } from './outside.ts'

/** What web.ts and webhook.ts need of node:http, on fetch. There is no private network to reach from there, so there is no address to pin. */
export function request(url: URL | string, options: any, done: (res: any) => void) {
  const on: Record<string, ((v: any) => void)[]> = {}, tell = (k: string, v: any) => (on[k] ?? []).forEach(f => f(v)), stop = new AbortController()
  const code = (err: any) => Object.assign(err instanceof Error ? err : new Error(String(err)), { code: /dns|resolve|not found|1016|530/i.test(String(err)) ? 'ENOTFOUND' : /refused/i.test(String(err)) ? 'ECONNREFUSED' : err?.code ?? '' })
  const req: any = {
    on(k: string, f: any) { (on[k] ??= []).push(f); return req },
    destroy(err?: any) { stop.abort(err); if (err) tell('error', err); return req },
    end(body?: any) {
      const headers = new Headers(options.headers)
      headers.delete('content-length')
      fetch(url, { method: options.method, headers, body: body ?? undefined, redirect: 'manual', signal: options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal }).then(r => {
        const heads = Object.fromEntries(r.headers)
        // It comes unpacked already.
        delete heads['content-encoding']
        done(Object.assign(r.body ? Readable.fromWeb(r.body as any) : Readable.from([]), { statusCode: r.status, headers: heads }))
      }).catch(err => { if (!stop.signal.aborted) tell('error', code(err)) })
      return req
    },
  }
  return req
}
export class Agent {}
export const STATUS_CODES = {}
export default { request, Agent, STATUS_CODES }
