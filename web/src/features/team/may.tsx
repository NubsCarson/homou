import { ChevronDown } from 'lucide-react'
import { LOOKING_RIGHTS, type Me, type Right, type Role, type Sees } from '@shared/team'
import { asRights, MEMBER_RIGHTS, RIGHTS_IN_ORDER, rightLabel, rightsOf, ROLES, SEES } from '@shared/people'
import { MultiSelect } from '@/components/app/multi-select'
import { PersonAvatar } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { usePeopleInTeam } from './menu'

export type Standing = { role: Role; sees: Sees; rights: Right[] }
export const START: Standing = { role: 'member', sees: 'all', rights: [...MEMBER_RIGHTS] }
const RIGHT_OPTIONS = RIGHTS_IN_ORDER.map(r => ({ value: r, label: rightLabel(r) }))
/** Only an owner makes others an admin or an owner. */
const rolesFor = (me: Pick<Me, 'role'>) => (me.role === 'owner' ? (['member', 'admin', 'owner'] as const) : (['member'] as const))

export const RoleSelect = ({ me, value, onChange, className }: { me: Pick<Me, 'role'>; value: Role; onChange: (role: Role) => void; className?: string }) => (
  <Select value={value} onValueChange={v => onChange(v as Role)}><SelectTrigger aria-label="Role" className={className ?? 'w-full'}><SelectValue /></SelectTrigger><SelectContent>{rolesFor(me).map(r => <SelectItem key={r} value={r}>{ROLES[r]}</SelectItem>)}</SelectContent></Select>
)
export const SeesSelect = ({ value, onChange, className }: { value: Sees; onChange: (sees: Sees) => void; className?: string }) => (
  <Select value={value} onValueChange={v => onChange(v as Sees)}><SelectTrigger aria-label="Sees" className={className ?? 'w-full'}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SEES).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent></Select>
)
export const RightsSelect = ({ value, onChange, className }: { value: Right[]; onChange: (rights: Right[]) => void; className?: string }) => (
  // Whoever may only look has nothing of the rest, so it is not offered.
  <MultiSelect aria-label="Can" options={value.includes('write') ? RIGHT_OPTIONS : RIGHT_OPTIONS.filter(o => o.value === 'write' || LOOKING_RIGHTS.includes(o.value))} value={value} onChange={v => onChange(v as Right[])} placeholder="Only look" className={className} />
)
/** Copies what somebody else sees and may do. `without`: whom it is for. */
export function SameAs({ without, onPick, className }: { without?: string; onPick: (like: Pick<Standing, 'sees' | 'rights'>) => void; className?: string }) {
  const like = usePeopleInTeam()?.filter(p => p.role === 'member' && p.id !== without && p.status !== 'left' && p.status !== 'leaving') ?? []
  if (!like.length) return null
  return <DropdownMenu><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="xs" className={cn('text-muted-foreground', className)}>Same as<ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">{like.map(p => <DropdownMenuItem key={p.id} onSelect={() => onPick({ sees: p.sees, rights: rightsOf(p) })}><PersonAvatar id={p.id} />{p.name}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>
}
/** All of it for somebody new, or the same as somebody who is there already. */
export function StandingFields({ me, value, onChange }: { me: Pick<Me, 'role'>; value: Standing; onChange: (value: Standing) => void }) {
  const label = 'mb-1.5 block text-[13px] font-medium'
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className={value.role === 'member' ? '' : 'col-span-2'}><p className={label}>Role</p><RoleSelect me={me} value={value.role} onChange={role => onChange({ ...value, role })} /></div>
        {value.role === 'member' && <div><p className={label}>Sees</p><SeesSelect value={value.sees} onChange={sees => onChange({ ...value, sees })} /></div>}
      </div>
      {value.role === 'member' && (
        <div>
          <div className="mb-1.5 flex h-5 items-center justify-between"><p className="text-[13px] font-medium">Can</p>
            <SameAs className="-mr-1.5" onPick={like => onChange({ role: 'member', ...like })} />
          </div>
          <RightsSelect value={value.rights} onChange={rights => onChange({ ...value, rights })} />
        </div>
      )}
    </div>
  )
}
export { asRights }
