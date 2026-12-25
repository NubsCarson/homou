import { EditorContent } from '@tiptap/react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { AccountSettings } from '@shared/types'
import { FieldInput } from '@/components/app/field-input'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { FormatButtons, useEmailEditor } from '@/features/conversations/email-editor'
import { useWanted } from '@/features/needs/ask'
import { api, showError } from '@/lib/api'
import { queryClient, useAccount, type Account } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Group } from './group'

type Key = keyof AccountSettings
type Save = (key: Key, value: string) => void
/** Saves one detail at a time and says "Saved" next to it for a moment. */
function useSave() {
  const [saved, setSaved] = useState<Key | null>(null)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  const save: Save = (key, value) => {
    const all = ['settings', 'account'], before = queryClient.getQueryData<Account>(all)
    queryClient.setQueryData<Account>(all, old => old && { ...old, [key]: value })
    api.patch('/account', { [key]: value }).then(() => {
      setSaved(key)
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setSaved(null), 2000)
    }, err => { if (before) queryClient.setQueryData<Account>(all, old => old && { ...old, [key]: before[key] }); showError(err) })
  }
  return { saved, save }
}

export function BusinessSettings() {
  const { data: account } = useAccount()
  const { saved, save } = useSave()
  if (!account) return <div className="space-y-6"><Skeleton className="h-64" /><Skeleton className="h-48" /></div>
  const text = (key: Key, label: string, kind: 'text' | 'email' | 'phone' | 'url' | 'longtext' = 'text', more: { hint?: ReactNode; placeholder?: string; wide?: boolean; className?: string } = {}) => (
    <Row key={key} name={key} label={label} saved={saved === key} hint={more.hint} wide={more.wide}>{id => <FieldInput id={id} kind={kind} value={account[key]} onChange={v => save(key, v ?? '')} placeholder={more.placeholder} className={more.className} />}</Row>
  )
  return (
    <div className="space-y-8">
      <Group title="Details" description="Your name and business show up in messages and on calendar invites.">
        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          {text('businessName', 'Business name')}{text('ownerName', 'Your name')}
          {text('ownerEmail', 'Email', 'email')}{text('ownerPhone', 'Phone', 'phone')}
          {text('website', 'Website', 'url', { placeholder: 'https://' })}{text('address', 'Address')}
          <Row label="Time zone" saved={saved === 'timezone'}>{id => <TimeZone id={id} value={account.timezone} onChange={v => save('timezone', v)} />}</Row>
          <Row label="Currency" saved={saved === 'currency'}>{id => <Currency id={id} value={account.currency} onChange={v => save('currency', v)} />}</Row>
        </div>
      </Group>
      <Group id="signature" title="Email signature" description={<>Goes at the end of the emails you send from here. You can turn it off under <Link to="/settings/connections#google" className="text-foreground underline-offset-4 hover:underline">Google</Link>.</>}>
        <Row label="Signature" hideLabel saved={saved === 'emailSignature'} wide>{() => <Signature value={account.emailSignature} onSave={v => save('emailSignature', v)} />}</Row>
      </Group>
      <Group id="about" title="For AI" description="Read by AI before it writes anything for you. The more it knows, the less you fix.">
        <div className="space-y-4">
          {text('aboutBusiness', 'About your business', 'longtext', { wide: true, className: 'min-h-32', placeholder: 'What you do, who you help, what it costs, what makes you different, and anything AI should never promise.' })}
          {text('aiVoice', 'How you write', 'longtext', { wide: true, className: 'min-h-20', placeholder: 'For example: short and friendly, first names, no exclamation marks. Paste a message you like as an example.' })}
        </div>
      </Group>
    </div>
  )
}

