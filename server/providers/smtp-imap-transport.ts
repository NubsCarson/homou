import net from 'node:net'
import tls from 'node:tls'
import nodemailer from 'nodemailer'
import type { ImapConfig, SmtpConfig } from '../../shared/campaigns.ts'

/** True on Node (desktop / self-hosted). Replaced by host/cloudflare/smtp.ts (false) in Cloudflare bundles. */
export const SMTP_SUPPORTED = true

export type ImapCursor = { uidValidity?: number; lastUid?: number }
export type ImapFetched = { uid: number; date: number; flags: string[]; raw: Buffer }
export type ImapPollResult = { uidValidity: number; lastUid: number; messages: ImapFetched[] }
export type SmtpSendInput = { from: string; to: string[]; raw: Buffer }

export type FakeTransport = {
  verifySmtp?: (cfg: SmtpConfig, pass: string) => Promise<void>
  sendSmtp?: (cfg: SmtpConfig, pass: string, mail: SmtpSendInput) => Promise<{ messageId: string }>
  verifyImap?: (cfg: ImapConfig, pass: string) => Promise<{ uidValidity: number; uidNext: number }>
  pollImap?: (cfg: ImapConfig, pass: string, cursor: ImapCursor) => Promise<ImapPollResult>
}

let fakeTransport: FakeTransport | null = null
/** Tests only: replaces live network SMTP/IMAP transport. */
export function useFakeSmtpImap(fake: FakeTransport | null) { fakeTransport = fake }

const CONNECT_TIMEOUT = 15_000
const COMMAND_TIMEOUT = 30_000
const INITIAL_POLL_LIMIT = 50
const FETCH_BATCH = 20

function createSmtpTransport(cfg: SmtpConfig, pass: string) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass },
    tls: cfg.rejectUnauthorized === false ? { rejectUnauthorized: false } : undefined,
    connectionTimeout: CONNECT_TIMEOUT,
    greetingTimeout: CONNECT_TIMEOUT,
    socketTimeout: COMMAND_TIMEOUT,
  })
}

export async function verifySmtp(cfg: SmtpConfig, pass: string): Promise<void> {
  if (fakeTransport?.verifySmtp) return fakeTransport.verifySmtp(cfg, pass)
  const transport = createSmtpTransport(cfg, pass)
  try {
    await transport.verify()
  } finally {
    transport.close()
  }
}

export async function sendSmtp(cfg: SmtpConfig, pass: string, mail: SmtpSendInput): Promise<{ messageId: string }> {
  if (fakeTransport?.sendSmtp) return fakeTransport.sendSmtp(cfg, pass, mail)
  const transport = createSmtpTransport(cfg, pass)
  try {
    const info = await transport.sendMail({
      envelope: { from: mail.from, to: mail.to },
      raw: mail.raw,
    })
    return { messageId: info.messageId || `<${crypto.randomUUID()}@${cfg.host}>` }
  } finally {
    transport.close()
  }
}

