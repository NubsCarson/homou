import fs from 'node:fs'
import path from 'node:path'

export const ROOT = path.resolve(import.meta.dirname, '../..')
export const DATA_DIR = path.resolve(ROOT, process.env.CRM_DATA_DIR ?? 'data')
export const FILES_DIR = path.join(DATA_DIR, 'files')
export const BACKUP_DIR = path.join(DATA_DIR, 'backups')
export const DB_FILE = path.join(DATA_DIR, 'crm.db')
export const PORT = Number(process.env.CRM_PORT ?? 4747)

for (const dir of [DATA_DIR, FILES_DIR, BACKUP_DIR]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
