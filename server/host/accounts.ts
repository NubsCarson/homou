import { AppError, needs } from '../lib/errors.ts'
import { changed } from '../lib/bus.ts'
import { seal, unseal } from '../lib/seal.ts'
import { publicPage } from '../providers/cloud.ts'
import { link } from '../sync/state.ts'
import { hostOf } from './index.ts'
import type { HostKey } from '../../shared/host.ts'
import { home, saveHome } from './work.ts'

/**
 * The accounts the CRM can run on. Cloudflare is the connection the booking page has already: one token for both. Vercel has one of its own. That one is kept next
 * to the database and not in it, so it never goes online with everything else, and is still there when the CRM comes back.
 */
export type HostAccount = { token: string; account: string; name: string }
export function accountOf(key: HostKey): HostAccount | null {
  try {
    if (key === 'cloudflare') { const p = publicPage(); return p && { token: p.token, account: p.accountId, name: p.accountName } }
    const kept = home().vercel
    return kept ? { token: unseal(kept.token), account: kept.account, name: kept.name } : null
  // Without the .key file nobody can read it, so it has to be connected again.
  } catch { return null }
}
/** Vercel has no database, so what is saved goes to the owner's own Supabase. Without one there is nothing to run there. */
export function needsStore() { if (!link()) throw needs('vercel_store') }
/** `accounts`: the token is good for several, and the owner has to say which. */
export async function connectVercel(token: string, account?: string): Promise<{ accounts?: { id: string; name: string }[] }> {
  needsStore()
  const { accounts, problem } = await hostOf('vercel').check(token, {}), one = accounts.find(a => a.id === account) ?? (accounts.length === 1 ? accounts[0] : null)
  if (problem || !accounts.length) throw new AppError(problem ?? 'This token cannot be used for any account. Make a new one.', { code: 'invalid' })
  if (!one) return { accounts }
  saveHome({ vercel: { token: seal(token), account: one.id, name: one.name } })
  changed('host', 'settings', 'needs')
  return {}
}
/** Whatever is there already stays there. The CRM still knows how to take that away. */
export function disconnectVercel() {
  saveHome({ vercel: null })
  changed('host', 'settings', 'needs')
}
