import '../../server/providers/page-reader.ts'
import { port } from './reader-port.ts'

export const read = (job: unknown) => new Promise((resolve, reject) => { port.answer = resolve; port.hear!(job).catch(reject) })
