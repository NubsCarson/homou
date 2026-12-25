// The server and the screens side by side, both reloading when you change something. Ctrl+C stops both.
import { spawn } from 'node:child_process'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const run = (...args) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit' })
const both = [run('--watch-path=server', '--watch-path=shared', 'server/index.ts'), run('node_modules/vite/bin/vite.js')]
const stop = () => { for (const p of both) p.kill() }
for (const p of both) p.on('exit', stop)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop)
