import { Braces } from 'lucide-react'
import { useMemo, useRef } from 'react'
import { accountFields, appointmentFields, bookingFields, companyFields, contactFields, messageFields, opportunityFields, type FieldDef } from '@shared/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useFieldSources, useValues } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { FieldSelect } from './filter-builder'

/** Every {{tag}} that can go in a message. `extra` adds outputs of earlier steps of an automation. */
export function useMergeFields(extra: FieldDef[] = []): FieldDef[] {
  const sources = useFieldSources()
  const { data: values = [] } = useValues()
  return useMemo(() => ([
    ...extra, ...contactFields(sources), ...bookingFields(sources), ...values.map(v => ({ path: `custom_values.${v.key}`, label: v.name, kind: 'text' as const })), ...companyFields(sources), ...opportunityFields(sources), ...appointmentFields(sources), ...messageFields, ...accountFields,
  ] as FieldDef[]).filter(f => !f.filterOnly), [extra, sources, values])
}
/** The { } button on its own, for editors that insert text themselves (such as the email editor). */
export function MergeMenu({ onInsert, extra, className }: { onInsert: (tag: string) => void; extra?: FieldDef[]; className?: string }) {
  const fields = useMergeFields(extra)
  return (
    <FieldSelect fields={fields} onSelect={f => onInsert(`{{${f.path}}}`)}>
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Insert a field" title="Insert a field" className={cn('text-muted-foreground', className)}><Braces /></Button>
    </FieldSelect>
  )
}
type Props = { value: string; onChange: (value: string) => void; placeholder?: string; rows?: number; multiline?: boolean; extra?: FieldDef[]; className?: string; id?: string }
/** A text box with a menu for inserting merge tags at the cursor. */
export function MergeField({ value, onChange, placeholder, rows = 4, multiline = true, extra, className, id }: Props) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  const insert = (tag: string) => {
    const el = ref.current
    const at = el?.selectionStart ?? value.length, to = el?.selectionEnd ?? at
    onChange(value.slice(0, at) + tag + value.slice(to))
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + tag.length, at + tag.length) })
  }
  return (
    <div className={cn('relative', className)}>
      {multiline ? <Textarea id={id} ref={ref} rows={rows} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className="pr-9" /> : <Input id={id} ref={ref} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className="pr-9" />}
      <MergeMenu onInsert={insert} extra={extra} className="absolute top-1.5 right-1.5" />
    </div>
  )
}
