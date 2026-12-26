import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it, vi } from 'vitest'

// The app people download. What can be checked without building it: what goes in, and moving somebody's data into it.
vi.mock('electron', () => ({ app: {}, autoUpdater: {}, dialog: {}, Menu: {}, nativeImage: {}, Tray: class {} }))
vi.mock('electron-updater', () => ({ default: { autoUpdater: {} } }))
Object.assign(process, { resourcesPath: os.tmpdir() })
const { autostartFile, dataIn, isTooNew, takeAlong } = await import('../desktop/inside.ts')
const { addressOf, cannotWrite, isUp, keep, startServer } = await import('../desktop/server.ts')
const root = path.resolve(import.meta.dirname, '..'), DOWNLOAD: string = path.join(root, 'desktop/download.mjs'), place = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-download-'))
afterAll(() => fs.rmSync(place, { recursive: true, force: true }))

describe('what goes into the download', () => {
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
  it('has every package the server uses', () => {
    const missing = new Set<string>()
    for (const dir of ['server', 'shared', 'cloud', 'desktop']) for (const file of fs.readdirSync(path.join(root, dir), { recursive: true }).map(String)) {
      if (!file.endsWith('.ts') || `${dir}/${file}` === 'desktop/build.ts') continue
      for (const [, one, two] of fs.readFileSync(path.join(root, dir, file), 'utf8').matchAll(/^\s*(?:import|export)\s(?!type\b)[^'"`;]*?from\s+'([^'.][^']*)'|\bimport\('([^'.][^']*)'\)/gm)) {
        const from = one ?? two, name = from.split('/').slice(0, from.startsWith('@') ? 2 : 1).join('/')
        // Electron is the app itself.
        if (!from.startsWith('node:') && name !== 'electron' && !dependencies[name]) missing.add(`${name} in ${dir}/${file}`)
      }
    }
    expect([...missing]).toEqual([])
  })
  const config = async (env: Record<string, string>) => { vi.resetModules(); vi.unstubAllEnvs(); for (const name of ['CSC_LINK', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID', 'APPLE_KEYCHAIN_PROFILE', 'GITHUB_REPOSITORY']) vi.stubEnv(name, env[name]); return ((await import(DOWNLOAD)) as { default: unknown }).default }
  it('leaves out everybody\'s data and Claude Code, and nothing from this folder slips in', async () => {
    const { files } = await config({}) as { files: string[] }
    expect(files.filter(f => !f.startsWith('!') && !f.includes('node_modules')).sort()).toEqual(['cloud/**', 'desktop/**', 'dist/**', 'host/cloudflare/out/**', 'host/vercel/**', 'package.json', 'server/**', 'shared/**'])
    // The CRM that goes online at Vercel is this same program, on Linux.
    expect(files).toContain('node_modules/better-sqlite3/prebuilds/linux-x64.node')
    expect(files).toContain('!node_modules/@anthropic-ai/claude-agent-sdk-*/**')
  })
  it('has the database of the system it is for, wherever it is built', async () => {
    const { files, beforePack, mac, win, linux } = await config({}) as { files: string[]; beforePack: (of: { electronPlatformName: string }) => void; mac: object; win: object; linux: object }
    beforePack({ electronPlatformName: 'win32' })
    expect(process.env.CRM_SYSTEM).toBe('win32')
    expect(files.indexOf('node_modules/better-sqlite3/prebuilds/${env.CRM_SYSTEM}-${arch}.node')).toBeGreaterThan(files.indexOf('!node_modules/better-sqlite3/prebuilds/*'))
    // A list of its own for one system would push the one above aside, and this whole folder would go in.
    for (const system of [mac, win, linux]) expect(system).not.toHaveProperty('files')
    for (const name of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64']) expect(fs.existsSync(path.join(root, `node_modules/better-sqlite3/prebuilds/${name}.node`))).toBe(true)
  })
  it('is signed with everything or not at all', async () => {
    expect(await config({ CSC_LINK: '', GITHUB_REPOSITORY: 'someone/homou' })).toMatchObject({ mac: { identity: '-', hardenedRuntime: false }, extraMetadata: { signed: false }, publish: { provider: 'github', owner: 'someone', repo: 'homou' } })
    // Left in place it would be taken for the name of a file.
    expect(process.env.CSC_LINK).toBeUndefined()
    await expect(config({ CSC_LINK: 'made-up' })).rejects.toThrow(/APPLE_ID/)
    expect(await config({ CSC_LINK: 'made-up', APPLE_ID: 'name@example.com', APPLE_APP_SPECIFIC_PASSWORD: 'made-up', APPLE_TEAM_ID: 'EXAMPLE123' })).toMatchObject({ forceCodeSigning: true, mac: { identity: undefined, hardenedRuntime: true }, extraMetadata: { signed: true }, publish: null })
    // On your own Mac the keychain has all of it.
    expect(await config({ APPLE_KEYCHAIN_PROFILE: 'made-up' })).toMatchObject({ forceCodeSigning: true, mac: { identity: undefined, hardenedRuntime: true }, extraMetadata: { signed: true }, dmg: { sign: true } })
  })
})

describe('taking the data of a CRM in a folder along', () => {
  const old = path.join(place, 'crm'), to = path.join(place, 'app/data')
  fs.mkdirSync(path.join(old, 'data/files'), { recursive: true })
  for (const [file, text] of [['crm.db', 'people'], ['crm.db-wal', 'and more'], ['.key', 'made-up'], ['files/a.txt', 'a']]) fs.writeFileSync(path.join(old, 'data', file), text)
  it('finds it in the folder of the CRM and in the data folder itself', () => {
    expect(dataIn(old)).toBe(path.join(old, 'data'))
    expect(dataIn(path.join(old, 'data'))).toBe(path.join(old, 'data'))
    expect(dataIn(place)).toBeNull()
  })
  it('copies all of it, leaves the old one alone and puts aside what was here', async () => {
    fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'crm.db'), 'new and empty')
    await takeAlong(path.join(old, 'data'), to)
    await takeAlong(path.join(old, 'data'), to)
    for (const dir of [to, path.join(old, 'data')]) expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(['.key', 'crm.db', 'crm.db-wal', 'files', path.join('files', 'a.txt')])
    expect(fs.readFileSync(`${to}-before/crm.db`, 'utf8')).toBe('new and empty')
    expect(fs.readdirSync(path.dirname(to)).sort()).toEqual(['data', 'data-before', 'data-before-2'])
  })
  it('changes nothing when it cannot be copied', async () => {
    await expect(takeAlong(path.join(place, 'nowhere'), to)).rejects.toThrow()
    expect(fs.readFileSync(path.join(to, 'crm.db'), 'utf8')).toBe('people')
    expect(fs.existsSync(`${to}.part`)).toBe(false)
  })
})

describe('data from a newer CRM than the app', () => {
  const at = (name: string, when: number) => {
    const dir = path.join(place, name); fs.mkdirSync(dir)
    const db = new Database(path.join(dir, 'crm.db')); db.exec('create table __drizzle_migrations (hash text, created_at numeric)'); db.prepare('insert into __drizzle_migrations values (?, ?)').run('x', when); db.close()
    return dir
  }
  it('is noticed before it is copied, and what the app knows itself is not', async () => {
    const { entries } = JSON.parse(fs.readFileSync(path.join(root, 'server/db/migrations/meta/_journal.json'), 'utf8')) as { entries: { when: number }[] }, now = entries.at(-1)!.when
    expect([await isTooNew(at('newer', now + 1)), await isTooNew(at('same', now)), await isTooNew(at('older', now - 1))]).toEqual([true, false, false])
  })
})

describe('the CRM on this computer', () => {
  const listen = (answer: object, host: string, port = 0) => new Promise<{ port: number; stop: () => Promise<unknown> }>(done => {
    const s = http.createServer((_q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(answer)) }).listen(port, host, () => done({ port: (s.address() as { port: number }).port, stop: () => new Promise(ended => { s.closeAllConnections(); s.close(ended) }) }))
  })
  it('is found although another program has the same port under the name localhost', async () => {
    const crm = await listen({ ok: true, app: 'homou-crm', pid: 5 }, '127.0.0.1'), stranger = await listen({ hello: true }, '::1', crm.port).catch(() => null)
    expect(addressOf(crm.port)).toBe(`http://127.0.0.1:${crm.port}`)
    expect(await isUp(crm.port)).toMatchObject({ pid: 5 })
    await crm.stop(); await stranger?.stop()
    expect(await isUp(crm.port)).toBeNull()
  })
  it('is not taken for the one in this folder when it belongs to the downloaded app', async () => {
    const notes = path.join(place, 'window'), of = (port: number) => startServer({ root, port, node: null, dev: false, notes }, () => {})
    fs.mkdirSync(notes)
    const app = await listen({ ok: true, app: 'homou-crm', inApp: true }, '127.0.0.1'), folder = await listen({ ok: true, app: 'homou-crm', inApp: false }, '127.0.0.1')
    expect(await of(app.port)).toMatchObject({ title: 'The CRM is already running', other: true })
    expect(await of(folder.port)).toBeNull()
    await app.stop(); await folder.stop()
  })
  it('says when it may not write, and forgets a note instead of falling over', () => {
    const dir = path.join(place, 'notes')
    expect(cannotWrite(dir)).toBeNull()
    expect(fs.readdirSync(dir)).toEqual([])
    // A file where the folder should be cannot be written into by anybody, on any system.
    fs.writeFileSync(path.join(place, 'file'), '')
    expect(cannotWrite(path.join(place, 'file'))).toMatch(/may not write/)
    expect(() => keep(path.join(place, 'file/look.json'), '{}')).not.toThrow()
  })
})

it('opens with a Linux computer from any folder', () => {
  expect(autostartFile('/home/you/My apps/Homou.AppImage')).toContain('Exec="/home/you/My apps/Homou.AppImage" --quiet\n')
  expect(autostartFile('/a/50% "$x"/`y`/z\\.AppImage')).toContain(String.raw`Exec="/a/50%% \\"\\$x\\"/\\`+'`y'+String.raw`\\`+'`/z'+String.raw`\\\\.AppImage" --quiet`)
})
