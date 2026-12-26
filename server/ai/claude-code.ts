import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

/**
 * The downloaded app comes without Claude Code, which is Anthropic's to hand out. Whoever wants to use their sign-in has it on the computer
 * already, so the app uses that one, unchanged. Everywhere else it comes with `npm install`, and undefined says so.
 */
const home = os.homedir(), win = process.platform === 'win32', { APPDATA = '', LOCALAPPDATA = '' } = process.env
/** Where its installer, WinGet, npm, Homebrew and Linux put it. */
const PLACES = win
  ? [path.join(home, '.local/bin/claude.exe'), path.join(LOCALAPPDATA, 'Microsoft/WinGet/Links/claude.exe'), path.join(APPDATA, 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe')]
  : [path.join(home, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', '/usr/bin/claude', path.join(home, '.claude/local/claude')]
let found: string | undefined
/** The Claude Code people sign in with, or null when there is none. */
export async function findClaudeCode(): Promise<string | null> {
  if (found && fs.existsSync(found)) return found
  found = PLACES.find(file => fs.existsSync(file))
  // An app does not know the folders a terminal knows, so the shell is asked for any other place. Many only stand in the file it reads for a person, which -i is for.
  if (!found && !win) found = await promisify(execFile)(process.env.SHELL || '/bin/sh', [process.env.CRM_APP ? '-ilc' : '-lc', 'command -v claude'], { timeout: 8_000 }).then(r => r.stdout.trim().split('\n').at(-1), () => undefined)
  return found && path.isAbsolute(found) ? found : null
}
export async function claudeCode(): Promise<string | undefined> {
  if (!process.env.CRM_APP) return undefined
  const program = await findClaudeCode()
  if (!program) throw new Error('Claude Code is not on this computer')
  return program
}
