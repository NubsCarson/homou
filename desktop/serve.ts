import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * The server inside the downloaded app: the same one as always, in a process of its own (server.ts starts it). An app has no Terminal, so what
 * it says goes into a file, and it stops when the app tells it to, because Windows has no signal for that.
 */
const log = fs.openSync(process.env.CRM_LOG!, 'a')
for (const out of [process.stdout, process.stderr]) out.write = (text: string | Uint8Array) => { try { fs.writeSync(log, text as string) } catch { /* A full disk is no reason to stop. */ } return true }
process.on('uncaughtExceptionMonitor', err => console.error(err))

try { await import('../server/index.ts') } catch (err) { console.error(err); process.exit(1) }
const { stopAll } = await import('../server/lib/ticker.ts'), { sqlite } = await import('../server/db/index.ts')
// Heard only now, so an update of the data gets done first.
process.parentPort.once('message', async () => {
  stopAll()
  // Nothing new starts, and what is on its way to somebody gets there first. Twilio has those with a number already.
  const sending = sqlite.prepare(`select 1 from all_messages where status = 'sending' and provider_id is null and created_at > ?`), since = Date.now() - 60_000
  for (let i = 0; i < 100 && sending.get(since); i++) await sleep(200)
  process.emit('SIGTERM')
})
