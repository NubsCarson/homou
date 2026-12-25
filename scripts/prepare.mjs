// Runs before "npm start": checks Node, installs what is missing and builds the screens when they are new or were changed.
// Plain JavaScript on purpose, so an old Node can still read it and say what is wrong.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), NEEDS = 24
const at = (...parts) => path.join(root, ...parts)
const changed = file => { try { return fs.statSync(file).mtimeMs } catch { return 0 } }
const stop = message => { console.error(`\n${message}\n`); process.exit(1) }

if (Number(process.versions.node.split('.')[0]) < NEEDS) stop(`This needs Node ${NEEDS} or newer, and you have ${process.versions.node}.\nGet the current version from https://nodejs.org, then try again.`)
if (process.argv[2] === 'node') process.exit(0)

const installed = at('node_modules', '.package-lock.json')
if (changed(installed) < changed(at('package-lock.json'))) {
  console.log(changed(installed) ? 'Getting the new parts. This takes a moment.' : 'Getting everything the CRM needs. The first time this takes a minute.')
  // Nothing here needs its install script. An older npm would run them anyway, and one wants a compiler that most computers do not have.
  const npm = process.env.npm_execpath
  const { status } = npm ? spawnSync(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' }) : { status: 1 }
  if (status !== 0) stop('That did not work. Check your internet connection, run "npm install", then try again.')
  // npm leaves the file alone when there was nothing to do.
  fs.utimesSync(installed, new Date(), new Date())
}

const newest = entry => { const s = fs.statSync(entry); return s.isDirectory() ? Math.max(0, ...fs.readdirSync(entry).map(name => newest(path.join(entry, name)))) : s.mtimeMs }
if (changed(at('dist', 'index.html')) < Math.max(...['web', 'shared', 'package.json', 'vite.config.ts'].map(name => newest(at(name))))) {
  console.log('Getting the screens ready. This takes a few seconds.')
  const { status } = spawnSync(process.execPath, [at('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' })
  if (status !== 0) stop('The screens could not be built. What went wrong is above.')
}
