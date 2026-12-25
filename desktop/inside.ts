import fs from 'node:fs'
import path from 'node:path'
import { app, autoUpdater as native, dialog, Menu, nativeImage, Tray, type BrowserWindow, type MenuItemConstructorOptions, type MessageBoxOptions } from 'electron'
import updater from 'electron-updater'
import type { AppAbout, AppUpdate } from '../shared/leads.ts'
import { isUp, keep } from './server.ts'

/**
 * What only the downloaded app does, the one with the whole CRM inside: it renews itself, stays when its window closes, opens with the
 * computer and takes over the data of a CRM that ran from a folder.
 */
export type Host = {
  data: string; notes: string
  window: () => BrowserWindow | null
  show: () => void
  /** Tells the page, and the starting screen, how it stands. */
  news: (about: AppAbout) => void
  /** Closes the CRM: whatever is being sent gets there, and the data is put away. */
  close: () => Promise<void>
  open: () => Promise<void>
}
const mac = process.platform === 'darwin', { autoUpdater } = updater, HOURS = 3_600_000
let host: Host, tray: Tray | null = null
const { version, signed } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string; signed?: boolean }

export async function start(h: Host) {
  host = h
  tray = new Tray(mac ? path.join(import.meta.dirname, 'trayTemplate.png') : nativeImage.createFromPath(path.join(import.meta.dirname, 'icon-full.png')).resize({ width: 32, height: 32, quality: 'best' }))
  tray.setToolTip('Homou')
  // On a Mac a click opens the menu. Elsewhere it opens the app, and a right click opens the menu.
  if (!mac) tray.on('click', host.show)
  drawTray()
  // The one file it is on Linux may lie somewhere else than last time.
  if (process.platform === 'linux' && opensWithComputer()) openWithComputer(true)
  startUpdates()
}

// ---- What it remembers ----

type Notes = { /** Heard that closing the window does not stop it. */ stays?: boolean; /** Was asked to move to the Applications folder. */ moved?: boolean; /** A CRM that ran from a folder, and may still be taken along. */ before?: string | null }
const file = () => path.join(app.getPath('userData'), 'app.json')
const notes = (): Notes => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')) as Notes } catch { return {} } }
const note = (more: Notes) => keep(file(), JSON.stringify({ ...notes(), ...more }))

// ---- Staying ----

function drawTray() {
  const items: MenuItemConstructorOptions[] = [
    ...(update.state === 'ready' ? [{ label: `Update to ${update.version}`, click: () => void renew() }, { type: 'separator' as const }] : []),
    { label: 'Open Homou', click: host.show },
    { label: mac ? 'Open when I log in' : 'Open when the computer starts', type: 'checkbox', checked: opensWithComputer(), click: item => openWithComputer(item.checked) },
    { type: 'separator' }, { label: 'Quit Homou', click: () => app.quit() },
  ]
  tray?.setContextMenu(Menu.buildFromTemplate(items))
}
/**
 * Once, the first time the window is closed. Outside the Mac it lies on the window, which goes after that: from an app without a window, Windows may
 * put it behind the others, and nobody would know that it goes on sending.
 */
export async function sayItStays() {
  if (notes().stays) return
  note({ stays: true })
  const window = mac ? null : host.window(), said: MessageBoxOptions = {
    type: 'info', message: 'Homou keeps running', buttons: ['OK'], checkboxLabel: mac ? 'Open it when I log in' : 'Open it when the computer starts', checkboxChecked: opensWithComputer(),
    detail: `What you planned still goes out, and messages come in. ${mac ? 'Its icon at the top of the screen opens it again.' : 'Its icon next to the clock opens it again.'} To stop it, choose Quit there.`,
  }
  const { checkboxChecked } = await (window ? dialog.showMessageBox(window, said) : dialog.showMessageBox(said))
  if (checkboxChecked !== opensWithComputer()) openWithComputer(checkboxChecked)
}

const QUIET = '--quiet'
/** Linux has no call for this. Every desktop there looks into this folder. */
const autostart = () => path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart', 'homou.desktop')
/** What a desktop reads. Characters that mean something there would point it to another file. */
export const autostartFile = (app: string) => `[Desktop Entry]\nType=Application\nName=Homou\nExec="${app.replace(/["`$\\]/g, c => (c === '\\' ? '\\\\\\\\' : `\\\\${c}`)).replaceAll('%', '%%')}" ${QUIET}\n`
const opensWithComputer = () => (process.platform === 'linux' ? fs.existsSync(autostart()) : app.getLoginItemSettings({ args: [QUIET] }).openAtLogin)
export function openWithComputer(on: boolean) {
  if (process.platform !== 'linux') app.setLoginItemSettings({ openAtLogin: on, args: [QUIET] })
  else if (!on) fs.rmSync(autostart(), { force: true })
  else { fs.mkdirSync(path.dirname(autostart()), { recursive: true }); keep(autostart(), autostartFile(process.env.APPIMAGE ?? process.execPath)) }
  tellAll()
}
/** The computer opened it, so nobody waits for a window. */
export const openedQuietly = () => process.argv.includes(QUIET) || (mac && app.getLoginItemSettings().wasOpenedAtLogin)

