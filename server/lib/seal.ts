import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './paths.ts'

/** The key the saved sign-ins are locked with. On a computer it is a file next to the data. Online it only comes from the host, and is in no file and no database. */
const FILE = path.join(DATA_DIR, '.key'), given = process.env.CRM_MASTER_KEY
if (!given && !fs.existsSync(FILE)) fs.writeFileSync(FILE, randomBytes(32), { mode: 0o600 })
const key = given ? Buffer.from(given, 'base64') : fs.readFileSync(FILE)

export function seal(plain: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
export function unseal(packed: string) {
  const raw = Buffer.from(packed, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}
/** For the online copy, which is the only other place that gets it. */
export const masterKey = () => key.toString('base64')
