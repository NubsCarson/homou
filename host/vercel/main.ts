import { spawn } from 'node:child_process'
import { timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { gate } from './gate.ts'
import { begin, end, Gone, inBackground, keepBackups, note, saved, stats, stillMine } from './keep.ts'
import { trouble } from './store.ts'

/**
 * What runs at Vercel: the CRM in one small machine (a Sandbox) with an address of its own, started by the door (door/api/homou-door.js). The machine and its
 * disk may be gone at any moment, so keep.ts holds everything in the owner's Supabase. The program that is started looks after a second one, which is the CRM.
 */
const env = process.env, SECRET = env.HOMOU_DOOR ?? '', ADDRESS = new URL(env.HOMOU_ADDRESS!), ME = { box: env.HOMOU_BOX!, url: env.HOMOU_URL!, version: env.HOMOU_VERSION! }
const AGAIN = 75, REPLACED = 3, LEFT = path.join(env.CRM_DATA_DIR!, 'left')
if (env.HOMOU_CHILD) await run()
else watch()

function watch(tries = 0) {
  const from = Date.now(), child = spawn(process.execPath, [import.meta.filename], { env: { ...env, HOMOU_CHILD: '1' }, stdio: 'inherit' })
  child.on('exit', code => {
    // Somebody else is the CRM now. Starting again would take it away from him.
    if (code === REPLACED || fs.existsSync(LEFT)) return
    const next = code === AGAIN || Date.now() - from > 60_000 ? 0 : tries + 1
    setTimeout(() => watch(next), next && Math.min(30_000, 500 * 2 ** next))
  })
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => { child.removeAllListeners('exit'); child.on('exit', () => process.exit(0)); child.kill(s) })
}

