import { eq } from 'drizzle-orm'
import { FIRST_ID } from '../../shared/team.ts'
import { agents, aiRuns, db, workflowRuns, workflows } from '../db/index.ts'
import { asCrm, currentActor, runAs } from '../lib/bus.ts'
import { AppError } from '../lib/errors.ts'
import { eyesOf, isAdmin, memberOf, team } from '../services/members.ts'

/** Whose AI an agent runs on: whoever started it by hand, or else whoever made it. When either of them is not the first person, it takes a key. */
export const payerOf = (agent: { memberId: string | null }, by: string | null = null): string => (by && by !== FIRST_ID ? by : agent.memberId ?? FIRST_ID)
/**
 * Whose question it is at this moment, by id: who asks, or who made the automation or the agent that is at work, whoever set it off. It decides whose AI does it, and
 * whose limit counts (docs/api.md, "Whose AI pays").
 */
export function asking(): string {
  const { actor, by, runId } = currentActor()
  const made = !runId ? null : asCrm(() => (actor === 'workflow' || actor === 'campaign' ? db.select({ memberId: workflows.memberId }).from(workflowRuns).innerJoin(workflows, eq(workflows.id, workflowRuns.workflowId)).where(eq(workflowRuns.id, runId)).get()
    : actor === 'agent' ? db.select({ memberId: agents.memberId }).from(aiRuns).innerJoin(agents, eq(agents.id, aiRuns.agentId)).where(eq(aiRuns.id, runId)).get() : null))
  return made ? payerOf(made, actor === 'agent' ? by : null) : by ?? FIRST_ID
}

/** Trouble with something a teammate made is news for them, and for whoever looks after the team. */
export const toMaker = (memberId: string | null) => (memberId ? { to: [memberId, ...team().filter(isAdmin).map(p => p.id)] } : {})

/**
 * Does something in the name of whoever asked for it, with the rights and the sight they have at this moment, however long ago they asked. Null: an agent that works by
 * itself, or there is no team, and then nothing is held back. `looks`: it only reads.
 */
export function inTheirName<T>(id: string | null, looks: boolean, fn: () => T): T {
  const who = memberOf(id)
  if (id && who?.status !== 'active') throw new AppError(`${who?.name || 'Whoever asked for this'} is paused or not in the team any more, so this stops here`, { status: 403, code: 'no_right' })
  return runAs({ ...currentActor(), by: id, eyes: who && eyesOf(who), looks }, fn)
}
