// A small made-up company on this computer, and the internet as far as its CRM can see it: the project's own stand-ins for Google and Twilio.
import fs from 'node:fs'
import { FOLDER } from './folder.ts'
import { MASTER, type Running } from './start.ts'

type Any = any

export const CLOCK = 'America/Los_Angeles'
export async function world({ people = 2_000 } = {}) {
  const folder = FOLDER
  Object.assign(process.env, { CRM_MASTER_KEY: MASTER, CRM_UNDO_MS: '0', TZ: CLOCK })
  const { FakeGoogle, APP } = await import('../../../tests/google-fake.ts'), { startFakeTwilio, SID, TOKEN } = await import('../../../tests/fake-twilio.ts')
  const { app } = await import('../../../server/app.ts'), { db, sqlite, contacts } = await import('../../../server/db/index.ts'), { seed } = await import('../../../server/db/seed.ts')
  const { accountIds, inAccount, patchState, pointAtFakeGoogle } = await import('../../../server/providers/google-auth.ts'), { useFakeTwilio } = await import('../../../server/providers/twilio-api.ts'), { stopAll } = await import('../../../server/lib/ticker.ts')
  const { setAccount, setSetting } = await import('../../../server/lib/settings.ts'), { newSession } = await import('../../../server/services/sign-in.ts'), { dns } = await import('../../../server/services/mailboxes.ts')
  const { eventsSettled } = await import('../../../server/lib/bus.ts')
  dns.txt = async () => []; dns.mx = async () => []
  const google = await new FakeGoogle().start(), twilio = await startFakeTwilio(), boxes = [google, google.add('kim@acme.test'), google.add('sam@acme.test')]
  twilio.registered = true
  useFakeTwilio(twilio.url)
  pointAtFakeGoogle(google.url, { retryMs: 2, requestMs: 3000, sendMs: 3000, lookupMs: 2, paceMs: 0 })
  seed()
  setAccount({ timezone: CLOCK, ownerName: 'Robin', businessName: 'Robin Studio', ownerEmail: 'robin@example.com' })
  const call = async (method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<Any> => { const r = await app.request(`http://localhost:4747/api${p}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' }), text = await r.text(); let json: Any; try { json = JSON.parse(text) } catch { /* */ } if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${text}`); return json }
  await google.setUp(app)
  for (const box of boxes) { const r = await google.signIn(app, { calendar: box === google }, box); if (r.state !== 'connected') throw new Error(JSON.stringify(r)) }
  const line = twilio.addNumber('+14155550199')
  await call('POST', '/phone/connect', { accountSid: SID, authToken: TOKEN })
  await call('POST', '/phone/use', { sid: line.sid, takeOver: true })
  setSetting('practice_mode', false)
  await eventsSettled()
  stopAll()

  // A year of an ordinary small company, straight into the tables.
  const now = Date.now(), DAY = 86_400_000, id = () => crypto.randomUUID(), some = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)]
  const { conversations, messages, activities, tasks, opportunities, stages, companies, appointments, calendars, notes } = await import('../../../server/db/index.ts')
  const team: (string | null)[] = [null, '', ''], rows = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i)), into = (table: Any, list: Any[]) => { for (let i = 0; i < list.length; i += 50) db.insert(table).values(list.slice(i, i + 50)).run() }
  const { added } = await call('POST', '/team', { people: [{ name: 'Kim', email: 'kim@example.com' }, { name: 'Sam', email: 'sam@example.com' }], mainMailbox: 'team' })
  added.forEach((p: { id: string }, i: number) => { team[i + 1] = p.id })
  sqlite.exec("update members set status = 'active'")
  const firms = rows(Math.ceil(people / 5), i => ({ id: id(), name: `Company ${i + 1}`, createdAt: now - 300 * DAY })), who = rows(people, i => ({ id: id(), firstName: `Person${i}`, lastName: some(['Chen', 'Lopez', 'Bauer', 'Okafor']), email: `person${i}@client.test`, phone: `+1628${String(2_000_000 + i)}`, companyId: firms[i % firms.length].id, assignedId: some(team), createdAt: now - Math.floor(Math.random() * 300 * DAY), lastActivityAt: now - Math.floor(Math.random() * 90 * DAY) }))
  into(companies, firms); into(contacts, who)
  // They have been here for a while, so their old mail is in.
  for (const box of accountIds()) inAccount(box, () => patchState({ historyDoneTo: [now + 1, ''] }))
  const talked = who.slice(0, Math.floor(people * 0.4)), talks = talked.map(c => ({ id: id(), contactId: c.id, lastMessageAt: now - Math.floor(Math.random() * 60 * DAY), lastPreview: 'Sounds good, talk soon', lastChannel: 'email', lastDirection: 'in' }))
  into(conversations, talks)
  into(messages, talks.flatMap((t, i) => rows(10, n => ({ id: id(), conversationId: t.id, contactId: t.contactId, channel: n % 2 ? 'email' : 'sms', direction: n % 3 ? 'out' : 'in', status: n % 3 ? 'delivered' : 'received', subject: n % 2 ? `About the offer ${i}` : null, body: 'Thanks for the call today. Here is what we agreed and what happens next. '.repeat(n % 2 ? 6 : 1), html: n % 2 ? `<p>${'Thanks for the call today. Here is what we agreed and what happens next. '.repeat(6)}</p>` : null, provider: n % 2 ? 'gmail' : 'twilio', source: n % 3 ? 'me' : 'contact', createdAt: t.lastMessageAt - n * 5 * DAY }))))
  into(activities, who.flatMap(c => rows(5, n => ({ id: id(), type: 'note_created', title: 'Note added', contactId: c.id, createdAt: now - n * 9 * DAY }))))
  into(tasks, rows(300, i => ({ id: id(), title: `Call person ${i}`, contactId: who[i % who.length].id, dueAt: now + (i - 200) * DAY / 4, completedAt: i < 200 ? now - DAY : null, createdAt: now - 60 * DAY })))
  const stage = db.select().from(stages).all()
  into(opportunities, rows(200, i => { const s = some(stage); return { id: id(), name: `Deal ${i}`, contactId: who[i % who.length].id, pipelineId: s.pipelineId, stageId: s.id, valueCents: 120_000, status: i % 4 ? 'open' : 'won', createdAt: now - i * DAY } }))
  into(appointments, rows(100, i => ({ id: id(), calendarId: db.select().from(calendars).all()[0].id, contactId: who[i % who.length].id, title: 'Intro call', startAt: now + (i - 80) * DAY, endAt: now + (i - 80) * DAY + 1_800_000, source: 'me' })))
  into(notes, rows(500, i => ({ id: id(), contactId: who[i % who.length].id, body: 'Wants a price by Friday.' })))
  /** Somebody signs in at the object. The way with a password and a code has tests of its own (tests/sign-in.test.ts). */
  const signIn = async (crm: Running, memberId = 'owner') => {
    const { token, row } = newSession(memberId, { device: 'A test', ip: null }), session = row as Record<string, unknown>, names = Object.keys(row), to = (n: string) => n.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)
    await crm.sql(`insert into sessions (${names.map(to)}) values (${names.map(n => (session[n] === null ? 'null' : typeof session[n] === 'number' ? session[n] : `'${session[n]}'`))})`)
    // Nobody gets anywhere without the six digits.
    await crm.sql(`insert into member_logins (member_id, totp) values ('${memberId}', 'made up') on conflict (member_id) do update set totp = 'made up'`)
    const headers = { cookie: `crm=${token}` }
    return (method: string, p: string, body?: unknown, more: Record<string, string> = {}) => crm.call(method, `/api${p}`, body, { ...headers, ...more })
  }
  const to: [RegExp, Any][] = [[/^https:\/\/oauth2\.googleapis\.com/, google.url], [/^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me/, `${google.url}/gmail`], [/^https:\/\/gmail\.googleapis\.com\/upload\/gmail\/v1\/users\/me/, `${google.url}/upload`], [/^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/primary\/events/, `${google.url}/calendar`], [/^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars/, `${google.url}/calendars`], [/^https:\/\/www\.googleapis\.com\/calendar\/v3\/users\/me\/calendarList/, `${google.url}/calendarList`], [/^https:\/\/www\.googleapis\.com\/calendar\/v3\/freeBusy/, `${google.url}/freeBusy`], [/^https:\/\/([\w-]+)\.twilio\.com/, (_: string, sub: string) => `${twilio.url}/${sub}`]]
  const w = { google, twilio, boxes, folder, app, call, sqlite, db, who, team, APP, SID, TOKEN, signIn, eventsSettled, out: 0, unknown: [] as string[], slow: 0, pages: {} as Record<string, string>,
    /** Every request that leaves the object ends here. `slow`: taking a message and answering are two moments, and the tests that end the CRM fall in between. */
    async outside(req: Request): Promise<Response> {
      const rule = to.find(([re]) => re.test(req.url)), body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.from(await req.arrayBuffer())
      w.out++
      if (w.pages[req.url]) return new Response(w.pages[req.url], { headers: { 'content-type': 'text/html' } })
      if (!rule) { w.unknown.push(`${req.method} ${req.url}`); return new Response('nobody there', { status: 503 }) }
      const sends = req.method === 'POST' && (/upload|messages\/send/.test(req.url) || /Messages\.json/.test(req.url)), headers = Object.fromEntries([...req.headers].filter(([k]) => !/^(host|content-length|connection|mf-|cf-|transfer-encoding|accept-encoding)/i.test(k)))
      if (sends && w.slow) await new Promise(r => setTimeout(r, w.slow * Math.random()))
      const res = await fetch(req.url.replace(rule[0], rule[1]), { method: req.method, headers, body, redirect: 'manual' }), data = Buffer.from(await res.arrayBuffer())
      if (sends && w.slow) await new Promise(r => setTimeout(r, w.slow * Math.random()))
      return new Response([204, 304].includes(res.status) ? null : data, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' } })
    },
    async stop() { google.stop(); await twilio.close(); fs.rmSync(folder, { recursive: true, force: true }) },
  }
  return w
}
