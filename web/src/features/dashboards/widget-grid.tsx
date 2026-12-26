import { closestCenter, DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, PointerSensor, pointerWithin, useSensor, useSensors, type CollisionDetection, type KeyboardCoordinateGetter } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Widget, WidgetData } from '@shared/metrics'
import { Ghost, WidgetCard } from './widget-card'

const GAP = 16, UNIT = 64
/** Twelve columns, two on a narrower screen, and on a phone everything but the numbers takes the full width. */
const layoutFor = (width: number) => (width >= 820 ? 12 : 2)
const spanOf = (w: Widget, columns: number, width: number) => (columns === 12 ? w.w : w.w > 6 || (width < 560 && w.type !== 'number') ? 2 : 1)
const LEAST = { number: [2, 2], text: [2, 1] } as Record<string, [number, number]>

export function WidgetGrid({ widgets: saved, data, currency, locked, onChange, actionsFor }: { widgets: Widget[]; /** Somebody else's to change. */ locked?: boolean; data: Record<string, WidgetData> | undefined; currency: string; onChange: (widgets: Widget[]) => void; actionsFor: (w: Widget) => React.ComponentProps<typeof WidgetCard>['actions'] }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(1000)
  useLayoutEffect(() => { const el = box.current!, observer = new ResizeObserver(() => setWidth(el.clientWidth)); setWidth(el.clientWidth); observer.observe(el); return () => observer.disconnect() }, [])
  const columns = layoutFor(width), cell = (width + GAP) / columns
  // How it looks while something is being dragged. Saved when it is let go.
  const [draft, setDraft] = useState<Widget[] | null>(null), [active, setActive] = useState<string | null>(null), start = useRef<Widget | null>(null)
  const widgets = draft ?? saved, sizing = active?.startsWith('size:') ? active.slice(5) : null, moving = active && !sizing ? widgets.find(w => w.id === active) : null
  const keys: KeyboardCoordinateGetter = (e, args) => {
    if (!String(args.active).startsWith('size:')) return sortableKeyboardCoordinates(e, args)
    const step = { ArrowRight: [cell, 0], ArrowLeft: [-cell, 0], ArrowDown: [0, UNIT], ArrowUp: [0, -UNIT] }[e.code]
    if (!step) return
    e.preventDefault()
    return { x: args.currentCoordinates.x + step[0], y: args.currentCoordinates.y + step[1] }
  }
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: keys }))
  const under: CollisionDetection = args => (args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)).filter(c => !String(c.id).startsWith('size:'))
  const stop = () => { setActive(null); setDraft(null) }
  return (
    <DndContext sensors={sensors} collisionDetection={under} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={e => { const id = String(e.active.id); setActive(id); setDraft(saved); start.current = saved.find(w => w.id === id.replace('size:', '')) ?? null }}
      onDragOver={({ active: a, over }) => { if (!over || String(a.id).startsWith('size:') || a.id === over.id) return; setDraft(now => { const all = now ?? saved; return arrayMove(all, all.findIndex(w => w.id === a.id), all.findIndex(w => w.id === over.id)) }) }}
      onDragMove={({ active: a, delta }) => {
        const from = start.current
        if (!from || !String(a.id).startsWith('size:')) return
        const [least, low] = LEAST[from.type] ?? [3, 3], w = columns === 12 ? Math.min(12, Math.max(least, from.w + Math.round(delta.x / cell))) : from.w, h = Math.min(14, Math.max(low, from.h + Math.round(delta.y / UNIT)))
        setDraft(now => { const all = now ?? saved, old = all.find(x => x.id === from.id); return old && old.w === w && old.h === h ? all : all.map(x => (x.id === from.id ? { ...x, w, h } : x)) })
      }}
      onDragCancel={stop} onDragEnd={() => { if (draft && draft.some((w, i) => w !== saved[i])) onChange(draft); stop() }}>
      <div ref={box} data-widget-grid className="grid grid-flow-row-dense" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: UNIT - GAP, gap: GAP }}>
        <SortableContext items={widgets.map(w => w.id)} strategy={() => null}>
          {widgets.map(w => <WidgetCard key={w.id} widget={w} data={data?.[w.id]} currency={currency} columns={columns} resizing={sizing === w.id} locked={locked} actions={actionsFor(w)} style={{ gridColumn: `span ${spanOf(w, columns, width)}`, gridRow: `span ${w.h}` }} />)}
        </SortableContext>
      </div>
      <DragOverlay dropAnimation={null}>{moving && <Ghost>{moving.title || 'Text'}</Ghost>}</DragOverlay>
    </DndContext>
  )
}
