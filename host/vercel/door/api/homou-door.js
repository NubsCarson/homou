// Everything around the CRM: where it runs, starting it, and looking after it once a minute. It holds no data. The CRM is in host/vercel/main.ts.
const { HOMOU_DOOR: SECRET, HOMOU_APP: APP, HOMOU_REGION: REGION, HOMOU_ZONE: ZONE, HOMOU_VERSION: VERSION, HOMOU_IMAGE: IMAGE, HOMOU_ADDRESS: ADDRESS, HOMOU_DOORS: DOORS, HOMOU_SUPABASE, CRM_HOST_KEY, CRM_MASTER_KEY, CRON_SECRET } = process.env
const API = process.env.HOMOU_API ?? 'https://api.vercel.com', { url: STORE, key: KEY } = JSON.parse(HOMOU_SUPABASE ?? '{}')
const HOUR = 3_600_000, DAY = 24 * HOUR
const sleep = ms => new Promise(r => setTimeout(r, ms)), json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

async function rpc(name, p) {
  const res = await fetch(`${STORE}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: KEY, 'user-agent': 'homou-online', ...(KEY.startsWith('sb_') ? {} : { authorization: `Bearer ${KEY}` }), 'content-type': 'application/json', 'content-profile': 'crm', 'accept-profile': 'crm' }, body: JSON.stringify({ p }), signal: AbortSignal.timeout(8_000) })
  if (!res.ok) throw new Error(`Supabase answers with ${res.status}`)
  return res.json().catch(() => null)
}
/** The note that says which copy is the CRM (host/vercel/keep.ts), and its number. Null: there never was one. */
async function read() {
  const there = await rpc('sync_online', { n: -1 })
  return there && { ...JSON.parse(there.value), n: there.n }
}
const alive = url => fetch(`${url}/_homou/alive`, { headers: { authorization: `Bearer ${SECRET}` }, signal: AbortSignal.timeout(5_000) }).then(r => (r.ok ? r.json() : null), () => null)

/** One that fell over is back within a moment, by itself. */
const really = async url => await alive(url) ?? (await sleep(4_000), await alive(url))

/** Vercel gives every call a pass for this one project. No token of the owner is in here. */
function vercel(request) {
  const pass = request.headers.get('x-vercel-oidc-token') ?? process.env.VERCEL_OIDC_TOKEN ?? '', { owner_id: team, project_id: project } = JSON.parse(Buffer.from(pass.split('.')[1] ?? '', 'base64url').toString() || '{}')
  return async (method, path, body, query = '') => {
    const res = await fetch(`${API}${path}?teamId=${team}${query.replace('{project}', project)}`, { method, headers: { authorization: `Bearer ${pass}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(40_000) }), said = await res.json().catch(() => null)
    if (!res.ok) throw Object.assign(new Error(said?.error?.message ?? `Vercel answers with ${res.status}`), { status: res.status })
    return said
  }
}

// Gets the program, again when that did not work, looks whether it is the right one, and starts it so that it goes on after this command is over. Making the folder fails the second time, so it never runs twice in one machine.
const BOOT = `const {execFileSync:x,spawn}=require('child_process'),fs=require('fs'),{createHash:h}=require('crypto'),d='/tmp/homou';(async()=>{fs.mkdirSync(d);const [u,s]=process.env.HOMOU_APP.split('#');for(let i=1,b;!b;i++)try{const r=await fetch(u),x=Buffer.from(await r.arrayBuffer());if(!r.ok||h('sha256').update(x).digest('hex')!==s)throw Error('the program did not arrive as it was');fs.writeFileSync(d+'.tgz',b=x)}catch(e){if(i>8)throw e;await new Promise(r=>setTimeout(r,i*1e3))};x('tar',['xzf',d+'.tgz','-C',d]);const l=fs.openSync(d+'.log','a');spawn(process.execPath,['host/vercel/main.ts'],{cwd:d,detached:true,stdio:['ignore',l,l]}).unref()})()`

