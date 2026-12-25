import { Pencil } from 'lucide-react'
import { ToggleGroup as Choice } from 'radix-ui'
import { LOOKS, type AgentLook, type AgentView } from '@shared/ai'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useNeed } from '@/features/needs/use-need'
import { useNames } from '@/features/workflows/data'
import { ago } from '@/lib/format'
import { StateWord } from './agent-card'
import { AgentFace, AgentNow, lookColor } from './agent-face'
import { jobText, startsText, stateOf } from './agent-text'

/** Who this is: its face, its job, and whether it is at work. */
export function AgentHead({ agent, onLook }: { agent: AgentView; onLook: (look: AgentLook) => void }) {
  const { missing } = useNeed('ai'), state = stateOf(agent), about = agent.description?.trim(), starts = startsText(agent, useNames())
  return (
    <div className="flex items-center gap-4 px-4 pt-5 pb-3 md:px-6">
      <FacePicker agent={agent} onLook={onLook} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-3 text-[15px] text-pretty">{about || jobText(agent)}</p>
        <p className="mt-1 text-[13px] text-pretty text-muted-foreground">{(agent.working || state === 'rest' || (state === 'on' && missing)) && <><StateWord agent={agent} />. </>}{about && `${starts}. `}{agent.latest && `Last worked ${ago(agent.latest.at)}.`}</p>
      </div>
    </div>
  )
}

const COLORS = ['Blue', 'Green', 'Amber', 'Purple', 'Pink']
const RING = 'rounded-[28%] p-1 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:ring-2 data-[state=on]:ring-foreground/70'
/** One click gives it another face or colour, and that is all there is to it. */
function FacePicker({ agent: { look, ...agent }, onLook }: { agent: AgentView; onLook: (look: AgentLook) => void }) {
  return (
    <Popover>
      <PopoverTrigger className="group/face relative shrink-0 rounded-[26%] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" aria-label="Change its face" title="Change its face">
        <AgentNow agent={{ look, ...agent }} className="size-20" />
        <span aria-hidden className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full border bg-background text-muted-foreground opacity-0 transition-opacity group-hover/face:opacity-100 group-focus-visible/face:opacity-100 group-data-[state=open]/face:opacity-100 pointer-coarse:opacity-100"><Pencil className="size-3" /></span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto space-y-3 p-3">
        <Choice.Root type="single" aria-label="Face" value={String(look.face)} onValueChange={v => v && onLook({ ...look, face: Number(v) })} className="grid grid-cols-4 gap-1">
          {Array.from({ length: LOOKS.faces }, (_, face) => <Choice.Item key={face} value={String(face)} aria-label={`Face ${face + 1}`} className={RING}><AgentFace look={{ ...look, face }} className="size-13" /></Choice.Item>)}
        </Choice.Root>
        <Choice.Root type="single" aria-label="Color" value={String(look.color)} onValueChange={v => v && onLook({ ...look, color: Number(v) })} className="flex justify-center gap-2 border-t pt-3">
          {COLORS.map((name, color) => <Choice.Item key={name} value={String(color)} aria-label={name} title={name} className="size-7 rounded-full border-3 border-popover outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:ring-2 data-[state=on]:ring-foreground/70" style={{ background: lookColor(color) }} />)}
        </Choice.Root>
      </PopoverContent>
    </Popover>
  )
}
