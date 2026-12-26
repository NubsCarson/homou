import type { WorkflowBranch, WorkflowGraph, WorkflowStep, WorkflowTrigger } from '@shared/types'
import { branchId, eachStep, emailSteps, fieldsOf, findProblems, newStepId, stepDef, teamTitle, triggerDef, type Problem } from '@shared/workflows'

/** A place a step can go: before the step at `index` in the main list, or in a branch of `parent`. */
export type Spot = { parent: string | null; branch: string | null; index: number }

export const stepName = (s: WorkflowStep) => s.name || teamTitle(s) || stepDef(s.type)?.label || s.type
/** Nothing below one of these ever runs. */
export const endsHere = (list: WorkflowStep[]): boolean => {
  const last = list.at(-1)
  return !!last && !last.disabled && (['end', 'go_to', 'delete_contact'].includes(last.type) || (!!last.branches?.length && last.branches.every(b => endsHere(b.steps))))
}

export function find(graph: WorkflowGraph, id: string | null | undefined): { step: WorkflowStep; spot: Spot } | null {
  const search = (list: WorkflowStep[], parent: string | null, branch: string | null): ReturnType<typeof find> => {
    for (const [index, step] of list.entries()) {
      if (step.id === id) return { step, spot: { parent, branch, index } }
      for (const b of step.branches ?? []) { const hit = search(b.steps, step.id, b.id); if (hit) return hit }
    }
    return null
  }
  return id ? search(graph.steps, null, null) : null
}
export const contains = (step: WorkflowStep, id: string): boolean => step.id === id || !!step.branches?.some(b => b.steps.some(s => contains(s, id)))

/** Rewrites one list of steps. Everything that is not on the way to it stays the same object, so its card does not redraw. */
function changeList(list: WorkflowStep[], at: Pick<Spot, 'parent' | 'branch'>, change: (list: WorkflowStep[]) => WorkflowStep[]): WorkflowStep[] {
  if (at.parent === null) return change(list)
  let hit = false
  const next = list.map(s => {
    if (hit || !s.branches) return s
    const branches = s.branches.map(b => {
      const steps = s.id === at.parent ? (b.id === at.branch ? change(b.steps) : b.steps) : changeList(b.steps, at, change)
      return steps === b.steps ? b : { ...b, steps }
    })
    if (branches.every((b, i) => b === s.branches![i])) return s
    hit = true
    return { ...s, branches }
  })
  return hit ? next : list
}
const withSteps = (graph: WorkflowGraph, steps: WorkflowStep[]) => (steps === graph.steps ? graph : { ...graph, steps })

export const insertStep = (graph: WorkflowGraph, spot: Spot, step: WorkflowStep) => withSteps(graph, changeList(graph.steps, spot, list => list.toSpliced(spot.index, 0, step)))
export function removeStep(graph: WorkflowGraph, id: string) {
  const at = find(graph, id)
  return at ? withSteps(graph, changeList(graph.steps, at.spot, list => list.toSpliced(at.spot.index, 1))) : graph
}
export function updateStep(graph: WorkflowGraph, id: string, change: (step: WorkflowStep) => WorkflowStep) {
  const at = find(graph, id)
  return at ? withSteps(graph, changeList(graph.steps, at.spot, list => list.with(at.spot.index, change(at.step)))) : graph
}
export const updateTrigger = (graph: WorkflowGraph, id: string, change: (t: WorkflowTrigger) => WorkflowTrigger): WorkflowGraph => ({ ...graph, triggers: graph.triggers.map(t => (t.id === id ? change(t) : t)) })
export function moveStep(graph: WorkflowGraph, id: string, to: Spot) {
  const at = find(graph, id)
  if (!at || (to.parent && contains(at.step, to.parent))) return graph
  const same = at.spot.parent === to.parent && at.spot.branch === to.branch
  if (same && (to.index === at.spot.index || to.index === at.spot.index + 1)) return graph
  return insertStep(removeStep(graph, id), same && to.index > at.spot.index ? { ...to, index: to.index - 1 } : to, at.step)
}

