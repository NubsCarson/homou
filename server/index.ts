import { serve } from '@hono/node-server'
import { startAi } from './ai/index.ts'
import { app } from './app.ts'
import { sqlite } from './db/index.ts'
import { seed } from './db/seed.ts'
import { backupIfDue, finishPutBack } from './lib/backup.ts'
import { eventsSettled } from './lib/bus.ts'
import { onDuty } from './lib/duty.ts'
import { PORT } from './lib/paths.ts'
import { forgetLostSecrets } from './lib/settings.ts'
import { every, stopAll } from './lib/ticker.ts'
import { startProviders } from './providers/start.ts'
import { releaseAppointments } from './services/calendars.ts'
import { startSender } from './workflows/sender.ts'
import { sweepFiles } from './services/files.ts'
import { lookInDownloads } from './services/leads.ts'
import { releaseResults, tellResults } from './services/call-results.ts'
import { startMany } from './services/many.ts'
import { deliverDue, recoverStuck } from './services/messages.ts'
import { releaseMoves } from './services/opportunities.ts'
import { remind } from './services/reminders.ts'
import { lastSync, startSync } from './services/sync.ts'
import { startWorkflows } from './workflows/index.ts'

seed()
// Only once the port is ours. Started a second time by mistake, it would take whatever the first one is sending right now for left over from a crash.
const server = serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => {
  forgetLostSecrets()
  // First, because it knows whether this computer does the work or another one.
  startSync()
  onDuty(recoverStuck)
  startWorkflows()
  startAi()
  startProviders()
  startSender()
  every(5_000, 'scheduled messages', deliverDue, { quiet: true })
  startMany()
  onDuty(tellResults)
  every(15_000, 'reminders', () => remind(), { quiet: true })
  every(3_000, 'downloads folder', lookInDownloads, { everywhere: true })
  void every(3_600_000, 'backup', backupIfDue, { everywhere: true })()
  void every(6 * 3_600_000, 'file cleanup', sweepFiles, { everywhere: true })()
  console.log(`Homou is running at http://localhost:${PORT}`)
})
server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. The CRM may already be running: http://localhost:${PORT}` : err)
  process.exit(1)
})
process.on('unhandledRejection', err => console.error('[unhandled]', err))
// Closing the Terminal window it runs in hangs up.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, async () => {
  stopAll()
  server.close()
  releaseMoves()
  releaseAppointments()
  releaseResults()
  await Promise.race([eventsSettled().then(lastSync), new Promise(resolve => setTimeout(resolve, 2_000))])
  sqlite.close()
  finishPutBack()
  process.exit(0)
})
