import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Stands in for Cloudflare or Vercel: a company that keeps programs running and passes requests on to them. It has a slow upload, forgets answers, is down for a
 * while and starts a program again when it falls over, whenever a test asks for that. Run it with `node tests/host-company.ts <port> <folder>`.
 */
type App = { id: string; name: string; program: string; env: Record<string, string>; port: number }
const [port, dir] = [Number(process.argv[2]), process.argv[3]], FILE = path.join(dir, 'company.json')
fs.mkdirSync(dir, { recursive: true })
let app: App | null = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) as App | null : null
const save = () => fs.writeFileSync(FILE, JSON.stringify(app))
/** How often each of these goes wrong from now on. `put`: the upload breaks off after the program is there. `answer`: a request is done and its answer lost. `down`: nobody answers. */
const wrong: Record<string, number> = { put: 0, before: 0, answer: 0, down: 0 }
const unlucky = (what: string) => wrong[what] > 0 && !!wrong[what]--
let made = 0, child: ChildProcess | null = null, slow = 0, token = 'good-token'
const freePort = () => new Promise<number>(done => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)) }) })

function start() {
  if (!app) return
  const { PATH, HOME, TMPDIR } = process.env, mine = child = spawn(process.execPath, ['--import', String(pathToFileURL(path.join(app.program, 'tests/host-sink.ts'))), 'server/host/serve.ts'], {
    cwd: app.program, stdio: ['ignore', fs.openSync(path.join(dir, 'online.log'), 'a'), fs.openSync(path.join(dir, 'online.log'), 'a')],
    // A server of a company is nowhere near the business and runs on UTC.
    env: { PATH, HOME, TMPDIR, SINK: process.env.SINK, COMPANY: `http://localhost:${port}/__cf`, SUPABASE: process.env.SUPABASE, QUIET: process.env.QUIET, FROM: 'online', TZ: 'UTC', CRM_PORT: String(app.port), CRM_DATA_DIR: path.join(dir, app.id), CRM_DOORS: 'team', CRM_CLIENT_IP: 'x-visitor', CRM_UNDO_MS: '0', ...app.env } as NodeJS.ProcessEnv,
  })
  mine.on('exit', () => { if (child === mine) { child = null; setTimeout(start, 200) } })
}
const stop = (signal: NodeJS.Signals = 'SIGTERM') => new Promise<void>(done => { const mine = child; child = null; if (!mine || mine.exitCode !== null) return done(); mine.once('exit', () => done()); mine.kill(signal) })
start()

const read = (req: http.IncomingMessage) => new Promise<Buffer>(done => { const all: Buffer[] = []; req.on('data', d => all.push(d as Buffer)).on('end', () => done(Buffer.concat(all))) })
async function company(req: http.IncomingMessage, what: string): Promise<unknown> {
  const body = req.method === 'GET' ? {} : JSON.parse((await read(req)).toString() || '{}')
  if (what === 'check') return body.token === token ? { accounts: [{ id: 'one', name: 'Example Studio' }] } : { accounts: [], problem: 'This token does not work. Make a new one with the link above.' }
  if (what === 'wrong') { Object.assign(wrong, body.wrong); slow = body.slow ?? slow; return wrong }
  if (what === 'kill') { child?.kill('SIGKILL'); return {} }
  // The token was replaced at the company. Everything there was deleted by hand.
  if (what === 'token') return { token: token = body.token }
  if (what === 'gone') { await stop('SIGKILL'); app = null; save(); return {} }
  if (what === 'state') return { app: app && { ...app, env: Object.keys(app.env) }, made, up: !!child, pid: child?.pid ?? null }
  if (body.token !== token) throw new Error('The token does not work any more')
  if (what === 'put') {
    await new Promise(r => setTimeout(r, slow))
    if (unlucky('before')) throw new Error('The upload was cut off')
    if (app && body.id !== app.id) throw new Error('There is another one by that name')
    if (app) await stop(); else made++
    app = { id: app?.id ?? `app-${made}`, name: body.name, program: body.program, env: body.env, port: app?.port ?? await freePort() }
    save()
    start()
    if (unlucky('put')) throw new Error('The upload was cut off')
    return { id: app.id }
  }
  if (what === 'remove') { if (app && body.id === app.id) { await stop('SIGKILL'); fs.rmSync(path.join(dir, app.id), { recursive: true, force: true }); app = null; save() } return {} }
  throw new Error('What?')
}
const server = http.createServer((req, res) => {
  const own = /^\/__company\/(\w+)/.exec(req.url!)?.[1], say = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  if (own) return void company(req, own).then(done => say(200, done), (err: Error) => say(400, { error: err.message }))
  // The booking page, which is somewhere else and always there. The account itself says no, because nothing here may ever ask the real one.
  const page = /^\/__cf\/page\/[^/]+(\/.*)/.exec(req.url!)?.[1]
  if (page) { req.resume(); return page.startsWith('/sync/') ? say(200, { now: Date.now(), events: [], more: false }) : void res.end(`The booking page ${page}`) }
  if (req.url!.startsWith('/__cf/')) return say(403, { success: false, errors: [{ code: 10000, message: 'A stand-in' }] })
  if (unlucky('down')) { res.writeHead(502, { 'content-type': 'text/html' }); return void res.end('<h1>502</h1>') }
  if (!app) { res.writeHead(404, { 'content-type': 'text/html' }); return void res.end('<h1>There is nothing here</h1>') }
  const lost = unlucky('answer')
  const to = http.request({ host: '127.0.0.1', port: app.port, path: req.url, method: req.method, headers: { ...req.headers, 'x-visitor': '203.0.113.9' } }, from => {
    if (lost) { from.resume(); from.on('end', () => res.destroy()); return }
    res.writeHead(from.statusCode!, from.headers)
    from.pipe(res)
  })
  to.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/html' }); res.end() })
  res.on('close', () => to.destroy())
  req.pipe(to)
})
server.listen(port, '127.0.0.1', () => console.log('open'))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop('SIGKILL').then(() => process.exit(0)))