// ---- Minimal zero-dependency RFC 3501 IMAP client ----

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function imapDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`
}

function quoteImap(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('IMAP credentials cannot contain line breaks')
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

type ImapResponse = { status: 'OK' | 'NO' | 'BAD'; text: string; lines: string[]; literals: Buffer[] }

class ImapClient {
  private socket: net.Socket | tls.TLSSocket | null = null
  private buf: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  private seq = 0
  private pending: {
    tag: string | null
    lines: string[]
    literals: Buffer[]
    expectLiteral: number
    resolve: (res: ImapResponse) => void
    reject: (err: Error) => void
    timer: NodeJS.Timeout
  } | null = null

  async connect(cfg: ImapConfig): Promise<string> {
    const tlsOptions = { host: cfg.host, port: cfg.port, servername: net.isIP(cfg.host) ? undefined : cfg.host, rejectUnauthorized: cfg.rejectUnauthorized !== false }
    const socket = cfg.secure ? tls.connect(tlsOptions) : net.connect({ host: cfg.host, port: cfg.port })
    this.socket = socket
    this.attach(socket)
    const greeting = await this.waitGreeting(socket, cfg.secure)
    if (!cfg.secure) {
      const cap = await this.command('CAPABILITY').catch(() => null)
      const capText = cap ? [cap.text, ...cap.lines].join(' ') : ''
      if (/\bSTARTTLS\b/i.test(capText)) {
        await this.command('STARTTLS')
        await this.upgradeTls(cfg)
      }
    }
    return greeting
  }

  private attach(socket: net.Socket | tls.TLSSocket) {
    socket.on('data', chunk => {
      this.buf = Buffer.concat([this.buf, chunk])
      this.drain()
    })
    socket.on('error', err => this.failPending(err))
    socket.on('close', () => this.failPending(new Error('IMAP connection closed unexpectedly')))
  }

  private failPending(err: Error) {
    const p = this.pending
    if (!p) return
    this.pending = null
    clearTimeout(p.timer)
    p.reject(err)
  }

  private waitGreeting(socket: net.Socket | tls.TLSSocket, isTls: boolean): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        reject(new Error('IMAP server did not answer in time'))
        socket.destroy()
      }, CONNECT_TIMEOUT)
      this.pending = {
        tag: null, lines: [], literals: [], expectLiteral: 0, timer,
        resolve: res => resolve(res.text),
        reject,
      }
      const onReady = () => this.drain()
      socket.once(isTls ? 'secureConnect' : 'connect', onReady)
    })
  }

  private upgradeTls(cfg: ImapConfig): Promise<void> {
    const rawSocket = this.socket!
    rawSocket.removeAllListeners('data')
    rawSocket.removeAllListeners('error')
    rawSocket.removeAllListeners('close')
    return new Promise((resolve, reject) => {
      const tlsSock = tls.connect({
        socket: rawSocket,
        servername: net.isIP(cfg.host) ? undefined : cfg.host,
        rejectUnauthorized: cfg.rejectUnauthorized !== false,
      })
      const timer = setTimeout(() => { tlsSock.destroy(); reject(new Error('IMAP STARTTLS timed out')) }, CONNECT_TIMEOUT)
      tlsSock.once('secureConnect', () => {
        clearTimeout(timer)
        this.socket = tlsSock
        this.attach(tlsSock)
        resolve()
      })
      tlsSock.once('error', err => { clearTimeout(timer); reject(err) })
    })
  }

  command(cmd: string): Promise<ImapResponse> {
    const socket = this.socket
    if (!socket || socket.destroyed) return Promise.reject(new Error('IMAP connection is closed'))
    const tag = `A${String(++this.seq).padStart(4, '0')}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        reject(new Error(`IMAP command timed out`))
        socket.destroy()
      }, COMMAND_TIMEOUT)
      this.pending = { tag, lines: [], literals: [], expectLiteral: 0, resolve, reject, timer }
      socket.write(`${tag} ${cmd}\r\n`)
    })
  }

  private drain() {
    while (this.pending) {
      const p = this.pending
      if (p.expectLiteral > 0) {
        if (this.buf.length < p.expectLiteral) return
        const literal = Buffer.from(this.buf.subarray(0, p.expectLiteral))
        this.buf = this.buf.subarray(p.expectLiteral)
        p.literals.push(literal)
        p.expectLiteral = 0
        continue
      }
      const crlf = this.buf.indexOf('\r\n')
      if (crlf < 0) return
      const line = this.buf.subarray(0, crlf).toString('latin1')
      this.buf = this.buf.subarray(crlf + 2)

      // Greeting wait (untagged * OK / * BYE)
      if (p.tag === null) {
        this.pending = null
        clearTimeout(p.timer)
        if (/^\*\s+(OK|PREAUTH)\b/i.test(line)) p.resolve({ status: 'OK', text: line, lines: [line], literals: [] })
        else p.reject(new Error(`IMAP server refused the connection: ${line}`))
        return
      }

      // Check for trailing literal size {N}
      const lit = /\{(\d+)\}$/.exec(line)
      if (lit) {
        p.lines.push(line)
        p.expectLiteral = Number(lit[1])
        continue
      }

      if (line.startsWith(`${p.tag} `)) {
        const m = /^(\S+)\s+(OK|NO|BAD)\s*(.*)$/i.exec(line)
        this.pending = null
        clearTimeout(p.timer)
        const status = (m?.[2]?.toUpperCase() ?? 'BAD') as 'OK' | 'NO' | 'BAD'
        const text = m?.[3] ?? line
        if (status === 'OK') p.resolve({ status, text, lines: p.lines, literals: p.literals })
        else p.reject(new Error(`IMAP ${status}: ${text}`))
        return
      }

      p.lines.push(line)
    }
  }

  async close() {
    if (!this.socket) return
    try {
      if (!this.socket.destroyed) await this.command('LOGOUT').catch(() => {})
    } finally {
      this.socket.destroy()
      this.socket = null
    }
  }
}

