import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, CircleAlert, X } from 'lucide-react'
import { useId, useState } from 'react'
import type { HostView } from '@shared/host'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/queries'
import { CopyLine } from './google-sign-in'
import { HOST } from './online-going'

/** An address of the owner's own for the online CRM. The page looks by itself until it works, and then everything moves to it. */
export function OwnDomain({ view }: { view: HostView }) {
  const [adding, setAdding] = useState(false), confirm = useConfirm(), { domain, host } = view
  const set = useMutation({ mutationFn: (name: string | null) => api.post<HostView>('/host/domain', { name }), onError: () => {}, onSuccess: v => { queryClient.setQueryData(HOST, v); setAdding(false) } })
  const wrong = set.isError && <p role="alert" className="text-[13px] text-pretty text-destructive">{set.error.message}</p>
  const away = async () => { if (!domain?.works || await confirm({ title: `Stop using ${domain.name}?`, description: `Your CRM goes back to the address from ${host?.name}. Links you already sent with ${domain.name} stop working, and everybody signs in once more.`, action: 'Stop using it', destructive: true })) set.mutate(null) }
  if (domain) return (
    <section aria-label="Your own domain" className="space-y-3 rounded-lg border p-4">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-medium wrap-anywhere">{domain.name}<span role="status" className="flex items-center gap-1.5 text-[13px] font-normal text-muted-foreground">{domain.works && !domain.problem ? <><Check className="size-3.5 text-success" />Works, and everything leads there</> : domain.problem ? 'Needs you' : <><Spinner className="size-3.5" />Not there yet. This page keeps looking.</>}</span></p>
        <Button variant="ghost" size="icon-sm" aria-label={`Stop using ${domain.name}`} disabled={set.isPending} onClick={() => void away()}>{set.isPending ? <Spinner /> : <X />}</Button>
      </div>
      {domain.problem && <p role="alert" className="flex items-start gap-1.5 text-[13px] text-pretty"><CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />{domain.problem}</p>}
      {!domain.works && domain.records.length > 0 && (
        <div className="space-y-3">
          <p className="text-[13px] text-pretty text-muted-foreground">Enter {domain.records.length > 1 ? 'these records' : 'this record'} where you look after your domain, under DNS. It can take a few minutes until it counts.</p>
          {domain.records.map(r => (
            <dl key={`${r.type} ${r.name} ${r.value}`} className="grid grid-cols-[4rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 text-[13px]">
              <dt className="text-muted-foreground">Type</dt><dd>{r.type}</dd><dt className="text-muted-foreground">Name</dt><dd><CopyLine text={r.name} label="Copy the name" /></dd><dt className="text-muted-foreground">Value</dt><dd><CopyLine text={r.value} label="Copy the value" /></dd>
            </dl>
          ))}
        </div>
      )}
      {domain.works && <p className="flex items-start gap-1.5 text-[13px] text-pretty"><CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" /><span>Google has to know this address too, or no other Google account can be connected. <a href={`https://${domain.name}/settings/connections#google`} className="font-medium underline-offset-4 hover:underline">Your CRM shows you how</a></span></p>}
      {wrong}
    </section>
  )
  if (!adding) return <Button variant="outline" onClick={() => setAdding(true)}>Use your own domain</Button>
  return <Ask host={host?.key} busy={set.isPending} onCancel={() => { set.reset(); setAdding(false) }} onPick={name => set.mutate(name)}>{wrong}</Ask>
}
function Ask({ host, busy, onPick, onCancel, children }: { host: string | undefined; busy: boolean; onPick: (name: string) => void; onCancel: () => void; children: React.ReactNode }) {
  const id = useId(), [name, setName] = useState(''), [sub, setSub] = useState('crm'), [picked, setPicked] = useState<string>()
  const { data: domains, isPending } = useQuery({ queryKey: [...HOST, 'domains'], queryFn: () => api.get<string[]>('/host/domains'), retry: false }), at = picked ?? domains?.[0], choose = host === 'cloudflare'
  if (isPending) return <div className="flex items-center gap-2 text-[13px] text-muted-foreground"><Spinner />Looking which domains you have</div>
  const whole = choose && at ? [sub.trim(), at].filter(Boolean).join('.') : name.trim()
  return (
    <form className="space-y-3 rounded-lg border p-4" onSubmit={e => { e.preventDefault(); if (whole && !busy) onPick(whole) }}>
      <label htmlFor={id} className="block font-medium">Your own domain</label>
      {choose && !at ? <p className="text-[13px] text-pretty text-muted-foreground">There is no domain in your Cloudflare account yet. Cloudflare can only use a domain whose DNS it looks after. Add yours there first, under "Add a domain". That is free, and your website stays where it is.</p>
        : choose ? (
          <div className="flex items-center gap-2">
            <InputGroup className="min-w-0 flex-1"><InputGroupInput id={id} autoFocus spellCheck={false} autoComplete="off" value={sub} onChange={e => setSub(e.target.value)} /><InputGroupAddon align="inline-end"><InputGroupText>.</InputGroupText></InputGroupAddon></InputGroup>
            <Select value={at} onValueChange={setPicked}><SelectTrigger aria-label="Domain" className="max-w-48 min-w-0 flex-1"><SelectValue /></SelectTrigger><SelectContent>{domains!.map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
          </div>
        ) : <Input id={id} autoFocus spellCheck={false} autoComplete="off" inputMode="url" placeholder="crm.example.com" value={name} onChange={e => setName(e.target.value)} />}
      {(!choose || at) && <p className="text-[13px] text-pretty text-muted-foreground">{choose ? 'These are the domains whose DNS is at Cloudflare. Nothing else about them changes.' : 'Take a name in front of your domain that is not used yet, so your website stays where it is.'} Everybody signs in once more when it works.</p>}
      {children}
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button><Button type="submit" disabled={!whole.includes('.') || busy}>{busy && <Spinner />}Use it</Button></div>
    </form>
  )
}
