import { lookUp, needText, type NeedKey, type UseKey } from '../../shared/needs.ts'

/** An error whose message is safe and useful to show in the UI. */
export class AppError extends Error {
  status: number
  code: string
  data?: unknown
  constructor(message: string, opts: { status?: number; code?: string; data?: unknown } = {}) {
    super(message)
    this.status = opts.status ?? 400
    this.code = opts.code ?? 'bad_request'
    this.data = opts.data
  }
}
export const notFound = (what: string) => new AppError(`${what} not found`, { status: 404, code: 'not_found' })
/**
 * Something has to be connected or set up first. `what` is what somebody wanted to do, or what is missing, from shared/needs.ts.
 * It travels along in `data`, and the screen opens a window that says why and leads there. `why` and `link` when this case is known better than that.
 */
export const needs = (what: UseKey | NeedKey | 'claude', { why, link }: { why?: string; link?: string } = {}) =>
  new AppError(why ?? needText(what), { status: 409, code: lookUp(what)!.to?.startsWith('/settings/connections') ? 'not_connected' : 'not_set_up', data: link ? { need: what, link } : what })
export const notConnected = (what: 'phone' | 'google' | 'claude') => needs(what)
