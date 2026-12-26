import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const net = vi.hoisted(() => ({ allowLocal: false }))
vi.mock('../server/workflows/address.ts', async original => { const real = await original<{ isPublicAddress: (ip: string) => boolean }>(); return { isPublicAddress: (ip: string) => (net.allowLocal && ip === '127.0.0.1') || real.isPublicAddress(ip) } })
/** Stands in for the GitHub tool on this computer. The real one is never started. */
const gh = vi.hoisted(() => ({ token: '' as string, calls: [] as string[][] }))
vi.mock('node:child_process', async original => ({
  ...await original<object>(),
  execFile: (file: string, args: string[], _: unknown, done: (err: Error | null, out: string) => void) => { gh.calls.push([file, ...args]); if (gh.token) done(null, `${gh.token}\n`); else done(new Error('Command failed: gh auth token ghp_leftover'), '') },
}))

import { eq } from 'drizzle-orm'
import JSZip from 'jszip'
import type { KnowledgeHit, KnowledgeView } from '../shared/ai.ts'
import { saveAgent, startAgent, deleteAgent, getAgent } from '../server/ai/agents.ts'
import { draftReply } from '../server/ai/helpers.ts'
import { saveAiSettings, useFakeModel } from '../server/ai/client.ts'
import type { ModelRequest } from '../server/ai/models.ts'
import { app } from '../server/app.ts'
import { db, knowledge, knowledgeChunks, settings, sqlite } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { blankSecrets, hasSecret, readable, repoName } from '../server/providers/github.ts'
import { fileName, getWeb, parseRobots, takeApart, textAddress, webAddress } from '../server/providers/web.ts'
import { setSetting } from '../server/lib/settings.ts'
import { createContact } from '../server/services/contacts.ts'
import { deleteFile, saveFile } from '../server/services/files.ts'
import { addKnowledge, agentKnowledge, companyKnowledge, cut, cutCode, getKnowledge, knowledgeSettled, listKnowledge, namesCode, pace, refreshDue, removeKnowledge, searchKnowledge, startKnowledge, syncKnowledge, withoutCopies } from '../server/services/knowledge.ts'
import { receiveMessage } from '../server/services/messages.ts'

