import path from 'node:path'
import type { HostKey } from '../shared/host.ts'
import { hosts } from '../server/host/index.ts'
import type { Host } from '../server/host/types.ts'

const looks: Record<string, number> = {}
/** The host that goes with the stand-in for the company (host-company.ts). `node --import ./tests/host-fake.ts server/index.ts` with FAKE_HOST=<port> puts it in the place of the real ones. */
export function fakeHost(port: number, key: HostKey = 'cloudflare', name = 'Cloudflare'): Host {
  const at = `http://localhost:${port}`
  const ask = async (what: string, body: object) => { const res = await fetch(`${at}/__company/${what}`, { method: 'POST', body: JSON.stringify(body) }), said = await res.json() as Record<string, any>; if (!res.ok) throw new Error(said.error); return said }
  return {
    key,
    card: {
      key, name, price: 'A stand-in, costs nothing', facts: ['This is a stand-in on this computer. It costs nothing and nothing goes on the internet.'], tokenUrl: 'https://example.com/tokens', tokenSteps: ['Open the page and choose "Create token".', 'Copy it and paste it here.'], tokenHint: 'Paste it here',
      ...(key === 'vercel' && { mark: 'Beta', more: [{ key: 'database', label: 'Connection string of the database', secret: true, hint: 'postgres://…' }] }),
    },
    check: async token => await ask('check', { token }) as { accounts: { id: string; name: string }[]; problem?: string },
    async put(plan, say, keep) {
      say('Uploading the program')
      const { app } = await ask('state', {})
      if (app && !plan.parts.id) keep({ id: app.id })
      const { id } = await ask('put', { token: plan.token, id: plan.parts.id ?? app?.id, name: plan.name, program: path.resolve(import.meta.dirname, '..'), env: { CRM_HOST: key, CRM_HOST_KEY: plan.hostKey, CRM_MASTER_KEY: plan.masterKey } })
      keep({ id })
      return { address: at, parts: { id } }
    },
    status: async () => { const { up } = await ask('state', {}); return { up } },
    remove: async made => { await ask('remove', { token: made.token, id: made.parts.id }) },
    // The names the tests use lead to this computer already. The first look finds nothing yet, like a record that was just entered.
    async domain(_made, name) { looks[name] = (looks[name] ?? 0) + 1; return name.includes('taken') ? { works: false, records: [], problem: `${name} belongs to another account.` } : { works: looks[name] > 1, records: [{ type: 'CNAME', name: name.split('.')[0], value: 'stand-in.example.com' }] } },
    async noDomain(_made, name) { delete looks[name] },
    ...(key === 'cloudflare' && { domains: async () => ['example.com'] }),
    limits: { file: 100_000_000 },
  }
}
/** `https://crm.example.com` and the like lead to the company, as if somebody had entered the records. */
if (process.env.FAKE_HOST) {
  const real = globalThis.fetch
  globalThis.fetch = (to, init) => { const url = new URL(String(to instanceof Request ? to.url : to)); return url.hostname.endsWith('.example.com') ? real(`http://127.0.0.1:${process.env.FAKE_HOST}${url.pathname}`, { ...init, headers: { ...init?.headers, host: url.host } }) : real(to, init) }
}
if (process.env.FAKE_HOST) hosts.splice(0, hosts.length, fakeHost(Number(process.env.FAKE_HOST)), fakeHost(Number(process.env.FAKE_HOST), 'vercel', 'Vercel'))