function Row({ name, label, hint, saved, wide, hideLabel, children }: { /** For links that lead to this one. */ name?: Key; label: string; hint?: ReactNode; saved: boolean; wide?: boolean; hideLabel?: boolean; children: (id: string) => ReactNode }) {
  const id = useId(), box = useRef<HTMLDivElement>(null), wanted = useWanted(), here = !!name && wanted === name
  useEffect(() => { if (here) box.current?.querySelector<HTMLElement>('input, textarea')?.focus() }, [here])
  return (
    <div ref={box} id={name} className={cn('min-w-0 scroll-mt-28', wide && 'sm:col-span-2')}>
      <div className={cn('mb-1.5 flex h-5 items-center gap-2', hideLabel && !saved && 'sr-only')}>
        <label htmlFor={id} className={cn('text-[13px] font-medium', hideLabel && 'sr-only')}>{label}</label>
        <span role="status" className={cn('ml-auto flex items-center gap-1 text-xs text-muted-foreground transition-opacity', saved ? 'opacity-100' : 'opacity-0')}>{saved && <><Check className="size-3 text-success" />Saved</>}</span>
      </div>
      {children(id)}
      {hint && <p className="mt-1.5 text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** Saves a moment after typing stops, and when leaving the box. */
export function Signature({ value, onSave }: { value: string; onSave: (html: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef({ draft, onSave })
  latest.current = { draft, onSave }
  const commit = () => { if (latest.current.draft !== null) { latest.current.onSave(latest.current.draft); setDraft(null) } }
  useEffect(() => {
    if (draft === null) return
    const t = setTimeout(commit, 1200)
    return () => clearTimeout(t)
  }, [draft])
  useEffect(() => () => { if (latest.current.draft !== null) latest.current.onSave(latest.current.draft) }, [])
  const editor = useEmailEditor({ value: draft ?? value, onChange: setDraft, placeholder: 'Your name, role and phone number', className: 'min-h-28' })
  return (
    <div onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) commit() }} className="rounded-md border border-input shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30">
      <div className="flex items-center gap-0.5 border-b px-1.5 py-1"><FormatButtons editor={editor} /></div>
      <EditorContent editor={editor} />
    </div>
  )
}

type Option = { value: string; label: string; note?: string }
/** Only what has every typed word in it. Looking for single letters finds Dublin and Lisbon for "berlin". */
const hasWords = (_: string, typed: string, names: string[] = []) => Number(typed.toLowerCase().split(/\s+/).every(w => names.join(' ').toLowerCase().includes(w)))
function PickOne({ id, value, label, options, onChange, search }: { id: string; value: string; label: string; options: Option[]; onChange: (value: string) => void; search: string }) {
  const [open, setOpen] = useState(false), list = useRef<HTMLDivElement>(null)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button id={id} variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal"><span className="truncate">{label}</span><ChevronsUpDown className="text-muted-foreground" /></Button></PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command defaultValue={value} filter={hasWords}>
          <CommandInput placeholder={search} onValueChange={() => list.current?.scrollTo({ top: 0 })} />
          <CommandList ref={list}>
            <CommandEmpty>Nothing matches</CommandEmpty>
            <CommandGroup>{options.map(o => <CommandItem key={o.value} value={o.value} keywords={[o.label, o.note ?? '']} onSelect={() => { setOpen(false); if (o.value !== value) onChange(o.value) }}><span className="truncate">{o.label}</span>{o.note && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{o.note}</span>}{o.value === value && <Check className={o.note ? undefined : 'ml-auto'} />}</CommandItem>)}</CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
const zoneName = (zone: string) => zone.replaceAll('_', ' ').replace(/^.*\//, (area: string) => `${area.slice(0, -1).replaceAll('/', ', ')}: `)
const offset = (zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts().find(p => p.type === 'timeZoneName')?.value ?? ''
let zones: Option[] | undefined
export function TimeZone({ id, value, onChange }: { id: string; value: string; onChange: (zone: string) => void }) {
  zones ??= Intl.supportedValuesOf('timeZone').map(z => ({ value: z, label: zoneName(z), note: offset(z) }))
  return <PickOne id={id} value={value} label={`${zoneName(value)} (${offset(value)})`} options={zones} onChange={onChange} search="City or region" />
}
const currencyName = new Intl.DisplayNames('en', { type: 'currency' })
const CURRENCIES: Option[] = Intl.supportedValuesOf('currency').map(c => ({ value: c, label: currencyName.of(c) ?? c, note: c }))
export function Currency({ id, value, onChange }: { id: string; value: string; onChange: (currency: string) => void }) {
  return <PickOne id={id} value={value} label={`${currencyName.of(value)} (${value})`} options={CURRENCIES} onChange={onChange} search="Currency" />
}
