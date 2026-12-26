import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * A stand-in for the part of Cloudflare's API that puts a whole program online, as strict as its description: developers.cloudflare.com/workers/static-assets/direct-upload,
 * .../workers/configuration/multipart-upload-metadata and .../workers/configuration/routing/custom-domains, read on 25 December 2026.
 */
export type Script = { id: string; name: string; tags: string[]; metadata?: any; modules: Map<string, string>; screens: Record<string, { hash: string; size: number }>; enabled: boolean; migration?: string; uploads: number; crons?: string[] }
class No extends Error { status: number; code: number; constructor(status: number, code: number, message: string) { super(message); this.status = status; this.code = code } }
const METADATA = ['main_module', 'assets', 'keep_assets', 'bindings', 'keep_bindings', 'containers', 'placement', 'compatibility_date', 'compatibility_flags', 'migrations', 'logpush', 'tail_consumers', 'tags', 'annotations', 'limits', 'observability', 'code_update_strategy']

export class FakeHosting {
  account = { id: 'a'.repeat(32), name: 'Robin Studio' }
  token = `cfut_${'t'.repeat(48)}`
  plan: 'free' | 'paid' = 'paid'
  /** The account has as many schedules as it may have. */
  crons = false
  /** What the token may not do. */
  denied: RegExp | null = null
  subdomain: string | null = null
  scripts = new Map<string, Script>()
  files = new Map<string, { body: Buffer; type: string }>()
  zones = [{ id: 'z1', name: 'example.com' }, { id: 'z2', name: 'shop.example.com' }]
  domains: { id: string; hostname: string; service: string; zone_id?: string }[] = []
  /** Names with a DNS record of their own. */
  records = new Set<string>()
  calls: string[] = []
  /** Runs what was sent. Left out: it is only kept. */
  run: ((s: Script) => Promise<void>) | null = null
  /** Does what was asked, and then the line is cut. */
  cut: RegExp | null = null
  private sessions = new Map<string, { manifest: Script['screens']; open: Set<string> }>()
  private server = http.createServer((req, res) => void this.answer(req, res))
  url = ''
  async start() { await new Promise<void>(r => this.server.listen(0, '127.0.0.1', r)); this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`; return this }
  stop() { this.server.closeAllConnections(); this.server.close() }
  add(name: string, tags: string[] = []) { const s: Script = { id: randomUUID(), name, tags, modules: new Map(), screens: {}, enabled: true, uploads: 0 }; this.scripts.set(name, s); return s }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const url = new URL(req.url!, this.url), at = url.pathname.replace('/api/client/v4', ''), key = `${req.method} ${at}`, type = String(req.headers['content-type'] ?? '')
    this.calls.push(key)
    let status = 200, out: unknown
    try {
      const body = new Uint8Array(Buffer.concat(chunks)), sent = type.startsWith('multipart/') ? await new Response(body, { headers: { 'content-type': type } }).formData() : body.length ? JSON.parse(Buffer.from(body).toString()) : undefined
      const result = await this.api(String(req.headers.authorization ?? '').slice(7), req.method!, at, url.searchParams, sent)
      out = { success: true, errors: [], messages: [], result }
      if (this.cut?.test(key)) { this.cut = null; return void req.socket.destroy() }
    } catch (err) {
      if (!(err instanceof No)) { console.error('[fake hosting]', err); status = 500; out = { success: false, errors: [{ code: 1, message: String(err) }] } } else { status = err.status; out = { success: false, errors: [{ code: err.code, message: err.message }], result: null } }
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out))
  }

  private async api(token: string, method: string, at: string, query: URLSearchParams, sent: any): Promise<unknown> {
    const assets = `/accounts/${this.account.id}/workers/assets/upload`
    if (at === assets && method === 'POST') return this.upload(token, query, sent as FormData)
    if (token !== this.token) throw new No(at === '/accounts' ? 401 : 403, 10000, 'Authentication error')
    if (this.denied?.test(at)) throw new No(403, 10000, 'Authentication error')
    if (at === '/accounts') return [this.account]
    if (at === '/zones') return query.get('account.id') === this.account.id ? this.zones : []
    const [, , id, , what, name, more] = at.split('/')
    if (id !== this.account.id) throw new No(403, 10000, 'Authentication error')
    const script = () => this.scripts.get(name) ?? [...this.scripts.values()].find(s => what === 'workers' && s.id === name) ?? (() => { throw new No(404, 10007, 'This Worker does not exist on your account.') })()
    switch (`${method} ${what}${more ? `/${more}` : ''}`) {
      case 'GET subdomain': if (!this.subdomain) throw new No(404, 10007, 'You do not have a workers.dev subdomain.'); return { subdomain: this.subdomain }
      case 'PUT subdomain': return { subdomain: this.subdomain = sent.subdomain }
      case 'GET workers': { const { id, name: n, tags } = script(); return { id, name: n, tags } }
      case 'POST scripts/assets-upload-session': {
        for (const [p, f] of Object.entries(sent.manifest as Script['screens'])) if (!p.startsWith('/') || !/^([\da-f]{2}){1,16}$/.test(f.hash)) throw new No(400, 10304, `Invalid asset ${p}`)
        const open = [...new Set(Object.values(sent.manifest as Script['screens']).map(f => f.hash))].filter(h => !this.files.has(h)), jwt = randomUUID(), half = Math.ceil(open.length / 2)
        // Seen for real on 25 December: an empty Worker without labels is there from now on.
        if (!this.scripts.has(name)) this.add(name)
        this.sessions.set(jwt, { manifest: sent.manifest, open: new Set(open) })
        return { jwt, buckets: [open.slice(0, half), open.slice(half)].filter(b => b.length) }
      }
      case 'PUT scripts': return this.put(name, sent as FormData)
      case 'POST scripts/subdomain': script().enabled = sent.enabled; return { enabled: sent.enabled }
      case 'PUT scripts/schedules': if (this.crons) throw new No(400, 10072, 'You have reached the limit of cron triggers'); script().crons = (sent as { cron: string }[]).map(s => s.cron); return { schedules: sent }
      case 'DELETE scripts': script(); if (query.get('force') !== 'true' || this.domains.some(d => d.service === name)) throw new No(400, 10035, 'This Worker is still in use'); this.scripts.delete(name); return null
      case 'GET domains': return this.domains.filter(d => (!query.has('hostname') || d.hostname === query.get('hostname')) && (!query.has('service') || d.service === query.get('service')))
      case 'PUT domains': {
        const had = this.domains.find(d => d.hostname === sent.hostname)
        if (had && had.service !== sent.service) throw new No(409, 100116, 'Hostname is already in use by another Worker')
        if (this.records.has(sent.hostname)) throw new No(409, 100117, 'Hostname already has externally managed DNS records (A, CNAME, etc).')
        if (!this.scripts.has(sent.service)) throw new No(404, 10007, 'This Worker does not exist on your account.')
        if (!had) this.domains.push({ id: randomUUID(), hostname: sent.hostname, service: sent.service, zone_id: sent.zone_id })
        return this.domains.find(d => d.hostname === sent.hostname)
      }
      case 'DELETE domains': this.domains = this.domains.filter(d => d.id !== name); return null
    }
    throw new No(404, 7000, `No route for ${method} ${at}`)
  }
  private async upload(jwt: string, query: URLSearchParams, form: FormData) {
    const s = this.sessions.get(jwt)
    if (!s || query.get('base64') !== 'true') throw new No(403, 10000, 'Authentication error')
    for (const [hash, part] of form as unknown as Iterable<[string, File]>) {
      if (!s.open.delete(hash)) throw new No(400, 10304, 'Nobody asked for this file')
      this.files.set(hash, { body: Buffer.from(await part.text(), 'base64'), type: part.type })
    }
    return s.open.size ? {} : { jwt }
  }
  private async put(name: string, form: FormData) {
    const meta = JSON.parse(await (form.get('metadata') as File).text()), had = this.scripts.get(name)
    for (const k of Object.keys(meta)) if (!METADATA.includes(k)) throw new No(400, 10021, `Unknown field ${k}`)
    if (meta.limits && this.plan === 'free') throw new No(400, 100328, 'CPU limits are not supported for the Free plan.')
    const modules = new Map<string, string>()
    for (const [key, part] of form as unknown as Iterable<[string, File]>) if (key !== 'metadata') { if (part.type !== 'application/javascript+module') throw new No(400, 10021, `Bad type for ${key}`); modules.set(key, await part.text()) }
    if (!modules.has(meta.main_module)) throw new No(400, 10021, 'No such module')
    const classes = meta.bindings.filter((b: any) => b.type === 'durable_object_namespace').map((b: any) => b.class_name)
    if (had?.migration && meta.migrations && meta.migrations.old_tag !== had.migration) throw new No(412, 10079, 'Migration tag precondition failed')
    if (!had?.migration && classes.some((c: string) => !meta.migrations?.new_sqlite_classes?.includes(c))) throw new No(400, 10061, 'Cannot create binding for class without a migration')
    for (const b of meta.bindings) if (Buffer.byteLength(b.text ?? '') > 5_000) throw new No(400, 10021, 'A variable may have 5 KB at most')
    if (meta.code_update_strategy?.mode !== 'immediate') throw new No(400, 1, 'An object that never sleeps would run the old program for five more minutes')
    const session = this.sessions.get(meta.assets?.jwt)
    if (meta.assets && (!session || session.open.size)) throw new No(400, 10304, 'The files are not complete')
    const s = had ?? this.add(name)
    Object.assign(s, { metadata: meta, modules, screens: session?.manifest ?? {}, tags: meta.tags ?? [], migration: meta.migrations?.new_tag ?? s.migration, uploads: s.uploads + 1 })
    await this.run?.(s)
    return { id: name, tags: s.tags }
  }
}
