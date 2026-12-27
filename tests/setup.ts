import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, vi } from 'vitest'

// Tests never touch the real data folder.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-test-'))
process.env.CRM_DATA_DIR = dir
process.env.CRM_DB_MEMORY = '1'
process.env.CRM_UNDO_MS = '0'
// The same on every computer. Set TZ yourself to try another one.
process.env.TZ ??= 'America/Los_Angeles'
afterAll(() => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch (err) { /* Windows keeps a file that is still open. */ if (process.platform !== 'win32') throw err } })

vi.mock('@anthropic-ai/claude-agent-sdk', async original => ({ ...await original<object>(), query: (await import('./no-claude.ts')).noClaude }))
vi.mock('../server/ai/agy.ts', async original => ({
  ...await original<typeof import('../server/ai/agy.ts')>(),
  findAgy: async () => null,
  agySignedIn: async () => 'missing',
  listAgyModels: async () => { throw new Error('No test starts agy with the sign-in of this computer') },
  viaAgy: () => async () => { throw new Error('No test starts agy with the sign-in of this computer') },
}))
