import { createContext, use } from 'react'
import type { Workflow, WorkflowGraph, WorkflowLog } from '@shared/types'
import type { Problem } from '@shared/workflows'
import type { StepCounts } from './data'
import type { Names } from './describe'
import type { Draft } from './draft'
import type { Spot } from './graph'

export type Mark = WorkflowLog['status'] | 'now'
/** The card at the top for people who are added by hand or from a file. */
export type PeopleStart = { total: number; line: string }
export type Builder = {
  workflowId: string
  draft: Draft
  graph: WorkflowGraph
  names: Names
  settings: Workflow['settings']
  /** Wordings that are switched off, as "<step id>/<wording id>". */
  off: string[]
  /** One line per step instead of the map. */
  lines: boolean
  setLines: (lines: boolean) => void
  /** The step or trigger open in the side panel, and the branch of it to show. */
  selected: string | null
  branch: string | null
  select: (id: string | null, branch?: string | null) => void
  problems: Map<string, string[]>
  /** Where one of those is put right, when that is not in the builder. */
  ways: Map<string, { need: NonNullable<Problem['need']>; link?: string }>
  /** People at each step, once it has run. */
  counts: StepCounts | undefined
  people: PeopleStart
  addPeople: () => void
  /** `stepId` null is everyone. */
  showPeople: (stepId: string | null, show?: string) => void
  /** What a test did at each step so far. */
  marks: Map<string, Mark> | null
  /** What AI just added or changed. */
  fresh: Map<string, 'New' | 'Changed'> | null
  addStep: (type: string, spot: Spot) => void
  addTrigger: (type: string) => void
  copy: (id: string) => void
  paste: (spot?: Spot) => void
  duplicate: (id: string) => void
  toggle: (id: string) => void
  remove: (id: string) => void
}
export const BuilderContext = createContext<Builder | null>(null)
export const useBuilder = () => use(BuilderContext)!
/**
 * The same, for the cards. It stays put while someone types in the panel, so 60 cards do not redraw for every letter.
 * Its `graph` is only good for naming steps. Read `draft.graph` to change anything.
 */
export const CardsContext = createContext<Builder | null>(null)
export const useCards = () => use(CardsContext)!
/** A card being dragged, the "+" it is over, and the steps inside it that travel along. */
export type Drag = { id: string; over: string | null; inside: Set<string> }
export const DragContext = createContext<Drag | null>(null)
