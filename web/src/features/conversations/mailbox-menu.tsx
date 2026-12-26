import { Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import type { MailboxView } from '@shared/campaigns'
import { hasWords } from '@shared/words'
import { usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const FEW = 8
/** Which mailbox an email goes out from. While you work alone these are the addresses. In a team it says whose, yours first. */
export function MailboxMenu({ value, choices, onChange }: { value?: MailboxView; choices: MailboxView[]; onChange: (id: string) => void }) {
  const { me, by, callIt } = usePeople(), [open, setOpen] = useState(false)
  const alone = (m: MailboxView) => !!m.memberId && !!by(m.memberId) && choices.filter(x => x.memberId === m.memberId).length === 1
  const name = !value ? "Use the team's" : !me || !alone(value) ? value.email : value.memberId === me.id ? 'your mailbox' : `${callIt(value.memberId)}'s mailbox`
  const button = <Button type="button" variant="ghost" size="xs" aria-label={value ? `From ${value.email}` : undefined} title={value && `Goes out from ${value.email}`} className="min-w-0 shrink font-normal text-muted-foreground"><span className="truncate first-letter:uppercase">{value && <span className="max-sm:hidden">From </span>}{name}</span><ChevronDown /></Button>
  if (!me) return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 max-w-80">{choices.map(m => <DropdownMenuCheckboxItem key={m.id} checked={m.id === value?.id} onCheckedChange={() => onChange(m.id)}><span className="truncate">{m.email}</span></DropdownMenuCheckboxItem>)}</DropdownMenuContent>
    </DropdownMenu>
  )
  const groups = ([['Yours', choices.filter(m => m.memberId === me.id)], ["The team's", choices.filter(m => !m.memberId)], ["Teammates'", choices.filter(m => m.memberId && m.memberId !== me.id)]] as const).filter(([, some]) => some.length)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        <Command filter={(_, words, names) => Number(hasWords(names!.join(' '), words))}>
          {choices.length > FEW && <CommandInput placeholder="Find a mailbox" />}
          <CommandList className="max-h-80">
            <CommandEmpty>Nothing found</CommandEmpty>
            {groups.map(([title, some]) => (
              <CommandGroup key={title} heading={title}>
                {some.map(m => <CommandItem key={m.id} value={m.id} keywords={[m.email, by(m.memberId)?.name ?? '']} className="max-sm:h-11" onSelect={() => { setOpen(false); onChange(m.id) }}><span className="min-w-0 flex-1 truncate">{m.email}</span>{title === "Teammates'" && <span className="shrink-0 text-xs text-muted-foreground">{callIt(m.memberId)}</span>}{m.id === value?.id && <Check className="text-foreground" />}</CommandItem>)}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
