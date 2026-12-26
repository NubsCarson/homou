import type { ReactNode } from 'react'

/** A titled block on a settings screen, with the title beside it when there is room. `id` lets links jump to it. */
export function Group({ id, title, description, actions, children }: { id?: string; title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 @5xl:grid @5xl:grid-cols-[14rem_minmax(0,1fr)] @5xl:gap-x-8">
      <div className="mb-4 flex items-start gap-3 @5xl:mb-0 @5xl:flex-col">
        <div className="min-w-0 flex-1 @5xl:flex-none"><h3 className="font-medium">{title}</h3>{description && <p className="text-[13px] text-pretty text-muted-foreground">{description}</p>}</div>
        {actions}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}