// ---- New versions ----

const feed = path.join(process.resourcesPath, 'app-update.yml')
/** What GitHub says while the repository is private, its first version is still a draft, or a version has nothing for this system. There is no newer one then, and nothing is wrong. */
const NOTHING_OUT = ['HTTP_ERROR_404', 'ERR_XML_MISSED_ELEMENT', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS', 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND']
/** Linux can only replace the one file it was started from. */
const knowsHow = fs.existsSync(feed) && (process.platform !== 'linux' || !!process.env.APPIMAGE)
let update: AppUpdate = { state: knowsHow ? 'current' : 'off', version: null }, renewing = false
export const about = (): AppAbout => ({ version, update, withComputer: opensWithComputer() })
function tellAll() { drawTray(); host.news(about()) }
const now = (state: AppUpdate['state'], v: string | null = update.version) => { update = { state, version: v }; tellAll() }

function startUpdates() {
  if (!knowsHow) return
  const log = fs.createWriteStream(path.join(host.notes, 'updates.log')), say = (what: unknown) => { log.write(`${new Date().toISOString()} ${what instanceof Error ? what.stack : String(what)}\n`) }
  log.on('error', () => { /* no room for it */ })
  autoUpdater.logger = { info: say, warn: say, error: say }
  // A Mac only lets an app be replaced by one with the same signature.
  autoUpdater.autoDownload = !mac || !!signed
  autoUpdater.on('update-not-available', () => now('current', null))
  autoUpdater.on('update-available', info => now(autoUpdater.autoDownload ? 'getting' : 'by-hand', info.version))
  // On a Mac the system looks at the new one first, and says so in a word of its own.
  if (mac) native.on('update-downloaded', () => now('ready'))
  else autoUpdater.on('update-downloaded', info => now('ready', info.version))
  autoUpdater.on('error', err => {
    if (update.state === 'checking' && NOTHING_OUT.includes((err as { code?: string }).code ?? '')) return now('current', null)
    now('failed')
    if (renewing) { renewing = false; void host.open() }
  })
  void check()
  setInterval(() => void check(), 4 * HOURS)
}
export async function check() {
  if (!knowsHow || ['checking', 'getting', 'ready'].includes(update.state)) return
  now('checking')
  // What went wrong is said by the event.
  await autoUpdater.checkForUpdates().catch(() => {})
}
export async function renew() {
  if (update.state !== 'ready' || renewing) return
  renewing = true
  await host.close()
  autoUpdater.quitAndInstall()
}
/** Where a new version can be had by hand. */
export const downloads = () => { const said = fs.readFileSync(feed, 'utf8'), of = (key: string) => new RegExp(`^${key}: ['"]?([\\w.-]+)`, 'm').exec(said)?.[1]; return `https://github.com/${of('owner')}/${of('repo')}/releases/latest` }

// ---- Before the first start ----

/** The disk image, or the place macOS runs an app from that was only downloaded and never moved. */
const isStuck = () => { try { fs.accessSync(path.resolve(process.execPath, '../../../..'), fs.constants.W_OK); return false } catch { return true } }
/** Straight out of the disk image or the Downloads folder a Mac app cannot be replaced by a new version. True when it moves, and opens again from there. */
export async function movesHome(): Promise<boolean> {
  if (!mac || app.isInApplicationsFolder() || (notes().moved && !isStuck())) return false
  note({ moved: true })
  const { response } = await dialog.showMessageBox({ type: 'question', message: 'Move Homou to your Applications folder?', detail: 'It can only keep itself up to date from there.', buttons: ['Move it', 'Not now'], defaultId: 0, cancelId: 1 })
  if (response) return false
  try { return app.moveToApplicationsFolder() } catch (err) { dialog.showErrorBox('Homou could not be moved', `Drag it to your Applications folder yourself. ${(err as Error).message}`); return false }
}

