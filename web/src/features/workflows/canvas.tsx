import '@xyflow/react/dist/base.css'
import { Background, getViewportForBounds, Panel, ReactFlow, useReactFlow, useViewport, ViewportPortal, type Node, type NodeProps } from '@xyflow/react'
import { List, Map as MapIcon, Maximize, Minus, Plus, Redo2, Undo2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { AddButton, AddTrigger, BranchPill, PeopleCard, StepCard, TriggerCard } from './cards'
import { DragContext, useBuilder, type Drag } from './context'
import { find, moveStep } from './graph'
import { keys } from '@/lib/keys'
import type { Box, Layout } from './layout'

type FlowNode = Node<{ box: Box }>
const nodeTypes = {
  item: ({ data: { box } }: NodeProps<FlowNode>) => (box.kind === 'step' ? <StepCard step={box.step} /> : box.kind === 'trigger' ? <TriggerCard trigger={box.trigger} /> : box.kind === 'people' ? <PeopleCard /> : box.kind === 'branch' ? <BranchPill step={box.step} branch={box.branch} /> : box.kind === 'add' ? <AddButton id={box.id} spot={box.spot} first={box.first} quiet={box.quiet} /> : <AddStart />),
}
const AddStart = () => <AddTrigger none={!useBuilder().graph.triggers.length} />
const MIN = 0.15, MAX = 1.25, MARGIN = 32, TOP = 24, SNAP = 90
type Size = { w: number; h: number }

type View = { x: number; y: number; zoom: number }
/** How far to slide so that a card is in view. The buttons sit at the bottom. */
function nudge(box: Box | undefined, { x, y, zoom }: View, { w, h }: Size) {
  if (!box) return { dx: 0, dy: 0 }
  const left = box.x * zoom + x, top = box.y * zoom + y, right = left + box.w * zoom, bottom = top + box.h * zoom
  return { dx: left < MARGIN ? MARGIN - left : right > w - MARGIN ? w - MARGIN - right : 0, dy: top < TOP ? h / 3 - top : bottom > h - 72 ? h / 2 - bottom : 0 }
}
/** Large enough to read. "Show everything" has the rest of a big one. */
const zoomFor = (layout: Layout, w: number) => Math.min(1, Math.max(0.8, (w - MARGIN * 2) / (layout.right - layout.left)))
/** Starts at the top, or at the open card. */
function startView(layout: Layout, size: Size, focus: string | null): View {
  const view = { x: size.w / 2, y: TOP, zoom: zoomFor(layout, size.w) }, { dx, dy } = nudge(layout.boxes.find(p => p.id === focus), view, size)
  return { ...view, x: view.x + dx, y: view.y + dy }
}

/** `focus` is the card to keep in view. */
export function Canvas({ layout, focus }: { layout: Layout; focus: string | null }) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState<Size | null>(null)
  useLayoutEffect(() => { const { clientWidth: w, clientHeight: h } = box.current!; setSize({ w, h }) }, [])
  return <div ref={box} className="relative h-full min-w-0 flex-1 bg-muted/30">{size && <Flow layout={layout} focus={focus} size={size} container={box} />}</div>
}

