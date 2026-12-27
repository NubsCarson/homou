import type { BlueboxMode, BlueboxPosture, CallCapabilities, CallTransport, PhoneReady } from '../../shared/calls.ts'
import { blueboxConsoleUrl, getBlueboxConfig, isBlueboxEnabled, isHostedOnline, startBlueboxCall } from './bluebox-calls.ts'
import { defaultLine, readyState } from './twilio-api.ts'
import { US_AND_CANADA } from './twilio-function.ts'

export type StartCallInput = {
  to: string
  contactId?: string | null
  from?: string | null
  objective?: string
  recordRequested?: boolean
}

export type StartCallResult = {
  transport: CallTransport
  callId?: string
  mode?: BlueboxMode
  posture?: BlueboxPosture | null
  requiresHumanApproval?: boolean
  consoleUrl?: string
}

export type CallProvider = {
  name: 'twilio' | 'bluebox'
  transport: CallTransport
  connected: () => boolean
  from: () => string | null
  canDial: (phone: string) => boolean
  capabilities: CallCapabilities
  startCall?: (input: StartCallInput) => Promise<StartCallResult>
}

export const twilioCallProvider: CallProvider = {
  name: 'twilio',
  transport: 'twilio_webrtc',
  connected: () => readyState() != null,
  from: () => defaultLine()?.number ?? null,
  canDial: phone => US_AND_CANADA.test(phone),
  capabilities: { webrtc: true, handover: true, numberProvisioning: true, localRelay: false },
}

export const blueboxCallProvider: CallProvider = {
  name: 'bluebox',
  transport: 'bluebox_local',
  connected: () => isBlueboxEnabled(),
  from: () => null,
  canDial: () => true,
  capabilities: { webrtc: false, handover: false, numberProvisioning: false, localRelay: true },
  startCall: input => startBlueboxCall({
    to: input.to,
    contactId: input.contactId,
    objective: input.objective,
    recordRequested: input.recordRequested,
  }),
}

export function activeCallProvider(opts: { preferTwilio?: boolean } = {}): CallProvider | null {
  if (opts.preferTwilio) {
    if (twilioCallProvider.connected()) return twilioCallProvider
    return blueboxCallProvider.connected() ? blueboxCallProvider : null
  }
  if (blueboxCallProvider.connected()) return blueboxCallProvider
  if (twilioCallProvider.connected()) return twilioCallProvider
  return null
}

export function phoneReady(): PhoneReady {
  const active = activeCallProvider()
  const bb = getBlueboxConfig()
  const available = !isHostedOnline()
  return {
    connected: active != null,
    transport: active?.transport ?? 'manual',
    provider: active?.name ?? null,
    capabilities: active?.capabilities ?? null,
    twilio: { connected: twilioCallProvider.connected(), number: twilioCallProvider.from() },
    bluebox: { enabled: available && bb.enabled, mode: bb.mode, url: bb.url, consoleUrl: blueboxConsoleUrl(bb.url), available },
  }
}
