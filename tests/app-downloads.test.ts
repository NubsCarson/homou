import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DownloadItem } from 'electron'
import { afterAll, expect, it, vi } from 'vitest'
import type { AppNews } from '../shared/leads.ts'

// What the window of the app does with a download, without a window.
const place = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-app-downloads-'))
vi.mock('electron', () => ({ app: { getPath: () => place }, BrowserWindow: class {}, dialog: {}, session: {}, WebContentsView: class {} }))
const { catchDownload, startSites } = await import('../desktop/sites.ts')
afterAll(() => fs.rmSync(place, { recursive: true, force: true }))

const heard: AppNews[] = []
startSites({ window: () => null, ask: fetch, isCrm: () => false, tell: news => { heard.push(news) }, outside: () => {}, menu: () => {} })
function download(name: string) {
  const item = Object.assign(new EventEmitter(), { getFilename: () => name, getMimeType: () => 'application/pdf', setSavePath: () => {}, cancel: vi.fn(() => { item.emit('done', {}, 'cancelled') }) })
  catchDownload(item as unknown as DownloadItem, 'a')
  return item
}

it('says when a download broke off, and nothing when somebody stopped it', async () => {
  const broken = download('report.pdf')
  broken.emit('updated', {}, 'progressing')
  expect(broken.cancel).not.toHaveBeenCalled()
  // The system leaves it like this for good. "done" only comes when it is given up.
  broken.emit('updated', {}, 'interrupted')
  await vi.waitFor(() => expect(heard).toEqual([{ on: 'failed', text: 'report.pdf did not finish downloading. Try the export again.' }]))
  download('other.pdf').emit('done', {}, 'cancelled')
  await new Promise(done => setTimeout(done, 20))
  expect(heard).toHaveLength(1)
})
