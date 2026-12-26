import fs from 'node:fs'
import path from 'node:path'
import type { HomePhase, HostKey } from '../../shared/host.ts'
import { beginDuty, duty } from '../lib/duty.ts'
import { DATA_DIR, DB_FILE, FILES_DIR } from '../lib/paths.ts'
import { replaceFile } from '../lib/replace.ts'
import type { Cursor } from './pack.ts'

/**
 * Who does the work: this computer or the online copy. Never both, and never nobody without saying so. It is written down before it changes, and the old home
 * stops before the new one starts (move.ts). This is what the owner's computer remembers of it. The online copy keeps its own note (online.ts).
 *
 * It is a file next to the database and not a row in it: the database goes along when the CRM moves, comes back as another one, and is replaced by a backup.
 * None of that may ever change who does the work.
 */
export type Home = {
  phase: HomePhase
  host: HostKey | null
  account: string
  /** Where the company put it. The owner's own domain stands in `domain`. */
  address: string | null
  domain: { name: string; works: boolean; records: { type: string; name: string; value: string }[]; problem: string | null } | null
  since: number
  /** Sealed: { token, hostKey, more, parts }. */
  secret: string | null
  /** The copy that is on its way, and how far it got. */
  pack: { id: string; /** Parts that arrived. */ parts: number; next: Cursor | null; done: number; total: number; /** All of it is here and the same. */ whole?: boolean; /** When the online copy stopped for it. */ since?: number; /** Who wanted it back. */ by?: string | null } | null
  /** The outside address this computer had by itself before the move. */
  before: string | null
  /** Why it stands still. */
  problem: string | null
  /** The version of the program that is online. */
  version: string | null
  /** What this computer still has to bring to the version of the online copy: the Supabase that is connected there. Sealed, see bringAlong in sync/engine.ts. */
  along?: string | null
  /** The account at Vercel that is connected, its token sealed. See accounts.ts. */
  vercel: { token: string; account: string; name: string } | null
  /** Nothing runs for the locked copy at the company any more, see Host.rest. */
  rested?: boolean
}
const FILE = path.join(DATA_DIR, 'online.json')
const HERE: Home = { phase: 'here', host: null, account: '', address: null, domain: null, since: 0, secret: null, pack: null, before: null, problem: null, version: null, vercel: null }
function read(): Home {
  if (!fs.existsSync(FILE)) return HERE
  // Not readable is no reason to start sending: then it would be two.
  return { ...HERE, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) as Home }
}
let known = read()
export const home = () => known
/** On the disk first, then in memory. All of it or nothing, also when the power goes. */
export function saveHome(patch: Partial<Home>) {
  const next = { ...known, ...patch }, fd = fs.openSync(`${FILE}.part`, 'w', 0o600)
  try { fs.writeSync(fd, JSON.stringify(next)); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  replaceFile(`${FILE}.part`, FILE)
  known = next
}
/** Why it stands still. A full disk is a reason as well, so it is known also when it cannot be written down. */
export function sayProblem(problem: string | null) { try { saveHome({ problem }) } catch (err) { console.error('[online]', err); known = { ...known, problem } } }
const ASLEEP: HomePhase[] = ['copying', 'opening', 'away', 'updating', 'fetching', 'landing']
/** It is written down that this computer has stopped, and it still brings to its end what it had begun. After a crash there is nothing left to end. */
let stopping = false
export const ending = (yes: boolean) => { stopping = duty.closing = yes }
/** The online copy says it by itself. */
if (!process.env.CRM_HOST) duty.asleep = () => ASLEEP.includes(known.phase) && !stopping

const waiting: (() => void)[] = []
/** What a CRM does while it is awake. It begins now, or once this one is the CRM again. */
export function whenAwake(job: () => void) { if (duty.asleep()) waiting.push(job); else job() }
export function wake() {
  duty.closing = false
  if (duty.asleep()) return
  const jobs = waiting.splice(0)
  // The first start picks up by itself what was going before.
  if (jobs.length) for (const job of jobs) job(); else if (duty.mine()) beginDuty()
}

// ---- Coming back ----

export const NEXT_DB = path.join(DATA_DIR, 'crm-online.db'), NEXT_FILES = path.join(DATA_DIR, 'files-online')
/** Before anything opens the database: what came back from the online copy takes the place of what was here. May be cut off at any point, the next start goes on. */
export function land() {
  if (known.phase !== 'landing') return
  if (fs.existsSync(NEXT_DB)) {
    for (const end of ['-wal', '-shm']) fs.rmSync(DB_FILE + end, { force: true })
    replaceFile(NEXT_DB, DB_FILE)
  }
  if (fs.existsSync(NEXT_FILES)) {
    for (const name of fs.readdirSync(NEXT_FILES)) replaceFile(path.join(NEXT_FILES, name), path.join(FILES_DIR, name))
    fs.rmdirSync(NEXT_FILES)
  }
  saveHome({ phase: 'here', pack: null, problem: null, since: Date.now() })
}
