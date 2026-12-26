// Ends the CRM again and again while it sends, half the time the whole process with SIGKILL and half the time only the object, and counts what arrived: CRM_MINIFLARE=... node host/cloudflare/tests/kill.mjs [how often]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { moveIn } from './move-in.ts'
import { start } from './start.ts'
import { world } from './world.ts'

const often = Number(process.argv[2] ?? 50), port = 5122, w = await world({ people: 120 }), data = path.join(w.folder, 'object'), sleep = ms => new Promise(r => setTimeout(r, ms))
let crm = await start({ port, data, outside: w.outside })
const file = new Database(path.join(w.folder, 'crm.db'))
await moveIn(crm, file, path.join(w.folder, 'files'))
const child = () => Number(execFileSync('pgrep', ['-P', String(process.pid), 'workerd']).toString().trim().split('\n')[0])
const ask = await w.signIn(crm), planned = 80, at = Date.now() + 6_000, words = m => `Message ${m}.`
for (let i = 0; i < planned; i++) { const r = await ask('POST', '/messages', { contactId: w.who[i].id, channel: i % 2 ? 'sms' : 'email', subject: `S${i}.`, body: words(i), scheduledAt: at }); if (r.json?.status !== 'scheduled') throw new Error(r.text) }
w.slow = 60
await sleep(Math.max(0, at - Date.now()))
let ends = 0, kills = 0, hand = 10_000, asked = 0
const boots = []
while (ends < often) {
  // Some people press send right now, others are on the list. After an end the browser asks again with the same id.
  const mine = Array.from({ length: 6 }, () => ({ n: hand++, id: crypto.randomUUID() })), send = m => { asked++; return ask('POST', '/messages', { id: m.id, contactId: w.who[m.n % w.who.length].id, channel: m.n % 2 ? 'sms' : 'email', subject: `S${m.n}.`, body: words(m.n) }).catch(() => null) }, going = mine.map(send)
  // Every third time long enough for the list to be on its way as well: that job begins 5 seconds after a start.
  await sleep(ends % 3 === 2 ? 5_050 + Math.random() * 900 : Math.random() * 150)
  const t = Date.now()
  if (ends % 2) { process.kill(child(), 'SIGKILL'); kills++; await Promise.all(going); await crm.stop().catch(() => {}); crm = await start({ port, data, outside: w.outside }) } else { await crm.call('POST', '/__end').catch(() => {}); await Promise.all(going) }
  for (;;) { const r = await ask('GET', '/health').catch(() => null); if (r?.status === 200) break; await sleep(30) }
  boots.push(Date.now() - t)
  await Promise.all(mine.map(send))
  ends++
}
w.slow = 0
const left = async () => (await crm.sql("select count(*) n from messages where status in ('scheduled', 'queued', 'sending') and provider_id is null and direction = 'out'"))[0].n
for (let i = 0; i < 80 && await left(); i++) await sleep(500)
await sleep(2_000)
const rows = await crm.sql("select body, channel, status, error from messages where direction = 'out' and body like '%Message %.%'"), seen = new Map(), add = text => { const n = /(?:Message |^S)(\d+)\./.exec(text)?.[1]; if (n) seen.set(n, (seen.get(n) ?? 0) + 1) }
for (const box of w.boxes) for (const m of box.sent()) add(box.header(m.id, 'Subject') ?? '')
for (const m of w.twilio.messages) add(m.body)
const got = r => seen.get(/Message (\d+)\./.exec(r.body)[1]) ?? 0, tally = {}
for (const r of rows) { const k = `${r.channel} ${r.status}${r.error ? ` (${r.error.slice(0, 70)})` : ''}, arrived ${got(r)} times`; tally[k] = (tally[k] ?? 0) + 1 }
console.log(`${ends} ends, ${kills} of them the whole process. ${planned} planned and ${hand - 10_000} by hand (asked ${asked} times). Back after ${Math.min(...boots)} to ${Math.max(...boots)} ms`)
console.log(tally)
const result = { twice: [...seen.values()].filter(n => n > 1).length, lostSilently: rows.filter(r => ['sent', 'delivered'].includes(r.status) && !got(r)).length, notWrittenDown: planned + hand - 10_000 - rows.length, stillOpen: await left(), health: (await crm.sql('pragma quick_check'))[0], dangling: (await crm.sql('pragma foreign_key_check')).length }
console.log(result)
await crm.stop(); await w.stop()
process.exit(result.twice || result.lostSilently || result.stillOpen ? 1 : 0)
