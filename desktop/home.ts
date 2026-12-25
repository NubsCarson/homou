import fs from 'node:fs'
import path from 'node:path'

const has = (dir: string, file: string) => fs.existsSync(path.join(dir, file)), hasData = (dir: string) => has(dir, 'data/crm.db')
/** Only this program writes these. A folder can have the same name and belong to another one. */
const isOurs = (dir: string) => hasData(dir) || ['window.json', 'look.json', 'server.json'].some(file => has(dir, file))
/** An app that runs keeps a link in its folder that ends with its number. Windows has none, and refuses to rename the folder instead. */
function isOpen(dir: string) {
  try { process.kill(Number(fs.readlinkSync(path.join(dir, 'SingletonLock')).split('-').at(-1)), 0); return true } catch { return false }
}
/**
 * The folder the app keeps everything in, the data too. The program had another name before, and what is under that one comes along once: the folder
 * itself gets the new name. So nothing is copied, nothing can be half done, and there is never a second copy that writes to people too.
 * While the old app still runs, or when the system says no, everything stays where it is and is used there. The next start tries again.
 */
export function homeOf(support: string, name: string, before: string): string {
  const home = path.join(support, name), old = path.join(support, before)
  // Data that is here already stays, and so do the notes of an app that never had any.
  if (!isOurs(old) || hasData(home) || (isOurs(home) && !hasData(old))) return home
  if (isOpen(old)) return old
  try {
    // Electron may have been here first, or an app that was opened and never used.
    if (fs.existsSync(home)) try { fs.rmdirSync(home) } catch { fs.renameSync(home, `${home}-before-${Date.now()}`) }
    fs.renameSync(old, home)
    return home
  } catch { return old }
}
