import { onEvent } from '../lib/bus.ts'
import { duty, onDuty } from '../lib/duty.ts'
import { every } from '../lib/ticker.ts'
import { checkStaleDeals, onAgentEvent, runScheduled } from './agents.ts'
import { expireApprovals } from './approvals.ts'
import { agySigninAvailable, aiSettings, signinAvailable } from './client.ts'
import { modeOf, refreshLists } from './companies.ts'
import { recoverRuns, resumeForApproval } from './loop.ts'
import { startKnowledge } from '../services/knowledge.ts'

export function startAi() {
  onEvent(e => (duty.here() ? onAgentEvent(e) : undefined))
  onEvent(e => (e.type === 'approval.decided' ? resumeForApproval(e.data.approvalId) : undefined))
  onDuty(recoverRuns)
  startKnowledge()
  every(60_000, 'agent schedules', runScheduled)
  void every(3_600_000, 'agent upkeep', async () => { expireApprovals(); await checkStaleDeals() })()
  void every(3_600_000, 'lists of AI models', () => refreshLists(), { everywhere: true })()
  // Found out in the background, so the settings screen does not have to wait for Claude Code to start.
  if (!aiSettings().mode) void signinAvailable()
  if (modeOf('gemini') !== 'signin' && !process.env.CRM_HOST) void agySigninAvailable()
}
