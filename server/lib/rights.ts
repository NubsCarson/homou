import type { Context } from 'hono'
import { matchedRoutes } from 'hono/route'
import { MEMBER_RIGHTS, type MemberLite, type Right, type Role } from '../../shared/team.ts'
import { sqlite } from '../db/index.ts'

/**
 * Who may do what. The first line that fits wins, and no line means nobody. It goes by the address as the routes write it, so every new route
 * needs a line here. A * at the end is this address and everything below it, up to a slash. After a slash it is only what is below.
 *
 * open: without signing in. any: everybody in the team, within what they see. own: it is theirs. home: only at the computer itself.
 * owner, admin: that role, and an owner is an admin too. Everything else is a right from shared/team.ts. a|b: one of them is enough.
 * look: it only reads. asks: AI reads for them, which costs money. raw: an upload, its body is not looked into.
 */
const LINES = `
* /health open
* /in/* open
GET /google/callback open
GET /events any
* /me* any
GET /team any
* /team* admin
POST /assign/check any look
* /assign* give
* /contacts/:id/followers* give
GET /speaker any
GET /account any
PATCH /account admin
* /account/* owner
* /backups* owner
GET /hold any
DELETE /hold owner
* /supabase/* owner
GET /cloud/status any
* /cloud/* owner
GET /setup* any
* /setup* owner
GET /connections any
* /connections/* owner
GET /google/status any
GET /google/open* any
* /google/* owner
GET /phone/status any
GET /phone/from any
GET /phone/recordings/* any
GET /phone/token calls
GET /phone/caller calls
PATCH /phone/lines/:sid admin
POST /phone/dial calls
POST /phone/line calls
* /phone/calls* calls
POST /phone/list/check calls look
* /phone/list calls
GET /phone/results any
POST /phone/results calls
PATCH /phone/results setup
* /phone/* owner
GET /mailboxes any
GET /mailboxes/* any
PATCH /mailboxes/protection admin
PUT /mailboxes/wanted admin
PATCH /mailboxes admin
* /mailboxes/:id* own|admin
GET /leads/app home
POST /leads/app/open home
* /leads/downloads* home
POST /leads/files leads raw
* /leads/* leads
* /knowledge/github* owner
GET /knowledge* any
* /knowledge* setup
* /widget/consent/* any
* /widget* setup
POST /contacts/query any look
POST /contacts/pick any look
POST /contacts/message/check bulk look
* /contacts/message* bulk
POST /contacts/import import
POST /contacts/delete delete
POST /contacts/:id/merge delete
POST /contacts/duplicates/dismiss delete
DELETE /companies/:id delete
DELETE /opportunities/:id delete
POST /conversations/:id/not-a-contact delete
POST /companies/query any look
POST /opportunities/query any look
POST /opportunities/counts any look
POST /messages/fill any look
GET /tags any
POST /tags any
* /tags* setup
GET /fields any
* /fields* setup
GET /values any
* /values* setup
GET /pipelines any
GET /stages* any
* /pipelines* setup
* /templates* any
GET /calendars* any
PATCH /calendars/:id own|setup
PATCH /calendars/google/:id own|setup
* /calendars* setup
GET /reports/today any
* /reports/* reports
POST /dashboards/run reports look
* /dashboards* reports
GET /workflows/contact/:contactId any
GET /workflows/source/:recordId any
GET /workflows automations|bulk
POST /workflows/:id/people bulk
POST /workflows/:id/preview automations look
* /workflows* automations
* /blocklist* automations
GET /ai/status any
POST /ai/connect owner
POST /ai/disconnect owner
PATCH /ai/settings owner
GET /ai/models any
PATCH /ai/models owner
* /ai/companies* owner
* /ai/agents* automations
GET /ai/tools automations
POST /ai/workflow-draft automations asks
* /ai/approvals* any
POST /ai/action ai
POST /ai/runs/* ai
* /ai/threads* ai
POST /ai/* ai asks
GET /ai/* ai
* /contacts* any
* /companies* any
* /opportunities* any
* /tasks* any
* /notes* any
POST /files any raw
* /files* any
* /conversations* any
* /messages* any
* /appointments* any
* /lists* any
GET /activities any
GET /search any
* /notifications* any
* /prefs* any`

export type Rule = { method: string; path: string; rights: string[]; mark?: 'look' | 'asks' | 'raw'; fits: RegExp }
/** `:id` stands for whatever the route calls it. */
const pattern = (path: string) => new RegExp(`^${path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:\w+/g, ':[^/]+').replace(/\/\*$/, '/.+').replace(/\*$/, '(/.*)?')}$`)
export const RULES: Rule[] = LINES.trim().split('\n').map(line => { const [method, path, rights, mark] = line.split(' '); return { method, path, rights: rights.split('|'), mark: mark as Rule['mark'], fits: pattern(path) } })
export const ruleOf = (method: string, path: string): Rule | null => RULES.find(r => (r.method === '*' || r.method === method) && r.fits.test(path)) ?? null

/** The route that will answer. Everything in front of it is there for every method. */
const routeOf = (c: Context) => matchedRoutes(c).find(r => r.method !== 'ALL')
export function ruleFor(c: Context): Rule | null {
  const route = routeOf(c)
  return route?.path.startsWith('/api/') ? ruleOf(route.method, route.path.slice(4)) : null
}

type Person = { id: string; role: Role; status: MemberLite['status']; rights: Partial<Record<Right, boolean>> }
export const can = (who: Pick<Person, 'role' | 'rights'>, right: Right) => who.role === 'owner' || who.role === 'admin' || (who.rights[right] ?? MEMBER_RIGHTS.includes(right)) === true

/** Whose it is, for every line that says `own`. A calendar for several people is nobody's own. */
const WHOSE: Record<string, string> = {
  '/mailboxes/:id*': 'select member_id from mailboxes where id = ?',
  '/calendars/google/:id': 'select m.member_id from google_calendars g join mailboxes m on m.id = g.account_id where g.id = ?',
  '/calendars/:id': `select case json_array_length(team, '$.people') when 1 then json_extract(team, '$.people[0].id') end from calendars where id = ?`,
}
export function owns(who: Pick<Person, 'id'>, rule: Rule, c: Context): boolean {
  let id = c.req.path.split('/')[routeOf(c)!.path.split('/').indexOf(':id')]
  try { id = decodeURIComponent(id) } catch { return false }
  return sqlite.prepare(WHOSE[rule.path]).pluck().get(id) === who.id
}

/** Whether this person may use the route at all. What they see of it is decided in db/eyes.ts. */
export const may = (who: Person, rule: Rule, way: 'home' | 'team', c: Context): boolean => who.status === 'active' && rule.rights.some(r =>
  r === 'any' || r === 'open' || (r === 'home' ? way === 'home' : r === 'owner' ? who.role === 'owner' : r === 'admin' ? who.role === 'owner' || who.role === 'admin' : r === 'own' ? owns(who, rule, c) : can(who, r as Right)))
