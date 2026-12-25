import { useQuery } from '@tanstack/react-query'
import { Grid3x3, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing } from 'lucide-react'
import parsePhoneNumber from 'libphonenumber-js'
import { useEffect, useRef, useState } from 'react'
import type { RecentCall } from '@shared/views'
import { ContactAvatar } from '@/components/app/contact'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { NeedsLine } from '@/features/needs/line'
import { api } from '@/lib/api'
import { phoneText, shortWhen } from '@/lib/format'
import { useConnections, useContactSearch } from '@/lib/queries'
import { Keypad } from './keypad'
import { FromMenu, useFromNumber } from './numbers'
import { usePhone, type DialTarget } from './phone-provider'

const icon = (c: RecentCall) => (c.direction === 'out' ? PhoneOutgoing : c.status === 'missed' || c.status === 'voicemail' ? PhoneMissed : PhoneIncoming)
/** `refused` says why the last number could not be called. `onLeave`: something else needs the room, which this would lie on top of. */
export function Dialer({ online, refused, onType, onLeave }: { online: boolean; refused: string | null; onType: () => void; onLeave: () => void }) {
  const { call } = usePhone()
  const line = useConnections().data?.phone
  const [text, setRaw] = useState('')
  const setText = (next: string) => { setRaw(next); onType() }
  const [keypad, setKeypad] = useState(false)
  const typed = /^[\d\s()+.*#-]+$/.test(text.trim()) ? parsePhoneNumber(text, 'US') : undefined
  const number = typed?.isPossible() || /^(911|112|988)$/.test(text.trim()) ? typed?.number ?? text.trim() : null
  const people = useContactSearch(text.trim()).data?.rows.filter(c => c.phone) ?? []
  const recent = useQuery({ queryKey: ['calls', 'recent'], queryFn: () => api.get<RecentCall[]>('/phone/calls') }).data?.filter((c, i, all) => c.phone && all.findIndex(x => x.contactId === c.contactId) === i) ?? []
  const options: { id: string; target: DialTarget }[] = text.trim()
    ? [...(number && !people.some(p => p.phone === number) ? [{ id: 'number', target: { phone: number } }] : []), ...people.map(p => ({ id: p.id, target: { phone: p.phone!, contactId: p.id, name: p.name } }))]
    : recent.map(c => ({ id: c.id, target: { phone: c.phone, contactId: c.contactId, name: c.name } }))
  // Results arrive after typing, so point Enter at the first one each time.
  const [active, setActive] = useState('')
  const ids = options.map(o => o.id).join()
  useEffect(() => setActive(ids.split(',')[0]), [ids])
  const input = useRef<HTMLInputElement>(null)
  // The number the highlighted person would see, until another one is picked.
  const [picked, setPicked] = useState<string>()
  const { number: from, choices } = useFromNumber(options.find(o => o.id === active)?.target.contactId ?? null, 'voice', picked)
  return (
    <Command shouldFilter={false} value={active} onValueChange={setActive} className="h-auto bg-transparent">
      <CommandInput ref={input} autoFocus placeholder="Name or number" value={text} onValueChange={setText} />
      {refused && <p role="alert" className="border-b px-4 py-2.5 text-[13px] text-pretty text-destructive">{refused}</p>}
      {keypad && <div className="border-b p-3"><Keypad onPress={d => setText(text + d)} /></div>}
      <CommandList className="h-64 max-h-[40svh]">
        {!options.length && <p className="px-6 py-10 text-center text-pretty text-muted-foreground">{text.trim() ? 'No one with a phone number matches.' : 'Type a name or a number to call. Recent calls show up here.'}</p>}
        {options.length > 0 && (
          <CommandGroup heading={text.trim() ? undefined : 'Recent'}>
            {options.map(({ id, target }) => {
              const past = text.trim() ? undefined : recent.find(c => c.id === id), Icon = past && icon(past)
              return (
                <CommandItem key={id} value={id} className="group/row" onSelect={() => call({ ...target, from: picked })}>
                  {target.name ? <ContactAvatar name={target.name} className="size-7" /> : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted"><Phone /></span>}
                  <span className="min-w-0 flex-1"><span className="block truncate">{target.name ?? `Call ${phoneText(target.phone)}`}</span>{target.name && <span className="flex items-center gap-1 text-xs text-muted-foreground">{Icon && <Icon className={past.status === 'missed' || past.status === 'voicemail' ? 'size-3 text-destructive' : 'size-3'} />}<span className="truncate">{target.name === phoneText(target.phone) ? 'Not named yet' : phoneText(target.phone)}</span></span>}</span>
                  {past && <span className="text-xs text-muted-foreground group-data-[selected=true]/row:hidden">{shortWhen(past.startedAt)}</span>}
                  <Phone className="hidden text-foreground group-data-[selected=true]/row:block" />
                </CommandItem>
              )
            })}
          </CommandGroup>
        )}
      </CommandList>
      <div className="flex items-center gap-2 border-t py-1.5 pr-1.5 pl-4">
        <div className="flex min-w-0 flex-1 items-center text-[13px] text-muted-foreground">
          {!line ? null : !line.connected ? <span className="flex flex-wrap items-center gap-x-1.5">No phone line yet. <span className="flex" onClick={onLeave}><NeedsLine name="calls" /></span></span> : !online ? 'Reconnecting. Calls do not ring here right now.' : choices.length ? <><span className="shrink-0 pr-0.5">Calling from</span><FromMenu prefix="Calling from" side="top" number={from} choices={choices} onChange={setPicked} onClosed={() => input.current?.focus()} className="px-1.5 text-[13px] text-foreground" /></> : `Calling from ${phoneText(line.number)}`}
        </div>
        <Button variant={keypad ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Keypad" aria-expanded={keypad} onClick={() => setKeypad(!keypad)}><Grid3x3 /></Button>
      </div>
    </Command>
  )
}
