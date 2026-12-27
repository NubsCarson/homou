export const SMTP_SUPPORTED = false

export type ImapFetched = { uid: number; date: number; flags: string[]; raw: Buffer }
const nothing = async (): Promise<never> => { throw new Error('Cloudflare opens no connection to a mail server') }
export const verifySmtp = nothing, sendSmtp = nothing, verifyImap = nothing, pollImap = nothing
