/**
 * Loaded before a program of the CRM starts: whatever it asks of the outside goes to the internet of tests/whole-world.ts on this computer, under the address it was meant for.
 * So nothing in the program is changed for a test, and nothing leaves this computer.
 */
const real = globalThis.fetch, { INTERNET } = process.env
globalThis.fetch = async (to, init) => {
  const url = new URL(to instanceof Request ? to.url : String(to))
  if (!INTERNET || ['localhost', '127.0.0.1'].includes(url.hostname)) return real(to, init)
  const ask = new Request(to, init), headers = new Headers(ask.headers)
  headers.set('x-internet', url.host)
  return real(`${INTERNET}${url.pathname}${url.search}`, { method: ask.method, headers, body: ask.body, duplex: 'half', redirect: init?.redirect ?? ask.redirect, signal: ask.signal } as RequestInit)
}
