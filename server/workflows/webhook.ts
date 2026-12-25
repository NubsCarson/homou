import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { AppError } from '../lib/errors.ts'
import { isPublicAddress } from './address.ts'

const TIMEOUT = 10_000
const MAX_BYTES = 256 * 1024
const MAX_REDIRECTS = 3
const RETRY_AFTER = [1_000, 4_000]
/** Sending these twice has the same effect as sending them once. */
export const REPEATABLE = ['GET', 'PUT', 'DELETE']
/** Errors from before the other side can have received anything, so any method may try again. */
const NEVER_ARRIVED = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN']

export type WebhookRequest = { method: string; url: string; headers: Record<string, string>; body?: string }
export type WebhookReply = { status: number; body: unknown }

const refuse = (host: string) => new AppError(`${host} is on a private network, and webhooks can only reach the public internet`, { code: 'blocked' })

/** Checks every address the name points to, and the connection then uses exactly the ones that were checked. */
const lookup: net.LookupFunction = (hostname, options, done) => {
  dns.lookup(hostname, { ...options, all: true }, (err, found) => {
    if (err) return done(err, '', 4)
    if (!found.length || found.some(a => !isPublicAddress(a.address))) return done(refuse(hostname), '', 4)
    if (options.all) done(null, found)
    else done(null, found[0].address, found[0].family)
  })
}

export function checkUrl(input: string): URL {
  const url = URL.canParse(input) ? new URL(input) : null
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new AppError(`"${input}" is not a web address. It should start with https://`)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  // A plain IP address never goes through the lookup above, so it is checked here.
  if (net.isIP(host) ? !isPublicAddress(host) : /(^|\.)localhost\.?$/i.test(host)) throw refuse(host)
  return url
}

function once(url: URL, request: WebhookRequest): Promise<{ status: number; location?: string; type: string; text: string }> {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(TIMEOUT)
    const req = (url.protocol === 'https:' ? https : http).request(url, { method: request.method, headers: { ...request.headers, ...(request.body !== undefined && { 'content-length': Buffer.byteLength(request.body) }) }, lookup, signal, agent: false }, res => {
      const chunks: Buffer[] = []
      let size = 0
      const finish = () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, type: res.headers['content-type'] ?? '', text: Buffer.concat(chunks).toString('utf8').slice(0, MAX_BYTES) })
      res.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
        size += chunk.length
        // It has answered, so a huge reply is cut short rather than treated as a failure.
        if (size > MAX_BYTES) { finish(); res.destroy() }
      })
      res.on('end', finish)
      res.on('error', reject)
    })
    req.on('error', err => reject(signal.aborted ? Object.assign(new Error('no answer within 10 seconds'), { code: 'TIMEOUT' }) : err))
    req.end(request.body)
  })
}

async function follow(request: WebhookRequest) {
  let url = checkUrl(request.url)
  for (let hops = 0; ; hops++) {
    const reply = await once(url, request)
    if (![301, 302, 303, 307, 308].includes(reply.status) || !reply.location) return reply
    if (hops >= MAX_REDIRECTS) throw new AppError(`${url.hostname} redirected too many times`)
    const next = checkUrl(new URL(reply.location, url).href)
    // Headers can hold keys meant only for the first site.
    const headers = next.origin === url.origin ? request.headers : Object.fromEntries(Object.entries(request.headers).filter(([k]) => /^(content-type|accept|user-agent)$/i.test(k)))
    const keep = reply.status >= 307 || request.method === 'GET'
    request = keep ? { ...request, headers } : { method: 'GET', url: next.href, headers }
    url = next
  }
}

export async function callWebhook(request: WebhookRequest): Promise<WebhookReply> {
  const repeatable = REPEATABLE.includes(request.method)
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= RETRY_AFTER.length
    try {
      const reply = await follow(request)
      if (reply.status < 500 || !repeatable || last) return { status: reply.status, body: parse(reply.type, reply.text) }
    } catch (err) {
      if (err instanceof AppError) throw err
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (last || !(repeatable || NEVER_ARRIVED.includes(code))) {
        const host = new URL(request.url).hostname
        const why = code === 'ENOTFOUND' ? 'that address does not exist' : code === 'ECONNREFUSED' ? 'it refused the connection' : (err as Error).message || code
        throw new AppError(`Could not reach ${host}: ${why}`)
      }
    }
    await sleep(RETRY_AFTER[attempt])
  }
}
function parse(type: string, text: string): unknown {
  if (/json/i.test(type) || /^\s*[[{]/.test(text)) try { return JSON.parse(text) } catch { /* not JSON after all */ }
  return text
}
