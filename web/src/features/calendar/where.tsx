import { CircleSlash, MapPin, Phone, Video } from 'lucide-react'
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { isMeetLink, whereOf, type Where } from '@shared/booking'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { NeedNote } from '@/features/needs/line'
import { useNeed } from '@/features/needs/use-need'
import { CopyLink, shortUrl } from './booking-links'

export const WHERE = { google_meet: { name: 'Google Meet', icon: Video }, phone: { name: 'Phone call', icon: Phone }, custom: { name: 'Location', icon: MapPin }, none: { name: 'None', icon: CircleSlash } } satisfies Record<Where, unknown>
export const isWebLink = (text: string | null | undefined) => /^https?:\/\//i.test(text ?? '')
/** The place in a word or two, for a list. */
export const placeName = (place: string | null) => (whereOf(place) === 'google_meet' ? 'Google Meet' : isWebLink(place) ? 'Online' : place)
export const LINK_COMES = 'The link shows here once Google has made it.'

/** A link to join, with a button that copies it. */
export const JoinLink = ({ url, children = shortUrl(url) }: { url: string; children?: ReactNode }) => <span className="-my-0.5 flex min-w-0 items-center gap-1"><a href={url} target="_blank" rel="noreferrer" className="min-w-0 truncate text-brand hover:underline">{children}</a><CopyLink url={url} size="icon-xs" /></span>

/** Where it happens, for a type and for one appointment. `link`: the one Google made already. `soon`: what to say as long as there is none. */
export function WherePicker<T extends Where>({ id, options, value, onChange, address, onAddress, link, soon, ...box }: { id: string; options: readonly T[]; value: Where; onChange: (value: T) => void; address: string; onAddress: (text: string) => void; link?: string | null; soon: string; onBlur?: () => void; onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void }) {
  const meet = useNeed('meet_links'), text = useRef<HTMLInputElement>(null), row = (key: Where) => { const { name, icon: Icon } = WHERE[key]; return <><Icon />{name}</> }
  return (
    <div className="flex flex-col gap-2">
      <Select value={value} onValueChange={v => { if (v === 'google_meet' && meet.missing) meet.ask(); else onChange(v as T) }}>
        <SelectTrigger id={id} className="w-full"><SelectValue>{row(value)}</SelectValue></SelectTrigger>
        <SelectContent onCloseAutoFocus={e => { if (text.current) { e.preventDefault(); text.current.focus() } }}>
          {options.map(o => <SelectItem key={o} value={o}>{row(o)}{o === 'google_meet' && meet.missing && <span className="text-muted-foreground">Needs {meet.name}</span>}</SelectItem>)}
        </SelectContent>
      </Select>
      {value === 'custom' && <Input ref={text} aria-label="Address or link" value={address} onChange={e => onAddress(e.target.value)} placeholder="Address or link" {...box} />}
      {value === 'google_meet' && (isMeetLink(link) ? <div className="text-[13px]"><JoinLink url={link!} /></div> : meet.missing ? <NeedNote name="meet_links" /> : <p className="text-[13px] text-pretty text-muted-foreground">{soon}</p>)}
    </div>
  )
}
