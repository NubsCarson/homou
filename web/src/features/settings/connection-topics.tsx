import { ChevronDown, CircleAlert } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { TOPICS, type Connection, type Topic } from '@shared/connections'
import { BrandTile, CONNECTION_BRAND } from '@/components/app/brand-logo'
import { useWanted } from '@/features/needs/ask'
import { cn } from '@/lib/utils'

type Props = { /** Never folded away. */ isOn: (c: Connection) => boolean; needsYou?: (c: Connection) => boolean; /** The one that is open. */ open?: string; /** How the two columns are cut, where there is room for them. */ split: string; /** Said instead of what always stands under a topic, by its key. */ about?: Record<string, ReactNode>; /** On top of its cards. */ above?: Record<string, ReactNode>; /** Below its cards, inside the same topic box. */ below?: Record<string, ReactNode>; children: (c: Connection) => ReactNode }

/** Every connection next to what it is for, in the settings and in the first-time setup. */
export const ConnectionTopics = (props: Props) => <div className="@container"><div className="space-y-7">{TOPICS.map(t => <TopicSection key={t.key} topic={t} {...props} />)}</div></div>

function TopicSection({ topic: { key, name, about, cards }, isOn, needsYou, open, split, about: now, above, below, children }: Props & { topic: Topic }) {
  const id = useId(), [all, setAll] = useState(false), [was, setWas] = useState<string>(), wanted = useWanted() === key
  const folded = cards.filter(c => c.more && !isOn(c))
  // The sign stays with the last word, instead of standing on a line of its own.
  const [, first, last] = /^(.*) (\S+)$/.exec(name) ?? ['', '', name]
  // A link to one that is folded away brings it out.
  if (open !== was) { setWas(open); if (folded.some(c => c.key === open)) setAll(true) }
  return (
    <section id={key} aria-labelledby={id} className={cn('grid scroll-mt-6 gap-y-2.5', split)}>
      <div className="pt-0.5">
        <h3 id={id} className="font-medium">{first && `${first} `}<span className="whitespace-nowrap">{last}{cards.some(c => needsYou?.(c)) && <CircleAlert role="img" aria-label="Something needs you" className="ml-1.5 inline size-3.5 -translate-y-px text-warning" />}</span></h3>
        <p className="text-[13px] text-pretty text-muted-foreground">{now?.[key] ?? about}</p>
      </div>
      <div className={cn('self-start overflow-clip rounded-lg border', wanted && 'ring-2 ring-brand/40')}>
        {above?.[key]}
        <ul className="divide-y">
          {(all ? cards : cards.filter(c => !folded.includes(c))).map(c => <li key={c.key}>{children(c)}</li>)}
          {folded.length > 0 && (
            <li>
              <button type="button" aria-expanded={all} onClick={() => setAll(a => !a)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[13px] text-muted-foreground outline-none hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
                <span className="min-w-0 flex-1 pl-12">{all ? 'Show fewer' : <><span className="text-foreground">{folded.length} more</span> {folded.map(c => c.name).join(', ')}</>}</span>
                <ChevronDown aria-hidden className={cn('size-4 shrink-0 transition-transform', all && 'rotate-180')} />
              </button>
            </li>
          )}
        </ul>
        {below?.[key]}
      </div>
    </section>
  )
}

/** What a connection says about itself before it is opened. `title` is the link or button for all of it. */
export function ConnectionFace({ connection: { key, name, ...c }, title, costs = c.costs, says = c.gives, children }: { connection: Connection; title: ReactNode; costs?: string; says?: string; children: ReactNode }) {
  return (
    <div className="group relative flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
      <BrandTile brand={CONNECTION_BRAND[key]} name={name} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2"><h4 className="font-medium">{title}</h4>{c.mark && <span className="rounded bg-muted px-1.5 text-xs whitespace-nowrap text-muted-foreground">{c.mark}</span>}<p className="text-xs text-muted-foreground">{costs}</p></div>
        <p className="text-[13px] text-pretty wrap-anywhere text-muted-foreground">{says}</p>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2.5 text-[13px] text-muted-foreground">{children}</div>
    </div>
  )
}
/** For the link or button in the title: it takes in the whole row. */
export const WHOLE = 'outline-none after:absolute after:inset-0 focus-visible:after:rounded-lg focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset'