const req = async (method: string, url: string, body?: unknown) => { const res = await app.request(`http://localhost:4747/api${url}`, { method, headers: { host: 'localhost:4747', 'x-crm': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { door: 'home' }); return { status: res.status, data: await res.json() } }
const pathsOf = (id: string) => db.selectDistinct({ path: knowledgeChunks.path }).from(knowledgeChunks).where(eq(knowledgeChunks.sourceId, id)).all().map(c => c.path)
const read = async (k: KnowledgeView) => { await knowledgeSettled(); return getKnowledge(k.id) }
const para = (about: string) => `<p>${`${about} is explained here in enough words for a reader to call it an article. `.repeat(4)}</p>`

// ---- A small website ----

type Page = { body: string | Buffer; type?: string; status?: number; headers?: Record<string, string> }
let site = '', pages: Record<string, Page> = {}, hits: { path: string; headers: http.IncomingHttpHeaders }[] = []
const server = http.createServer((q, s) => {
  const path = q.url!, p = pages[path]
  hits.push({ path, headers: q.headers })
  if (!p) return s.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not here</h1>')
  if (p.headers?.etag && q.headers['if-none-match'] === p.headers.etag) return s.writeHead(304).end()
  s.writeHead(p.status ?? 200, { 'content-type': p.type ?? 'text/html; charset=utf-8', ...p.headers }).end(p.body)
})
const html = (title: string, main: string, rest = '') => ({ body: `<!doctype html><html><head><title>${title}</title><script>document.title = 'RAN'; fetch('/evil')</script></head><body><nav><a href="/">Menu words</a></nav><main><h1>${title}</h1>${main}</main><footer>Footer words</footer>${rest}</body></html>` })

beforeAll(async () => {
  seed()
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  pace.ms = 0
})
afterAll(() => { server.closeAllConnections(); server.close() })
beforeEach(async () => { await knowledgeSettled(); db.delete(knowledge).run(); pages = {}; hits = []; net.allowLocal = true })

describe('a link', () => {
  it('reads one page without its menus, and never runs its scripts', async () => {
    pages['/refunds'] = html('Refund policy', `${para('A refund')}<h2>How long it takes</h2><ul><li>Cards: five days</li><li>Bank: ten days</li></ul>`)
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/refunds` } }))
    expect(k).toMatchObject({ status: 'ready', title: 'Refund policy', itemCount: 1, error: null })
    const [hit] = searchKnowledge('how long does a refund take')
    expect(hit.text).toContain('## How long it takes\n\n- Cards: five days\n- Bank: ten days')
    expect(hit.text).not.toMatch(/Menu words|Footer words|RAN/)
    expect(hits.map(h => h.path)).toEqual(['/robots.txt', '/refunds'])
    expect(hits[0].headers['user-agent']).not.toMatch(/robin/i)
  })
  it('follows the sitemap below its address, on the same site only', async () => {
    pages['/robots.txt'] = { type: 'text/plain', body: `User-agent: *\nDisallow: /help/private\nSitemap: ${site}/map.xml` }
    pages['/map.xml'] = { type: 'text/xml', body: `<sitemapindex><sitemap><loc>${site}/help.xml</loc></sitemap><sitemap><loc>https://example.org/other.xml</loc></sitemap></sitemapindex>` }
    pages['/help.xml'] = { type: 'text/xml', body: `<urlset>${['/help/start', '/help/billing', '/help/private/x', '/blog/news', '/help/logo.png'].map(p => `<url><loc>${site}${p}</loc></url>`).join('')}<url><loc>https://example.org/help/a</loc></url></urlset>` }
    for (const p of ['/help', '/help/start', '/help/billing', '/help/private/x', '/blog/news']) pages[p] = html(p, para(p))
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/help`, pages: true } }))
    expect([k.status, k.itemCount, k.error]).toEqual(['ready', 3, null])
    expect(pathsOf(k.id).toSorted()).toEqual([`${site}/help`, `${site}/help/billing`, `${site}/help/start`])
    expect(hits.some(h => /private|blog/.test(h.path))).toBe(false)
  })
  it('follows links when there is no sitemap, forgets pages that are gone and leaves unchanged ones alone', async () => {
    pages['/docs/'] = html('Docs', `${para('Docs')}<a href="a">A</a> <a href="/docs/b?sort=new">sorted</a> <a href="/docs/b#top">B</a> <a href="/elsewhere">no</a> <a href="mailto:x@y.z">mail</a>`)
    pages['/docs/a'] = { ...html('Page A', `${para('Apples')}<a href="/docs/c">C</a>`), headers: { etag: '"a1"' } }
    pages['/docs/b'] = html('Page B', para('Bananas'))
    pages['/docs/c'] = html('Page C', para('Cherries'))
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/docs/`, pages: true } }))
    expect(pathsOf(k.id)).toEqual([`${site}/docs/`, `${site}/docs/a`, `${site}/docs/b`, `${site}/docs/c`])
    const ids = () => db.select({ id: knowledgeChunks.id }).from(knowledgeChunks).where(eq(knowledgeChunks.path, `${site}/docs/a`)).all().map(c => c.id), before = ids()
    delete pages['/docs/b']; pages['/docs/c'] = html('Page C', para('Cranberries')); hits = []
    syncKnowledge(k.id); await knowledgeSettled()
    expect(pathsOf(k.id).toSorted()).toEqual([`${site}/docs/`, `${site}/docs/a`, `${site}/docs/c`])
    expect([hits.find(h => h.path === '/docs/a')!.headers['if-none-match'], ids()]).toEqual(['"a1"', before])
    expect([searchKnowledge('cranberries').length, searchKnowledge('cherries').length, searchKnowledge('bananas').length]).toEqual([1, 0, 0])
    // Read by an older version of the CRM: fetched once more, even though nothing changed there.
    setSetting(`knowledge_seen:${k.id}`, { [`${site}/docs/a`]: { etag: '"a1"' } }); hits = []
    syncKnowledge(k.id); await knowledgeSettled(); syncKnowledge(k.id); await knowledgeSettled()
    expect(hits.filter(h => h.path === '/docs/a').map(h => h.headers['if-none-match'])).toEqual([undefined, '"a1"'])
  })
  it('stops at 300 pages and says so', async () => {
    pages['/kb'] = html('KB', para('KB') + Array.from({ length: 320 }, (_, i) => `<a href="/kb/${i}">${i}</a>`).join(' '))
    for (let i = 0; i < 320; i++) pages[`/kb/${i}`] = { type: 'text/plain', body: `Article number ${i} with a few words to read.` }
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/kb`, pages: true } }))
    expect(k).toMatchObject({ status: 'ready', itemCount: 300, error: expect.stringContaining('The first 300') })
  }, 20_000)
  it('reads one version and one language of the same pages, the newest and the main one', async () => {
    const list = ['/docs', '/docs/a', '/docs/b', '/docs/2.x', '/docs/2.x/a', '/docs/2.x/gone', '/docs/3.9.2/a', '/docs/next/b', '/docs/fr/a', '/docs/fr/seulement', '/docs/changelog', '/docs/changelog/2.4', '/docs/hr/onboarding']
    pages['/sitemap.xml'] = { type: 'text/xml', body: `<urlset>${list.toReversed().map(p => `<url><loc>${site}${p}</loc></url>`).join('')}</urlset>` }
    for (const p of list) pages[p] = html(p, para(p))
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/docs`, pages: true } }))
    // A page that only exists in one language is kept, one that only an old version still has is not.
    expect(pathsOf(k.id).map(p => p.slice(site.length)).toSorted()).toEqual(['/docs', '/docs/a', '/docs/b', '/docs/changelog', '/docs/changelog/2.4', '/docs/fr/seulement', '/docs/hr/onboarding'])
    const order = (urls: string[]) => withoutCopies(urls.map(u => new URL(`https://x.test${u}`)), '', new Set()).map(u => u.pathname)
    expect(order(['/v1.9/a', '/v1.10/a', '/v1.10/b', '/v1.9/old'])).toEqual(['/v1.10/a', '/v1.10/b'])
    expect(order(['/de/a', '/en-us/a', '/de/nur'])).toEqual(['/en-us/a', '/de/nur'])
  })
  it('covers what was asked for when it is sent on to a page further down, in the language it picked', async () => {
    const at = async (from: string, to: string, others: string[]) => {
      pages = { [from]: { body: '', status: 302, headers: { location: to } }, [to]: html('Start', para('Start') + others.map(o => `<a href="${o}">x</a>`).join('')) }
      for (const o of others) pages[o] = html(o, para(o))
      const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}${from}`, pages: true } }))
      return pathsOf(k.id).map(p => p.slice(site.length)).toSorted()
    }
    expect(await at('/support', '/support/home', ['/support/solutions/1', '/pricing'])).toEqual(['/support/home', '/support/solutions/1'])
    expect(await at('/hc', '/hc/en-us', ['/hc/en-us/articles/1', '/hc/de/articles/1'])).toEqual(['/hc/en-us', '/hc/en-us/articles/1'])
  })
  it('says so when a single page was given and nothing is below it', async () => {
    pages['/guide/start'] = html('Start', `${para('Start')}<a href="/guide/next-step">Next</a>`)
    expect(await read(addKnowledge({ kind: 'link', config: { url: `${site}/guide/start`, pages: true } }))).toMatchObject({ status: 'ready', itemCount: 1, error: expect.stringMatching(/no pages below this address.*\/guide$/) })
  })
  it('does not take a sign-in page or a list made for robots for knowledge', async () => {
    pages['/team/handbook'] = { body: '', status: 302, headers: { location: '/login?next=/team/handbook' } }
    pages['/login?next=/team/handbook'] = html('Sign in', para('Sign in'))
    expect(await read(addKnowledge({ kind: 'link', config: { url: `${site}/team/handbook` } }))).toMatchObject({ status: 'failed', error: expect.stringContaining('only for people who are signed in') })
    pages['/d'] = html('D', `${para('D')}<a href="/d/llms.txt">x</a><a href="/d/llms-full.txt">x</a><a href="/d/a">x</a>`); pages['/d/a'] = html('A', para('A'))
    for (const p of ['/d/llms.txt', '/d/llms-full.txt']) pages[p] = { type: 'text/plain', body: 'Everything once more. '.repeat(20) }
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/d`, pages: true } }))
    expect(pathsOf(k.id)).toEqual([`${site}/d`, `${site}/d/a`])
  })
  it('asks Google for the text of a document, since the page itself is drawn by a script', () => {
    const id = '1aB_cD-2eF3gH4iJ5kL6mN7oP8qR9sT0uV', text = (u: string) => textAddress(new URL(u)).href
    expect(text(`https://docs.google.com/document/d/${id}/edit?usp=sharing`)).toBe(`https://docs.google.com/document/d/${id}/export?format=html`)
    expect(text(`https://docs.google.com/spreadsheets/d/${id}/edit?gid=12`)).toBe(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=12`)
    expect(text(`https://docs.google.com/presentation/d/${id}/edit`)).toBe(`https://docs.google.com/presentation/d/${id}/export/txt`)
    for (const same of [`https://docs.google.com/document/d/e/2PACX-${id}/pub`, `https://x.test/document/d/${id}/edit`]) expect(text(same)).toBe(same)
    expect(fileName({ headers: { 'content-disposition': `attachment; filename="PriceList.csv"; filename*=UTF-8''Price%20List%202027.csv` } })).toBe('Price List 2027')
    expect(fileName({ headers: {} })).toBeNull()
  })
  it('reads a table and a PDF behind a plain link, under the name they carry', async () => {
    pages['/prices'] = { type: 'text/csv; charset=utf-8', body: 'Plan,Price\nOtter,19\nSeal,49', headers: { 'content-disposition': 'attachment; filename="Price list.csv"' } }
    expect(await read(addKnowledge({ kind: 'link', config: { url: `${site}/prices` } }))).toMatchObject({ status: 'ready', title: 'Price list' })
    expect(searchKnowledge('otter')[0].text).toContain('Plan,Price\nOtter,19')
  })
  it('keeps what is folded away, notes, code, headings and rows, and leaves out menus', async () => {
    const page = (main: string) => takeApart({ what: 'html', data: Buffer.from(`<title>Can I pay by card? | Acme Help</title><body><nav>Menu</nav><main>${main}</main><footer>Foot</footer></body>`), type: 'text/html', url: 'https://x.test/' })
    const { title, text } = await page(`<a href="#main">Skip to content</a><ul>${'\n          '.repeat(20)}<li><a href="/">Home</a></li><li><a href="/pay">Paying</a></li></ul><h1>Can I pay by card?<a href="#x">¶</a></h1><ul><li><a href="#a">On this page</a></li></ul><p>${'Yes, with every card you know of. '.repeat(4)}</p>
      <h3><button aria-expanded="false" aria-controls="p1">Is there a fee?</button></h3><div id="p1" hidden>No, never.</div><div hidden>Cookie words</div>
      <h2><a href="#"><div><div>Refunds</div><div></div></div></a></h2><aside>Note: refunds take five days.</aside><aside><a href="/1">Related one</a> <a href="/2">Related two</a></aside>
      <pre><code>pay --card</code></pre><table><tr><td><p>Visa</p></td><td><p>1%</p></td></tr></table><div><a href="/x">Billing</a><a href="/y">Plans</a></div>`)
    expect(title).toBe('Can I pay by card?')
    expect(text).toMatch(/^# Can I pay by card\?\n/)
    for (const there of ['### Is there a fee?\n\nNo, never.', '## Refunds\n', 'Note: refunds take five days.', 'pay --card', 'Visa | 1%', 'Billing Plans']) expect(text).toContain(there)
    expect(text).not.toMatch(/Skip to|Home|On this page|Cookie words|Related|Menu|Foot/)
  })
  it('says in plain words why a page could not be read', async () => {
    const why = async (path: string, config = {}) => { const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}${path}`, ...config } })); return [k.status, k.error] }
    pages['/app'] = { body: '<html><body><div id="root"></div><script src="/app.js"></script></body></html>' }
    pages['/locked'] = { body: 'no', status: 403 }
    pages['/broken'] = { body: 'no', status: 500 }
    pages['/photo'] = { body: Buffer.from([1, 2, 3]), type: 'image/png' }
    pages['/robots.txt'] = { type: 'text/plain', body: 'User-agent: *\nDisallow: /secret' }
    pages['/secret'] = html('Secret', para('x'))
    expect(await why('/app')).toEqual(['failed', 'This page is drawn by a script, so there is no text to read. Paste the text as a note instead.'])
    expect(await why('/locked')).toEqual(['failed', expect.stringContaining('only for people who are signed in')])
    expect(await why('/missing')).toEqual(['failed', 'There is no page at this address'])
    expect(await why('/broken')).toEqual(['failed', expect.stringContaining('having trouble')])
    expect(await why('/photo')).toEqual(['failed', expect.stringContaining('only a file')])
    expect(await why('/secret')).toEqual(['failed', expect.stringContaining('asks programs not to read')])
    expect(hits.some(h => h.path === '/secret')).toBe(false)
  })
  it('keeps what it knew when the site is down for a while', async () => {
    pages['/a'] = html('Opening hours', para('Monday to Friday'))
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/a` } }))
    pages['/a'] = { body: 'down', status: 503 }
    syncKnowledge(k.id)
    expect(await read(k)).toMatchObject({ status: 'failed', itemCount: 1 })
    expect(searchKnowledge('monday')).toHaveLength(1)
  })
  it('never reaches this computer or its network, also not through a redirect', async () => {
    for (const url of ['http://localhost/x', 'http://192.168.1.1/', 'http://[::1]/', 'file:///etc/passwd', 'http://169.254.169.254/latest', 'https://user:pw@example.com/', 'nonsense']) expect(() => webAddress(url)).toThrow()
    net.allowLocal = false
    await expect(getWeb(site)).rejects.toThrow(/private network/)
    net.allowLocal = true
    pages['/out'] = { body: '', status: 302, headers: { location: 'http://10.0.0.1/admin' } }
    const k = await read(addKnowledge({ kind: 'link', config: { url: `${site}/out` } }))
    expect(k).toMatchObject({ status: 'failed', error: expect.stringContaining('private network') })
    expect((await req('POST', '/knowledge', { kind: 'link', config: { url: 'http://127.0.0.2/' } })).status).toBe(400)
  })
  it('reads a page in another alphabet and one that is only half html', async () => {
    const page = await takeApart({ what: 'html', data: Buffer.from('<title>Caf\xe9</title><p>Ouvert \xe0 huit heures du matin, tous les jours de la semaine.', 'latin1'), type: 'text/html; charset=iso-8859-1', url: 'https://x.test/' })
    expect(page).toMatchObject({ title: 'Café', text: 'Ouvert à huit heures du matin, tous les jours de la semaine.' })
  })
  it('takes pages apart beside the server, so a big one holds nothing up and a tangled one costs only itself', async () => {
    let ticks = 0
    const beat = setInterval(() => { ticks++ }, 20)
    await takeApart({ what: 'html', data: Buffer.from('<p>Some words here.</p>'.repeat(20_000)), type: 'text/html', url: 'https://x.test/' })
    clearInterval(beat)
    expect(ticks).toBeGreaterThan(5)
    await expect(takeApart({ what: 'html', data: Buffer.from('<div>'.repeat(20_000) + 'word '.repeat(50)), type: 'text/html', url: 'https://x.test/' })).rejects.toThrow(/too tangled/)
    expect((await takeApart({ what: 'html', data: Buffer.from('<p>Still here after that, and reading the next page as before.</p>'), type: 'text/html', url: 'https://x.test/' })).text).toContain('Still here')
  }, 20_000)
  it('understands robots.txt the way search engines do', () => {
    const r = parseRobots('User-agent: badbot\nDisallow: /\n\nUser-agent: a\nUser-agent: *\nDisallow: /private/ # no\nAllow: /private/open\nDisallow: /*.pdf$\nCrawl-delay: 2\nSitemap: https://x.test/s.xml')
    const ok = (p: string) => r.allows(new URL(p, 'https://x.test'))
    expect([ok('/'), ok('/private/a'), ok('/private/open/1'), ok('/a.pdf'), ok('/a.pdf?x=1'), r.delayMs, r.sitemaps]).toEqual([true, false, true, false, true, 2000, ['https://x.test/s.xml']])
    expect(parseRobots('User-agent: *\nDisallow:').allows(new URL('https://x.test/a'))).toBe(true)
    // A line that names nobody is not about this reader.
    expect(parseRobots('User-agent:\nDisallow: /\n\nUser-agent: *\nAllow: /').allows(new URL('https://x.test/a'))).toBe(true)
  })
})

