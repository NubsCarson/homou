import * as real from '../../server/lib/ticker.ts'
import { duty } from '../../server/lib/duty.ts'

/** Takes the place of server/lib/ticker.ts, to know whether anything repeats by itself. While nothing does, the object is left to sleep and costs nothing: before it is opened, while it stands still, and after everything went home. */
export * from '../../server/lib/ticker.ts'
let jobs = 0
export const running = () => jobs > 0 && !duty.asleep()
export const every: typeof real.every = (...job) => { jobs++; return real.every(...job) }
export const stopAll: typeof real.stopAll = () => { jobs = 0; real.stopAll() }