/** Starts the next one. Its name is its number, so however many ask at once, there is one. */
async function start(call, now) {
  const box = `homou-${(now?.epoch ?? 0) + 1}`, find = () => call('GET', `/v2/sandboxes/${box}`, null, '&projectId={project}').catch(err => { if (err.status === 404) return null; throw err })
  let made = await find()
  // It never got to be the CRM.
  if (made && (made.sandbox.status !== 'running' || Date.now() - made.sandbox.createdAt > 5 * 60_000)) { await call('DELETE', `/v2/sandboxes/${box}`, null, '&projectId={project}'); made = null }
  made ??= await call('POST', '/v4/sandboxes', {
    name: box, image: IMAGE, resources: { vcpus: 1, memory: 2048 }, ports: [3000], timeout: DAY, region: REGION, persistent: false,
    env: { CRM_HOST: 'vercel', CRM_DOORS: 'team', CRM_CLIENT_IP: 'x-homou-ip', CRM_DATA_DIR: '/tmp/homou-data', CRM_HOST_KEY, CRM_MASTER_KEY, HOMOU_SUPABASE, HOMOU_DOOR: SECRET, HOMOU_ADDRESS: ADDRESS, HOMOU_BOX: box, HOMOU_VERSION: VERSION, HOMOU_APP: ADDRESS + APP },
    // Somebody else was quicker, or only the answer got lost.
  }).catch(async err => { const there = await find(); if (there) return there; throw err })
  const to = `/v2/sandboxes/sessions/${made.session.id}/cmd`
  if (!(await call('GET', to)).commands.length) await call('POST', to, { command: 'node', args: ['-e', BOOT], env: { HOMOU_URL: made.routes.find(r => r.port === 3000).url } })
  return box
}
/** Machines that are not the CRM any more. They cost money. */
async function tidy(call, now) {
  const { sandboxes } = await call('GET', '/v2/sandboxes', null, '&project={project}&namePrefix=homou-&sortBy=name&limit=50')
  for (const s of sandboxes) if (s.name !== now.box && (s.name !== `homou-${now.epoch + 1}` || Date.now() - s.createdAt > 10 * 60_000) && Date.now() - now.since > 60_000) await call('DELETE', `/v2/sandboxes/${s.name}`, null, '&projectId={project}').catch(err => { if (err.status !== 404) throw err })
}
/** Once a minute: is it there, is it getting old, and is anything left over? A machine lives for a day at most, so a new one takes over at night. */
async function look(call) {
  const now = await read()
  if (!now) return { nothing: true }
  if (now.home) { await tidy(call, { ...now, box: null }); return { home: true } }
  if (!await really(now.url)) return { starts: await start(call, now) }
  await tidy(call, now)
  const age = Date.now() - now.since, hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE || 'UTC', hour: 'numeric', hourCycle: 'h23' }).format())
  if (age > 22 * HOUR || (age > 4 * HOUR && hour === 3)) return { renews: await start(call, now) }
  return { fine: true }
}

async function answer(request) {
  const url = new URL(request.url), said = request.headers.get('authorization'), what = url.searchParams.get('do')
  // Passes on an answer that takes long. Only the middleware can ask for it.
  if (what === 'pass' && SECRET && request.headers.get('x-homou-door') === SECRET) {
    const headers = new Headers(request.headers), to = headers.get('x-homou-to')
    for (const name of ['host', 'connection', 'content-length', 'transfer-encoding', 'x-homou-to', 'x-vercel-oidc-token']) headers.delete(name)
    const res = await fetch(to, { method: request.method, headers, body: request.body, duplex: 'half', redirect: 'manual', signal: request.signal })
    return new Response(res.body, { status: res.status, headers: res.headers })
  }
  if (CRON_SECRET && said === `Bearer ${CRON_SECRET}`) return json(await look(vercel(request)))
  if (!SECRET || said !== `Bearer ${SECRET}`) return new Response(null, { status: 404 })
  const call = vercel(request)
  if (what === 'where') {
    const now = await read()
    if (now?.home) return json({ url: null, home: true })
    if (now && await really(now.url)) return json({ url: now.url })
    if (now) await start(call, now)
    return json({ url: null })
  }
  // The owner's computer says that everything is there again. From now on nothing runs here and nothing is paid for, until the program is put up once more. What the machine kept stays in Supabase.
  if (what === 'home' && request.method === 'POST') {
    const now = await read(), there = now && !now.home && await really(now.url)
    // Another computer with an old copy of the data may ask as well.
    if (there?.needed) return json({ home: false })
    if (now && !now.home && there?.needed !== false) { if (!there) await start(call, now); return json({ error: 'It does not answer yet', code: 'door' }, 503) }
    if (now) {
      const { n, ...note } = now
      if (!now.home && !await rpc('sync_online_swap', { n, value: JSON.stringify({ ...note, free: true, home: true }) })) return json({ error: 'It was just changed', code: 'door' }, 503)
      await tidy(call, { ...now, box: null, since: 0 })
    }
    return json({ home: true })
  }
  // After the program was put up, the first time or as an update. The new one takes over from the one that runs.
  if (what === 'renew') return json({ box: await start(call, await read()) })
  if (what === 'state') { const now = await read(); return json({ door: DOORS, now: now && { epoch: now.epoch, version: now.version, box: now.box, since: now.since }, alive: now && await alive(now.url) }) }
  return new Response(null, { status: 404 })
}
export default { fetch: request => answer(request).catch(err => { console.error(err); return json({ error: err.message, code: 'door', status: err.status }, 500) }) }
