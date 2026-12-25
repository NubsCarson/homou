import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { Tag } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api } from '@/lib/api'
import { useTags } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { MultiSelect } from './multi-select'

export function TagBadge({ tag, onRemove, className }: { tag: Pick<Tag, 'name' | 'color'>; onRemove?: () => void; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 max-w-40 items-center gap-1.5 rounded-md border px-1.5 text-xs', className)}>
      <span className="size-1.5 shrink-0 rounded-full" style={{ background: tag.color }} />
      <span className="truncate">{tag.name}</span>
      {onRemove && <button type="button" aria-label={`Remove ${tag.name}`} onClick={onRemove} className="-mr-0.5 text-muted-foreground hover:text-foreground"><X className="size-3" /></button>}
    </span>
  )
}
/** Makes a tag. Known straight away, so whoever gets it shows it and messages about it can name it. */
function useNewTag(then: (tag: Tag) => void) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (name: string) => api.post<Tag>('/tags', { name }), onSuccess: tag => { qc.setQueryData<Tag[]>(['tags'], old => old?.some(t => t.id === tag.id) ? old : [...old ?? [], tag]); then(tag) } }).mutate
}
/** Several tags in one field of a form. New ones are made right there. */
export function TagSelect({ id, value, onChange, placeholder }: { id?: string; value: string[]; onChange: (ids: string[]) => void; placeholder?: string }) {
  const { data: tags } = useTags(), create = useNewTag(tag => onChange([...value, tag.id]))
  const gone = tags ? value.filter(v => !tags.some(t => t.id === v)) : []
  return <MultiSelect id={id} options={[...tags ?? [], ...gone.map(v => ({ id: v, name: 'Deleted tag', color: '#999999' }))].map(t => ({ value: t.id, label: t.name, color: t.color }))} value={value} onChange={onChange} placeholder={placeholder} onCreate={create} />
}
/** Pick existing tags or type a new one. `value` holds tag ids. With `onCreate` a new tag is not made here: whoever asked gets its name. */
export function TagPicker({ value, onChange, children, align = 'start', onCreate }: { value: string[]; onChange: (ids: string[]) => void; children?: ReactNode; align?: 'start' | 'end'; onCreate?: (name: string) => void }) {
  const [search, setSearch] = useState('')
  const { data: tags = [] } = useTags()
  const create = useNewTag(tag => { onChange([...value, tag.id]); setSearch('') })
  const isNew = search.trim() && !tags.some(t => t.name.toLowerCase() === search.trim().toLowerCase())
  return (
    <Popover>
      <PopoverTrigger asChild>{children ?? <Button variant="ghost" size="xs" className="text-muted-foreground"><Plus />Tag</Button>}</PopoverTrigger>
      <PopoverContent className="w-60 p-0" align={align}>
        <Command>
          <CommandInput placeholder="Find or add a tag" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{isNew ? '' : 'No tags yet'}</CommandEmpty>
            <CommandGroup>
              {tags.map(t => {
                const on = value.includes(t.id)
                return (
                  <CommandItem key={t.id} value={t.name} onSelect={() => onChange(on ? value.filter(v => v !== t.id) : [...value, t.id])}>
                    <span className="size-2 rounded-full" style={{ background: t.color }} /><span className="truncate">{t.name}</span>{on && <Check className="ml-auto" />}
                  </CommandItem>
                )
              })}
              {isNew && <CommandItem value={`create ${search}`} onSelect={() => { if (!onCreate) return create(search.trim()); onCreate(search.trim()); setSearch('') }}><Plus />Create "{search.trim()}"</CommandItem>}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