/** The same step, and everything inside it, with new ids. What pointed at the old ids inside it follows along. */
export function freshCopy(graph: WorkflowGraph, step: WorkflowStep): WorkflowStep {
  const taken: WorkflowGraph = { triggers: [], steps: [...graph.steps] }, renamed = new Map<string, string>()
  const copy = (s: WorkflowStep): WorkflowStep => {
    const id = newStepId(taken, s.type)
    taken.steps.push({ id, type: s.type, config: {} })
    renamed.set(s.id, id)
    return { ...s, id, ...(s.branches && { branches: s.branches.map((b): WorkflowBranch => ({ ...b, id: b.id.startsWith('b_') ? branchId() : b.id, steps: b.steps.map(copy) })) }) }
  }
  const made = JSON.parse(JSON.stringify(copy(step)).replace(REFERENCE, (_, before: string, id: string) => `${before}steps.${renamed.get(id) ?? id}.`).replace(ABOUT_EMAIL, (_, before: string, id: string) => `${before}${renamed.get(id) ?? id}.`)) as WorkflowStep
  eachStep([made], s => { if (s.type === 'go_to' && renamed.has(s.config.stepId)) s.config.stepId = renamed.get(s.config.stepId) })
  return made
}
/** Where saved text or a condition uses the result of another step. */
const REFERENCE = /(\{\{\s*|"field":")steps\.(\w+)\./g
/** Where a condition asks what became of an email. */
const ABOUT_EMAIL = /("field":"emails\.)([\w-]+)\./g
/** The emails somebody can have had last on getting to a step, in reading order. One of them is what a reply answers. */
export function lastEmails(graph: WorkflowGraph, stepId: string): string[] {
  type Had = Set<string> | null
  const at = new Map<string, Had>(), jumps = new Map<string, Had>(), join = (a: Had | undefined, b: Had | undefined): Had => (a && b ? a.union(b) : a ?? b ?? null)
  /** `above`: whoever jumps ahead to a goal may have stood after any email before it. */
  const walk = (list: WorkflowStep[], start: Had, above: Set<string>): Had => {
    let had = start
    for (const s of list) {
      had = join(had, jumps.get(s.id))
      if (s.type === 'goal' && !s.disabled) had = join(had, new Set(above))
      if (had) at.set(s.id, had)
      if (s.disabled) continue
      if (s.branches?.length) { const here = had; had = s.branches.map(b => walk(b.steps, here, above)).reduce(join, null) }
      else if (!had) continue
      else if (s.type === 'send_email') { had = new Set([s.id]); above.add(s.id) }
      else if (s.type === 'go_to') { jumps.set(s.config.stepId, join(jumps.get(s.config.stepId), had)); had = null }
      else if (s.type === 'end' || s.type === 'delete_contact') had = null
    }
    return had
  }
  // A jump back brings its emails along, so it is walked again until nothing new turns up.
  for (let last = -1, now = 0; now !== last;) { last = now; walk(graph.steps, new Set(), new Set()); now = [...jumps.values()].reduce((n, x) => n + 1 + (x?.size ?? 0), 0) }
  const found = at.get(stepId)
  return emailSteps(graph).map(e => e.step.id).filter(id => found?.has(id))
}
/** Settings in catalog order, with blanks and defaults evened out, so only a real difference counts as one. */
const settled = (type: string, config: Record<string, any>) => [stepDef(type) ?? triggerDef(type)].flatMap(d => (d ? fieldsOf(d, true) : [])).map(f => { const v = config[f.key] ?? f.default; return v === '' || (Array.isArray(v) && !v.length) ? null : v ?? null })
const ownParts = (s: WorkflowStep) => JSON.stringify([s.type, s.name ?? '', !!s.disabled, s.config, s.branches?.map(({ steps: _steps, ...b }) => b)])

/** Everything that stops an automation from being turned on, plus what would quietly never work: results of steps that are gone. */
export function problemsOf(graph: WorkflowGraph): Problem[] {
  const out = findProblems(graph), ids = new Set<string>()
  eachStep(graph.steps, s => { ids.add(s.id) })
  eachStep(graph.steps, s => {
    if (s.disabled) return
    if ([...ownParts(s).matchAll(REFERENCE)].some(m => !ids.has(m[2]))) out.push({ stepId: s.id, message: `${stepName(s)}: uses the result of a step that is no longer here` })
    if ([...ownParts(s).matchAll(ABOUT_EMAIL)].some(m => !ids.has(m[2]))) out.push({ stepId: s.id, message: `${stepName(s)}: asks about an email that is no longer here` })
  })
  return out
}

/** What a rewrite did, by step and trigger id. */
export function compare(before: WorkflowGraph, after: WorkflowGraph) {
  const flat = (g: WorkflowGraph) => { const all = new Map<string, { own: string; name: string }>(); for (const t of g.triggers) all.set(t.id, { own: JSON.stringify([t.type, settled(t.type, t.config), t.filters?.conditions.length ? t.filters : null]), name: triggerDef(t.type)?.label ?? t.type }); eachStep(g.steps, s => { all.set(s.id, { own: ownParts({ ...s, config: settled(s.type, s.config) ?? {} }), name: stepName(s) }) }); return all }
  const old = flat(before), now = flat(after)
  return {
    added: [...now.keys()].filter(id => !old.has(id)),
    changed: [...now].filter(([id, x]) => old.has(id) && old.get(id)!.own !== x.own).map(([id]) => id),
    removed: [...old].filter(([id]) => !now.has(id)).map(([, x]) => x.name),
  }
}
export function countSteps(graph: WorkflowGraph) { let n = 0; eachStep(graph.steps, () => { n++ }); return n }
