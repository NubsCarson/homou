/** Things that only a computer has. Whatever would use one says so in plain words before it gets here (server/host, shared/needs.ts). */
const no = (what: string) => () => { throw new Error(what) }
const program = 'Programs cannot be started where the CRM runs online.', claude = 'The Claude sign-in of a computer cannot be used online. Paste an API key instead.'
// node:child_process
export const execFile = (...args: any[]) => { const done = args.at(-1); if (typeof done !== 'function') throw new Error(program); queueMicrotask(() => done(Object.assign(new Error(program), { code: 'ENOENT' }), '', '')) }
export const spawn = no(program)
// @anthropic-ai/claude-agent-sdk
export const createSdkMcpServer = no(claude), tool = no(claude)
export const query = () => ({ accountInfo: async () => no(claude)(), close() {}, [Symbol.asyncIterator]: () => ({ next: async () => no(claude)() }) })
// @hono/node-server/serve-static: Cloudflare hands out the screens itself, before the CRM is asked.
export const serveStatic = () => (_c: unknown, next: () => Promise<void>) => next()
