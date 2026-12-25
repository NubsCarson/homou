import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, expect, it } from 'vitest'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-twice-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const holdPort = (port = 0) => new Promise<{ port: number; free: () => Promise<unknown> }>(done => { const s = net.createServer(); s.listen(port, '127.0.0.1', () => done({ port: (s.address() as net.AddressInfo).port, free: () => new Promise(r => s.close(r)) })) })

it('leaves everything alone when the CRM is already running and is started a second time', async () => {
  const first = await holdPort(), { port } = first
  await first.free()
  const start = () => spawn(process.execPath, ['server/index.ts'], { cwd: path.resolve(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CRM_DB_MEMORY: '', CRM_DATA_DIR: dir, CRM_PORT: String(port) } })
  const one = start(); await new Promise<void>(r => one.stdout.on('data', d => { if (/is running/.test(String(d))) r() }))
  // An email of an automation is on its way.
  const file = new Database(path.join(dir, 'crm.db')), now = Date.now()
  file.exec(`insert into contacts (id, first_name, last_name, email, created_at, updated_at) values ('c', 'Ava', '', 'ava@example.com', ${now}, ${now});
    insert into conversations (id, contact_id, created_at) values ('v', 'c', ${now});
    insert into messages (id, conversation_id, contact_id, channel, direction, status, body, source, created_at) values ('m', 'v', 'c', 'email', 'out', 'sending', 'Hello', 'workflow', ${now})`)
  const two = start(), said: string[] = []; two.stderr.on('data', d => said.push(String(d)))
  expect(await new Promise(r => two.once('exit', r))).toBe(1)
  expect(said.join('')).toContain('already in use')
  expect(file.prepare('select status, error from messages').all()).toEqual([{ status: 'sending', error: null }])
  one.kill('SIGKILL'); await new Promise(r => one.once('exit', r))
  // After a real crash it does look after it.
  const three = start(); await new Promise<void>(r => three.stdout.on('data', d => { if (/is running/.test(String(d))) r() }))
  expect(file.prepare('select status from messages').get()).toEqual({ status: 'failed' })
  file.close(); three.kill('SIGTERM'); await new Promise(r => three.once('exit', r))
})