function Flow({ layout, focus, size, container }: { layout: Layout; focus: string | null; size: Size; container: RefObject<HTMLDivElement | null> }) {
  const b = useBuilder(), [start] = useState(() => startView(layout, size, focus))
  const [drag, setDrag] = useState<(Drag & { x: number; y: number }) | null>(null)
  const still = useMemo(() => layout.boxes.map((box): FlowNode => ({ id: box.id, type: 'item', data: { box }, position: { x: box.x, y: box.y }, width: box.w, height: box.h, measured: { width: box.w, height: box.h }, draggable: box.kind === 'step' && !b.marks, style: { pointerEvents: 'all' } })), [layout, b.marks])
  const nodes = drag ? still.map(n => (n.id === drag.id ? { ...n, position: { x: drag.x, y: drag.y }, zIndex: 1000 } : n)) : still
  const carry = useMemo((): Drag | null => (drag ? { id: drag.id, over: drag.over, inside: drag.inside } : null), [drag?.id, drag?.over])

  const inside = (id: string) => { const all = new Set<string>(), walk = (s: NonNullable<ReturnType<typeof find>>['step']) => s.branches?.forEach(x => x.steps.forEach(c => { all.add(c.id); walk(c) })); walk(find(b.graph, id)!.step); return all }
  /** The closest "+" to the middle of the card that is not inside the card itself. */
  const nearest = (id: string, x: number, y: number, own: Set<string>) => {
    let best: string | null = null, least = SNAP
    for (const p of layout.boxes) {
      if (p.kind !== 'add' || p.spot.parent === id || own.has(p.spot.parent ?? '')) continue
      const far = Math.hypot((p.x + p.w / 2 - x) * 0.6, p.y + p.h / 2 - y)
      if (far < least) { least = far; best = p.id }
    }
    return best
  }
  return (
    <DragContext value={carry}>
      <ReactFlow nodes={nodes} edges={NO_EDGES} nodeTypes={nodeTypes} defaultViewport={start} minZoom={MIN} maxZoom={MAX} attributionPosition="top-right" className="[--xy-attribution-background-color:transparent]"
        elementsSelectable={false} nodesConnectable={false} nodesFocusable={false} disableKeyboardA11y deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} zoomOnDoubleClick={false} panOnScroll nodeDragThreshold={6}
        onPaneClick={() => b.select(null)}
        onNodeDragStart={(_, n) => setDrag({ id: n.id, over: null, inside: inside(n.id), ...n.position })}
        onNodeDrag={(_, n) => setDrag(d => { const own = d?.inside ?? inside(n.id); return { id: n.id, inside: own, ...n.position, over: nearest(n.id, n.position.x + n.width! / 2, n.position.y + n.height! / 2, own) } })}
        onNodeDragStop={(_, n) => {
          const over = drag && nearest(n.id, n.position.x + n.width! / 2, n.position.y + n.height! / 2, drag.inside), to = layout.boxes.find(p => p.id === over)
          setDrag(null)
          if (to?.kind === 'add') b.draft.edit(g => moveStep(g, n.id, to.spot))
        }}>
        <Background gap={20} size={1} className="[--xy-background-pattern-color:color-mix(in_oklab,var(--foreground)_12%,transparent)]" />
        <ViewportPortal><svg className="pointer-events-none absolute overflow-visible" style={{ zIndex: -1 }} width={1} height={1} aria-hidden><path d={layout.lines} fill="none" className="stroke-foreground/25" strokeWidth={1.5} /></svg></ViewportPortal>
        <Reveal layout={layout} id={focus} container={container} />
        <Tools layout={layout} />
      </ReactFlow>
    </DragContext>
  )
}
const NO_EDGES: never[] = [], SLIDE = 200, ROOM = 150

