import type { ComponentProps, KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

/** The tabs under a title. Arrow keys move between them. */
export function TabBar({ className, ...props }: ComponentProps<'div'>) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')].filter(t => t.offsetParent), at = tabs.indexOf(e.target as HTMLElement)
    if (!step || at < 0) return
    e.preventDefault()
    const next = tabs[(at + step + tabs.length) % tabs.length]
    next.focus()
    next.click()
  }
  return <div role="tablist" onKeyDown={onKeyDown} className={cn('flex shrink-0 overflow-x-auto border-b px-2 [scrollbar-width:none]', className)} {...props} />
}
/** `look` is whether it looks chosen, for the rare tab that is chosen only at some widths. */
export function TabButton({ active, look = active, count, className, children, ...props }: ComponentProps<'button'> & { active: boolean; look?: boolean; count?: number }) {
  return (
    <button type="button" role="tab" aria-selected={active} {...props} className={cn('relative flex h-10 shrink-0 items-center gap-1.5 px-2.5 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset', look && 'font-medium text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand', className)}>
      {children}{count ? <span className="font-normal text-muted-foreground tabular-nums">{count.toLocaleString()}</span> : null}
    </button>
  )
}