async function run() {
  const real = globalThis.fetch, inner = { authorization: `Bearer ${SECRET}` }
  const fail = (err: unknown): never => { console.error('[main]', err instanceof Gone ? 'another copy is the CRM now' : err); process.exit(err instanceof Gone ? REPLACED : 1) }
  process.on('unhandledRejection', err => { if (err instanceof Gone) fail(err); console.error('[unhandled]', err) })
  // Once the database is closed, a job that wakes up late finds nothing. The program still has to send visitors on.
  process.on('uncaughtException', err => { if (stopped) console.log('[late]', err.message); else fail(err) })

  // Whatever leaves waits for what was written before it, and asks once more whether this is still the CRM.
  gate(async () => {
    try {
      await saved()
      // An answer that is old by now, because this program stood still in between, is worth nothing. Nobody takes over within five seconds.
      for (let asked = 0; Date.now() - asked > 5_000;) { asked = Date.now(); await stillMine() }
    } catch (err) { fail(err) }
  })

  type Crm = { fetch(request: Request, env?: object): Response | Promise<Response>; stop(): Promise<void>; needed(): boolean }
  const opened = Promise.withResolvers<void>()
  let crm: Crm | null = null, next: string | null = null, stopped = false, leaving: Promise<void> | null = null
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b)), ours = (said: string | null) => SECRET.length > 20 && same(said ?? '', SECRET)
  const away = (error: string) => Response.json({ error, code: 'away' }, { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '3' } })
  const within = <T,>(job: Promise<T>, ms: number) => Promise.race([job.then(() => true), sleep(ms, false, { ref: false })])

  /** Stops, saves the last word and lets somebody else be the CRM. */
  const leave = () => (leaving ??= (async () => {
    await crm?.stop()
    stopped = true
    await end()
    console.log('[main] has stopped', JSON.stringify(stats))
  })().catch(fail))
  const restart = () => void leave().then(() => process.exit(AGAIN))

  async function inside(request: Request, url: URL): Promise<Response> {
    const what = `${request.method} ${url.pathname.slice('/_homou/'.length).split('/')[0]}`
    if (what === 'GET alive') return Response.json({ by: note().by, epoch: note().epoch, version: ME.version, box: ME.box, open: !!crm && !leaving, needed: crm ? crm.needed() : null, trouble: trouble.now, ...stats })
    if (what === 'POST leave') { next = (await request.json() as { url: string }).url; await leave(); fs.writeFileSync(LEFT, next); return Response.json({ left: true }) }
    if (what === 'GET file') {
      const { FILES_DIR } = await import('../../server/lib/paths.ts'), file = path.join(FILES_DIR, path.basename(decodeURIComponent(url.pathname)))
      return fs.existsSync(file) ? new Response(await fs.promises.readFile(file)) : new Response(null, { status: 404 })
    }
    return new Response(null, { status: 404 })
  }
  /** Somebody still has the old address of the CRM. The one that took over answers. */
  async function pass(request: Request, url: URL): Promise<Response> {
    for (const from = Date.now(); Date.now() - from < 60_000; await sleep(300)) {
      if (!(await real(`${next}/_homou/alive`, { headers: inner, signal: AbortSignal.timeout(3_000) }).then(r => r.ok, () => false))) continue
      const headers = new Headers(request.headers)
      for (const name of ['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'expect', 'accept-encoding']) headers.delete(name)
      const res = await real(next + url.pathname + url.search, { method: request.method, headers, body: request.body, redirect: 'manual', duplex: 'half', signal: request.signal } as RequestInit)
      return new Response(res.body, { status: res.status, headers: [...res.headers].filter(([name]) => !/^(content-encoding|content-length|transfer-encoding|connection)$/.test(name)) })
    }
    return away('One moment, the CRM is starting again.')
  }
  /** The request as the CRM knows it: at its own address, and from the visitor instead of from the door. */
  function asked(request: Request, url: URL) {
    const headers = new Headers(request.headers), door = ours(headers.get('x-homou-door'))
    const host = (door && headers.get('x-homou-host')) || ADDRESS.host, ip = door ? headers.get('x-homou-ip') : headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
    for (const name of [...headers.keys()]) if (/^(x-homou-|x-forwarded-|x-vercel-|x-real-ip$|forwarded$)/.test(name)) headers.delete(name)
    headers.set('host', host)
    if (ip) headers.set('x-homou-ip', ip)
    return new Request(`${ADDRESS.protocol}//${host}${url.pathname}${url.search}`, { method: request.method, headers, body: request.body, signal: request.signal, duplex: 'half' } as RequestInit)
  }
  const notSaved = () => away(`${trouble.now ?? 'Supabase does not answer.'} What you just did is not saved yet. The CRM keeps trying.`)
  async function answer(request: Request, bindings: object): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/_homou/')) return ours(request.headers.get('authorization')?.slice(7) ?? null) ? inside(request, url) : new Response(null, { status: 404, headers: { 'x-homou': '1' } })
    if (!await within(opened.promise, 55_000)) return away(trouble.now ?? 'The CRM is starting. One moment.')
    // It finishes what it has begun and takes nothing new. Whoever comes now waits a moment and gets the answer from the next one.
    if (leaving && next) return await within(leaving, 55_000) ? pass(request, url) : away('One moment, the CRM is starting again.')
    const res = await crm!.fetch(asked(request, url), bindings)
    if (request.method === 'GET' || request.method === 'HEAD') return res
    // Files of a copy that is coming in arrive in many pieces, and are counted at its end.
    const part = /^\d+$/.test(request.headers.get('x-part') ?? '')
    if (!await within(saved(!part), 25_000)) return notSaved()
    if (!res.body || !/event-stream/.test(res.headers.get('content-type') ?? '')) return res
    // An answer that is still being written tells of things that were just done.
    return new Response(res.body.pipeThrough(new TransformStream({ transform: async (chunk, out) => { await saved(); out.enqueue(chunk) } })), res)
  }
  const server = serve({ port: Number(env.HOMOU_PORT ?? 3000), hostname: env.HOMOU_LISTEN ?? '0.0.0.0', fetch: (request, bindings) => answer(request, bindings).catch(err => { if (err instanceof Gone) fail(err); console.error('[main]', err); return away('Something went wrong. Try again in a moment.') }) })

  const ask = (url: string, to: string, init: RequestInit, ms: number) => real(`${url}/_homou/${to}`, { ...init, headers: { ...inner, 'content-type': 'application/json' }, signal: AbortSignal.timeout(ms) })
  const alive = (url: string) => ask(url, 'alive', {}, 4_000).then(r => r.ok, () => false)
  await begin(ME, {
    // From a machine that does not answer, one try is enough.
    file: async url => { let there = await alive(url); return async name => { if (!there) return null; try { const res = await ask(url, `file/${encodeURIComponent(name)}`, {}, 30_000); return res.ok ? Buffer.from(await res.arrayBuffer()) : null } catch { there = false; return null } } },
    // It finishes what is going out, which takes up to three minutes. One that does not even answer to its name is gone, or frozen, and then it finds out by itself.
    leave: async url => {
      let missed = 0
      const left = ask(url, 'leave', { method: 'POST', body: JSON.stringify({ url: ME.url }) }, 240_000).then(r => r.ok, () => false)
      for (;;) {
        if (await Promise.race([left, sleep(2_000, 'wait')]) === true) return
        if (await alive(url)) missed = 0; else if (++missed >= 3) return console.log('[main] the one before does not answer')
      }
    },
  }).catch(async err => {
    // Long enough for the owner's computer to read why.
    if (!(err instanceof Gone)) { trouble.now = (err as Error).message; await sleep(20_000) }
    fail(err)
  })

  const { online } = await import('../../server/host/online.ts')
  crm = await online({ restart })
  // What the start itself changed, such as an update of the data, is up before anybody sees it.
  await saved().catch(fail)
  inBackground()
  opened.resolve()
  console.log(`[main] open, version ${ME.version}`)
  void keepBackups().catch(err => console.error('[backups]', err))
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => void leave().then(() => { server.close(); process.exit(0) }))
}
