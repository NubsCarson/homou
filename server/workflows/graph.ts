import type { WorkflowGraph, WorkflowStep } from '../../shared/types.ts'

/** Where a step sits: its list, its place in it, and the branching steps around it. */
type Spot = { step: WorkflowStep; list: WorkflowStep[]; index: number; parent: { spot: Spot; branch: number } | null }

export function locate(graph: WorkflowGraph, id: string): Spot | null {
  const search = (list: WorkflowStep[], parent: Spot['parent']): Spot | null => {
    for (const [index, step] of list.entries()) {
      const spot: Spot = { step, list, index, parent }
      if (step.id === id) return spot
      for (const [branch, b] of (step.branches ?? []).entries()) { const found = search(b.steps, { spot, branch }); if (found) return found }
    }
    return null
  }
  return search(graph.steps, null)
}
/** The step that runs after this one: the one below it, or the one below the branch it is in. Null at the end. */
export function after(graph: WorkflowGraph, id: string): string | null {
  for (let spot = locate(graph, id); spot; spot = spot.parent?.spot ?? null) if (spot.list[spot.index + 1]) return spot.list[spot.index + 1].id
  return null
}
export function enter(graph: WorkflowGraph, step: WorkflowStep, branchId: string): string | null {
  return step.branches?.find(b => b.id === branchId)?.steps[0]?.id ?? after(graph, step.id)
}
/** The step a run stands at and everything it is sure to come past: the rest of its list, then of the lists around it. */
export function ahead(graph: WorkflowGraph, from: string): WorkflowStep[] {
  const here = locate(graph, from), out: WorkflowStep[] = []
  for (let spot = here; spot; spot = spot.parent?.spot ?? null) out.push(...spot.list.slice(spot === here ? spot.index : spot.index + 1))
  return out
}

function address(graph: WorkflowGraph, id: string): number[] {
  const out: number[] = []
  for (let spot = locate(graph, id); spot; spot = spot.parent?.spot ?? null) out.unshift(...(spot.parent ? [spot.parent.branch] : []), spot.index)
  return out
}
/** Whether a run standing at `from` can still get to `to` by carrying on. Another branch of the same split cannot be reached. */
export function isAhead(graph: WorkflowGraph, from: string, to: string) {
  const a = address(graph, from), b = address(graph, to)
  for (let i = 0; i < b.length; i++) {
    if (i >= a.length) return true
    // Even places are positions in a list, odd places are branches.
    if (a[i] !== b[i]) return i % 2 === 0 && b[i] > a[i]
  }
  return false
}
