import { registerHooks } from 'node:module'

/**
 * Practice messages really go somewhere: to SINK, which counts them. So a test sees when one arrives twice. FROM says who sent it.
 * COMPANY is where Cloudflare's own address and the booking page are answered instead (host-company.ts). SUPABASE is the address of a stand-in (supabase-fake.ts), and QUIET how soon an owner may let a stopped online copy go on.
 * PACE changes how patient the computer is (move.ts). While there is a file called FULL its disk is full, as far as the move notices.
 */
const { SUPABASE, QUIET, COMPANY, PACE, FULL } = process.env
registerHooks({
  load(url, context, next) {
    const got = next(url, context)
    if (COMPANY && url.endsWith('/server/providers/cloud-setup.ts')) return { ...got, source: `${got.source}\nuseFakeCloudflare('${COMPANY}')` }
    if (SUPABASE && url.endsWith('/server/sync/supabase.ts')) return { ...got, source: `${got.source}\nurls.api = '${SUPABASE}'; urls.project = ref => '${SUPABASE}/project/' + ref` }
    if (QUIET && url.endsWith('/server/host/online.ts')) return { ...got, source: `${got.source}\nquiet.ms = ${Number(QUIET)}` }
    if (PACE && url.endsWith('/server/host/move.ts')) return { ...got, source: `${got.source}\nObject.assign(pace, ${PACE})` }
    if (FULL && url.endsWith('/server/host/work.ts')) return { ...got, source: String(got.source).replace('const next = { ...known, ...patch },', `if (fs.existsSync(${JSON.stringify(FULL)})) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })\n  $&`) }
    if (!url.endsWith('/server/providers/test.ts')) return got
    return { ...got, source: `${got.source}
if (process.env.SINK) testProvider.send = async message => {
  const res = await fetch(process.env.SINK + '/' + message.id, { method: 'POST', headers: { from: process.env.FROM ?? 'home' } })
  if (!res.ok) throw new Error('The carrier did not answer')
  return { providerId: crypto.randomUUID(), threadId: message.threadId ?? crypto.randomUUID(), simulated: true }
}` }
  },
})
