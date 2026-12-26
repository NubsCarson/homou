import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, Plus } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Dashboard } from '@shared/metrics'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { SortableList } from '@/features/contacts/sortable'
import { cn } from '@/lib/utils'
import { orderDashboards, prefetchData } from './data'

const TAB = 'relative flex h-10 shrink-0 items-center px-2.5 text-sm whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset'
const ACTIVE = 'font-medium text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand'

/** The overview first, then your own pages. Drag to reorder. When they no longer fit, they scroll and a menu lists them all. */
export function DashboardTabs({ dashboards, active, search, who, onNew }: { dashboards: Dashboard[]; /** Whose numbers the pages show. */ who?: string; active: string | null; /** The dates, which stay the same from page to page. */ search: string; onNew: () => void }) {
  const navigate = useNavigate(), strip = useRef<HTMLDivElement>(null), [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    // Also when the strip gets narrower, because Ask AI opened next to it, the open page stays in sight.
    const el = strip.current!, look = () => { setCut(el.scrollWidth > el.clientWidth + 1); el.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, observer = new ResizeObserver(look)
    look()
    observer.observe(el)
    return () => observer.disconnect()
  }, [dashboards, active])
  const to = (id: string | null) => `/reports${id ? `/${id}` : ''}${search}`
  return (
    <nav aria-label="Reports" className="flex shrink-0 items-center gap-1 border-b pr-2 print:hidden">
      <div ref={strip} className="flex min-w-0 flex-1 overflow-x-auto overflow-y-hidden px-2 [scrollbar-width:none]">
        <Link to={to(null)} aria-current={active ? undefined : 'page'} className={cn(TAB, !active && ACTIVE)}>Overview</Link>
        <SortableList horizontal ids={dashboards.map(d => d.id)} onReorder={orderDashboards}>{dashboards.map(d => <Tab key={d.id} d={d} active={d.id === active} to={to(d.id)} onNear={() => prefetchData(d, search, who)} />)}</SortableList>
      </div>
      {cut && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" className="font-normal text-muted-foreground">All<ChevronDown className="opacity-50" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-96 w-64">{[{ id: null, name: 'Overview' }, ...dashboards].map(d => <DropdownMenuItem key={d.id ?? ''} onSelect={() => void navigate(to(d.id))} className={cn(d.id === active && 'font-medium')}><span className="truncate">{d.name}</span></DropdownMenuItem>)}</DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button variant="ghost" size="sm" className="font-normal text-muted-foreground" onClick={onNew} aria-label="New dashboard"><Plus /><span className="hidden sm:inline">New dashboard</span></Button>
    </nav>
  )
}
function Tab({ d, active, to, onNear }: { d: Dashboard; active: boolean; to: string; /** The pointer is on it, so a click is likely. */ onNear: () => void }) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: d.id })
  return <Link ref={setNodeRef} {...listeners} onPointerEnter={onNear} to={to} draggable={false} aria-current={active ? 'page' : undefined} title={d.name.length > 28 ? d.name : undefined} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn(TAB, active && ACTIVE, isDragging && 'z-10 rounded-md bg-accent')}><span className="max-w-52 truncate">{d.name}</span></Link>
}
