import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../server/app.ts'
import { homeOf } from '../desktop/home.ts'
import { isUp } from '../desktop/server.ts'

// The program is called Homou. What was made when it still had another name has to go on by itself.
const root = path.resolve(import.meta.dirname, '..'), place = fs.mkdtempSync(path.join(os.tmpdir(), 'homou-name-'))
afterAll(() => fs.rmSync(place, { recursive: true, force: true }))

describe('the folder of the app from before it was called Homou', () => {
  let support = '', n = 0
  const at = (...parts: string[]) => path.join(support, ...parts), home = () => homeOf(support, 'Homou', 'Open CRM')
  const write = (file: string, text = '{}') => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text) }
  const all = (dir: string) => fs.readdirSync(at(dir), { recursive: true }).map(String).sort()
  /** Somebody's data under the old name, with one person in it that is only in the file next to the database so far. */
  function filled(dir = 'Open CRM') {
    write(`${dir}/data/.key`, 'made-up'); write(`${dir}/data/files/a.txt`, 'a'); write(`${dir}/look.json`); write(`${dir}/Partitions/one/Cookies`, 'signed in')
    const file = at(dir, 'data/crm.db')
    // As it lies there after the computer went off in the middle.
    execFileSync(process.execPath, ['-e', `const db = new (require('better-sqlite3'))(${JSON.stringify(file)}); db.pragma('journal_mode = wal'); db.exec("create table people (name text); insert into people values ('Ada Example')"); process.kill(process.pid, 'SIGKILL')`], { cwd: root, stdio: 'ignore' })
  }
  const people = (dir: string) => { const db = new Database(at(dir, 'data/crm.db'), { readonly: true }); try { return db.prepare('select name from people').pluck().all() } finally { db.close() } }
  beforeEach(() => { support = path.join(place, String(++n)); fs.mkdirSync(support) })

  it('comes along with everything in it, once', () => {
    try { filled() } catch { /* It stopped itself. */ }
    const before = all('Open CRM')
    expect(before).toContain(path.join('data', 'crm.db-wal'))
    expect(home()).toBe(at('Homou'))
    expect(all('Homou')).toEqual(before)
    expect(people('Homou')).toEqual(['Ada Example'])
    expect(fs.readdirSync(support)).toEqual(['Homou'])
    expect(home()).toBe(at('Homou'))
    expect(fs.readdirSync(support)).toEqual(['Homou'])
  })
  it('is left alone when there is nothing in it, or nothing of ours', () => {
    expect(home()).toBe(at('Homou'))
    expect(fs.readdirSync(support)).toEqual([])
    write('Open CRM/Preferences')
    expect(home()).toBe(at('Homou'))
    expect(fs.readdirSync(support)).toEqual(['Open CRM'])
  })
  it('never takes the place of data that is here already', () => {
    write('Open CRM/data/crm.db', 'old'); write('Homou/data/crm.db', 'new')
    expect(home()).toBe(at('Homou'))
    expect([fs.readFileSync(at('Homou/data/crm.db'), 'utf8'), fs.readFileSync(at('Open CRM/data/crm.db'), 'utf8')]).toEqual(['new', 'old'])
  })
  it('takes the place of a new one that has no data yet, and throws nothing away', () => {
    write('Open CRM/data/crm.db', 'old'); fs.mkdirSync(at('Homou'))
    expect(home()).toBe(at('Homou'))
    expect(fs.readdirSync(support)).toEqual(['Homou'])
    fs.renameSync(at('Homou'), at('Open CRM')); write('Homou/look.json', 'mine')
    expect(home()).toBe(at('Homou'))
    expect(fs.readFileSync(at('Homou/data/crm.db'), 'utf8')).toBe('old')
    const [aside] = fs.readdirSync(support).filter(d => d !== 'Homou')
    expect(fs.readFileSync(at(aside, 'look.json'), 'utf8')).toBe('mine')
  })
  it.skipIf(process.platform === 'win32')('stays where it is while the old app runs, and comes along after that', async () => {
    write('Open CRM/data/crm.db', 'old')
    const old = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    try {
      fs.symlinkSync(`my-computer.local-${old.pid}`, at('Open CRM/SingletonLock'))
      expect(home()).toBe(at('Open CRM'))
      expect(fs.readdirSync(support)).toEqual(['Open CRM'])
    } finally { await new Promise(done => { old.once('exit', done); old.kill('SIGKILL') }) }
    // Its link is still there when it was forced to close.
    expect(home()).toBe(at('Homou'))
    expect(fs.readFileSync(at('Homou/data/crm.db'), 'utf8')).toBe('old')
  })
  it('is used where it is when the system does not let it be renamed', () => {
    write('Open CRM/data/crm.db', 'old')
    const no = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) })
    try { expect(home()).toBe(at('Open CRM')) } finally { no.mockRestore() }
    expect(all('Open CRM')).toEqual(['data', path.join('data', 'crm.db')])
  })
  it('of the app that is only a window comes along too, without data', () => {
    const window = () => homeOf(support, 'Homou window', 'CRM')
    write('CRM/Preferences')
    expect(window()).toBe(at('Homou window'))
    expect(fs.existsSync(at('CRM'))).toBe(true)
    write('CRM/window.json'); write('CRM/Partitions/one/Cookies', 'signed in')
    expect(window()).toBe(at('Homou window'))
    expect(fs.readFileSync(at('Homou window/Partitions/one/Cookies'), 'utf8')).toBe('signed in')
    // An older one that was opened again made itself a new one, and that is not taken.
    write('CRM/window.json', 'later')
    expect(window()).toBe(at('Homou window'))
    expect(fs.readFileSync(at('CRM/window.json'), 'utf8')).toBe('later')
  })
})

