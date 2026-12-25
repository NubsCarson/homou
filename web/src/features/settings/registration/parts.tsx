import parsePhoneNumber from 'libphonenumber-js'
import { ArrowRight, Check, ChevronDown, CircleAlert, ExternalLink, Sparkles, TriangleAlert } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { Choice, CopyList, Place, Reason, RegistrationForm, Stage } from '@shared/registration'
import { showTaxId, taxIdProblem } from '@shared/registration'
import { MultiSelect } from '@/components/app/multi-select'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { api, showError } from '@/lib/api'
import { phoneText } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CopyText } from '../widget-install'
import { useWizard } from './use-registration'

/** The fields that hold one piece of text. */
type TextKey = { [K in keyof RegistrationForm]: RegistrationForm[K] extends string ? K : never }[keyof RegistrationForm]
type Common = { name: TextKey; label: string; help?: ReactNode; optional?: boolean; className?: string }

/** Label, box, and below it what is wrong, what to watch out for, or a hint. */
export function Wrap({ name, label, help, optional, id, children, className, extra, problem: own }: Omit<Common, 'name'> & { name: keyof RegistrationForm | 'taxId'; id?: string; children: ReactNode; extra?: ReactNode; /** For one of several boxes that share a name. Blank when this one is fine. */ problem?: string }) {
  const { shown, warnings } = useWizard(), problem = own ?? shown[name], warning = !problem && warnings[name]
  const Label = id ? FieldLabel : 'p'
  return (
    <Field data-field={name} className={cn('gap-1.5', className)}>
      <div className="flex min-h-5 items-center gap-2"><Label {...(id ? { htmlFor: id } : { className: 'text-sm leading-snug font-medium' })}>{label}{!optional && <span aria-hidden className={cn('text-muted-foreground', id ? '-ml-1' : 'ml-1')}>*</span>}{optional && <span className="font-normal text-muted-foreground">Optional</span>}</Label>{extra && <span className="ml-auto flex items-center gap-1">{extra}</span>}</div>
      {children}
      {problem ? <FieldError className="text-[13px]">{problem}</FieldError> : warning ? <p className="flex gap-1.5 text-[13px] text-pretty"><TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />{warning}</p> : help && <FieldDescription className="text-[13px] text-pretty">{help}</FieldDescription>}
    </Field>
  )
}
export function TextField({ name, type = 'text', placeholder, max, ...rest }: Common & { type?: string; placeholder?: string; max?: number }) {
  const { form, set, touch, shown } = useWizard(), id = useId()
  return <Wrap name={name} id={id} {...rest}><Input id={id} type={type} autoComplete="off" placeholder={placeholder} maxLength={max ?? 2_048} aria-invalid={!!shown[name]} value={form[name] as string} onChange={e => set({ [name]: e.target.value })} onBlur={() => touch(name)} /></Wrap>
}
/** Shown the way people write it, kept with its country code. */
export function PhoneField({ name, ...rest }: Common) {
  const { form, set, touch, shown } = useWizard(), id = useId(), [typed, setTyped] = useState<string | null>(null)
  const leave = () => {
    touch(name)
    if (typed === null) return
    const number = parsePhoneNumber(typed, form.addressCountry === 'CA' ? 'CA' : 'US')
    set({ [name]: number?.isPossible() ? number.number : typed.trim() })
    setTyped(null)
  }
  return <Wrap name={name} id={id} {...rest}><Input id={id} type="tel" autoComplete="off" aria-invalid={!!shown[name]} value={typed ?? phoneText(form[name] as string)} onChange={e => setTyped(e.target.value)} onBlur={leave} /></Wrap>
}
export function PickField({ name, choices, value, onPick, ...rest }: Common & { choices: Choice[]; /** Chosen by itself until somebody picks. */ value?: string; onPick?: (value: string) => void }) {
  const { form, set, touch, shown } = useWizard(), id = useId()
  return (
    <Wrap name={name} id={id} {...rest}>
      <Select value={value ?? (form[name] as string)} onValueChange={v => { touch(name); if (onPick) onPick(v); else set({ [name]: v }) }}>
        <SelectTrigger id={id} aria-invalid={!!shown[name]} className="w-full"><SelectValue placeholder="Choose">{choices.find(c => c.value === (value ?? form[name]))?.label}</SelectValue></SelectTrigger>
        <SelectContent position="popper" className="max-h-80">{choices.map(c => <SelectItem key={c.value} value={c.value} textValue={c.label}><span>{c.label}{c.note && <span className="ml-2 text-muted-foreground max-sm:hidden">{c.note}</span>}</span></SelectItem>)}</SelectContent>
      </Select>
    </Wrap>
  )
}
/** One of a few, each on a card of its own. */
export function CardsField({ name, choices, ...rest }: Common & { choices: (Omit<Choice, 'note'> & { note?: ReactNode; aside?: ReactNode })[] }) {
  const { form, set, touch } = useWizard(), id = useId()
  return (
    <Wrap name={name} {...rest}>
      <RadioGroup aria-label={rest.label} value={form[name] as string} onValueChange={v => { touch(name); set({ [name]: v }) }} className="gap-2">
        {choices.map(c => (
          <label key={c.value} htmlFor={`${id}${c.value}`} className="flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3 transition-colors hover:bg-accent/50 has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-accent/40">
            <RadioGroupItem id={`${id}${c.value}`} value={c.value} className="mt-0.5" />
            <span className="min-w-0 flex-1"><span className="block font-medium">{c.label}</span>{c.note && <span className="block text-[13px] text-pretty text-muted-foreground">{c.note}</span>}</span>
            {c.aside}
          </label>
        ))}
      </RadioGroup>
    </Wrap>
  )
}
export function TickField({ name, label, help }: { name: { [K in keyof RegistrationForm]: RegistrationForm[K] extends boolean ? K : never }[keyof RegistrationForm]; label: ReactNode; help?: ReactNode }) {
  const { form, set, touch, shown } = useWizard(), id = useId()
  return (
    <div data-field={name} className="flex items-start gap-2.5">
      <Checkbox id={id} className="mt-0.5" checked={form[name]} aria-invalid={!!shown[name]} onCheckedChange={v => { touch(name); set({ [name]: v === true }) }} />
      <div className="min-w-0"><label htmlFor={id} className="cursor-pointer text-pretty">{label}</label>{shown[name] ? <p role="alert" className="text-[13px] text-pretty text-destructive">{shown[name]}</p> : help && <p className="text-[13px] text-pretty text-muted-foreground">{help}</p>}</div>
    </div>
  )
}
export function SeveralField({ name, choices, ...rest }: Omit<Common, 'name'> & { name: 'regions' | 'ways'; choices: Choice[] }) {
  const { form, set, touch, shown } = useWizard(), id = useId()
  return <Wrap name={name} id={id} {...rest}><MultiSelect id={id} aria-invalid={!!shown[name]} options={choices} value={form[name]} onChange={v => { touch(name); set({ [name]: v }) }} /></Wrap>
}