/** The data in a folder somebody points at: the folder of the CRM, or the data folder in it. */
export const dataIn = (folder: string) => [path.join(folder, 'data'), folder].find(dir => fs.existsSync(path.join(dir, 'crm.db'))) ?? null
/** Copies the data of another CRM to where this app has its own. The old folder stays as it is, and what was here before is put aside. */
export async function takeAlong(from: string, to: string) {
  const half = `${to}.part`
  fs.rmSync(half, { recursive: true, force: true })
  try { await fs.promises.cp(from, half, { recursive: true, preserveTimestamps: true, mode: fs.constants.COPYFILE_FICLONE }) } catch (err) { fs.rmSync(half, { recursive: true, force: true }); throw err }
  if (fs.existsSync(to)) { let aside = `${to}-before`; for (let i = 2; fs.existsSync(aside); i++) aside = `${to}-before-${i}`; fs.renameSync(to, aside) }
  fs.renameSync(half, to)
}
/** Whether a newer CRM than the one in this app has used it. Here nothing could open it. */
export async function isTooNew(dir: string) {
  const { default: Database } = await import('better-sqlite3'), db = new Database(path.join(dir, 'crm.db'), { readonly: true })
  const { entries } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../server/db/migrations/meta/_journal.json'), 'utf8')) as { entries: { when: number }[] }
  try { return Number(db.prepare('select max(created_at) from __drizzle_migrations').pluck().get()) > entries.at(-1)!.when } finally { db.close() }
}
const fits = async (dir: string) => { if (!await isTooNew(dir).catch(() => false)) return true; dialog.showErrorBox('That CRM is newer than this app', 'This app could not open its data. Get the newest version of the app, then take it along. Nothing was changed.'); return false }
const isEmpty = () => !fs.existsSync(path.join(host.data, 'crm.db'))
/** A CRM that runs from a folder right now. Once it is closed its data can come along, unless there is some here already. */
export function remember(folder: string): boolean {
  if (isEmpty()) note({ before: folder })
  return isEmpty()
}
const COPIED = 'Everything in it is copied. The old folder stays as it is, but use only one of the two from now on, or people get things twice.'
/** Asked once, before the first start here. Not while that CRM still runs: its data would change while it is copied, and what comes after that would be missing. */
export async function offerBefore(port: number) {
  const { before } = notes()
  if (!before || !isEmpty() || await isUp(port)) return
  if (!dataIn(before) || !await fits(dataIn(before)!)) return note({ before: null })
  // It asks again when it did not work. Once there is something here, nobody would be asked any more.
  for (let there = false; !there;) {
    const { response } = await dialog.showMessageBox({ type: 'question', message: 'Take your data along?', detail: `There is a CRM in ${path.basename(before) === 'data' ? path.dirname(before) : before}. ${COPIED}`, buttons: ['Take it along', 'Start fresh'], defaultId: 0, cancelId: 1 })
    there = !!response || await takeAlong(dataIn(before)!, host.data).then(() => true, sayFailed)
  }
  // Not sooner: when the app is closed in the middle of copying, it asks again.
  note({ before: null })
}
function sayFailed(err: Error & { code?: string }) {
  // A Mac asks before an app may read your Documents, Desktop or Downloads, and somebody may have said no.
  const no = mac && ['EPERM', 'EACCES'].includes(err.code ?? '')
  dialog.showErrorBox('The data was not copied', no ? 'Nothing was changed. Your Mac does not let Homou read that folder. Allow it in System Settings, under Privacy & Security > Files & Folders, then try again.' : `Nothing was changed. ${err.message}`)
  return false
}
/** Asks for the folder. `used`: there is something in this CRM already. */
export async function bring(used: boolean) {
  const window = host.window(), pick = { title: 'Where is your CRM?', message: 'Choose the folder of the CRM you used before', buttonLabel: 'Take it along', properties: ['openDirectory' as const] }
  const { filePaths: [folder] } = await (window ? dialog.showOpenDialog(window, pick) : dialog.showOpenDialog(pick))
  if (!folder) return
  const from = dataIn(folder)
  if (!from) return void dialog.showErrorBox('There is no CRM in that folder', 'Choose the folder with "Start Homou" in it, or in an older one "Start CRM", or the folder "data" inside.')
  if (path.resolve(from) === path.resolve(host.data)) return void dialog.showErrorBox('That is the data you see now', 'Choose the folder of the other CRM.')
  if (!await fits(from)) return
  const { response } = await dialog.showMessageBox({ type: 'question', message: 'Take your data along?', detail: `${COPIED}${used ? ' What is in this CRM now is put aside in a folder next to it.' : ''}`, buttons: ['Take it along', 'Cancel'], defaultId: 0, cancelId: 1 })
  if (response) return
  await host.close()
  await takeAlong(from, host.data).catch(sayFailed)
  await host.open()
}