describe('what it answers when it is asked who it is', () => {
  const says = async () => await (await app.request('http://localhost:4747/api/health', { headers: { host: 'localhost:4747' } }, { door: 'home' })).json() as { app: string }
  const answering = async (answer: object, ask: (port: number) => Promise<unknown>) => {
    const s = http.createServer((_q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(answer)) })
    await new Promise<void>(done => s.listen(0, '127.0.0.1', done))
    try { return await ask((s.address() as AddressInfo).port) } finally { s.closeAllConnections(); s.close() }
  }
  it('is found by this app under its name of now and the one from before', async () => {
    const now = await says()
    expect(now).toMatchObject({ ok: true, app: 'homou-crm' })
    for (const answer of [now, { ok: true, app: 'open-crm' }]) expect(await answering(answer, isUp)).toMatchObject(answer)
    for (const answer of [{ ok: true, app: 'homou-website' }, { ok: true }, { ok: false, app: 'homou-crm' }]) expect(await answering(answer, isUp)).toBeNull()
  })
  it('is still found by an app and a start file from before', async () => {
    const text = JSON.stringify(await says())
    // Word for word what those have in them.
    expect(/crm/i.test((JSON.parse(text) as { app: string }).app)).toBe(true)
    const line = /'("app":[^']*)'/.exec(fs.readFileSync(path.join(root, 'Start Homou.command'), 'utf8'))![1]
    expect(line).toBe('"app":"[a-z-]*crm"')
    for (const said of [text, '{"ok":true,"app":"open-crm"}']) expect(said).toMatch(new RegExp(line))
  })
})

it('is called Homou wherever it says its name', () => {
  const files = [...['web', 'desktop', 'server', 'cloud', 'shared', 'scripts', '.github'].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true }).map(f => `${dir}/${String(f).replaceAll('\\', '/')}`)), 'package.json', 'README.md', 'docs/SETUP.md', 'docs/RELEASE.md', 'Start Homou.command'].filter(f => /\.(?:tsx?|m?js|cjs|html|json|md|yml|command)$/.test(f) && !f.includes('/migrations/'))
  expect(files.length).toBeGreaterThan(300)
  const old = files.flatMap(f => (fs.readFileSync(path.join(root, f), 'utf8').match(/["'`>]CRM["'`<]|\b(?:Open|Start|Quit|Move|open) CRM\b|\bCRM\.(?:app|exe|AppImage)|\bCRM-(?:mac|win|linux)|open-crm/g) ?? []).map(said => `${f}: ${said}`)).sort()
  // The places that know the name from before, because somebody may still have something under it, and what the program calls its own object at Cloudflare.
  expect(old).toEqual(['desktop/build.ts: CRM.app', 'desktop/inside.ts: Start CRM', "desktop/main.ts: 'CRM'", 'desktop/main.ts: Open CRM', 'desktop/server.ts: open-crm', "server/host/cloudflare.ts: 'CRM'", 'server/routes/leads.ts: CRM.app'])
  for (const [file, name] of [['web/index.html', '<title>Homou</title>'], ['desktop/start.html', '<title>Homou</title>'], ['package.json', '"name": "homou"'], ['package-lock.json', '"name": "homou"']]) expect(fs.readFileSync(path.join(root, file), 'utf8')).toContain(name)
})
