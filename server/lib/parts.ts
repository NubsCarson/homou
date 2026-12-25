import { takingLong } from './bus.ts'

/** Goes through thousands of records a part at a time, so everybody else gets an answer in between. */
export const inParts = <T, R>(all: T[], size: number, work: (part: T[], from: number) => R): Promise<R[]> => takingLong(async () => {
  const out: R[] = []
  for (let at = 0; at < all.length; at += size) { out.push(work(all.slice(at, at + size), at)); await new Promise(resolve => setImmediate(resolve)) }
  return out
})
/** For adding many rows with a few statements, which is many times quicker than one each. SQLite only takes so many values at once. */
export function byHundreds<T>(all: T[], add: (some: T[]) => unknown) { for (let at = 0; at < all.length; at += 200) add(all.slice(at, at + 200)) }