/** Keeps the flow in the middle when there is less room, and slides the chosen card into view. */
function Reveal({ layout, id, container }: { layout: Layout; id: string | null; container: RefObject<HTMLDivElement | null> }) {
  const flow = useReactFlow(), { fresh } = useBuilder(), latest = useRef(layout), width = useRef(container.current?.clientWidth ?? 0), going = useRef({ x: 0, y: 0, zoom: 1, until: 0 }), own = useRef(zoomFor(layout, width.current))
  latest.current = layout
  const there = !!id && layout.boxes.some(p => p.id === id)
  const place = useRef(() => {})
  place.current = () => {
    // Until the map is ready it takes no orders, for example when a link from Stats opens it on a step.
    if (!container.current || !flow.viewportInitialized) return
    // Carries on from where the last slide was going, not from halfway.
    const { x, y, zoom } = going.current.until > Date.now() ? going.current : flow.getViewport(), { clientWidth: w, clientHeight: h } = container.current
    // Next to a wide panel the paths may need to be a little smaller. Whoever chose a size keeps it.
    const next = w !== width.current && Math.abs(zoom - own.current) < 0.001 ? zoomFor(latest.current, w) : zoom, size = next / zoom
    const middle = { x: w / 2 - (width.current / 2 - x) * size, y: TOP - (TOP - y) * size, zoom: next }, by = nudge(latest.current.boxes.find(p => p.id === id), middle, { w, h }), to = { x: middle.x + by.dx, y: middle.y + by.dy, zoom: next }
    width.current = w
    own.current = next === zoom ? own.current : next
    if (to.x === x && to.y === y && next === zoom) return
    going.current = { ...to, until: Date.now() + SLIDE }
    void flow.setViewport(to, { duration: SLIDE, interpolate: 'linear' })
  }
  useEffect(() => place.current(), [id, there, flow.viewportInitialized])
  // A panel or Ask AI next to it takes some of the room, or the window changes.
  useEffect(() => { const el = container.current!, watch = new ResizeObserver(() => { if (el.clientWidth !== width.current) place.current() }); watch.observe(el); return () => watch.disconnect() }, [container])
  // What AI just changed comes into view, above the box that sums it up.
  useEffect(() => {
    const boxes = latest.current.boxes.filter(p => fresh?.has(p.id))
    if (!boxes.length || !container.current) return
    const { x, y, zoom } = flow.getViewport(), { clientWidth: w, clientHeight: h } = container.current
    const left = Math.min(...boxes.map(p => p.x)), top = Math.min(...boxes.map(p => p.y)), right = Math.max(...boxes.map(p => p.x + p.w)), bottom = Math.max(...boxes.map(p => p.y + p.h))
    if (left * zoom + x >= 0 && right * zoom + x <= w && top * zoom + y >= 0 && bottom * zoom + y <= h - ROOM) return
    void flow.setViewport(getViewportForBounds({ x: left, y: top, width: right - left, height: bottom - top }, w, h, 0.4, zoom, { top: '40px', x: '40px', bottom: `${ROOM}px` }), { duration: SLIDE })
  }, [fresh, flow, container])
  return null
}

function Tools({ layout }: { layout: Layout }) {
  const flow = useReactFlow(), { zoom } = useViewport()
  const fit = () => void flow.fitBounds({ x: layout.left, y: 0, width: layout.right - layout.left, height: layout.bottom }, { padding: { top: '32px', x: '32px', bottom: '84px' }, duration: 250 })
  return (
    <Panel position="bottom-left" className="m-3! flex items-center rounded-lg border bg-background p-0.5 shadow-xs">
      <ViewSwitch />
      <span className="flex items-center @max-md:hidden">
        <span className="mx-0.5 h-4 w-px bg-border" />
        <Tool label="Zoom out" onClick={() => void flow.zoomOut({ duration: 150 })}><Minus /></Tool>
        <button type="button" title="Back to full size" aria-label={`Zoom ${Math.round(zoom * 100)}%. Back to full size`} onClick={() => void flow.zoomTo(1, { duration: 200 })} className="w-10 rounded text-center text-xs text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">{Math.round(zoom * 100)}%</button>
        <Tool label="Zoom in" onClick={() => void flow.zoomIn({ duration: 150 })}><Plus /></Tool>
        <Tool label="Show everything" onClick={fit}><Maximize /></Tool>
      </span>
      <UndoRedo />
    </Panel>
  )
}
function UndoRedo() {
  const { draft } = useBuilder(), { canUndo, canRedo } = draft.state
  return <><span className="mx-0.5 h-4 w-px bg-border" /><Tool label={`Undo (${keys('⌘Z')})`} disabled={!canUndo} onClick={draft.undo}><Undo2 /></Tool><Tool label={`Redo (${keys('⇧⌘Z')})`} disabled={!canRedo} onClick={draft.redo}><Redo2 /></Tool></>
}
/** The buttons below the list, in the same place as on the map. */
export const ListTools = () => <div className="absolute bottom-3 left-3 flex items-center rounded-lg border bg-background p-0.5 shadow-xs"><ViewSwitch /><UndoRedo /></div>
function ViewSwitch() {
  const { lines, setLines } = useBuilder()
  return <div role="group" aria-label="View" className="flex">{([[false, 'Map', MapIcon], [true, 'List', List]] as const).map(([on, label, Icon]) => <Button key={label} variant="ghost" size="xs" aria-pressed={lines === on} className={cn('font-normal text-muted-foreground', lines === on && 'bg-accent font-medium text-foreground')} onClick={() => setLines(on)}><Icon />{label}</Button>)}</div>
}
function Tool({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-xs" aria-label={label} disabled={disabled} className="text-muted-foreground" onClick={onClick}>{children}</Button></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>
}
