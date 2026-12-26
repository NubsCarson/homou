import { randomBytes } from 'node:crypto'
import { TwilioError, timing, twilio, type Json, type PhoneState } from './twilio-api.ts'

const SLS = 'https://serverless.twilio.com/v1'
const UPLOAD = 'https://serverless-upload.twilio.com/v1'
type HostedFile = { kind: 'Functions' | 'Assets'; path: string; visibility: 'public' | 'protected'; mime: string; data: string | Buffer }
const at = (serviceSid: string) => `${SLS}/Services/${serviceSid}`

async function upload(s: PhoneState, serviceSid: string, file: HostedFile, sid: string): Promise<string> {
  const form = new FormData()
  form.append('Path', file.path)
  form.append('Visibility', file.visibility)
  form.append('Content', new Blob([typeof file.data === 'string' ? file.data : new Uint8Array(file.data)], { type: file.mime }), file.path.slice(1))
  return (await twilio(s, 'POST', `${UPLOAD}/Services/${serviceSid}/${file.kind}/${sid}/Versions`, form, 120_000)).sid
}
async function build(s: PhoneState, serviceSid: string, versions: { Functions: string[]; Assets: string[] }): Promise<string> {
  const made = await twilio(s, 'POST', `${at(serviceSid)}/Builds`, { FunctionVersions: versions.Functions, AssetVersions: versions.Assets, Runtime: versions.Functions.length ? 'node24' : undefined })
  for (let i = 0; ; i++) {
    const { status } = await twilio(s, 'GET', `${at(serviceSid)}/Builds/${made.sid}/Status`)
    if (status === 'completed') return made.sid
    if (status === 'failed' || i > 180) throw new TwilioError('Twilio could not finish setting this up. Try again in a few minutes.')
    await new Promise(resolve => setTimeout(resolve, timing.buildPoll))
  }
}
const deploy = (s: PhoneState, serviceSid: string, environmentSid: string, BuildSid: string) => twilio(s, 'POST', `${at(serviceSid)}/Environments/${environmentSid}/Deployments`, { BuildSid })

/**
 * Puts files on Twilio's own hosting, which is how this works without a public address for the CRM.
 * `created` is told the service id at once, so it can be removed again if a later step fails.
 */
export async function hostFiles(s: PhoneState, name: string, files: HostedFile[], variables: Record<string, string>, created: (serviceSid: string) => void) {
  const { sid: serviceSid } = await twilio(s, 'POST', `${SLS}/Services`, { UniqueName: `${name}-${randomBytes(4).toString('hex')}`, FriendlyName: 'Homou on my computer', IncludeCredentials: 'false', UiEditable: 'true' })
  created(serviceSid)
  const versions = { Functions: [] as string[], Assets: [] as string[] }
  for (const file of files) {
    const { sid } = await twilio(s, 'POST', `${at(serviceSid)}/${file.kind}`, { FriendlyName: file.path.slice(1) })
    versions[file.kind].push(await upload(s, serviceSid, file, sid))
  }
  const buildSid = await build(s, serviceSid, versions)
  const environment = await twilio(s, 'POST', `${at(serviceSid)}/Environments`, { UniqueName: 'live' })
  await setVariables(s, serviceSid, environment.sid, variables)
  await deploy(s, serviceSid, environment.sid, buildSid)
  return { environmentSid: environment.sid as string, domain: environment.domain_name as string }
}
/** Newer scripts at the same addresses, so the numbers that point there need no change. */
export async function replaceFunctions(s: PhoneState, files: HostedFile[]) {
  const { functions = [] } = await twilio(s, 'GET', `${at(s.serviceSid!)}/Functions?PageSize=50`), versions: string[] = []
  for (const file of files) {
    const old = (functions as Json[]).find(f => f.friendly_name === file.path.slice(1))
    const sid = old?.sid ?? (await twilio(s, 'POST', `${at(s.serviceSid!)}/Functions`, { FriendlyName: file.path.slice(1) })).sid
    versions.push(await upload(s, s.serviceSid!, file, sid))
  }
  await deploy(s, s.serviceSid!, s.environmentSid!, await build(s, s.serviceSid!, { Functions: versions, Assets: [] }))
}

/** Variables with such a name that are not given any more are taken away. */
export async function setVariables(s: PhoneState, serviceSid: string, environmentSid: string, variables: Record<string, string>, sometimes?: RegExp) {
  const base = `${at(serviceSid)}/Environments/${environmentSid}/Variables`
  if (!Object.keys(variables).length) return
  const existing = (await twilio(s, 'GET', `${base}?PageSize=100`)).variables as Json[]
  for (const [Key, Value] of Object.entries(variables)) {
    const old = existing.find(v => v.key === Key)
    if (old?.value !== Value) await twilio(s, 'POST', old ? `${base}/${old.sid}` : base, { Key, Value })
  }
  if (sometimes) for (const old of existing) if (sometimes.test(old.key) && !(old.key in variables)) await remove(s, `${base}/${old.sid}`)
}

/** Fine if it is already gone. */
export const remove = (s: PhoneState, url: string) => twilio(s, 'DELETE', url).catch(err => { if (!(err instanceof TwilioError && err.twilioStatus === 404)) throw err })
export const removeService = (s: PhoneState, serviceSid: string) => remove(s, at(serviceSid))
