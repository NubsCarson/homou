import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { here, start, type Running } from '../host/cloudflare/tests/start.ts'
import { world } from '../host/cloudflare/tests/world.ts'
import { DB_FILE, FILES_DIR } from '../server/lib/paths.ts'
import { FakeHosting } from './host-cloudflare-fake.ts'

/**
 * There and back with everything real except the company: the click, the upload, what was uploaded in Cloudflare's own runtime, the move of every row and file, the way in
 * with a password and a code, an update, and the way home. Needs the runtime, see host-cloudflare-runtime.test.ts.
 */
const PORT = 5130, PASSWORD = 'violet harbor teapot 7'
// The move reads the file with the data, so there has to be one.
delete process.env.CRM_DB_MEMORY

// Once everything is home, the CRM ends itself to start with it. Here that would end the tests.
const emit = process.emit.bind(process) as (event: string, ...rest: unknown[]) => boolean
process.emit = ((event: string, ...rest: unknown[]) => event === 'SIGTERM' || emit(event, ...rest)) as typeof process.emit

describe.skipIf(!here)('moving to Cloudflare and back', () => {
  let w: Awaited<ReturnType<typeof world>>, crm: Running | null = null, fake: FakeHosting, move: typeof import('../server/host/move.ts'), code: () => string
  const jar = new Map<string, string>()
  const online = async (method: string, to: string, body?: unknown) => {
    const r = await crm!.call(method, `/api${to}`, body, { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') })
    for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!; jar.set(k, v) }
    return r
  }
  const phase = async () => (await w.call('GET', '/host')) as { phase: string; problem: string | null; lines: string[]; busy: boolean }
  const until = async (wanted: string, ms: number) => { await expect.poll(async () => { const v = await phase(); if (v.problem && !v.busy) throw new Error(`${v.problem} ${v.lines.join(' / ')}`); return v.phase }, { timeout: ms, interval: 300 }).toBe(wanted) }

  beforeAll(async () => {
    w = await world({ people: 300 })
    const { useFakeCloudflare } = await import('../server/providers/cloud-setup.ts'), { where } = await import('../server/host/cloudflare.ts'), { setSecret } = await import('../server/lib/settings.ts'), { codeOf } = await import('../server/services/sign-in.ts')
    move = await import('../server/host/move.ts')
    fake = await new FakeHosting().start()
    // What arrives there runs, and what it saved stays when the next version comes.
    fake.run = async s => {
      await crm?.stop()
      const text = Object.fromEntries(s.metadata.bindings.filter((b: { text?: string }) => b.text !== undefined).map((b: { name: string; text: string }) => [b.name, b.text]))
      crm = await start({ port: PORT, data: path.join(w.folder, 'object'), outside: w.outside, bindings: text, built: { compatible: s.metadata.compatibility_date, flags: s.metadata.compatibility_flags, modules: [...s.modules].map(([name, code]) => ({ name, code })) } })
    }
    useFakeCloudflare(fake.url)
    where.site = () => `http://127.0.0.1:${PORT}`
    setSecret('cloud', { token: fake.token, accountId: fake.account.id, accountName: fake.account.name, workerId: 'w', workerName: 'go', databaseId: 'd', url: 'https://go.robin.workers.dev', signKey: 's', syncKey: 's' })
    move.pace.first = 100
    fs.writeFileSync(path.join(FILES_DIR, 'pic'), Buffer.from(Array.from({ length: 3_300_000 }, (_, i) => (i * 7) % 253)))
    w.sqlite.prepare("insert into files (id, name, mime, size, path, created_at) values ('pic', 'pic.png', 'image/png', 3300000, 'pic', 1)").run()
    await w.call('POST', '/me/password', { password: PASSWORD })
    const { secret } = await w.call('POST', '/me/code', {})
    // Each code works once, so every sign-in takes the next one.
    let step = Math.floor(Date.now() / 30_000) - 1
    code = () => codeOf(secret, step++)
    await w.call('POST', '/me/code', { code: code() })
  }, 120_000)
  afterAll(async () => { await crm?.stop(); fake?.stop(); await w?.stop() })
  const tables = (db: Database.Database) => Object.fromEntries(['contacts', 'messages', 'activities', 'tasks', 'files', 'notes'].map(t => [t, db.prepare(`select count(*) from ${t}`).pluck().get()]))
  const signIn = async () => {
    jar.clear()
    expect((await online('GET', '/contacts')).status).toBe(401)
    expect((await online('POST', '/in/password', { email: 'robin@example.com', password: PASSWORD })).status).toBe(200)
    expect((await online('POST', '/in/code', { code: code() })).status).toBe(200)
  }

  it('goes there with one click, and this computer does nothing by itself any more', async () => {
    await w.call('POST', '/host/begin', { host: 'cloudflare' })
    await until('away', 120_000)
    const { duty } = await import('../server/lib/duty.ts')
    expect([duty.mine(), duty.asleep()]).toEqual([false, true])
    // The page itself comes along, locked until somebody signs in.
    expect((await crm!.call('GET', '/')).text).toContain('data-door="team"')
    await signIn()
    expect((await online('GET', '/contacts?limit=1')).json.total).toBe(300)
    const file = await fetch(`${crm!.base}/api/files/pic/content`, { headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
    expect(Buffer.from(await file.arrayBuffer()).equals(fs.readFileSync(path.join(FILES_DIR, 'pic')))).toBe(true)
    const part = await fetch(`${crm!.base}/api/files/pic/content`, { headers: { range: 'bytes=1048570-1048585', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } })
    expect([part.status, Buffer.from(await part.arrayBuffer()).equals(fs.readFileSync(path.join(FILES_DIR, 'pic')).subarray(1_048_570, 1_048_586))]).toEqual([206, true])
  }, 180_000)

  it('works there: sends, and gives a whole copy to download', async () => {
    const sent = await online('POST', '/messages', { contactId: w.who[0].id, channel: 'sms', body: 'From the new home' })
    expect(sent.json.status).toMatch(/sent|sending|delivered/)
    expect(w.twilio.messages.filter(m => m.body === 'From the new home')).toHaveLength(1)
    expect((await online('GET', '/host')).json).toMatchObject({ online: true, host: { key: 'cloudflare' }, stored: { bytes: expect.any(Number) } })
    const copy = await fetch(`${crm!.base}/api/host/copy`, { headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } }), body = Buffer.from(await copy.arrayBuffer())
    expect(body.subarray(0, 13).toString()).toBe('Homou copy 1\n')
    expect(JSON.parse(body.subarray(body.lastIndexOf('{')).toString())).toEqual({ files: 1, bytes: 3_300_000 })
  }, 60_000)

  it('gets a new version in the same place, with everything in it', async () => {
    const before = (await online('GET', '/contacts?limit=1')).json.total
    const { cloudflare } = await import('../server/host/cloudflare.ts')
    await cloudflare.put({ token: fake.token, account: fake.account.id, name: 'robin-studio-crm', hostKey: text('CRM_HOST_KEY'), masterKey: text('CRM_MASTER_KEY'), version: '9.9.9', more: {}, parts: { worker: 'robin-studio-crm' } }, () => {}, () => {})
    expect([fake.scripts.size, fake.scripts.get('robin-studio-crm')!.uploads]).toEqual([1, 2])
    // Still signed in, still there.
    await expect.poll(async () => (await online('GET', '/contacts?limit=1')).json?.total, { timeout: 20_000 }).toBe(before)
  }, 120_000)
  const text = (name: string) => fake.scripts.get('robin-studio-crm')!.metadata.bindings.find((b: { name: string }) => b.name === name).text as string

  it('comes back whole, and the online copy never starts by itself again', async () => {
    const { NEXT_DB, NEXT_FILES } = await import('../server/host/work.ts')
    await online('POST', '/contacts', { firstName: 'Made', lastName: 'Online', email: 'online@client.test' })
    await w.call('POST', '/host/back')
    await until('landing', 120_000)
    const back = new Database(NEXT_DB, { readonly: true }), old = new Database(DB_FILE, { readonly: true })
    const [now, was] = [tables(back), tables(old)] as Record<string, number>[]
    expect(now.contacts).toBe(was.contacts + 1)
    expect(now.messages).toBe(was.messages + 1)
    expect([now.tasks, now.notes, now.files]).toEqual([was.tasks, was.notes, was.files])
    expect(back.pragma('foreign_key_check')).toEqual([])
    expect(back.pragma('integrity_check', { simple: true })).toBe('ok')
    expect(fs.readFileSync(path.join(NEXT_FILES, 'pic')).equals(fs.readFileSync(path.join(FILES_DIR, 'pic')))).toBe(true)
    back.close(); old.close()
    expect((await crm!.call('GET', '/')).text).toMatch(/not here any more/)
  }, 180_000)
})
