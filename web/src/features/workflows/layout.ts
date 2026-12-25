import type { WorkflowBranch, WorkflowGraph, WorkflowStep, WorkflowTrigger } from '@shared/types'
import { eachStep } from '@shared/workflows'
import { endsHere, type Spot } from './graph'

type Place = { id: string; x: number; y: number; w: number; h: number }
export type Box = Place & (
  /** The people who are added by hand or from a file. */
  | { kind: 'people' }
  | { kind: 'trigger'; trigger: WorkflowTrigger }
  | { kind: 'step'; step: WorkflowStep }
  | { kind: 'branch'; step: WorkflowStep; branch: WorkflowBranch }
  /** `first`: nothing has been added yet, so it is drawn as a wide button. `quiet`: only shows up when the mouse is near. */
  | { kind: 'add'; spot: Spot; first?: boolean; quiet?: boolean }
  | { kind: 'add_trigger' }
)
export type Layout = { boxes: Box[]; lines: string; left: number; right: number; bottom: number }

export const CARD = { w: 240, h: 56 }, PILL = { w: 216, h: 24 }, ADD = { w: 80, h: 22 }
const GAP = 28, BUS = 28, COLUMN = 16, SIDE = 16, ROUND = 8

/** Down, across at `middle`, and down again, with rounded corners. */
function elbow(x1: number, y1: number, x2: number, y2: number, middle: number) {
  if (Math.abs(x1 - x2) < 1) return `M${x1} ${y1}V${y2}`
  const r = Math.min(ROUND, Math.abs(x2 - x1) / 2, Math.abs(middle - y1), Math.abs(y2 - middle)), side = x2 > x1 ? r : -r
  return `M${x1} ${y1}V${middle - r}Q${x1} ${middle} ${x1 + side} ${middle}H${x2 - side}Q${x2} ${middle} ${x2} ${middle + r}V${y2}`
}

/** Puts every card in place, top to bottom, with branches side by side. Sizes are fixed, so nothing has to be measured first. `people`: also when something starts it by itself. */
export function layoutGraph(graph: WorkflowGraph, people = false): Layout {
  const boxes: Box[] = [], lines: string[] = [], widths = new Map<WorkflowStep[], number>()
  const line = (x: number, from: number, to: number) => lines.push(`M${x} ${from}V${to}`)
  function widthOf(list: WorkflowStep[]): number {
    let w = widths.get(list)
    if (w === undefined) widths.set(list, w = Math.max(list.length ? CARD.w : PILL.w, ...list.map(s => (s.branches?.length ? blockWidth(s) : 0))))
    return w
  }
  const blockWidth = (s: WorkflowStep) => s.branches!.reduce((sum, b) => sum + widthOf(b.steps) + COLUMN, -COLUMN)
  const add = (spot: Spot, x: number, y: number, quiet: boolean) => boxes.push({ kind: 'add', id: `add:${spot.parent ?? ''}:${spot.branch ?? ''}:${spot.index}`, spot, quiet, x: x - ADD.w / 2, y: y - ADD.h / 2, ...ADD })

  function place(list: WorkflowStep[], x: number, y: number, parent: string | null, branch: string | null): number {
    let reached = true
    list.forEach((step, index) => {
      if (reached) line(x, y, y + GAP)
      add({ parent, branch, index }, x, y + GAP / 2, true)
      y += GAP
      boxes.push({ kind: 'step', id: step.id, step, x: x - CARD.w / 2, y, ...CARD })
      y += CARD.h
      if (step.branches?.length) {
        const top = y + BUS
        let left = x - blockWidth(step) / 2
        const ends = step.branches.map(b => {
          const w = widthOf(b.steps), bx = left + w / 2
          left += w + COLUMN
          lines.push(elbow(x, y, bx, top, y + BUS / 2))
          boxes.push({ kind: 'branch', id: `branch:${step.id}:${b.id}`, step, branch: b, x: bx - PILL.w / 2, y: top, ...PILL })
          return { x: bx, y: place(b.steps, bx, top + PILL.h, step.id, b.id), open: !endsHere(b.steps) }
        })
        y = Math.max(...ends.map(e => e.y)) + BUS / 2
        for (const e of ends) if (e.open) lines.push(elbow(e.x, e.y, x, y, y - ROUND))
      }
      reached &&= !endsHere([step])
    })
    if (endsHere(list)) return y
    add({ parent, branch, index: list.length }, x, y + GAP / 2, !!parent && list.length > 0)
    line(x, y, y + (parent ? GAP : GAP / 2))
    return y + GAP
  }

  const starts: (WorkflowTrigger | null)[] = [...(people || !graph.triggers.length ? [null] : []), ...graph.triggers], n = starts.length, row = n * (CARD.w + SIDE) - SIDE
  let bottom = CARD.h
  starts.forEach((trigger, i) => {
    const x = -row / 2 + i * (CARD.w + SIDE)
    boxes.push(trigger ? { kind: 'trigger', id: trigger.id, trigger, x, y: 0, ...CARD } : { kind: 'people', id: 'people', x, y: 0, ...CARD })
    if (n > 1) lines.push(elbow(x + CARD.w / 2, CARD.h, 0, CARD.h + BUS, CARD.h + BUS / 2))
  })
  if (n > 1) bottom += BUS
  boxes.push({ kind: 'add_trigger', id: 'add_trigger', x: row / 2 + 10, y: (CARD.h - 28) / 2, w: 28, h: 28 })
  if (graph.steps.length) bottom = place(graph.steps, 0, bottom, null, null)
  else {
    line(0, bottom, bottom + GAP)
    boxes.push({ kind: 'add', id: 'add:::0', first: true, spot: { parent: null, branch: null, index: 0 }, x: -CARD.w / 2, y: bottom + GAP, ...CARD })
    bottom += GAP + CARD.h
  }
  return { boxes, lines: lines.join(''), left: Math.min(...boxes.map(b => b.x)), right: Math.max(...boxes.map(b => b.x + b.w)), bottom }
}

/** The card you land on with an arrow key when there is one line per step. */
export function neighbourLine(graph: WorkflowGraph, id: string | null, key: string): string | null {
  const all = graph.triggers.map(t => t.id)
  eachStep(graph.steps, s => { all.push(s.id) })
  const at = all.indexOf(id ?? '')
  return at < 0 ? all[0] ?? null : all[at + ({ ArrowDown: 1, ArrowUp: -1 }[key] ?? 0)] ?? null
}
const cardBoxes = (layout: Layout) => layout.boxes.filter(b => b.kind === 'step' || b.kind === 'trigger')
/** The card you land on with an arrow key. */
export function neighbour(layout: Layout, id: string | null, key: string): string | null {
  const all = cardBoxes(layout), from = all.find(b => b.id === id)
  if (!from) return all[0]?.id ?? null
  const middle = (b: Place) => b.x + b.w / 2, vertical = key === 'ArrowUp' || key === 'ArrowDown', sign = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1
  let best: string | null = null, least = Infinity
  for (const b of all) {
    const dx = middle(b) - middle(from), dy = b.y - from.y
    const ahead = (vertical ? dy : dx) * sign, aside = Math.abs(vertical ? dx : dy)
    // Sideways only goes to something next to it, not to a card far above or below.
    if (ahead < 1 || (!vertical && aside > ahead * 2)) continue
    const far = vertical ? ahead + aside * 0.6 : ahead + aside * 2
    if (far < least) { least = far; best = b.id }
  }
  return best
}