/** A text that is sent word for word, with an example and a draft from AI next to the old one. */
export function LongField({ name, label, help, limits, example, value, onChange, draft, rows = 4, problem }: { name: keyof RegistrationForm; problem?: string; label: string; help?: ReactNode; limits: readonly [number, number]; example: string; value: string; onChange: (value: string) => void; draft?: () => Promise<string | undefined>; rows?: number }) {
  const { touch, shown } = useWizard(), id = useId(), [offered, setOffered] = useState<string | null>(null), length = value.trim().length
  const write = useMutation({ mutationFn: draft ?? (async () => undefined), onSuccess: text => { if (!text) return; if (value.trim()) setOffered(text); else onChange(text) }, onError: showError })
  return (
    <Wrap name={name} id={id} label={label} help={help} problem={problem} extra={<>
      <Popover><PopoverTrigger asChild><Button type="button" variant="ghost" size="xs" className="text-muted-foreground">See an example</Button></PopoverTrigger><PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] space-y-2 text-[13px]"><p className="wrap-anywhere">{example}</p><p className="text-muted-foreground">Write your own. Reviewers turn down copied examples.</p></PopoverContent></Popover>
      {draft && <Button type="button" variant="ghost" size="xs" className="text-brand hover:text-brand" disabled={write.isPending} onClick={() => write.mutate()}>{write.isPending ? <Spinner /> : <Sparkles />}Write it for me</Button>}
    </>}>
      <Textarea id={id} rows={rows} className="min-h-20" aria-invalid={!!(problem ?? shown[name])} value={value} onChange={e => onChange(e.target.value)} onBlur={() => touch(name)} />
      {offered && (
        <div className="space-y-2 rounded-lg border border-brand/30 bg-brand/5 p-3 text-[13px]">
          <p className="font-medium">Written by AI</p><p className="whitespace-pre-wrap wrap-anywhere">{offered}</p>
          <div className="flex gap-2"><Button type="button" size="xs" variant="outline" onClick={() => { onChange(offered); setOffered(null) }}>Use this</Button><Button type="button" size="xs" variant="ghost" onClick={() => setOffered(null)}>Keep mine</Button></div>
        </div>
      )}
      {(length > limits[1] * 0.8 || (length > 0 && length < limits[0])) && <p className="text-right text-xs text-muted-foreground tabular-nums">{length.toLocaleString()} of {length < limits[0] ? `at least ${limits[0]}` : limits[1].toLocaleString()}</p>}
    </Wrap>
  )
}
export const useDraft = () => { const { flush } = useWizard(); return async (field: string) => { await flush(); return api.post<Partial<RegistrationForm>>('/phone/registration/draft', { fields: [field] }) } }

