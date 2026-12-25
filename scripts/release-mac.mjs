// The Mac downloads the way people get them, made on your own Mac: `npm run release:mac`. Builds what is committed in a folder of its own, signs
// it, has Apple look at it, then looks at every file like a stranger's Mac would. Nothing is uploaded except to Apple, and nothing is published.
// The certificate and the sign-in for Apple's check stay in the keychain. How to put them there: docs/RELEASE.md.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), since = Date.now(), PROFILE = process.env.APPLE_KEYCHAIN_PROFILE || 'homou'
const stop = message => { console.error(`\n${message}\n`); process.exit(1) }
const say = what => console.log(`\n[${Math.round((Date.now() - since) / 1000)} s] ${what}`)
/** What a program says, also what it says about errors: codesign and spctl say everything there. */
const ask = (what, ...args) => { const { status, stdout, stderr } = spawnSync(what, args, { cwd: root, encoding: 'utf8' }); return { ok: status === 0, said: `${stdout ?? ''}${stderr ?? ''}`.trim() } }
const must = (name, { ok, said }, like = /^/) => { if (!ok || !like.test(said)) stop(`${name}: no.\n${said}`); console.log(`  yes  ${name}`); return said }

if (process.platform !== 'darwin') stop('Only a Mac can sign and check a Mac app.')
if (ask('git', 'status', '--porcelain').said) stop('Something is not committed, and would be missing in the app. Commit it, then try again.')
const repo = process.env.GITHUB_REPOSITORY || /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(ask('git', 'remote', 'get-url', 'origin').said)?.[1]
if (!repo) stop('The app looks for new versions in your GitHub repository, and this folder does not know it. Say it: GITHUB_REPOSITORY=you/homou npm run release:mac')
if (!ask('security', 'find-identity', '-v', '-p', 'codesigning').said.includes('"Developer ID Application: ')) stop('There is no "Developer ID Application" certificate in your keychain. docs/RELEASE.md says how to get one.')
if (!ask('xcrun', 'notarytool', 'history', '--keychain-profile', PROFILE).ok) stop(`Apple's check has no sign-in called "${PROFILE}" in your keychain, or it is not valid any more. docs/RELEASE.md says how to store one. Is it there, and the screen of this Mac is locked? Unlock it: nobody gets that sign-in out of a locked Mac.`)
// It takes a while, and a Mac left alone locks its screen. From then on Apple's check would find no sign-in any more.
spawn('/usr/bin/caffeinate', ['-di', '-w', String(process.pid)], { stdio: 'ignore' }).unref()

const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')), to = path.join(root, 'release', version)
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'homou-release-'))), made = path.join(work, 'release')
const at = path.join(work, 'disk')
process.on('SIGINT', () => process.exit(1))
process.on('exit', code => {
  if (fs.existsSync(at)) ask('hdiutil', 'detach', at, '-force')
  // Apple's part takes long, so what was made is not thrown away because of one thing that is wrong with it.
  if (code && fs.existsSync(path.join(made, 'latest-mac.yml'))) return console.error(`What was made is still in ${made}`)
  fs.rmSync(work, { recursive: true, force: true })
})
// Whatever else is set for signing in this Terminal is not meant for this.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CSC_|WIN_CSC_|APPLE_|ELECTRON_|CRM_(?!PORT$)|GH_|GITHUB_)/.test(name)))
const run = (what, ...args) => { try { execFileSync(what, args, { cwd: work, env: { ...env, GITHUB_REPOSITORY: repo, APPLE_KEYCHAIN_PROFILE: PROFILE }, stdio: 'inherit' }) } catch { stop(`That did not work: ${what} ${args.join(' ')}`) } }

say(`Homou ${version} for the Mac, which will look for new versions at github.com/${repo}`)
execFileSync('/bin/sh', ['-c', 'git archive HEAD | tar -x -C "$0"', work], { cwd: root, stdio: 'inherit' })
run('npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
say('Building, signing and waiting for Apple. Apple takes a few minutes for each of four files, sometimes longer.')
run('npm', 'run', 'app:build', '--', '--mac', '--arm64', '--x64')

/** The app somebody has after opening the disk image or the zip. */
function look(app, where) {
  must(`${where}: signed, and nothing in it was changed`, ask('codesign', '--verify', '--deep', '--strict', app))
  must(`${where}: a Mac opens it`, ask('spctl', '--assess', '--type', 'execute', '-vv', app), /source=Notarized Developer ID/)
  must(`${where}: it carries Apple's answer along`, ask('xcrun', 'stapler', 'validate', app))
}
let signer = ''
for (const arch of ['arm64', 'x64']) {
  say(`Looking at the one for ${arch === 'arm64' ? 'Apple chips' : 'Intel'}`)
  const dmg = path.join(made, `Homou-mac-${arch}.dmg`), out = path.join(work, `zip-${arch}`)
  signer = /origin=(.+)/.exec(must('Disk image: a Mac opens it', ask('spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', '-vv', dmg), /source=Notarized Developer ID/))?.[1] ?? ''
  must("Disk image: it carries Apple's answer along", ask('xcrun', 'stapler', 'validate', dmg))
  fs.mkdirSync(at, { recursive: true })
  must('Disk image: it opens', ask('hdiutil', 'attach', dmg, '-readonly', '-nobrowse', '-mountpoint', at))
  look(path.join(at, 'Homou.app'), 'In the disk image')
  must('Disk image: it closes', ask('hdiutil', 'detach', at, '-force'))
  must('Zip: it opens', ask('ditto', '-x', '-k', path.join(made, `Homou-mac-${arch}.zip`), out))
  look(path.join(out, 'Homou.app'), 'In the zip')
  // The other kind of chip runs only with Rosetta, which not every Mac has.
  if (arch === process.arch || (arch === 'x64' && ask('/usr/bin/arch', '-x86_64', '/usr/bin/true').ok)) run('node', 'scripts/try-app.mjs', path.join(out, 'Homou.app/Contents/MacOS/Homou'))
  else console.log('  This Mac cannot open that one, so it was not tried.')
}

fs.rmSync(to, { recursive: true, force: true })
fs.mkdirSync(to, { recursive: true })
for (const file of fs.readdirSync(made).filter(f => /^(Homou-mac-.*|latest-mac\.yml)$/.test(f))) fs.copyFileSync(path.join(made, file), path.join(to, file))
say(`Done. Signed by ${signer}. Everybody who gets the app can read that name.`)
for (const file of fs.readdirSync(to)) console.log(`  ${(fs.statSync(path.join(to, file)).size / 1e6).toFixed(1).padStart(6)} MB  ${path.join(to, file)}`)
console.log(`\nAll of them belong into the release v${version}: gh release upload v${version} "${to}"/* --repo ${repo}`)
