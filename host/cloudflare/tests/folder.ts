import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Before anything of the server is loaded, or it would make its data in this project. */
process.env.CRM_DATA_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), 'crm-company-'))
export const FOLDER = process.env.CRM_DATA_DIR
