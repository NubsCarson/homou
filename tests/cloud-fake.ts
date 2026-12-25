import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Sqlite from 'better-sqlite3'
import type { Database, Env, Statement } from '../cloud/store.ts'

/** Cloudflare's database, on top of SQLite. As strict as the real one about what may be bound. */
export function fakeD1(sqlite: Sqlite.Database = new Sqlite(':memory:'), stats = { written: 0, full: false }): Database & { sqlite: Sqlite.Database } {
  const prepare = (sql: string, values: unknown[] = []): Statement & { go(): { results: unknown[]; meta: { changes: number } } } => {
    const go = () => {
      if (stats.full) throw new Error('D1_ERROR: Your account has exceeded D1\'s free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue. See https://developers.cloudflare.com/d1/platform/limits/ for more details.')
      const stmt = sqlite.prepare(sql), args = /\?\d/.test(sql) ? [Object.fromEntries(values.map((v, i) => [i + 1, v]))] : values
      if (stmt.reader) return { results: stmt.all(...args), meta: { changes: 0 } }
      const { changes } = stmt.run(...args)
      stats.written += changes
      return { results: [], meta: { changes } }
    }
    return {
      go,
      bind: (...next) => {
        if (next.length > 100) throw new Error('D1_ERROR: too many SQL variables')
        for (const v of next) if (v === undefined || (typeof v === 'object' && v !== null) || typeof v === 'boolean') throw new Error(`D1_TYPE_ERROR: Type '${typeof v}' not supported`)
        return prepare(sql, next)
      },
      run: async () => go(), all: async () => go() as never, first: async () => (go().results[0] ?? null) as never,
    }
  }
  return { sqlite, prepare: sql => prepare(sql), batch: async list => sqlite.transaction(() => list.map(s => (s as ReturnType<typeof prepare>).go()))() }
}

