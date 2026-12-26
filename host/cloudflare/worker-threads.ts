import { place } from './place.ts'

/** Taking a page apart happens in an object of its own, so one that is too big or hostile falls over there and not in the CRM. */
type Heard = (value: any) => void
export class Worker {
  private heard: Record<string, Set<Heard>> = { message: new Set(), error: new Set(), exit: new Set() }
  on(what: string, fn: Heard) { this.heard[what].add(fn); return this }
  off(what: string, fn: Heard) { this.heard[what].delete(fn); return this }
  postMessage(job: unknown) { place.read(job).then(v => this.heard.message.forEach(f => f(v)), e => this.heard.error.forEach(f => f(e))) }
  terminate() { return Promise.resolve(0) }
  unref() {}
}
export const parentPort = null
