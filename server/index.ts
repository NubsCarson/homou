import { serve, type ServerType } from '@hono/node-server'
import { app } from './app.ts'
import { sqlite } from './db/index.ts'
import { seed } from './db/seed.ts'
import { goOn } from './host/move.ts'
import { whenAwake } from './host/work.ts'
import { finishPutBack } from './lib/backup.ts'
import { eventsSettled, onTopics } from './lib/bus.ts'
import type { Door } from './lib/door.ts'
import { DOORS, PORT, TEAM_PORT } from './lib/paths.ts'
import { forgetLostSecrets } from './lib/settings.ts'
import { every, stopAll } from './lib/ticker.ts'
import { isHere, team } from './services/members.ts'
import { lastSync } from './services/sync.ts'
import { teamDoor } from './services/team.ts'
import { release, startWork } from './start.ts'

seed()
/** Which door somebody came through is decided by the port and by nothing they send. */
const open = (door: Door, port: number, ready?: () => void) => serve({ fetch: (request, env) => app.fetch(request, { ...env, door }), port, hostname: '127.0.0.1' }, ready)
/** The team has a door of its own, and only while there is somebody besides the first person. */
let second: ServerType | null = null
function lookAfterTeamDoor() {
  const wanted = team().slice(1).some(isHere)
  if (!wanted) { second?.close(); second = teamDoor.problem = null }
  else if (!second) {
    const mine = second = open('team', TEAM_PORT, () => { teamDoor.problem = null })
    // The CRM goes on without it, and says so under Settings, Team.
    mine.on('error', (err: NodeJS.ErrnoException) => { teamDoor.problem = err.code === 'EADDRINUSE' ? `Something else on this computer uses port ${TEAM_PORT}, so teammates cannot sign in.` : err.message; if (second === mine) second = null })
  }
}
// Only once the port is ours. Started a second time by mistake, it would take whatever the first one is sending right now for left over from a crash.
const server = open(DOORS.includes('home') ? 'home' : 'team', PORT, () => {
  whenAwake(() => {
    forgetLostSecrets()
    startWork()
    if (DOORS.includes('home') && DOORS.includes('team')) {
      onTopics(topics => { if (topics.includes('team')) lookAfterTeamDoor() })
      void every(60_000, 'door for the team', lookAfterTeamDoor, { everywhere: true })()
    }
  })
  goOn()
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
  second?.close()
  release()
  await Promise.race([eventsSettled().then(lastSync), new Promise(resolve => setTimeout(resolve, 2_000))])
  sqlite.close()
  finishPutBack()
  process.exit(0)
})