type Worker = { id: string; name: string; tags: string[]; subdomain: { enabled: boolean; previews_enabled?: boolean }; observability?: unknown; versions: Map<string, any>; live?: { fetch(request: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response>; env: Env } }
type Account = { id: string; name: string; subdomain: string | null; verified: boolean; workers: Map<string, Worker>; databases: Map<string, { uuid: string; name: string; d1: ReturnType<typeof fakeD1> }> }
type Visit = { method?: string; ua?: string; net?: string; ip?: string; headers?: Record<string, string>; body?: string }
class Refuse extends Error { status: number; code: number; constructor(status: number, code: number, message: string) { super(message); this.status = status; this.code = code } }

/** What a new version may say, from Cloudflare's own description of its API. */
const VERSION = ['main_module', 'modules', 'bindings', 'compatibility_date', 'compatibility_flags', 'annotations', 'limits', 'placement', 'usage_model']
/** A stand-in for the parts of Cloudflare the CRM uses. It runs the real page code the CRM uploads. */
export class FakeCloudflare {
  accounts = new Map<string, Account>()
  /** What each token may do. */
  tokens = new Map<string, { accounts: string[]; workers: boolean; d1: boolean }>()
  taken = new Set<string>()
  calls: { method: string; path: string; body: any }[] = []
  stats = { written: 0, full: false }
  /** Requests to the page itself fail like this. 'drop' cuts the line, 'forget' does the work and then cuts it. */
  trouble: ((path: string) => number | 'drop' | 'forget' | null) | null = null
  apiTrouble: ((key: string) => number | 'drop' | null) | null = null
  /** The clock at Cloudflare compared to this one. */
  private jobs: Promise<unknown>[] = []
  private dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-cloudflare-'))
  private server = http.createServer((req, res) => void this.answer(req, res))
  url = ''

  async start(port = 0) {
    fs.writeFileSync(path.join(this.dir, 'package.json'), '{"type":"module"}')
    await new Promise<void>(r => this.server.listen(port, '127.0.0.1', r))
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
    return this
  }
  stop() { this.server.closeAllConnections(); this.server.close(); fs.rmSync(this.dir, { recursive: true, force: true }) }

  addAccount(name = 'Test account', opts: Partial<Pick<Account, 'subdomain' | 'verified'>> = {}) {
    const account: Account = { id: randomUUID().replaceAll('-', ''), name, subdomain: null, verified: true, workers: new Map(), databases: new Map(), ...opts }
    this.accounts.set(account.id, account)
    return account
  }
  addToken(accounts: Account[], rights: { workers?: boolean; d1?: boolean } = {}) {
    const token = `cfut_${`${randomUUID()}${randomUUID()}`.replaceAll('-', '').slice(0, 48)}`
    this.tokens.set(token, { accounts: accounts.map(a => a.id), workers: true, d1: true, ...rights })
    return token
  }
  count(match: RegExp) { return this.calls.filter(c => match.test(`${c.method} ${c.path}`)).length }

  private worker(host: string) {
    const [name, sub] = host.split('.')
    const account = [...this.accounts.values()].find(a => a.subdomain === sub), worker = account && [...account.workers.values()].find(w => w.name === name)
    return worker?.subdomain.enabled ? worker : undefined
  }
  /** Someone out there opens an address of the page. */
  async visit(url: string, v: Visit = {}): Promise<Response> {
    const { host, pathname, search } = new URL(url), worker = this.worker(host.replace('.workers.dev', ''))
    if (!worker?.live) return new Response('There is nothing here yet', { status: 404 })
    const request = new Request(`https://${host}${pathname}${search}`, { method: v.method ?? 'GET', body: v.body, headers: { 'user-agent': v.ua ?? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15', 'cf-connecting-ip': v.ip ?? '203.0.113.7', ...v.headers } })
    Object.assign(request, { cf: { asOrganization: v.net ?? 'Comcast Cable', country: 'US' } })
    const res = await worker.live.fetch(request, worker.live.env, { waitUntil: p => { this.jobs.push(p) } })
    await this.settled()
    return res
  }
  async settled() { await Promise.all(this.jobs.splice(0)) }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const text = Buffer.concat(chunks).toString(), url = new URL(req.url!, this.url), method = req.method!
    if (url.pathname.startsWith('/page/')) {
      const [, , host, ...rest] = url.pathname.split('/'), trouble = this.trouble?.(`/${rest.join('/')}`)
      if (trouble === 'drop') return void req.socket.destroy()
      if (typeof trouble === 'number') return void res.writeHead(trouble).end('error')
      const answer = await this.visit(`https://${host}.workers.dev/${rest.join('/')}${url.search}`, { method, body: text || undefined, ua: String(req.headers['user-agent'] ?? ''), headers: Object.fromEntries(['authorization', 'content-type'].flatMap(h => (req.headers[h] ? [[h, String(req.headers[h])]] : []))) })
      if (trouble === 'forget') return void req.socket.destroy()
      return void res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()))
    }
    const at = url.pathname.replace('/api/client/v4', ''), body = text ? JSON.parse(text) : undefined
    this.calls.push({ method, path: at, body })
    const trouble = this.apiTrouble?.(`${method} ${at}`)
    if (trouble === 'drop') return void req.socket.destroy()
    let status = 200, out: unknown
    try {
      if (typeof trouble === 'number') throw new Refuse(trouble, 0, 'Internal error')
      out = { success: true, errors: [], messages: [], result: await this.api(String(req.headers.authorization ?? '').replace('Bearer ', ''), method, at, url.searchParams, body) }
    } catch (err) {
      if (!(err instanceof Refuse)) throw err
      status = err.status
      out = { success: false, errors: [{ code: err.code, message: err.message }], messages: [], result: null }
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out))
  }

  private async api(token: string, method: string, at: string, query: URLSearchParams, body: any): Promise<unknown> {
    const rights = this.tokens.get(token)
    if (!rights) throw new Refuse(at === '/accounts' ? 401 : 403, 10000, 'Authentication error')
    if (at === '/accounts') return rights.accounts.map(id => ({ id, name: this.accounts.get(id)!.name }))
    const [, , accountId, area, ...rest] = at.split('/'), account = this.accounts.get(accountId)
    if (!account || !rights.accounts.includes(accountId) || !(area === 'd1' ? rights.d1 : rights.workers)) throw new Refuse(403, 10000, 'Authentication error')
    const key = `${method} ${area}/${rest.map((part, i) => (/^[0-9a-f-]{32,36}$/.test(part) || (rest[0] === 'workers' && i === 1) || (rest[0] === 'scripts' && i === 1) ? ':id' : part)).join('/')}`
    const findWorker = () => account.workers.get(rest[1]) ?? [...account.workers.values()].find(w => w.name === rest[1]) ?? (() => { throw new Refuse(404, 10007, 'This Worker does not exist on your account.') })()
    const shown = ({ versions: _v, live: _l, ...w }: Worker) => w
    switch (key) {
      case 'GET d1/database': return [...account.databases.values()].filter(d => d.name.includes(query.get('name') ?? '')).map(({ uuid, name }) => ({ uuid, name }))
      case 'POST d1/database': {
        if ([...account.databases.values()].some(d => d.name === body.name)) throw new Refuse(400, 7502, `Database with name '${body.name}' already exists`)
        const made = { uuid: randomUUID(), name: body.name as string, d1: fakeD1(undefined, this.stats) }
        account.databases.set(made.uuid, made)
        return { uuid: made.uuid, name: made.name }
      }
      case 'POST d1/database/:id/query': { const d = account.databases.get(rest[1]); if (!d) throw new Refuse(404, 7404, 'The database could not be found'); d.d1.sqlite.exec(body.sql); return [{ success: true, results: [] }] }
      case 'DELETE d1/database/:id': if (!account.databases.delete(rest[1])) throw new Refuse(404, 7404, 'The database could not be found'); return null
      case 'GET workers/subdomain': if (!account.subdomain) throw new Refuse(404, 10007, 'You do not have a workers.dev subdomain.'); return { subdomain: account.subdomain }
      case 'PUT workers/subdomain': {
        if (!account.verified) throw new Refuse(403, 10034, 'You need a verified email address to use Workers. Please verify your email address and try again.')
        if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(body.subdomain)) throw new Refuse(400, 10016, 'Invalid subdomain')
        if (this.taken.has(body.subdomain)) throw new Refuse(409, 10032, 'Subdomain is unavailable, please try another subdomain')
        this.taken.add(body.subdomain)
        return { subdomain: account.subdomain = body.subdomain }
      }
      case 'GET workers/workers/:id': return shown(findWorker())
      case 'POST workers/workers': {
        if ([...account.workers.values()].some(w => w.name === body.name)) throw new Refuse(409, 10040, 'A Worker with this name already exists')
        const made: Worker = { id: randomUUID().replaceAll('-', ''), tags: [], subdomain: { enabled: false }, ...body, versions: new Map() }
        account.workers.set(made.id, made)
        return shown(made)
      }
      case 'PATCH workers/workers/:id': return shown(Object.assign(findWorker(), body))
      case 'DELETE workers/workers/:id': account.workers.delete(findWorker().id); return null
      case 'POST workers/workers/:id/versions': {
        const worker = findWorker(), id = randomUUID()
        if (!body.modules.some((m: any) => m.name === body.main_module)) throw new Refuse(400, 10021, 'No such module')
        for (const [what, names] of [[body, VERSION], [body.annotations ?? {}, ['workers/message', 'workers/tag']]] as [object, string[]][]) for (const k of Object.keys(what)) if (!names.includes(k)) throw new Refuse(400, 10021, `Unknown field ${k}`)
        for (const b of body.bindings) if (b.type === 'secret_text' && Buffer.byteLength(b.text) > 5_000) throw new Refuse(400, 10021, 'A variable may have 5 KB at most')
        for (const b of body.bindings) if (b.type === 'd1' && !account.databases.has(b.database_id)) throw new Refuse(400, 10181, 'D1 binding needs a valid database_id')
        worker.versions.set(id, body)
        return { id, number: worker.versions.size }
      }
      case 'POST workers/scripts/:id/deployments': {
        const worker = findWorker(), { version_id, percentage } = body.versions[0], version = worker.versions.get(version_id)
        if (!version || percentage !== 100 || body.strategy !== 'percentage') throw new Refuse(400, 10220, 'Invalid deployment')
        const dir = path.join(this.dir, version_id)
        fs.mkdirSync(dir)
        for (const m of version.modules) { if (m.content_type !== 'application/javascript+module') throw new Refuse(400, 10021, 'Bad content type'); fs.writeFileSync(path.join(dir, m.name), Buffer.from(m.content_base64, 'base64')) }
        const code = (await import(/* @vite-ignore */ pathToFileURL(path.join(dir, version.main_module)).href)).default
        const env = Object.fromEntries(version.bindings.map((b: any) => [b.name, b.type === 'd1' ? account.databases.get(b.database_id)!.d1 : b.text])) as unknown as Env
        worker.live = { fetch: code.fetch, env }
        return { id: randomUUID() }
      }
    }
    throw new Refuse(404, 7000, `No route for ${key}`)
  }
}