// ---- How it stands ----

const DOT: Record<Stage, string> = { none: 'bg-muted-foreground/40', waiting: 'bg-warning', reply: 'bg-warning', approved: 'bg-success', failed: 'bg-destructive', suspended: 'bg-destructive' }
export function Pill({ name, stage, says }: { name: string; stage: Stage; says: string }) {
  return <span className="inline-flex min-h-7 items-center gap-2 rounded-full border px-3 py-0.5 text-[13px]"><span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[stage])} /><span><span className="text-muted-foreground">{name}</span> {says}</span></span>
}
const outside = (place: Place) => 'url' in place && !place.url.startsWith('/')
/** What it is, what it means, what helps, and the way there. `done` lets the owner tick it off. */
export function Reasons({ reasons, onGo, done, onDone }: { reasons: Reason[]; onGo: (place: Place) => void; done?: ReadonlySet<number>; onDone?: (i: number, on: boolean) => void }) {
  const id = useId()
  return (
    <ul className="divide-y rounded-lg border">
      {reasons.map((r, i) => (
        <li key={`${r.code}${i}`} className="flex gap-3 px-3.5 py-3">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium text-pretty wrap-anywhere">{r.means}</p>
            <p className="text-pretty">{r.fix}</p>
            {r.said && r.said !== r.means && <p className="text-[13px] text-pretty text-muted-foreground wrap-anywhere">Twilio wrote: {r.said}</p>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-[13px]">
              {r.again !== 'no' && r.again !== 'wait' && <Button type="button" size="xs" variant="outline" onClick={() => onGo(r.place)}>Take me there{outside(r.place) ? <ExternalLink /> : <ArrowRight />}</Button>}
              <a href={r.url} target="_blank" rel="noreferrer" className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{r.code ? `Code ${r.code}` : 'Twilio Support'}</a>
              {onDone && r.again !== 'no' && r.again !== 'wait' && r.code !== 30752 && <label htmlFor={`${id}${i}`} className="ml-auto flex cursor-pointer items-center gap-2"><Checkbox id={`${id}${i}`} checked={done?.has(i)} onCheckedChange={v => onDone(i, v === true)} />Fixed</label>}
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Everything to paste on Twilio's site, in the order of its form. */
export function CopyRows({ list }: { list: CopyList }) {
  const { form, taxId, setTaxId, set } = useWizard(), id = useId(), problem = taxId ? taxIdProblem(form.idType, taxId) : null
  return (
    <ol className="divide-y rounded-lg border">
      {list.rows.map((r, i) => (
        <li key={`${r.label}${i}`} className="flex items-start gap-3 py-2 pr-2 pl-3.5">
          <div className={cn('min-w-0 flex-1', r.value.length < 100 && 'sm:grid sm:grid-cols-[11rem_1fr] sm:gap-3')}>
            <p className="py-1 text-[13px] text-pretty text-muted-foreground">{r.secret ? <label htmlFor={id}>{r.label}</label> : r.label}</p>
            {r.secret ? <div><Input id={id} className="h-8 max-w-60" autoComplete="off" placeholder="Type it to copy it" value={taxId} onChange={e => { setTaxId(e.target.value); if (!taxIdProblem(form.idType, e.target.value)) set({ taxIdSeen: true }) }} onBlur={() => { if (taxId && !problem) setTaxId(showTaxId(form.idType, taxId)) }} /><p className={cn('mt-1 text-xs', problem ? 'text-destructive' : 'text-muted-foreground')}>{problem ?? 'Stays in this tab. It is never saved.'}</p></div>
              : <p className={cn('py-0.5 whitespace-pre-wrap wrap-anywhere', !r.value && 'text-muted-foreground', r.value.length > 300 && 'line-clamp-4')}>{r.value || 'Still empty'}</p>}
          </div>
          {r.hint ? <span className="max-w-32 shrink-0 py-1 pr-1 text-right text-xs text-muted-foreground">{r.hint}</span> : (r.secret ? taxId && !problem : r.value) && <CopyText text={r.secret ? showTaxId(form.idType, taxId) : r.value} variant="ghost" size="xs" />}
        </li>
      ))}
    </ol>
  )
}
export const OpenTwilio = ({ href, children = 'Open Twilio', variant }: { href: string; children?: ReactNode; variant?: 'default' | 'outline' }) => <Button asChild variant={variant}><a href={href} target="_blank" rel="noreferrer">{children}<ExternalLink /></a></Button>

export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="space-y-1"><h2 className="text-lg font-semibold tracking-tight text-balance">{title}</h2>{children && <p className="text-pretty text-muted-foreground">{children}</p>}</div>
}
/** Values that can't be changed here. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="divide-y rounded-lg border">{rows.map(([label, value]) => <div key={label} className="px-3.5 py-2.5 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-3"><dt className="text-[13px] text-muted-foreground">{label}</dt><dd className="min-w-0 whitespace-pre-wrap wrap-anywhere">{value || <span className="text-muted-foreground">Not given</span>}</dd></div>)}</dl>
}
export function Note({ tone = 'plain', children }: { tone?: 'plain' | 'good' | 'warn' | 'bad'; children: ReactNode }) {
  const Icon = tone === 'good' ? Check : tone === 'plain' ? null : TriangleAlert
  return <div role={tone === 'bad' ? 'alert' : undefined} className={cn('flex gap-2.5 rounded-lg border px-3.5 py-3 text-pretty', tone === 'plain' && 'bg-muted/40', tone === 'good' && 'border-success/40 bg-success/5', tone === 'warn' && 'border-warning/40 bg-warning/10', tone === 'bad' && 'border-destructive/40 bg-destructive/5')}>{Icon && <Icon className={cn('mt-0.5 size-4 shrink-0', tone === 'good' ? 'text-success' : tone === 'warn' ? 'text-warning' : 'text-destructive')} />}<div className="min-w-0 flex-1 space-y-2">{children}</div></div>
}
/** Rare choices, folded away. */
export function More({ label, children, open = false }: { label: string; children: ReactNode; open?: boolean }) {
  const [on, setOn] = useState(open), id = useId()
  return <div><Button type="button" variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground" aria-expanded={on} aria-controls={id} onClick={() => setOn(!on)}><ChevronDown className={cn('transition-transform', on && 'rotate-180')} />{label}</Button><div id={id} hidden={!on} className="mt-3 space-y-5">{on && children}</div></div>
}
