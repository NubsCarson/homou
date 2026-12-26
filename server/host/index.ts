import type { HostKey } from '../../shared/host.ts'
import { AppError } from '../lib/errors.ts'
import { cloudflare } from './cloudflare.ts'
import type { Host } from './types.ts'
import { vercel } from './vercel.ts'

/** Where the CRM can run online. Tests put a stand-in here. */
export const hosts: Host[] = [cloudflare, vercel].filter(h => h !== null)
export function hostOf(key: HostKey): Host {
  const host = hosts.find(h => h.key === key)
  if (!host) throw new AppError('That does not work with this version of the CRM', { status: 404, code: 'not_found' })
  return host
}
