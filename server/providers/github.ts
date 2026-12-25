import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline, Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { createGunzip } from 'node:zlib'
import type { GithubStatus } from '../../shared/ai.ts'
import { AppError, needs } from '../lib/errors.ts'
import { otherKey } from '../lib/keys.ts'
import { getSetting, removeSetting, setSecret, setSetting } from '../lib/settings.ts'

/** Reads repositories so AI can look things up in the code. Everything goes through `get` below, which can only ask, so nothing on GitHub can be changed from here. */
const API = 'https://api.github.com'
type Link = { mode: 'mac' | 'token'; login: string }

// ---- Signing in ----

/** An app that was not opened from a terminal does not know where Homebrew puts things. */
const PATHS = [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean)
/** Whether the GitHub tool is here and has been signed in once. Only looks whether the files exist, never what is in them. */
const macAvailable = () => PATHS.some(dir => fs.existsSync(path.join(dir, 'gh'))) && fs.existsSync(path.join(process.env.GH_CONFIG_DIR ?? path.join(os.homedir(), '.config', 'gh'), 'hosts.yml'))
/** Asked for each time it is needed. It is never stored, and an error never carries it along. */
const macToken = () => new Promise<string>((resolve, reject) => {
  execFile('gh', ['auth', 'token', '--hostname', 'github.com'], { env: { ...process.env, PATH: PATHS.join(path.delimiter), GH_PROMPT_DISABLED: '1' }, timeout: 15_000 }, (err, out) => {
    const token = out?.trim()
    if (err || !token) reject(new AppError('The GitHub tool on this computer is not signed in any more. Open Terminal, run "gh auth login", then try again.', { status: 409, code: 'not_connected', data: 'github' }))
    else resolve(token)
  })
})
/** A token that got lost, such as with a restored backup, means it has to be connected again. */
const link = () => { const saved = getSetting<Link>('github'); return saved?.mode === 'token' && !getSetting('github_token') ? null : saved }
/** `open`: a repository everyone can see needs no sign-in, so without one nothing is sent along. */
async function token(open?: boolean): Promise<string | null> {
  const saved = link(), pasted = saved?.mode === 'token' ? getSetting<string>('github_token') : null
  if (saved?.mode === 'mac') return macToken()
  if (!saved && open) return null
  if (!pasted) throw needs('code')
  return pasted
}
/** Opens GitHub with only "read the contents" ticked. */
const TOKEN_URL = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: 'Homou reader', description: 'Lets my CRM read code so AI can look things up. It cannot change anything.', expires_in: '366', contents: 'read' })}`
export const githubStatus = (): GithubStatus => { const saved = link(); return { connected: !!saved, login: saved?.login ?? null, viaMac: saved?.mode === 'mac', macAvailable: macAvailable(), tokenUrl: TOKEN_URL } }

export async function connectGithub(input: { mode: 'mac' } | { mode: 'token'; token: string }): Promise<GithubStatus> {
  // Checked here, so a password pasted by mistake is not sent to anyone.
  if (input.mode === 'token' && !/^(github_pat_|gh[pousr]_)\w{20,}$/.test(input.token)) {
    const other = otherKey(input.token, 'a GitHub token')
    throw new AppError(other ? `${other} A GitHub token starts with github_pat_ or ghp_.` : 'That is not a whole GitHub token. It starts with github_pat_ or ghp_. Copy all of it and paste it again.')
  }
  const { login } = await (await get('/user', { with: input.mode === 'mac' ? await macToken() : input.token })).json() as { login: string }
  if (input.mode === 'token') {
    // Said right here, and not days later when an agent looks something up.
    const [repo] = await (await get('/user/repos?per_page=1&sort=pushed', { with: input.token })).json() as RawRepo[]
    if (repo) await get(`${at(repo.full_name)}/contents/`, { with: input.token }).catch(err => { if (err.data === 403) throw new AppError('This token may not read files. It needs the permission Contents (Read-only). The link has it ticked already.') })
    setSecret('github_token', input.token)
  } else removeSetting('github_token')
  setSetting('github', { mode: input.mode, login } satisfies Link)
  return githubStatus()
}
export function disconnectGithub(): GithubStatus {
  removeSetting('github_token')
  removeSetting('github')
  return githubStatus()
}

// ---- Asking ----

async function get(where: string, o: { accept?: string; with?: string; open?: boolean; stop?: AbortSignal; slow?: number } = {}): Promise<Response> {
  const auth = o.with ?? await token(o.open), late = AbortSignal.timeout(o.slow ?? 30_000)
  let res: Response
  try {
    res = await fetch(`${API}${where}`, { method: 'GET', headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), accept: o.accept ?? 'application/vnd.github+json', 'x-github-api-version': '2026-03-10', 'user-agent': 'Homou-Reader' }, signal: o.stop ? AbortSignal.any([o.stop, late]) : late })
  } catch (err) {
    if (o.stop?.aborted) throw err
    throw new AppError(late.aborted ? 'GitHub took too long to answer. Try again.' : 'GitHub could not be reached. Check the internet connection on this computer.', { status: 503, code: 'offline' })
  }
  if (res.ok) return res
  const said = await res.text().catch(() => '')
  if (res.status === 401) throw new AppError(o.with ? 'GitHub did not accept that sign-in. The token may have ended or been copied halfway.' : 'GitHub no longer accepts this sign-in. Connect it again.', { status: 409, code: 'not_connected', data: 'github' })
  // There are two limits: so many an hour, and too much at once. The second one says how long to wait in another way, or not at all.
  const wait = Number(res.headers.get('retry-after')) * 1000, spent = res.headers.get('x-ratelimit-remaining') === '0', until = wait ? Date.now() + wait : spent ? Number(res.headers.get('x-ratelimit-reset')) * 1000 : 0
  if (res.status === 429 || (res.status === 403 && (spent || wait || /rate limit/i.test(said)))) throw new AppError(`GitHub asks us to wait${until > Date.now() ? ` ${Math.ceil((until - Date.now()) / 60_000)} min` : ' a little'} before asking again${auth ? '' : '. Connect GitHub to be allowed more'}`, { status: 429, code: 'busy' })
  if (res.status === 409) throw new AppError('This repository is empty')
  if (res.status === 403 || res.status === 404) throw new AppError(auth ? 'This repository is gone, or your GitHub sign-in may not see it' : 'There is no public repository at this address. If it is a private one, connect GitHub first.', { status: 404, code: 'not_found', data: res.status })
  throw new AppError(`GitHub had a problem (${res.status}). Try again later.`, { status: 502, code: 'github' })
}

export type Repo = { name: string; private: boolean; description: string | null; updatedAt: number }
type RawRepo = { full_name: string; private: boolean; description: string | null; pushed_at: string | null; updated_at: string; default_branch: string; size: number }
let known: { at: number; login: string | undefined; repos: Repo[] } | null = null
/** Every repository this sign-in can see, last changed first. Kept for a minute, so searching as you type is instant. */
export async function listRepos(search = ''): Promise<Repo[]> {
  if (!known || Date.now() - known.at > 60_000 || known.login !== link()?.login) {
    const repos: Repo[] = []
    for (let page = 1; page <= 10; page++) {
      const rows = await (await get(`/user/repos?per_page=100&sort=pushed&page=${page}`)).json() as RawRepo[]
      repos.push(...rows.map(r => ({ name: r.full_name, private: r.private, description: r.description, updatedAt: Date.parse(r.pushed_at ?? r.updated_at) })))
      if (rows.length < 100) break
    }
    known = { at: Date.now(), login: link()?.login, repos }
  }
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return known.repos.filter(r => words.every(w => `${r.name} ${r.description ?? ''}`.toLowerCase().includes(w))).slice(0, 100)
}
/** "acme/app" out of what people paste: the address of the repository, or of any page in it. */
export function repoName(input: string): string {
  const [owner = '', name = ''] = input.trim().replace(/^(https?:\/\/|ssh:\/\/git@|git@)?(www\.)?github\.com[/:]/i, '').split(/[/?#]/), repo = `${owner}/${name.replace(/\.git$/, '')}`
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(p => /^\.+$/.test(p))) throw new AppError('That is not a repository. It should look like github.com/owner/name.')
  return repo
}
const at = (repo: string) => `/repos/${repoName(repo)}`
/** The folders at the top of a repository, to choose from. */
export async function listFolders(repo: string): Promise<string[]> {
  const rows = await (await get(`${at(repo)}/contents/`, { open: true })).json() as { name: string; type: string }[]
  return rows.filter(r => r.type === 'dir' && !SKIP_DIR.has(r.name)).map(r => r.name)
}
export const whoAmI = async () => (await (await get('/user')).json() as { login: string }).login
/** Reads one ordinary file from the top of a repository, the readme when there is one. Null when there is none. */
export async function readOneFile(repo: string): Promise<{ name: string; size: number } | null> {
  const rows = (await (await get(`${at(repo)}/contents/`)).json() as { name: string; type: string; size: number }[]).filter(r => r.type === 'file' && readable(r.name, r.size))
  const file = rows.find(r => /^readme/i.test(r.name)) ?? rows[0]
  return file ? { name: file.name, size: (await (await get(`${at(repo)}/contents/${encodeURIComponent(file.name)}`, { accept: 'application/vnd.github.raw+json' })).arrayBuffer()).byteLength } : null
}
/** The main branch and its newest commit. */
export async function latest(repo: string, stop?: AbortSignal): Promise<{ branch: string; commit: string }> {
  const { default_branch: branch } = await (await get(at(repo), { open: true, stop })).json() as RawRepo
  return { branch, commit: (await (await get(`${at(repo)}/commits/${encodeURIComponent(branch)}`, { accept: 'application/vnd.github.sha', open: true, stop })).text()).trim() }
}

// ---- Reading the code ----

const SKIP_DIR = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '__pycache__', 'venv', '.venv', 'env', 'Pods', 'DerivedData', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.git', '.idea', '.yarn', '.gradle', '__snapshots__', 'bower_components', '.terraform'])
const SKIP_FILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|gemfile\.lock|cargo\.lock|poetry\.lock|pipfile\.lock|uv\.lock|podfile\.lock|flake\.lock|go\.sum|\.ds_store)$|\.(min\.(js|css)|map|snap|lock|png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|svg|psd|ai|sketch|fig|pdf|docx?|xlsx?|pptx?|zip|gz|tgz|bz2|xz|7z|rar|jar|war|dmg|exe|dll|so|dylib|a|o|class|pyc|wasm|bin|dat|db|sqlite3?|parquet|mp[34]|mov|avi|webm|wav|ogg|flac|woff2?|ttf|otf|eot)$/i
/** Files that are there to hold secrets. They are left out whole, whatever is in them. */
const SECRET_FILE = /(^|\/)(\.env[^/]*|[^/]*\.env|\.npmrc|\.netrc|\.pypirc|\.htpasswd|\.pgpass|\.git-credentials|\.dockercfg|id_(rsa|dsa|ecdsa|ed25519)[^/]*|credentials|(credentials?|secrets?|service[-_]?account[^/]*|client_secret[^/]*)\.(json|ya?ml|toml|ini|txt)|secrets?)$|(^|\/)(\.ssh|\.aws|\.gnupg)\/|\.(pem|key|p12|pfx|p8|jks|keystore|kdbx?|asc|gpg|ovpn|tfstate|tfvars|mobileprovision|crt|cer|der)(\.[^/]*)?$/i
const MAX_FILE = 300 * 1024
export const readable = (file: string, size: number) => size > 0 && size <= MAX_FILE && !file.split('/').slice(0, -1).some(dir => SKIP_DIR.has(dir)) && !SKIP_FILE.test(file) && !SECRET_FILE.test(file)

const GONE = '[removed]'
/** Shapes that only a key has. */
const KEYS = new RegExp([
  String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)`,
  String.raw`\b(sk-ant-|sk-proj-|sk-|xai-|gsk_|pplx-|sk_live_|sk_test_|rk_live_|rk_test_|whsec_|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|npm_|dop_v1_|shpat_|shpss_|sbp_|sb_secret_|vcp_|phx_|phc_|lin_api_|xox[abeoprs]-|xapp-|hf_|r8_|dckr_pat_|ATATT|SG\.|ya29\.|GOCSPX-)[\w.=-]{16,}`,
  String.raw`\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}`, String.raw`\bpat-[a-z]{2}\d-[\w-]{16,}`,
  String.raw`\b(AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b`, String.raw`\bAIza[\w-]{30,}`, String.raw`\bSK[0-9a-f]{32}\b`,
  String.raw`\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*`, String.raw`https://hooks\.slack\.com/services/[\w/]+`, String.raw`https://discord(?:app)?\.com/api/webhooks/[\w/-]+`,
].join('|'), 'g')
/** Every repeat is bounded, because a file can be one line of 300,000 letters. */
const NAMED = String.raw`[\w.-]{0,40}(?:passw(?:or)?d|pwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|encryption[_-]?key|signing[_-]?key|auth[_-]?key|client[_-]?key|credentials?|salt)[\w.-]{0,40}`
const QUOTED = new RegExp(String.raw`(["'\x60]?${NAMED}["'\x60]?\s{0,10}(?::\s{0,10}[\w<>|]{1,40}(?: \| ?[\w<>]{1,40}){0,3}\s{0,10})?(?:[:=]|=>|:=)\s{0,20})(["'\x60])((?:(?!\2)[^\\\n]|\\.){6,})\2`, 'gi')
/** Settings files write them without quotes: DB_PASSWORD=hunter22 */
const PLAIN = new RegExp(String.raw`^([ \t]*(?:-[ \t]+)?(?:export[ \t]+|set[ \t]+)?${NAMED}[ \t]{0,20}[:=][ \t]{0,20})(?!["'\x60$<{[(]|process\.|import\.|env\b|os\.|true\b|false\b|null\b|undefined\b)([^\s"'\x60(){},;]{8,})[ \t]*$`, 'gim')
const IN_URL = /(\b[a-z][a-z\d+.-]{0,20}:\/\/[^\s:/@"'`]{0,200}:)([^\s@/"'`]{3,500})(@)/gi
/** Long and random, inside quotes. Words and file names are not random. */
const RANDOM = /(["'`])([A-Za-z0-9+/_=-]{32,})\1/g
const random = (s: string) => /\d/.test(s) && (/^[0-9a-f]+$/i.test(s) || (/[a-z]/.test(s) && /[A-Z]/.test(s) && !/[/_-][a-z]{3,}[/_-]/.test(s)))
const stands = (v: string) => /^(\$\{|\{\{|<|%\(|process\.env|your[-_ ]|xxx|\*{3}|\.{3}|example|changeme|placeholder)/i.test(v) || /\$\{/.test(v)
/** Blanks out anything that looks like a key or a password. Rather one too many than one too few. */
export const blankSecrets = (text: string) => text.replace(KEYS, GONE).replace(IN_URL, `$1${GONE}$3`)
  .replace(QUOTED, (all, name, q, value) => (stands(value) || value === GONE || /\s\S+\s/.test(value) ? all : `${name}${q}${GONE}${q}`))
  .replace(PLAIN, (all, name, value) => (stands(value) || value === GONE ? all : `${name}${GONE}`)).replace(RANDOM, (all, q, value) => (random(value) ? `${q}${GONE}${q}` : all))
/** Whether a text has something in it that must never leave this computer. */
export const hasSecret = (text: string) => text.search(KEYS) >= 0 || text.search(IN_URL) >= 0

/** The files inside a .tar, one by one. Only the ones `want` says yes to are ever held in memory. */
export async function* untar(stream: AsyncIterable<Uint8Array>, want: (file: string, size: number) => boolean): AsyncGenerator<{ file: string; data: Buffer }> {
  const source = stream[Symbol.asyncIterator]()
  let left: Buffer = Buffer.alloc(0)
  const more = async () => { const next = await source.next(); if (!next.done) left = left.length ? Buffer.concat([left, next.value]) : Buffer.from(next.value); return !next.done }
  const take = async (n: number) => { while (left.length < n) if (!await more()) return null; const out = left.subarray(0, n); left = left.subarray(n); return out }
  const skip = async (n: number) => { while (n > left.length) { n -= left.length; left = Buffer.alloc(0); if (!await more()) return } left = left.subarray(n) }
  const text = (b: Buffer, from: number, length: number) => { const part = b.subarray(from, from + length), end = part.indexOf(0); return part.toString('utf8', 0, end < 0 ? length : end) }
  let long: string | null = null
  try {
    for (;;) {
      const head = await take(512)
      if (!head || head.every(b => b === 0)) return
      const size = parseInt(text(head, 124, 12).trim() || '0', 8) || 0, kind = String.fromCharCode(head[156] || 48), padded = Math.ceil(size / 512) * 512
      // Names over 100 letters come in a small file of their own just before the real one.
      if ((kind === 'x' || kind === 'L') && size < 1_000_000) { const extra = (await take(padded))?.toString('utf8', 0, size) ?? ''; long = kind === 'L' ? extra.replace(/\0.*$/s, '') : /(?:^|\n)\d+ path=([^\n]*)\n/.exec(extra)?.[1] ?? long; continue }
      const prefix = text(head, 345, 155), name: string = long ?? (prefix ? `${prefix}/` : '') + text(head, 0, 100)
      if (kind !== 'g') long = null
      // Everything sits in one folder named after the repository.
      const file = name.split('/').slice(1).join('/')
      if (kind !== '0' || !file || !want(file, size)) { await skip(padded); continue }
      const data = await take(padded)
      if (!data) return
      yield { file, data: Buffer.from(data.subarray(0, size)) }
    }
  } finally { await source.return?.() }
}

/** Every file of the newest version that is worth reading, with secrets blanked out. `skipped` counts the ones left out. */
export async function* readRepo(repo: string, commit: string, folders: string[] = [], count: { skipped: number } = { skipped: 0 }, stop?: AbortSignal): AsyncGenerator<{ file: string; text: string }> {
  const inside = folders.map(f => `${f.replace(/^\/+|\/+$/g, '')}/`).filter(f => f !== '/')
  const res = await get(`${at(repo)}/tarball/${commit}`, { open: true, stop, slow: 10 * 60_000 })
  const unzip = createGunzip()
  pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), unzip, () => { /* the loop below hears about it */ })
  const want = (file: string, size: number) => {
    if (inside.length && !inside.some(f => file.startsWith(f))) return false
    const ok = readable(file, size)
    if (!ok) count.skipped++
    return ok
  }
  for await (const { file, data } of untar(unzip, want)) {
    if (data.subarray(0, 8000).includes(0)) { count.skipped++; continue }
    yield { file, text: blankSecrets(data.toString('utf8').replace(/\r\n?/g, '\n')) }
  }
}
