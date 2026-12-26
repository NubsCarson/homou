import fs from 'node:fs'

/** Puts a file in the place of another. On Windows a virus scanner or a backup may hold one of them for a moment, so it is tried again for two seconds. */
export function replaceFile(from: string, to: string) {
  for (let left = 20; ; left--) {
    try { return fs.renameSync(from, to) } catch (err) {
      if (!left || process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}