describe('a file', () => {
  const file = (name: string, data: string | Buffer) => saveFile({ name, data: Buffer.from(data), folder: 'Knowledge' }).id
  const pdf = (text: string) => { const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`; return `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>` }
  it('reads PDF, Word, text and tables', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Onboarding takes a zebra week.</w:t></w:r></w:p></w:body></w:document>')
    const add = async (name: string, data: string | Buffer) => read(addKnowledge({ kind: 'file', config: { fileId: file(name, data) } }))
    expect(await add('Guide.pdf', pdf('The giraffe plan costs ninety dollars.'))).toMatchObject({ status: 'ready', title: 'Guide.pdf', itemCount: 1 })
    expect(await add('Hello.docx', await zip.generateAsync({ type: 'nodebuffer' }))).toMatchObject({ status: 'ready' })
    expect(await add('prices.csv', `Plan,Monthly price\n${Array.from({ length: 200 }, (_, i) => `Plan number ${i},${i * 10}`).join('\n')}\nWalrus,777`)).toMatchObject({ status: 'ready' })
    expect(searchKnowledge('giraffe')[0]).toMatchObject({ path: 'page 1', title: 'Guide.pdf' })
    expect(searchKnowledge('zebra')[0].text).toBe('Onboarding takes a zebra week.')
    // Without the names of the columns, 777 could be anything.
    expect(searchKnowledge('walrus')[0].text).toMatch(/Plan,Monthly price\n[\s\S]*Walrus,777/)
  }, 20_000)
  it('says what is wrong with one it cannot read', async () => {
    expect(await req('POST', '/knowledge', { kind: 'file', config: { fileId: file('photo.png', 'x') } })).toMatchObject({ status: 400, data: { error: expect.stringContaining('can read PDF, Word') } })
    expect(await read(addKnowledge({ kind: 'file', config: { fileId: file('scan.pdf', pdf('')) } }))).toMatchObject({ status: 'failed', error: expect.stringContaining('made of pictures') })
    expect(await read(addKnowledge({ kind: 'file', config: { fileId: file('old.docx', 'not a zip') } }))).toMatchObject({ status: 'failed', error: expect.stringContaining('could not be opened') })
    const id = file('gone.txt', 'The narwhal rule.'), k = await read(addKnowledge({ kind: 'file', config: { fileId: id } }))
    deleteFile(id); syncKnowledge(k.id)
    expect(await read(k)).toMatchObject({ status: 'failed', error: expect.stringContaining('deleted from Files') })
    expect(searchKnowledge('narwhal')).toHaveLength(1)
  })
})

// ---- A stand-in for GitHub ----

const pad = (s: string | Buffer, n: number) => Buffer.concat([Buffer.from(s), Buffer.alloc(n)]).subarray(0, n)
function tar(files: Record<string, string | Buffer>) {
  const entry = (name: string, body: Buffer, kind = '0') => { const head = Buffer.concat([pad(name, 100), pad('0000644\0', 24), pad(`${body.length.toString(8).padStart(11, '0')} `, 12), pad('', 20), Buffer.from(kind), pad('', 355)]); return Buffer.concat([head, body, Buffer.alloc((512 - (body.length % 512)) % 512)]) }
  const parts = [entry('pax_global_header', Buffer.from('52 comment=abc\n'), 'g'), entry('acme-app-abc/', Buffer.alloc(0), '5')]
  for (const [name, content] of Object.entries(files)) {
    const full = `acme-app-abc/${name}`, body = Buffer.from(content)
    if (full.length > 100) { const line = ` path=${full}\n`, n = line.length + String(line.length + 3).length; parts.push(entry('x', Buffer.from(`${n}${line}`), 'x')) }
    parts.push(entry(full.slice(0, 100), body))
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]))
}
// Keys are put together in this file, so nobody's scanner takes a made-up one for a real one.
const TOKEN = 'github_pat_11AAAAAAA0123456789abcdefgh'
let busy: (() => Response) | null = null
let repo: Record<string, string | Buffer> = {}, commit = 'c1', asked: { method: string; path: string; auth: string | null }[] = []
const realFetch = globalThis.fetch
function github() {
  asked = []; commit = 'c1'
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), auth = new Headers(init.headers).get('authorization')
    if (u.host !== 'api.github.com') return realFetch(url, init)
    asked.push({ method: init.method ?? 'GET', path: u.pathname, auth })
    const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers })
    if (busy) return busy()
    if (u.pathname.startsWith('/repos/open/lib')) return u.pathname.endsWith('/contents/') ? json([{ name: 'src', type: 'dir' }]) : /commits/.test(u.pathname) ? new Response(commit) : /tarball/.test(u.pathname) ? new Response(tar({ 'src/a.ts': 'const okapi = 1' })) : json({ default_branch: 'main' })
    if (!auth) return json({ message: 'Not Found' }, 404)
    if (auth !== `Bearer ${TOKEN}` && auth !== 'Bearer gho_fromthemactool0000000000') return json({ message: 'Bad credentials' }, 401)
    if (u.pathname === '/user') return json({ login: 'octo' })
    if (u.pathname === '/user/repos') return json([{ full_name: 'acme/app', private: true, description: 'The product', pushed_at: '2026-12-01T00:00:00Z' }, { full_name: 'acme/site', private: false, description: null, pushed_at: '2026-11-01T00:00:00Z' }])
    if (u.pathname === '/repos/acme/app') return json({ default_branch: 'main' })
    if (u.pathname === '/repos/acme/app/contents/') return json([{ name: 'src', type: 'dir' }, { name: 'node_modules', type: 'dir' }, { name: 'README.md', type: 'file' }])
    if (u.pathname === '/repos/acme/app/commits/main') return new Response(commit)
    if (u.pathname === `/repos/acme/app/tarball/${commit}`) return new Response(tar(repo))
    return json({ message: 'Not Found' }, 404)
  })
}

describe('a GitHub repository', () => {
  beforeEach(() => { github(); gh.token = ''; gh.calls = [] })
  afterAll(() => vi.unstubAllGlobals())
  const connect = () => req('POST', '/knowledge/github/connect', { mode: 'token', token: TOKEN })
  const long = `${'packages/very-long-folder-name-that-goes-on/'.repeat(3)}deep.ts`

  it('keeps the token encrypted, never gives it back, and only ever asks', async () => {
    expect((await req('POST', '/knowledge/github/connect', { mode: 'token', token: 'my password' })).data.error).toContain('not a whole GitHub token')
    expect(asked).toEqual([])
    expect((await req('POST', '/knowledge/github/connect', { mode: 'token', token: `${TOKEN}x` })).status).toBe(409)
    const { data } = await connect()
    expect(data).toMatchObject({ connected: true, login: 'octo', viaMac: false })
    expect(data.tokenUrl).toContain('contents=read')
    expect(JSON.stringify([data, db.select().from(settings).all()])).not.toContain(TOKEN)
    expect((await req('GET', '/knowledge/github/repos?search=prod')).data.map((r: { name: string }) => r.name)).toEqual(['acme/app'])
    expect((await req('GET', '/knowledge/github/folders?repo=acme/app')).data).toEqual(['src'])
    expect((await req('GET', '/knowledge/github/folders?repo=../user')).status).toBe(400)
    repo = { 'src/a.ts': 'export const a = 1' }
    await read(addKnowledge({ kind: 'repo', config: { repo: 'acme/app' } }))
    expect([...new Set(asked.map(a => a.method))]).toEqual(['GET'])
  })
  it('asks the GitHub tool each time, stores nothing of it, and says so when it is signed out', async () => {
    gh.token = 'gho_fromthemactool0000000000'
    expect((await req('POST', '/knowledge/github/connect', { mode: 'mac' })).data).toMatchObject({ connected: true, viaMac: true })
    await req('GET', '/knowledge/github/folders?repo=acme/app')
    expect(gh.calls).toEqual([['gh', 'auth', 'token', '--hostname', 'github.com'], ['gh', 'auth', 'token', '--hostname', 'github.com']])
    expect(JSON.stringify(db.select().from(settings).all())).not.toMatch(/gho_|github_token/)
    gh.token = ''
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { status, data } = await req('GET', '/knowledge/github/folders?repo=acme/app')
    expect([status, data.error]).toEqual([409, expect.stringContaining('gh auth login')])
    expect([JSON.stringify(data), ...quiet.mock.calls.flat().map(String)].join()).not.toContain('ghp_leftover')
    quiet.mockRestore()
    expect((await req('POST', '/knowledge/github/disconnect')).data).toMatchObject({ connected: false, login: null })
  })
  it('reads a public repository without any sign-in, by the address people paste', async () => {
    await req('POST', '/knowledge/github/disconnect'); asked = []
    for (const same of ['open/lib', 'https://github.com/open/lib', 'github.com/open/lib.git', 'git@github.com:open/lib.git', 'https://github.com/open/lib/tree/main/src?tab=x#y']) expect(repoName(same)).toBe('open/lib')
    for (const no of ['lib', 'https://gitlab.com/a/b', '../user', 'a b/c']) expect((await req('POST', '/knowledge', { kind: 'repo', config: { repo: no } })).status).toBe(400)
    expect((await req('GET', '/knowledge/github/folders?repo=https%3A%2F%2Fgithub.com%2Fopen%2Flib')).data).toEqual(['src'])
    const k = await read(addKnowledge({ kind: 'repo', config: { repo: 'https://github.com/open/lib' } }))
    expect(k).toMatchObject({ status: 'ready', title: 'open/lib', itemCount: 1, config: { repo: 'open/lib' } })
    expect([searchKnowledge('okapi', { only: 'code' }).length, asked.every(a => a.auth === null)]).toEqual([1, true])
    // One that nobody can see looks the same as one that is not there.
    expect(await req('GET', '/knowledge/github/folders?repo=acme/app')).toMatchObject({ status: 404, data: { error: expect.stringContaining('no public repository') } })
    expect(await req('GET', '/knowledge/github/repos')).toMatchObject({ status: 409, data: { code: 'not_connected' } })
    await connect(); await req('GET', '/knowledge/github/folders?repo=open/lib')
    expect(asked.at(-1)!.auth).toBe(`Bearer ${TOKEN}`)
  })
  it('tells a limit from a repository that is gone', async () => {
    await connect()
    const why = async (headers: Record<string, string>, message = 'x', status = 403) => { busy = () => new Response(JSON.stringify({ message }), { status, headers }); const { status: s, data } = await req('GET', '/knowledge/github/folders?repo=acme/app'); busy = null; return [s, data.error] }
    expect(await why({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 590) })).toEqual([429, 'GitHub asks us to wait 10 min before asking again'])
    expect(await why({ 'retry-after': '120', 'x-ratelimit-remaining': '4000' })).toEqual([429, 'GitHub asks us to wait 2 min before asking again'])
    expect(await why({ 'x-ratelimit-remaining': '4000' }, 'You have exceeded a secondary rate limit')).toEqual([429, 'GitHub asks us to wait a little before asking again'])
    expect(await why({ 'x-ratelimit-remaining': '4000' }, 'Resource not accessible')).toEqual([404, expect.stringContaining('may not see it')])
  })
  it('keeps the code worth reading, with the secrets blanked out', async () => {
    await connect()
    repo = {
      'README.md': '# App\n\nResets are sent by mail.', 'src/reset_password.ts': 'export function resetPassword(email: string) {\n  return sendMail(email)\n}\nconst apiKey = "sk-ant-api03-abcdefghijklmnop"\n', [long]: 'export const deep = true',
      '.env': 'STRIPE=sk_' + 'live_1234567890abcdefghij', '.env.local': 'A=b', 'config/credentials.json': '{}', 'deploy.pem': 'x', 'package-lock.json': '{}', 'dist/app.js': 'x', 'src/logo.png': 'x', 'src/blob.txt': Buffer.from([1, 0, 2]), 'src/huge.ts': 'x'.repeat(301 * 1024), 'src/empty.ts': '',
    }
    const k = await read(addKnowledge({ kind: 'repo', config: { repo: 'acme/app' } }))
    expect(k).toMatchObject({ status: 'ready', title: 'acme/app', itemCount: 3, config: { branch: 'main', commit: 'c1' } })
    expect(k.config.skipped).toBeGreaterThan(7)
    expect(pathsOf(k.id).toSorted()).toEqual(['README.md', long, 'src/reset_password.ts'].toSorted())
    expect(sqlite.prepare("select group_concat(text) t from knowledge_chunks").get()).toMatchObject({ t: expect.not.stringMatching(/sk-ant|sk_live/) })
    // Said the way a person says it.
    expect(searchKnowledge('reset password', { only: 'code' })[0]).toMatchObject({ path: 'src/reset_password.ts', line: 1, text: expect.stringContaining('const apiKey = "[removed]"') })
  })
  it('only reads the folders that were chosen, and only again when there is a new commit', async () => {
    await connect()
    repo = { 'src/a.ts': 'const alpaca = 1', 'docs/b.md': 'bison', 'src2/c.ts': 'camel' }
    const k = await read(addKnowledge({ kind: 'repo', config: { repo: 'acme/app', folders: ['src'] } })), downloads = () => asked.filter(a => /tarball/.test(a.path)).length
    expect([pathsOf(k.id), downloads()]).toEqual([['src/a.ts'], 1])
    syncKnowledge(k.id); await knowledgeSettled()
    expect(downloads()).toBe(1)
    commit = 'c2'; repo = { 'src/d.ts': 'const dingo = 1' }
    refreshDue(Date.now() + 25 * 3_600_000); await knowledgeSettled()
    expect([pathsOf(k.id), downloads(), getKnowledge(k.id).config.commit]).toEqual([['src/d.ts'], 2, 'c2'])
    await req('PATCH', `/knowledge/${k.id}`, { config: { folders: [] } }); await knowledgeSettled()
    expect([downloads(), getKnowledge(k.id).config.folders]).toEqual([3, []])
  })
  it('blanks out keys and passwords, and leaves code that only talks about them', () => {
    const gone = [
      'AWS_KEY=AKIAIOSFODNN7EXAMPLE', 'const t = "ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789"', 'postgres://app:hunter2pass@db.internal/x', 'password: "correct horse"', "db_password = 'S3cretValue'", 'DB_PASSWORD=hunter2hunter2', 'export API_TOKEN=abc123def456', '  secret_key: 9f8e7d6c5b4a',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abc', '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----', 'const hash = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"', 'AIza' + 'SyA1234567890abcdefghijklmnopqrstuv', 're_AbCd1234_AbCdEfGhIjKlMnOpQrSt',
    ]
    for (const line of gone) expect([line, blankSecrets(line)]).toEqual([line, expect.stringContaining('[removed]')])
    expect(blankSecrets('postgres://app:hunter2pass@db.internal/x')).toBe('postgres://app:[removed]@db.internal/x')
    for (const line of ['const token = await getToken(user)', 'password: z.string().min(8)', 'apiKey: process.env.API_KEY', 'if (!password) throw new Error("Enter your password to go on")', 'token: string', "import x from 'components/settings/password-field-with-a-long-name'", 'const url = `https://${host}/reset`']) expect(blankSecrets(line)).toBe(line)
    expect([hasSecret('Our office is at https://acme.com/contact'), hasSecret('use sk_' + 'live_1234567890abcdefghij')]).toEqual([false, true])
    expect(['src/a.ts', 'Dockerfile', '.env.example', 'a/id_rsa', 'x/secrets.yml', 'node_modules/a.js', 'yarn.lock', 'app.min.js', 'src/tokens.ts'].map(f => readable(f, 10))).toEqual([true, true, false, false, false, false, false, false, true])
  })
})

