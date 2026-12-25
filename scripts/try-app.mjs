// Opens the app that was just built, with an empty folder for its data, and sees whether the CRM in it answers. `node scripts/try-app.mjs`
// Another one than this computer's own: put its program behind it.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const made = path.resolve(import.meta.dirname, '../release'), port = Number(process.env.CRM_PORT) || 4790 + process.pid % 100
const app = process.argv[2] ?? path.join(made, { darwin: `mac${process.arch === 'arm64' ? '-arm64' : ''}/Homou.app/Contents/MacOS/Homou`, win32: 'win-unpacked/Homou.exe', linux: 'linux-unpacked/homou' }[process.platform])
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-try-')), log = path.join(dir, 'server.log')
// It would wait for an answer to whether it may move to the Applications folder.
fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({ moved: true, stays: true }))
const args = process.platform === 'linux' ? ['--no-sandbox'] : ['--use-mock-keychain']
// Its first screen would look for Claude Code on your Mac and start it, only to ask who is signed in. A trial stays away from that sign-in.
const alone = process.platform === 'darwin' ? { HOME: dir, SHELL: '/usr/bin/false' } : {}
const child = spawn(app, args, { env: { ...process.env, ...alone, CRM_APP_DIR: dir, CRM_PORT: String(port) }, stdio: 'inherit' })
const ended = new Promise(done => child.once('exit', done).once('error', done))
const get = async at => { try { const res = await fetch(`http://localhost:${port}${at}`); return res.ok ? await res.text() : null } catch { return null } }
let up = null
for (let i = 0; i < 360 && !up; i++) { await sleep(500); up = await get('/api/health') }
// The screens, the database, and a list out of it.
const fine = !!up && /<div id="root"/.test(await get('/') ?? '') && Array.isArray(JSON.parse(await get('/api/pipelines') ?? 'null'))
if (!fine) console.error(`The app did not start.\n${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : 'It said nothing.'}`)
child.kill()
await Promise.race([ended, sleep(15_000)])
try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) } catch { /* Windows may still hold on to it */ }
if (fine) console.log(`The app starts: ${up}`)
process.exit(fine ? 0 : 1)
