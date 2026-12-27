import type { ImapConfig, SmtpConfig } from '../../shared/campaigns.ts'
import { AppError } from '../../server/lib/errors.ts'

/** Cloudflare Workers cannot run outbound SMTP or persistent IMAP sockets. */
export const SMTP_SUPPORTED = false

const UNSUPPORTED = 'SMTP and IMAP mailboxes only work when the CRM runs on your own computer. Use Resend online.'

export type ImapCursor = { uidValidity?: number; lastUid?: number }
export type ImapFetched = { uid: number; date: number; flags: string[]; raw: Buffer }
export type ImapPollResult = { uidValidity: number; lastUid: number; messages: ImapFetched[] }
export type SmtpSendInput = { from: string; to: string[]; raw: Buffer }

export async function verifySmtp(_cfg: SmtpConfig, _pass: string): Promise<void> {
  throw new AppError(UNSUPPORTED, { status: 400, code: 'smtp_unsupported' })
}

export async function sendSmtp(_cfg: SmtpConfig, _pass: string, _mail: SmtpSendInput): Promise<{ messageId: string }> {
  throw new AppError(UNSUPPORTED, { status: 400, code: 'smtp_unsupported' })
}

export async function verifyImap(_cfg: ImapConfig, _pass: string): Promise<{ uidValidity: number; uidNext: number }> {
  throw new AppError(UNSUPPORTED, { status: 400, code: 'smtp_unsupported' })
}

export async function pollImap(_cfg: ImapConfig, _pass: string, _cursor: ImapCursor): Promise<ImapPollResult> {
  throw new AppError(UNSUPPORTED, { status: 400, code: 'smtp_unsupported' })
}

export function useFakeSmtpImap(_fake: unknown): void {}
