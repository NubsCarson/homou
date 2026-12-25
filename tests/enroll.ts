import type { WorkflowRun } from '../shared/types.ts'
import { enrollAs, stopRuns, type EnrollIds } from '../server/workflows/engine.ts'
import { getWorkflow } from '../server/workflows/runs.ts'
import { startTest } from '../server/workflows/store.ts'

/** Starts an automation for someone right now, as if they had been added by hand. Null when they are already in it, or it does not allow them in again. */
export function enroll(workflowId: string, ids: EnrollIds, opts: { test?: boolean; trigger?: Record<string, unknown> } = {}): WorkflowRun | null {
  if (opts.test) return startTest(workflowId, ids.contactId!)
  const got = enrollAs(getWorkflow(workflowId), ids, { type: 'manual', label: 'Added by hand', ...opts.trigger })
  return 'run' in got ? got.run : null
}
export const removeFromWorkflow = (workflowId: string, contactId: string, reason: string) => stopRuns(r => r.workflowId === workflowId && r.contactId === contactId, reason)
