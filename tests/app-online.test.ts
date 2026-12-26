import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// The app whose CRM was put online: its window shows the online address, and the server on this computer has stopped. Without Electron itself.
const ONLINE = 'https://studio-crm.example.com', place = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-app-online-'))
const hoisted = vi.hoisted(() => ({ url: '', loaded: [] as string[], told: [] as { on: string }[], sent: [] as { url: string; method?: string; body: string; credentials?: string }[], handlers: new Map<string, (event: unknown, command: unknown) => unknown>(), downloads: [] as ((event: unknown, item: unknown, contents: unknown) => void)[], status: 200 }))
vi.mock('electron', () => {
  const nothing = new Proxy(function () {} as object, { get: (_t, key) => (key === 'then' || key === Symbol.toPrimitive ? undefined : nothing), apply: () => nothing, construct: () => nothing }) as any
  const contents = (own: object) => new Proxy({ isDestroyed: () => false, getZoomFactor: () => 1, getTitle: () => '', navigationHistory: { canGoBack: () => false, canGoForward: () => false }, ...own } as Record<string, unknown>, { get: (t, key) => t[key as string] ?? nothing })
  const frame = { get url() { return hoisted.url } }, page = contents({ mainFrame: frame, getURL: () => hoisted.url, send: (_channel: string, news: { on: string }) => { hoisted.told.push(news) } })
  const win = new Proxy({ webContents: page, loadURL: async (url: string) => { hoisted.url = url }, contentView: { addChildView() {} } } as Record<string, unknown>, { get: (t, key) => t[key as string] ?? nothing })
  return {
    app: new Proxy({ isPackaged: false, getVersion: () => '1.0.0', getPath: () => process.env.CRM_DATA_DIR, requestSingleInstanceLock: () => true, whenReady: async () => {} } as Record<string, unknown>, { get: (t, key) => t[key as string] ?? nothing }),
    BrowserWindow: Object.assign(function () { return win }, { fromWebContents: () => win }),
    WebContentsView: function () { let at = ''; return { webContents: contents({ getURL: () => at, loadURL: async (url: string) => { at = url; hoisted.loaded.push(url) } }), setVisible() {}, setBackgroundColor() {}, getVisible: () => true, setBounds() {} } },
    session: {
      defaultSession: new Proxy({ fetch: async (url: string, init: RequestInit = {}) => { hoisted.sent.push({ url, method: init.method, body: Buffer.from(init.body as Uint8Array).toString(), credentials: init.credentials }); return Response.json({ id: 'file-1' }, { status: hoisted.status }) } } as Record<string, unknown>, { get: (t, key) => t[key as string] ?? nothing }),
      fromPartition: () => new Proxy({ on: (what: string, fn: never) => { if (what === 'will-download') hoisted.downloads.push(fn) } } as Record<string, unknown>, { get: (t, key) => t[key as string] ?? nothing }),
    },
    ipcMain: { handle: (channel: string, fn: never) => { hoisted.handlers.set(channel, fn) } }, nativeTheme: { shouldUseDarkColors: false }, screen: nothing, Menu: nothing, clipboard: nothing, dialog: nothing, powerMonitor: nothing, powerSaveBlocker: nothing, shell: nothing, systemPreferences: nothing, Tray: nothing, nativeImage: nothing,
  }
})
/** What the CRM on this computer still answers while it is away. */
const home = http.createServer((q, r) => { const said = q.url === '/api/health' ? { ok: true, app: 'homou-crm', pid: 1 } : q.url === '/api/host' ? { phase: 'away', address: ONLINE } : null; r.writeHead(said ? 200 : 503, { 'content-type': 'application/json' }); r.end(JSON.stringify(said ?? { code: 'away' })) })
let page: { mainFrame: object }
const asks = (command: object, url = `${ONLINE}/leads`) => { hoisted.url = url; return hoisted.handlers.get('crm')!({ sender: page, senderFrame: page.mainFrame }, command) }
beforeAll(async () => {
  await new Promise<void>(done => home.listen(0, '127.0.0.1', done))
  Object.assign(process.env, { CRM_PORT: String((home.address() as AddressInfo).port), CRM_DATA_DIR: place })
  vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0 as never)
  await import('../desktop/main.ts')
  const { BrowserWindow } = await import('electron')
  page = new BrowserWindow().webContents
  // It has looked where the CRM is, and opened its window.
  await vi.waitFor(() => expect(hoisted.url).toContain('http://localhost:'), { timeout: 10_000 })
})
afterAll(() => { home.close(); home.closeAllConnections(); vi.restoreAllMocks(); fs.rmSync(place, { recursive: true, force: true }) })

it('opens a lead platform inside the window also while the window shows the CRM online', () => {
  expect(asks({ do: 'open', id: 'apollo', url: 'https://platform.example.com/' })).toMatchObject({ id: 'apollo', loading: true })
  expect(hoisted.loaded).toEqual(['https://platform.example.com/'])
  for (const command of [{ do: 'place', rect: { x: 0, y: 80, width: 900, height: 600 } }, { do: 'reload', id: 'apollo' }, { do: 'zoom', id: 'apollo', by: 1 }, { do: 'keep', ids: ['apollo'] }]) expect(() => asks(command), command.do).not.toThrow()
})
it('still lets nobody else ask, and keeps what is about the data here for the CRM here', () => {
  expect(() => asks({ do: 'open', id: 'apollo', url: 'https://platform.example.com/' }, 'https://somebody.example.org/')).toThrow('Only the CRM can ask that')
  expect(() => asks({ do: 'open', id: 'apollo', url: `${ONLINE}/settings` })).toThrow('not a web address')
  expect(() => asks({ do: 'bring' })).toThrow('only works while the CRM runs on this computer')
})
it('brings an export into the CRM online, as whoever is signed in there', async () => {
  const done: ((event: unknown, state: string) => void)[] = [], item = { getFilename: () => 'people.csv', getMimeType: () => 'text/csv', setSavePath: (to: string) => { fs.writeFileSync(to, 'Name,Email\nAna,ana@example.com') }, on() {}, once: (_what: string, fn: never) => { done.push(fn) } }
  hoisted.url = `${ONLINE}/leads`
  hoisted.downloads[0](null, item, null)
  done[0](null, 'completed')
  await vi.waitFor(() => expect(hoisted.told.at(-1)).toEqual({ on: 'export', fileId: 'file-1', name: 'people.csv' }))
  expect(hoisted.sent).toEqual([{ url: `${ONLINE}/api/leads/files?name=people.csv&site=apollo`, method: 'POST', body: 'Name,Email\nAna,ana@example.com', credentials: 'include' }])
})
