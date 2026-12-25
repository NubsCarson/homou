import { Search, X } from 'lucide-react'
import type { ComponentProps } from 'react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'

/** The search box of a list. Esc or the cross empties it. */
export function SearchInput({ value, onChange, className, onKeyDown, ...props }: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & { value: string; onChange: (text: string) => void; placeholder: string }) {
  return (
    <InputGroup className={cn('h-8 w-full sm:w-64', className)}>
      <InputGroupAddon><Search /></InputGroupAddon>
      <InputGroupInput aria-label={props.placeholder} value={value} onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { onChange(''); e.currentTarget.blur() } else onKeyDown?.(e) }} {...props} />
      {value && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => onChange('')}><X /></InputGroupButton></InputGroupAddon>}
    </InputGroup>
  )
}
