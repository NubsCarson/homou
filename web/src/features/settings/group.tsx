import type { ReactNode } from 'react'

/** A titled block on a settings screen. `id` lets links jump to it. */
export function Group({ id, title, description, actions, children }: { id?: string; title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="min-w-0 flex-1"><h3 className="font-medium">{title}</h3>{description && <p className="text-[13px] text-pretty text-muted-foreground">{description}</p>}</div>
        {actions}
      </div>
      {children}
    </section>
  )
}
