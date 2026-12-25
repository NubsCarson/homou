import type { LucideIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

/** One ready-made automation or agent to start from. `face` takes the place of the icon. */
export function StartCard({ icon: Icon, face, name, description, note, ...props }: Omit<ComponentProps<'button'>, 'name'> & { icon?: LucideIcon; face?: ReactNode; name: string; description: string; note?: string }) {
  return (
    <button type="button" data-makes {...props} className="flex gap-3 rounded-lg border p-3 text-left transition-colors outline-none hover:border-foreground/25 hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60">
      {face ?? <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted">{Icon && <Icon className="size-4 text-foreground/80" />}</span>}
      <span className="min-w-0"><span className="block text-[13px] font-medium">{name}</span><span className="mt-0.5 block text-xs text-pretty text-muted-foreground">{description}</span>{note && <span className="mt-1 block text-xs text-pretty text-muted-foreground">{note}</span>}</span>
    </button>
  )
}