function parseSelect(res: ImapResponse): { uidValidity: number; uidNext: number } {
  const joined = [...res.lines, res.text].join('\n')
  const uidValidity = Number(/\[UIDVALIDITY\s+(\d+)\]/i.exec(joined)?.[1] ?? 0)
  const uidNext = Number(/\[UIDNEXT\s+(\d+)\]/i.exec(joined)?.[1] ?? 1)
  return { uidValidity, uidNext }
}

function parseFetchResponses(res: ImapResponse): ImapFetched[] {
  const items: ImapFetched[] = []
  let litIndex = 0
  for (const line of res.lines) {
    if (!/^\*\s+\d+\s+FETCH\b/i.test(line)) continue
    const lit = /\{(\d+)\}$/.exec(line)
    if (!lit) continue
    const raw = res.literals[litIndex++]
    if (!raw) continue
    const uid = Number(/\bUID\s+(\d+)/i.exec(line)?.[1] ?? 0)
    if (!uid) continue
    const dateMatch = /\bINTERNALDATE\s+"([^"]+)"/i.exec(line)?.[1]
    const parsed = dateMatch ? Date.parse(dateMatch) : NaN
    const flagsMatch = /\bFLAGS\s*\(([^)]*)\)/i.exec(line)?.[1] ?? ''
    const flags = flagsMatch.split(/\s+/).filter(Boolean)
    items.push({ uid, date: Number.isFinite(parsed) ? parsed : Date.now(), flags, raw })
  }
  return items.sort((a, b) => a.uid - b.uid)
}

export async function verifyImap(cfg: ImapConfig, pass: string): Promise<{ uidValidity: number; uidNext: number }> {
  if (fakeTransport?.verifyImap) return fakeTransport.verifyImap(cfg, pass)
  const client = new ImapClient()
  try {
    await client.connect(cfg)
    await client.command(`LOGIN ${quoteImap(cfg.user)} ${quoteImap(pass)}`)
    const selected = await client.command(`SELECT ${quoteImap(cfg.mailbox || 'INBOX')}`)
    return parseSelect(selected)
  } finally {
    await client.close()
  }
}

export async function pollImap(cfg: ImapConfig, pass: string, cursor: ImapCursor): Promise<ImapPollResult> {
  if (fakeTransport?.pollImap) return fakeTransport.pollImap(cfg, pass, cursor)
  const client = new ImapClient()
  try {
    await client.connect(cfg)
    await client.command(`LOGIN ${quoteImap(cfg.user)} ${quoteImap(pass)}`)
    const selected = await client.command(`SELECT ${quoteImap(cfg.mailbox || 'INBOX')}`)
    const { uidValidity } = parseSelect(selected)

    const sameBox = !!cursor.uidValidity && cursor.uidValidity === uidValidity && (cursor.lastUid ?? 0) > 0
    const searchCmd = sameBox
      ? `UID SEARCH UID ${(cursor.lastUid ?? 0) + 1}:*`
      : `UID SEARCH SINCE ${imapDate(Date.now() - 7 * 86_400_000)}`
    const searchRes = await client.command(searchCmd)
    const searchLine = searchRes.lines.find(l => /^\*\s+SEARCH\b/i.test(l)) ?? ''
    let uids = searchLine.replace(/^\*\s+SEARCH\s*/i, '').trim().split(/\s+/).map(Number).filter(n => Number.isInteger(n) && n > 0)
    if (sameBox) uids = uids.filter(u => u > (cursor.lastUid ?? 0))
    else if (uids.length > INITIAL_POLL_LIMIT) uids = uids.slice(-INITIAL_POLL_LIMIT)

    const fetched: ImapFetched[] = []
    for (let i = 0; i < uids.length; i += FETCH_BATCH) {
      const batch = uids.slice(i, i + FETCH_BATCH)
      const fetchRes = await client.command(`UID FETCH ${batch.join(',')} (UID INTERNALDATE FLAGS BODY.PEEK[])`)
      fetched.push(...parseFetchResponses(fetchRes))
    }

    const lastUid = fetched.length ? Math.max(sameBox ? (cursor.lastUid ?? 0) : 0, ...fetched.map(m => m.uid)) : (sameBox ? (cursor.lastUid ?? 0) : (uids.at(-1) ?? 0))
    return { uidValidity, lastUid, messages: fetched }
  } finally {
    await client.close()
  }
}
