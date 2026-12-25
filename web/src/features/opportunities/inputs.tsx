import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { Building2, Check, ChevronsUpDown, Plus } from 'lucide-react'
import { useEffect, useState, type ComponentProps } from 'react'
import type { CompanyView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api, qs } from '@/lib/api'
import { readMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useMoney } from './deals'

/** `before` is what stays when it is not an amount. */
export const toCents = (text: string, before = 0) => { const n = text.trim() ? readMoney(text) : 0; return n === null ? before : Math.max(0, Math.round(n * 100)) }

/** Shows "$4,800" and turns into a plain number while you type. Saves on Enter or when you leave the field. */
export function MoneyInput({ cents, onSave, className, ...props }: { cents: number; onSave: (cents: number) => void } & Omit<ComponentProps<typeof Input>, 'onChange' | 'value'>) {
  const money = useMoney()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => { if (draft !== null && toCents(draft, cents) !== cents) onSave(toCents(draft)); setDraft(null) }
  return (
    <Input inputMode="decimal" {...props} className={cn('tabular-nums', className)} value={draft ?? money.full(cents)}
      onFocus={e => { setDraft(cents ? String(cents / 100) : ''); const el = e.currentTarget; requestAnimationFrame(() => el.select()) }}
      onChange={e => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setDraft(String(cents / 100)); const el = e.currentTarget; requestAnimationFrame(() => el.blur()) } }} />
  )
}

/** With `later` a new company is not added yet: `onChange` gets only its name, and it is made together with the rest. */
export function CompanyPicker({ value, name, onChange, later }: { value: string | null; name: string | null; onChange: (id: string | null, name: string | null) => void; later?: boolean }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const { data = [], isPlaceholderData: old } = useQuery({ queryKey: ['companies', 'pick', search.trim()], queryFn: () => api.get<CompanyView[]>(`/companies${qs({ search: search.trim(), limit: 50 })}`), enabled: open, placeholderData: keepPreviousData })
  // Results arrive after typing, so point Enter at the first one each time.
  const [active, setActive] = useState('')
  useEffect(() => setActive(data[0]?.id ?? '__create'), [data])
  const pick = (id: string | null, picked: string | null) => { onChange(id, picked); setOpen(false) }
  const create = useMutation({ mutationFn: (company: string) => api.post<CompanyView>('/companies', { name: company }), onSuccess: c => pick(c.id, c.name) })
  const typed = search.trim()
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (o) setSearch('') }}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-label="Company" className={cn('w-full justify-between font-normal', !name && 'text-muted-foreground')}>
          <span className="flex min-w-0 items-center gap-2"><Building2 className="text-muted-foreground" /><span className="truncate">{name ?? 'Add a company'}</span></span><ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command shouldFilter={false} value={active} onValueChange={setActive} onKeyDown={e => { if (e.key === 'Enter' && old) e.preventDefault() }}>
          <CommandInput placeholder="Company name" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>No companies found</CommandEmpty>
            <CommandGroup>
              {(value || name) && !typed && <CommandItem value="__none" onSelect={() => pick(null, null)} className="text-muted-foreground">No company</CommandItem>}
              {data.map(c => <CommandItem key={c.id} value={c.id} onSelect={() => pick(c.id, c.name)}><span className="truncate">{c.name}</span>{c.id === value && <Check className="ml-auto" />}</CommandItem>)}
              {typed && !data.some(c => c.name.toLowerCase() === typed.toLowerCase()) && <CommandItem value="__create" onSelect={() => { if (later) pick(null, typed); else if (!create.isPending) create.mutate(typed) }}><Plus />Add "{typed}"</CommandItem>}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
