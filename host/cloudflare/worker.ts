import { DurableObject } from 'cloudflare:workers'
import brought from 'crm:files'
import program from 'crm:program'
import type { Online } from '../../server/host/online.ts'
import { isUsedUp, USED_UP } from './limits.ts'

type Stub = { fetch(request: Request): Promise<Response> }
type Names<T> = { getByName(name: string): T }
type Env = Record<string, any> & { CRM: Names<Stub>; READER: Names<{ read(job: unknown): Promise<unknown> }> }

/** Cloudflare puts an object away when nothing asks for it, or whenever it likes. The alarm brings it back, so it is never away for longer than this. */
const WAKE = 30_000
/** In here a visitor cannot write anything himself, because it is always overwritten. */
const FROM = 'x-homou-from'

/** The whole CRM: one object with its database inside. There is never a second one, and that is why nothing is sent twice. */
export class Crm extends DurableObject<Env> {
  protected parts!: ReturnType<typeof program>
  private crm!: Online
  private alarmed = false
  private next: { promise: Promise<void>; come: () => void } | null = null

  constructor(ctx: ConstructorParameters<typeof DurableObject>[0], env: Env) {
    super(ctx, env)
    // Before anything is written, or it does nothing any more. See update.ts.
    ctx.storage.sql.exec('pragma foreign_keys = OFF')
    void ctx.blockConcurrencyWhile(() => this.start())
  }
  /** What the program gets. The tests add to it. */
  protected place() {
    const { ctx, env } = this
    return { storage: ctx.storage, env, brought, read: (job: unknown) => env.READER.getByName('reader').read(job), breathe: () => this.breathe(), restart: () => void this.restart() }
  }
  private async start() {
    this.parts = program(this.place())
    await this.parts.mark()
    this.parts.goBack()
    // The same answer comes again when the CRM opens its data, and then it says so on screen.
    try { this.parts.bringUpToDate() } catch (err) { console.error('[update]', err) }
    await this.checks(true)
    this.crm = await this.parts.online({ restart: () => void this.restart() })
    await this.stayAwake()
  }
  /** Whether the database checks what belongs together. Only possible while nothing is waiting to be saved. */
  private async checks(on: boolean) {
    const { storage } = this.ctx, now = () => !!storage.sql.exec('pragma foreign_keys').toArray()[0].foreign_keys
    if (now() === on) return
    await storage.sync()
    storage.sql.exec(`pragma foreign_keys = ${on ? 'ON' : 'OFF'}`)
    if (now() !== on) throw new Error('The database keeps its checks as they are')
  }
  private async restart() {
    // An object that ended is only started again when something asks for it.
    await this.ctx.storage.setAlarm(Date.now() + 500)
    await this.ctx.storage.sync()
    this.ctx.abort('The CRM starts again')
  }
  private async stayAwake() {
    if (this.alarmed || !this.parts.running()) return
    this.alarmed = true
    await this.ctx.storage.setAlarm(Date.now() + WAKE)
  }
  private async breathe() {
    if (!this.next) {
      let come = () => {}
      this.next = { promise: new Promise<void>(resolve => { come = resolve }), come }
      await this.ctx.storage.setAlarm(Date.now())
    }
    return this.next!.promise
  }
  /** While the CRM runs, its own timers do the work. This only makes sure that it runs. */
  async alarm() {
    this.parts.again()
    this.alarmed = false
    const waiting = this.next
    this.next = null
    await this.stayAwake()
    waiting?.come()
  }
  async fetch(request: Request): Promise<Response> {
    this.parts.again()
    // While a copy comes in, a row may arrive before the one it belongs to.
    if (request.method === 'POST' && new URL(request.url).pathname.startsWith('/api/host/')) await this.checks(!request.url.endsWith('/api/host/take'))
    const answer = await this.crm.fetch(request, {})
    // It may have started just now, or stopped.
    await this.stayAwake()
    return answer
  }
}
/** Takes pages and PDFs apart. It has no data, and nothing it does can take the CRM with it. */
export class Reader extends DurableObject<Env> {
  async read(job: unknown) { return (await import('crm:reader')).read(job) }
}

export default {
  /** Every 15 minutes, in case the alarm is gone: Cloudflare tries one that fails six times and then gives up, and after a used-up day all of them have failed. */
  async scheduled(_event: unknown, env: Env) { await env.CRM.getByName('crm').fetch(new Request('https://crm/api/health')).catch(err => console.error(err)) },
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = new Headers(request.headers), url = new URL(request.url), api = url.pathname.startsWith('/api/')
    // Under a domain of one's own Cloudflare lets both through. A password must never travel where others can read it. Only this computer, in the tests, has no https.
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Forbidden', { status: 403 })
      url.protocol = 'https:'
      return new Response(null, { status: 308, headers: { location: url.href } })
    }
    headers.set(FROM, request.headers.get('cf-connecting-ip') ?? '')
    try {
      const answer = await env.CRM.getByName('crm').fetch(new Request(request, { headers })), out = new Response(answer.body, answer)
      out.headers.set('strict-transport-security', 'max-age=31536000')
      return out
    } catch (err) {
      console.error(err)
      const error = isUsedUp(err) ? USED_UP : 'Your CRM is starting. Try again in a moment.'
      return api ? Response.json({ error, code: 'host_away' }, { status: 503 }) : new Response(error, { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '5' } })
    }
  },
}