describe('who knows what', () => {
  let seen: ModelRequest[] = []
  type Script = (use: (name: string, args?: object) => Promise<string>) => Promise<void>
  const claude = (script: Script = async () => {}) => { seen = []; useFakeModel(async r => { seen.push(r); await script(async (name, args = {}) => { const t = r.tools?.find(x => x.name === name); return t ? (await t.run(args)).text : 'NOT OFFERED' }); return { text: 'ok' } }) }
  const agent = (name: string, more = {}) => getAgent(saveAgent(null, { name, instructions: 'Help.', ...more }).id)
  const run = async (a: ReturnType<typeof agent>, script: Script) => { claude(script); await startAgent(a, { why: 'Test.', outside: false, byHand: true, depth: 0 }).finished; return seen[0] }
  beforeEach(() => { saveAiSettings({ mode: 'signin', paused: false }); github() })
  afterAll(() => vi.unstubAllGlobals())

  it('gives the company notes to every agent, and its own sources only to the agent they belong to', async () => {
    const [a, b] = [agent('Support'), agent('Sales')]
    addKnowledge({ title: 'Prices', body: 'The starter plan is $99.' })
    addKnowledge({ title: 'Ticket rules', body: 'Escalate after two flamingos.', agentIds: [a.id] })
    addKnowledge({ title: 'Long read', body: `Everything about pelicans. ${'More of it. '.repeat(700)}`, agentIds: [a.id] })
    const said: string[] = [], look: Script = async use => { for (const query of ['flamingos', 'starter plan', 'pelicans']) said.push(await use('search_knowledge', { query })) }
    const forA = await run(a, look), forB = await run(b, look)
    expect(forA.system).toContain('starter plan is $99'); expect(forB.system).toContain('starter plan is $99')
    expect(forA.system).toContain('two flamingos'); expect(forB.system).not.toMatch(/flamingos|Long read/)
    // A long note is only named, so it does not fill every prompt.
    expect([forA.system.includes('"Long read", a note'), forA.system.includes('Everything about pelicans')]).toEqual([true, false])
    expect(said.map(s => !s.startsWith('Nothing'))).toEqual([true, true, true, false, true, false])
    expect(searchKnowledge('flamingos')).toHaveLength(1)
    expect((await req('GET', `/knowledge?agentId=${b.id}`)).data.map((k: KnowledgeView) => k.title)).toEqual(['Prices'])
    deleteAgent(a.id)
    expect(listKnowledge().map(k => k.title)).toEqual(['Prices'])
  })
  it('can be shared, switched off, and removed with a way back', async () => {
    const [a, b] = [agent('A'), agent('B')], k = addKnowledge({ title: 'Rule', body: 'Tapirs only.', agentIds: [a.id] }), finds = (agentId: string) => searchKnowledge('tapirs', { agentId }).length
    expect([finds(a.id), finds(b.id)]).toEqual([1, 0])
    await req('PATCH', `/knowledge/${k.id}`, { agentIds: [a.id, b.id] }); expect(finds(b.id)).toBe(1)
    await req('PATCH', `/knowledge/${k.id}`, { enabled: false }); expect([finds(b.id), searchKnowledge('tapirs').length]).toEqual([0, 0])
    await req('PATCH', `/knowledge/${k.id}`, { enabled: true, body: 'Okapis only.' }); expect([finds(b.id), searchKnowledge('okapi').length]).toEqual([0, 1])
    removeKnowledge(k.id)
    expect([listKnowledge(), searchKnowledge('okapi'), (await req('GET', `/knowledge?agentId=${a.id}`)).data]).toEqual([[], [], []])
    await req('PATCH', `/knowledge/${k.id}`, { agentIds: null }); expect(searchKnowledge('okapi', { companyOnly: true })).toHaveLength(1)
    removeKnowledge(k.id); refreshDue(Date.now() + 3_600_000); expect(getKnowledge(k.id)).toBeTruthy()
    refreshDue(Date.now() + 25 * 3_600_000); expect(() => getKnowledge(k.id)).toThrow()
    expect(sqlite.prepare("select count(*) n from knowledge_fts where knowledge_fts match 'okapis'").get()).toEqual({ n: 0 })
  })
  it('does not read the same address twice, and lets one more agent use it', async () => {
    const [a, b] = [agent('A'), agent('B')]
    pages['/x'] = html('X', para('Ibex'))
    const one = addKnowledge({ kind: 'link', config: { url: `${site}/x` }, agentIds: [a.id] }), two = addKnowledge({ kind: 'link', config: { url: `${site}/x` }, agentIds: [b.id] })
    expect([two.id, two.agentIds]).toEqual([one.id, [a.id, b.id]])
  })
  it('only offers code to an agent that has a repository, and holds back a message that names it', async () => {
    repo = { 'src/billing/refund.ts': 'export const REFUND_DAYS = 30\n// The quokka rule\n' }
    await req('POST', '/knowledge/github/connect', { mode: 'token', token: TOKEN })
    const a = agent('Support', { tools: [{ name: 'send_sms', mode: 'auto' }] }), b = agent('Sales'), c = createContact({ name: 'Maya', phone: '+14155550177' }), said: string[] = []
    await read(addKnowledge({ kind: 'repo', config: { repo: 'acme/app' }, agentIds: [a.id] }))
    await run(b, async use => { said.push(await use('search_code', { query: 'refund days' })) })
    const asked = await run(a, async use => {
      said.push(await use('search_code', { query: 'refund days' }), await use('read_code', { path: 'refund.ts' }), await use('read_code', { path: 'src/billing' }), await use('read_code', { path: 'nope.ts' }), await use('search_knowledge', { query: 'quokka' }))
      for (const body of ['You have 30 days to ask for your money back.', 'See src/billing/refund.ts for the rule.', 'It is in refund.ts', '```\nconst x = 1\n```', 'Log in with sk_' + 'live_1234567890abcdefghij']) said.push(await use('send_sms', { contactId: c.id, body }))
    })
    expect(said.map(s => s.split('\n')[0].slice(0, 40))).toEqual(['NOT OFFERED', ...Array.from({ length: 3 }, () => expect.stringContaining('from_outside')), expect.stringContaining('There is no file nope.ts'), expect.stringContaining('Nothing in the knowledge'), expect.stringMatching(/^(Practice|Sent)/), ...Array.from({ length: 4 }, () => expect.stringContaining('Not done yet'))])
    expect(said[2]).toContain('1: export const REFUND_DAYS = 30')
    expect(asked.system).toMatch(/the code in acme\/app[\s\S]*Never give them the name of a file/)
    expect([namesCode('Mail us at help@acme.test or open acme.com.', a.id), namesCode('refund.ts', b.id)]).toEqual([false, false])
  })
  it('uses the pages the company shares in a suggested reply, but no code and nothing of one agent', async () => {
    const a = agent('A'), c = createContact({ name: 'Ann', email: 'ann@example.com' })
    pages['/cancel'] = html('Cancelling', '<p>You can cancel a booking until the night before. After that the wombat fee applies, which is half of the price.</p>')
    await read(addKnowledge({ kind: 'link', config: { url: `${site}/cancel` } }))
    addKnowledge({ title: 'Secret of A', body: `Cancel for free, says the lemur. ${'x '.repeat(4000)}`, agentIds: [a.id] })
    receiveMessage({ channel: 'email', from: c.email!, body: 'Can I still cancel?', provider: 'practice', providerId: 'k1' })
    claude(); await draftReply({ contactId: c.id, channel: 'email' }).catch(() => {})
    expect(seen[0].prompt).toMatch(/<from_outside who="Cancelling[\s\S]*wombat fee/)
    expect(seen[0].prompt).not.toMatch(/lemur|search_knowledge/)
    expect(companyKnowledge()).toContain('"Cancelling", 1 web page')
    expect(agentKnowledge(a.id)).toContain('"Secret of A", a note')
  })
  it('picks up reading where it stopped, and makes old notes searchable', async () => {
    pages['/y'] = html('Y', para('Yaks'))
    const link = db.insert(knowledge).values({ kind: 'link', title: 'x', status: 'working', config: { url: `${site}/y` } }).returning().get()
    db.insert(knowledge).values({ title: 'Old note', body: 'Written before: the capybara clause.' }).run()
    startKnowledge(); await knowledgeSettled()
    expect([getKnowledge(link.id).status, searchKnowledge('capybara').length]).toEqual(['ready', 1])
  })
})

describe('pieces and finding them', () => {
  it('cuts at headings and paragraphs, loses nothing, and keeps line numbers of code', () => {
    const text = `# One\n\n${'First part. '.repeat(60)}\n\n# Two\n\n${'Second part. '.repeat(60)}\n\n${'x'.repeat(3000)}`, parts = cut(text)
    expect(parts.every(p => p.length <= 1200)).toBe(true)
    expect(parts.some(p => p.startsWith('# Two'))).toBe(true)
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
    const code = Array.from({ length: 200 }, (_, i) => (i % 25 === 24 ? '' : `line ${i + 1}`)).join('\n'), pieces = cutCode(code)
    expect(pieces.map(p => p.text).join('\n')).toBe(code)
    for (const p of pieces) expect(code.split('\n')[p.line - 1]).toBe(p.text.split('\n')[0])
  })
  it('puts the page that is about it first, joins what stands next to it, and copes with any question', () => {
    addKnowledge({ title: 'Shipping', body: Array.from({ length: 6 }, (_, i) => `## Part ${i}\n\n${i === 3 ? 'We send parcels to Norway by boat. ' : ''}${'Filler words here. '.repeat(50)}`).join('\n\n') })
    addKnowledge({ title: 'Other', body: 'Parcels, boats and Norway are words that also show up here. Norway is nice.' })
    addKnowledge({ title: 'Norway', body: 'All about the north.' })
    const found = searchKnowledge('Do you ship to Norway?')
    expect(found[0].title).toBe('Norway')
    expect(found.find(h => h.title === 'Shipping')!.text).toMatch(/## Part 2[\s\S]*Norway by boat[\s\S]*## Part 4/)
    for (const q of ['"', 'a OR b AND (', '*', '', 'NEAR(', 'the', "what's \"up\"?", '日本語']) expect(() => searchKnowledge(q)).not.toThrow()
  })
  it('shows what a question finds in the pages and in the code, also when the code has much more of it', async () => {
    repo = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`src/quokka${i}.ts`, 'const quokka = "quokka quokka quokka"'])); github()
    await req('POST', '/knowledge/github/connect', { mode: 'token', token: TOKEN }); await read(addKnowledge({ kind: 'repo', config: { repo: 'acme/app' } }))
    addKnowledge({ kind: 'note', title: 'Animals', body: `${'Many other words about something else. '.repeat(20)} The quokka smiles.` })
    expect((await req('GET', '/knowledge/search?q=quokka')).data.map((h: KnowledgeHit) => h.kind)).toEqual(['note', 'repo', 'repo'])
  })
  it('leaves the tests and old database changes of a repository for last', async () => {
    repo = { 'src/tests/refund.test.ts': 'refund refund refund refund', 'src/migrations/0001_refund.ts': 'refund refund refund', 'src/billing.ts': `${'const other = 1\n'.repeat(30)}function refund() {}` }; github()
    await req('POST', '/knowledge/github/connect', { mode: 'token', token: TOKEN }); await read(addKnowledge({ kind: 'repo', config: { repo: 'acme/app' } }))
    expect(searchKnowledge('refund', { only: 'code' }).map(h => h.path)[0]).toBe('src/billing.ts')
  })
  it('shows its pages one by one', async () => {
    const k = addKnowledge({ title: 'Note', body: 'Hello there.' })
    expect((await req('GET', `/knowledge/${k.id}/pages`)).data).toEqual([{ path: '', title: 'Note', size: 12 }])
    expect((await req('GET', `/knowledge/${k.id}/page?path=`)).data).toMatchObject({ text: 'Hello there.' })
    expect((await req('GET', `/knowledge/search?q=hello`)).data as KnowledgeHit[]).toMatchObject([{ source: 'Note', kind: 'note' }])
    expect((await req('GET', '/ai/knowledge')).status).toBe(404)
  })
})
