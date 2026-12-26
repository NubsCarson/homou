import { spawn, type ChildProcess } from 'node:child_process'
import type { ClaudeLogin } from '../../shared/models.ts'
import { changed } from '../lib/bus.ts'

/**
 * Signs somebody in to Claude Code with its own command, the one people would type in a terminal. Anthropic's program opens the page and keeps the
 * sign-in. No code, token or address gets in here, and nothing it prints is kept, only that it printed something. The address it prints leads to a
 * code that has to be typed into the program, which is why it is not offered as a link: opening the page again means starting over.
 */
export const loginTimes = { start: 20_000, page: 10 * 60_000 }
let state: ClaudeLogin | null = null, mine: object | null = null
const running = new Set<ChildProcess>()
const end = (child: ChildProcess) => { child.kill(); setTimeout(() => { if (running.has(child)) child.kill('SIGKILL') }, 2_000).unref() }
const set = (next: ClaudeLogin | null) => { if (next !== state) { state = next; changed('ai') } }

export const loginState = () => state
export function stopLogin() { mine = null; for (const child of running) end(child); set(null) }
/** Comes back when the page is open or it is clear that none will be. `done` connects it, which ends this, and says why when that does not work. */
export function openLogin(program: string, options: { cwd: string; env: NodeJS.ProcessEnv }, done: () => Promise<void>): Promise<void> {
  stopLogin()
  const me = mine = {}, failed = (message: string) => { if (mine === me) set({ state: 'failed', message }) }
  // Its input stays open and empty. Without a window of its own, or Windows would show a black one.
  const child = spawn(program, ['auth', 'login'], { ...options, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const kill = () => { child.kill('SIGKILL') }
  running.add(child)
  process.once('exit', kill)
  return new Promise(page => {
    let opened = false
    const noPage = setTimeout(() => { failed('The page did not open.'); end(child) }, loginTimes.start), late = setTimeout(() => { failed('Nobody said yes on the page for ten minutes.'); end(child) }, loginTimes.page)
    const over = () => { running.delete(child); process.off('exit', kill); clearTimeout(noPage); clearTimeout(late); page() }
    child.stdin.on('error', () => {})
    child.stdout.on('data', () => { if (opened) return; opened = true; clearTimeout(noPage); if (mine === me) set({ state: 'open' }); page() })
    child.on('error', () => { failed('Claude Code did not start.'); over() })
    child.on('exit', code => {
      over()
      if (mine !== me || state?.state === 'failed') return
      if (code) return failed(opened ? 'The sign-in was not finished.' : 'The page did not open.')
      set({ state: 'trying' })
      done().catch(err => failed(err instanceof Error ? err.message : String(err)))
    })
  })
}
