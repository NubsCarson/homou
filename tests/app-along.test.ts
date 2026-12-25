import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'

// The downloaded app next to a CRM that runs from a folder, without a window.
const place = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-app-along-')), asked: string[] = []
vi.mock('electron', () => ({
  app: { getPath: () => place, getLoginItemSettings: () => ({ openAtLogin: false }) }, autoUpdater: {}, Menu: { buildFromTemplate: () => ({}) }, nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
  Tray: class { setToolTip() {} setContextMenu() {} on() {} }, dialog: { showErrorBox: (title: string) => { asked.push(title) }, showMessageBox: async ({ message }: { message: string }) => { asked.push(message); return { response: 0 } } },
}))
vi.mock('electron-updater', () => ({ default: { autoUpdater: {} } }))
Object.assign(process, { resourcesPath: place })
const { offerBefore, remember, start } = await import('../desktop/inside.ts')
afterAll(() => fs.rmSync(place, { recursive: true, force: true }))

it('takes the data of the other CRM along only once that one is closed', async () => {
  const old = path.join(place, 'old/data'), data = path.join(place, 'data')
  fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'crm.db'), 'people')
  const other = http.createServer((_q, r) => { r.end(JSON.stringify({ ok: true, app: 'open-crm' })) })
  await new Promise<void>(done => other.listen(0, '127.0.0.1', done))
  const { port } = other.address() as AddressInfo
  await start({ data, notes: place, window: () => null, show: () => {}, news: () => {}, close: async () => {}, open: async () => {} })
  expect(remember(old)).toBe(true)
  await offerBefore(port)
  expect([asked, fs.existsSync(data)]).toEqual([[], false])
  await new Promise(done => { other.closeAllConnections(); other.close(done) })
  await offerBefore(port)
  expect([asked, fs.readFileSync(path.join(data, 'crm.db'), 'utf8')]).toEqual([['Take your data along?'], 'people'])
  await offerBefore(port)
  expect(asked).toHaveLength(1)
})
