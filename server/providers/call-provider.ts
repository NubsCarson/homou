import type { CallProviderName, Dialed } from '../../shared/calls.ts'
import { prepareInBluebox } from './bluebox-calls.ts'
import { blueboxHere, blueboxSettings } from './bluebox.ts'
import { readyState } from './twilio-api.ts'
import { US_AND_CANADA } from './twilio-function.ts'

export type CallProvider = { name: CallProviderName; connected: () => boolean; reaches: (phone: string) => boolean; practice?: () => boolean; start?: (to: Dialed, about?: string) => Promise<Dialed['approve']> }
const PROVIDERS: CallProvider[] = [
  { name: 'bluebox', connected: () => blueboxHere(), reaches: () => true, practice: () => blueboxSettings().mode === 'Rehearsal', start: prepareInBluebox },
  { name: 'twilio', connected: () => readyState() != null, reaches: phone => US_AND_CANADA.test(phone) },
]
export const callProvider = (name?: CallProviderName | null) => PROVIDERS.find(p => (!name || p.name === name) && p.connected())
