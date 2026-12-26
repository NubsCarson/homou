import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, expect, it } from 'vitest'
import { makeWorld, type World } from './host-world.ts'

/** Going back to a backup with the real program, because Windows holds a file that is still open somewhere. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-put-back-'))
let w: World
afterAll(async () => { await w?.end(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }) }, 60_000)

it('goes back to a backup on this computer, and starts again with it', async () => {
  w = await makeWorld(path.join(dir, 'home'), { people: 5, texts: 0 })
  await w.start()
  const later = async () => (await w.ask('GET', '/contacts?search=Later').catch(() => null))?.body?.rows?.length
  const made = await w.ask('POST', '/backups', {}), { name } = made.body
  expect(made, fs.readFileSync(w.log, 'utf8').slice(-3000)).toMatchObject({ status: 200 })
  // Two at the same moment are two.
  const both = await Promise.all([1, 2].map(async () => (await w.ask('POST', '/backups', {})).body.name as string))
  expect(new Set([name, ...both]).size).toBe(3)
  expect((await w.ask('GET', '/backups')).body.map((b: { name: string }) => b.name)).toEqual(expect.arrayContaining([name, ...both]))
  await w.ask('POST', '/contacts', { firstName: 'Later' })
  expect(await later()).toBe(1)
  const back = await w.ask('POST', `/backups/${name}/restore`, {})
  expect(back, JSON.stringify([name, back.body, (await w.ask('GET', '/backups')).body])).toMatchObject({ status: 200 })
  for (let i = 0; i < 200 && await later() !== 0; i++) await sleep(100)
  expect(await later(), fs.readFileSync(w.log, 'utf8').slice(-3000)).toBe(0)
}, 90_000)
