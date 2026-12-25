import { toast } from 'sonner'
import { askForError } from '@/features/needs/ask'

export class ApiError extends Error {
  code: string
  data: any
  constructor(message: string, code: string, data?: unknown) { super(message); this.code = code; this.data = data }
}
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  const raw = body instanceof Blob
  try {
    res = await fetch(`/api${path}`, { method, headers: { 'x-crm': '1', ...(raw ? { 'content-type': body.type || 'application/octet-stream' } : body === undefined ? {} : { 'content-type': 'application/json' }) }, body: raw ? body : body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError('The CRM is not running. Open it again from your computer.', 'offline')
  }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(json?.error ?? 'Something went wrong', json?.code ?? 'internal', json?.data)
  return json
}
export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}
/** Builds "?a=1&b=2", skipping blank values. */
export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const out = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') out.set(k, String(v))
  const s = out.toString()
  return s ? `?${s}` : ''
}
export const uploadFile = <T>(file: File, links: Record<string, string | null | undefined> = {}) => request<T>('POST', `/files${qs({ name: file.name, ...links })}`, file.type ? file : new Blob([file], { type: 'application/octet-stream' }))
/** Clear of the Send button wherever there is a message box. */
export const besideSend = () => (innerWidth < 768 ? 'top-center' : 'bottom-left')
export const showError = (err: unknown) => {
  // Something that is not connected yet is no mistake. A window says why it is needed and leads there.
  if (err instanceof ApiError && askForError(err)) return
  toast.error(err instanceof Error ? err.message : 'Something went wrong', { ...(globalThis.document?.querySelector('[data-composer]') && { position: besideSend() }) })
}
