import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, ImagePlus, Monitor, X } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import type { Shares } from '@shared/team'
import type { FieldRule, WidgetSettings as Settings, WidgetView } from '@shared/widget'
import { dollars, FEES } from '@shared/registration'
import { DEFAULT_WIDGET } from '@shared/widget'
import { PeopleShare, PersonPicker, sharesAddUp, usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { shortUrl } from '@/features/calendar/booking-links'
import { NeedNote } from '@/features/needs/line'
import { useGo, useNeed } from '@/features/needs/use-need'
import { api, showError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { blurOnEnter, Line, Stack } from './calendar-rows'
import { Group } from './group'
import { Note } from './registration/parts'
import { CheckSite, CopyText, Install } from './widget-install'
import { previewUrl, WidgetPreview } from './widget-preview'

const KEY = ['settings', 'widget']
/** `saving`: shown already, but the server does not know it yet. */
type View = WidgetView & { saving?: boolean }
type Save = (patch: Partial<Settings>) => Promise<boolean>
function useSave(): Save {
  const qc = useQueryClient()
  return async patch => {
    await qc.cancelQueries({ queryKey: KEY })
    const before = qc.getQueryData<View>(KEY)
    qc.setQueryData<View>(KEY, old => old && { ...old, settings: { ...old.settings, ...patch }, saving: true })
    try { qc.setQueryData<View>(KEY, await api.patch<WidgetView>('/widget', patch)); return true } catch (err) { qc.setQueryData(KEY, before); showError(err); return false }
  }
}

/** The chat for the owner's website, and what people agree to there. */
export function WidgetSettings() {
  const { data: view, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>('/widget'), refetchOnMount: 'always' })
  const save = useSave(), need = useNeed('website_chat'), go = useGo()
  const shown = useRef('')
  if (error && !view) return <div className="flex items-center gap-3"><p className="flex-1 text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  if (!view) return <div className="space-y-6"><Skeleton className="h-28" /><Skeleton className="h-56" /></div>
  if (!view.saving) shown.current = JSON.stringify([view.settings, view.texts, view.shown, view.legalName])
  const { settings: s } = view, online = !!view.page, missing = view.missing.filter(m => m !== 'address' || s.on)
  const turn = async (on: boolean) => { if (await save({ on }) && on && need.missing) need.ask() }
  return (
    <div className="@container/chat">
      <div className="grid gap-8 @3xl:grid-cols-[minmax(0,1fr)_21.5rem] @3xl:gap-10">
        <div className="@container flex min-w-0 flex-col gap-10">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col divide-y rounded-lg border">
              <Line label="Website chat" text={s.on ? online ? 'People can write to you from your website. When off, the button disappears.' : 'On, but nobody sees it until Cloudflare is connected.' : 'A button on your website. Messages land in Conversations, and people can agree to get texts from you.'}><Switch aria-label="Website chat" checked={s.on} onCheckedChange={on => void turn(on)} /></Line>
              {s.on && view.links && <div className="flex items-center gap-1 py-1.5 pr-1.5 pl-3.5"><span className="shrink-0 text-muted-foreground">Your own page</span><a href={view.links.join} target="_blank" rel="noreferrer" className="ml-1 min-w-0 flex-1 truncate text-right text-brand hover:underline">{shortUrl(view.links.join)}</a><Button variant="ghost" size="icon-sm" aria-label="Open the page" title="Open" asChild><a href={view.links.join} target="_blank" rel="noreferrer"><ExternalLink /></a></Button></div>}
            </div>
            {missing.length > 0 && <Hint action={missing[0] === 'email' ? 'My profile' : 'Your business'} onClick={() => go(({ name: 'business_name', email: 'your_email', address: 'address' } as const)[missing[0]])}>{`Add ${new Intl.ListFormat('en').format(missing.map(m => ({ name: 'the name of your business', email: 'your email', address: 'your address' })[m]))}, so people and phone carriers see who they are dealing with.`}</Hint>}
            {!online && <NeedNote name="website_chat" />}
            <Button variant="ghost" size="sm" className="self-start @3xl/chat:hidden" asChild><a href={previewUrl('open')} target="_blank" rel="noreferrer"><Monitor />See how it looks</a></Button>
          </div>
          {s.on && online && (
            <>
              <Group title="Put it on your website" description="One line of code. It works on any website."><Install view={view} /></Group>
              <Group title="Is your website ready for texting?" description="Phone carriers look at your website before they let your business send texts. This looks at the same things."><CheckSite view={view} /></Group>
            </>
          )}
          <Looks s={s} save={save} />
          <Questions s={s} save={save} />
          <Whose s={s} save={save} />
          <Agreeing view={view} save={save} />
          <Legal view={view} save={save} />
        </div>
        <div className="hidden min-w-0 @3xl:block"><WidgetPreview version={shown.current} className="sticky top-8 h-[min(44rem,calc(100dvh-9rem))]" /></div>
      </div>
    </div>
  )
}

const Hint = ({ children, onClick, action }: { children: ReactNode; onClick: () => void; action: string }) => <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-lg bg-muted px-3.5 py-3"><p className="min-w-52 flex-1 text-[13px] text-pretty">{children}</p><Button size="sm" variant="outline" onClick={onClick}>{action}</Button></div>
/** A line of text that saves when you leave it. What the server refuses stays in the box, so it can be corrected. */
function Words({ label, help, value, placeholder, max, onSave, url }: { label: string; help?: string; value: string; placeholder?: string; max: number; onSave: (value: string) => Promise<boolean>; url?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = async () => { if (draft === null) return; if (draft.trim() === value || await onSave(draft.trim())) setDraft(null) }
  return <Stack label={label} help={help}>{id => <Input id={id} value={draft ?? value} placeholder={placeholder} maxLength={max} inputMode={url ? 'url' : undefined} spellCheck={!url} autoComplete="off" onChange={e => setDraft(e.target.value)} onBlur={() => void commit()} onKeyDown={blurOnEnter} />}</Stack>
}
function Choice<T extends string>({ label, value, choices, onChange }: { label: string; value: T; choices: [T, string][]; onChange: (v: T) => void }) {
  const id = useId()
  return <div className="flex flex-col gap-1.5"><span id={id} className="font-medium">{label}</span><ToggleGroup type="single" variant="outline" size="sm" aria-labelledby={id} value={value} onValueChange={v => { if (v) onChange(v as T) }}>{choices.map(([k, text]) => <ToggleGroupItem key={k} value={k} className="font-normal data-[state=on]:font-medium">{text}</ToggleGroupItem>)}</ToggleGroup></div>
}

// ---- How it looks ----

const COLORS = ['#2563eb', '#0f766e', '#15803d', '#c2410c', '#be123c', '#7c3aed', '#18181b']
function Looks({ s, save }: { s: Settings; save: Save }) {
  const own = !COLORS.includes(s.color.toLowerCase()), timer = useRef(0), [picked, setPicked] = useState<string | null>(null)
  // The color window reports every shade the mouse passes.
  const pick = (color: string) => { setPicked(color); clearTimeout(timer.current); timer.current = window.setTimeout(() => void save({ color }).then(() => setPicked(null)), 300) }
  return (
    <Group title="How it looks">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <span className="font-medium">Color</span>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Color">
            {COLORS.map(c => <button key={c} type="button" aria-label={c} aria-pressed={s.color.toLowerCase() === c} onClick={() => void save({ color: c })} style={{ background: c }} className="size-7 rounded-full ring-1 ring-black/10 outline-offset-2 outline-ring ring-inset focus-visible:outline-2 aria-pressed:outline-2 aria-pressed:outline-foreground dark:ring-white/25" />)}
            <label className={cn('relative ml-1 flex h-7 cursor-pointer items-center gap-2 rounded-full border pr-3 pl-1 text-[13px] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring', own && 'outline-2 outline-offset-2 outline-foreground')}><span className="size-5 rounded-full border" style={{ background: picked ?? s.color }} />Your own<input type="color" aria-label="Your own color" value={picked ?? s.color} onChange={e => pick(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" /></label>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-5">
          <Choice label="Side of the screen" value={s.side} choices={[['left', 'Left'], ['right', 'Right']]} onChange={side => void save({ side })} />
          <Choice label="Light or dark" value={s.theme} choices={[['auto', 'Like their device'], ['light', 'Light'], ['dark', 'Dark']]} onChange={theme => void save({ theme })} />
        </div>
        <Picture value={s.picture} onSave={picture => save({ picture })} />
        <div className="cols-80 gap-5">
          <Words label="Greeting" help="Shown next to the button and at the top of the chat." value={s.greeting} placeholder={DEFAULT_WIDGET.greeting} max={120} onSave={greeting => save({ greeting })} />
          <Words label="Line below it" value={s.intro} placeholder={DEFAULT_WIDGET.intro} max={300} onSave={intro => save({ intro })} />
          <Words label="After they sent it" value={s.thanks} placeholder={DEFAULT_WIDGET.thanks} max={300} onSave={thanks => save({ thanks: thanks || DEFAULT_WIDGET.thanks })} />
        </div>
      </div>
    </Group>
  )
}
/** Small enough to load at once: the middle of the picture, 160 by 160. */
async function shrink(file: File) {
  const image = await createImageBitmap(file), side = Math.min(image.width, image.height), canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 160 })
  canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 160, 160)
  return canvas.toDataURL('image/webp', 0.9)
}
function Picture({ value, onSave }: { value: string; onSave: (picture: string) => Promise<boolean> }) {
  const input = useRef<HTMLInputElement>(null)
  const take = async (file: File | undefined) => {
    if (!file) return
    let small: string
    try { small = await shrink(file) } catch { return void toast.error('This file is not a picture the CRM can open. Use a JPG or PNG.') }
    void onSave(small)
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="font-medium">Picture</span>
      <div className="flex items-center gap-3">
        {value ? <img src={value} alt="" className="size-10 rounded-full border object-cover" /> : <span className="grid size-10 place-items-center rounded-full border border-dashed text-muted-foreground"><ImagePlus className="size-4" /></span>}
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>{value ? 'Change' : 'Choose a picture'}</Button>
        {value ? <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => { void onSave(''); toast('Picture removed', { action: { label: 'Undo', onClick: () => void onSave(value) } }) }}><X />Remove</Button> : <p className="text-[13px] text-muted-foreground">Your face or your logo.</p>}
        <input ref={input} type="file" accept="image/*" className="hidden" aria-label="Picture" onChange={e => { void take(e.target.files?.[0]); e.target.value = '' }} />
      </div>
    </div>
  )
}

// ---- What it asks ----

const RULES: [FieldRule, string][] = [['required', 'Has to be filled in'], ['optional', 'Can be left empty'], ['off', 'Not asked']]
function Questions({ s, save }: { s: Settings; save: Save }) {
  const row = (key: 'phone' | 'email', label: string, text: string) => (
    <Line label={label} text={text}>
      <Select value={s[key]} onValueChange={v => void save({ [key]: v as FieldRule })}><SelectTrigger size="sm" aria-label={label} className="w-44"><SelectValue /></SelectTrigger><SelectContent>{RULES.map(([k, words]) => <SelectItem key={k} value={k}>{words}</SelectItem>)}</SelectContent></Select>
    </Line>
  )
  return (
    <Group title="What it asks" description="Name and message are always asked. One way to answer them is always needed.">
      <div className="flex flex-col divide-y rounded-lg border">
        {row('email', 'Email', 'You answer by email when they did not agree to texts.')}
        {row('phone', 'Phone number', s.phone === 'off' ? 'Without it nobody can agree to texts here.' : 'With two boxes for texts next to it.')}
      </div>
    </Group>
  )
}

// ---- Who gets them ----

const GO = { like: 'Like all new contacts', member: 'One teammate', shared: 'Several, shared out', first: 'Whoever answers first', nobody: 'Nobody' } as const
/** Whose somebody new from the website is. */
function Whose({ s, save }: { s: Settings; save: Save }) {
  const { team, me } = usePeople(), [draft, setDraft] = useState<Shares | null>(null), to = s.newContacts, kind = !to || to.kind === 'field' ? 'like' : to.kind
  if (!team.length) return null
  const choose = (k: string) => { setDraft(null); void save({ newContacts: k === 'member' ? { kind: k, id: me.id } : k === 'shared' ? { kind: k, people: 'everyone', skipAway: true } : k === 'first' || k === 'nobody' ? { kind: k } : null }) }
  const share = (people: Shares) => { if (sharesAddUp(people) && people.length) { setDraft(null); void save({ newContacts: { kind: 'shared', people, skipAway: true } }) } else setDraft(people) }
  return (
    <Group title="New contacts from here go to" description="Somebody you have already stays with their teammate.">
      <div className="flex flex-col gap-2 sm:max-w-md">
        <Select value={kind} onValueChange={choose}><SelectTrigger aria-label="New contacts from here go to" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(GO).map(([k, text]) => <SelectItem key={k} value={k}>{text}</SelectItem>)}</SelectContent></Select>
        {to?.kind === 'member' && <PersonPicker aria-label="Teammate" value={to.id} nobody={false} onChange={id => { if (id) void save({ newContacts: { kind: 'member', id } }) }} />}
        {to?.kind === 'shared' && <><PeopleShare value={draft ?? to.people} onChange={share} /><p className="text-[13px] text-muted-foreground">Whoever is away or not working right now is left out.</p></>}
      </div>
    </Group>
  )
}

// ---- Agreeing to texts ----

/** One of the two sentences, with an empty box in front like on the website. */
const Sentence = ({ text }: { text: string }) => <div className="flex gap-2.5 rounded-lg bg-muted/60 px-3.5 py-3"><span aria-hidden className="mt-0.5 size-4 shrink-0 rounded-[4px] border bg-background" /><p className="text-[13px] text-pretty text-muted-foreground wrap-anywhere">{text.replace(/[[\]]/g, '')}</p></div>
function Agreeing({ view, save }: { view: WidgetView; save: Save }) {
  const { settings: s, texts } = view
  if (s.phone === 'off' && view.onBooking !== 'asks') return null
  return (
    <Group title="Agreeing to texts" description="Two boxes. Neither is ticked beforehand and nobody has to tick one, because carriers insist on that. What they agreed to is kept with the person, word for word. Booking pages that ask for a phone number have the same two.">
      <div className="flex flex-col gap-6">
        {view.registered && <Changed view={view} registered={view.registered} save={save} />}
        <div className="flex flex-col gap-3"><Words label="Your everyday texts are about" value={s.topics} placeholder={DEFAULT_WIDGET.topics} max={200} onSave={topics => save({ topics: topics || DEFAULT_WIDGET.topics })} /><Sentence text={texts.info} /></div>
        <div className="flex flex-col gap-3"><Words label="Your marketing texts are about" value={s.offers} placeholder={DEFAULT_WIDGET.offers} max={200} onSave={offers => save({ offers: offers || DEFAULT_WIDGET.offers })} /><Sentence text={texts.marketing} /></div>
        <More open={!!s.extra || !!s.legalName}>
          <Words label="Registered name of the business" help="The name on your tax papers, when it is another one than your business name." value={s.legalName} placeholder={view.legalName || 'Example LLC'} max={200} onSave={legalName => save({ legalName })} />
          <Words label="One more sentence" help="Goes at the end of both. The words carriers look for always stay." value={s.extra} placeholder="We text between 9 and 5." max={200} onSave={extra => save({ extra })} />
        </More>
      </div>
    </Group>
  )
}
/** Carriers compare what people agree to with what was registered. */
function Changed({ view, registered: r, save }: { view: WidgetView; registered: NonNullable<WidgetView['registered']>; save: Save }) {
  const { legalName, topics, offers, extra } = view.settings, before = { legalName, topics, offers, extra }
  const back = async () => { if (r.back && await save(r.back)) toast('The registered words are back', { action: { label: 'Undo', onClick: () => void save(before) } }) }
  return (
    <Note tone="warn">
      <p className="font-medium">You registered other words than these</p>
      <p className="text-[13px]">{r.approved ? 'Phone companies approved your texts with the words you had before' : 'Your registration went out with the words you had before'}, and they can stop your texts when people agree to something else. {r.approved ? 'An approved registration can\'t be changed' : 'It can\'t be changed while it is being reviewed'}, so new words have to be registered again. Twilio charges {dollars(FEES.review)} for that.</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{r.back && <Button size="sm" variant="outline" onClick={() => void back()}>Use the registered words</Button>}<Link to="/settings/phone/registration?step=review" className="text-[13px] underline underline-offset-4">See what you registered</Link></div>
    </Note>
  )
}
function More({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <Collapsible defaultOpen={open}>
      <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="group -ml-2.5 text-muted-foreground"><ChevronDown className="-rotate-90 transition-transform group-data-[state=open]:rotate-0" />More options</Button></CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-5 pt-3">{children}</CollapsibleContent>
    </Collapsible>
  )
}

// ---- Privacy policy and terms ----

/** The words of the page, for putting them on a website of one's own. */
const wordsOf = async (which: string) => { const doc = new DOMParser().parseFromString(await (await fetch(previewUrl(which))).text(), 'text/html'); return [...doc.querySelectorAll('h1,h2,p,li')].map(el => `${el.tagName === 'H2' ? '\n' : ''}${el.tagName === 'LI' ? '- ' : ''}${el.textContent}`).join('\n') }
function Legal({ view, save }: { view: WidgetView; save: Save }) {
  const { settings: s, shown } = view, [own, setOwn] = useState(!!(s.privacyUrl || s.termsUrl))
  const page = (which: 'privacy' | 'terms', label: string) => <div className="flex items-center gap-1 py-1.5 pr-1.5 pl-3.5"><span className="mr-auto font-medium">{label}</span><Button variant="ghost" size="sm" asChild><a href={previewUrl(which)} target="_blank" rel="noreferrer">Read</a></Button><CopyText text={() => wordsOf(which)} label="Copy text" variant="ghost" /></div>
  return (
    <Group title="Privacy policy and terms" description="Every business that texts needs both. The chat and your booking pages link to them.">
      <div className="flex flex-col gap-5">
        <Choice label="Where they are" value={own ? 'own' : 'ours'} choices={[['ours', 'Written for you'], ['own', 'On my website']]} onChange={v => { setOwn(v === 'own'); if (v === 'ours' && (s.privacyUrl || s.termsUrl)) void save({ privacyUrl: '', termsUrl: '' }) }} />
        {own ? (
          <>
            <Words label="Address of your privacy policy" value={s.privacyUrl} placeholder={view.website ? `${view.website}/privacy` : 'https://example.com/privacy'} max={500} url onSave={privacyUrl => save({ privacyUrl })} />
            <Words label="Address of your terms" value={s.termsUrl} placeholder={view.website ? `${view.website}/terms` : 'https://example.com/terms'} max={500} url onSave={termsUrl => save({ termsUrl })} />
            <p className="text-[13px] text-pretty text-muted-foreground">Until an address is filled in, they link to the page written for you.</p>
          </>
        ) : (
          <>
            <div className="flex flex-col divide-y rounded-lg border">{page('privacy', 'Privacy policy')}{page('terms', 'Terms')}</div>
            <p className="text-[13px] text-pretty text-muted-foreground">Written from your business details, with everything carriers look for. If you have a website, carriers like it best when both are there: copy the text to a page of its own, then choose "On my website". They are a good start and no legal advice.</p>
          </>
        )}
        <div className="flex flex-col divide-y rounded-lg border">
          <Line label="Show your phone number" text={shown.phone || 'On these pages and on your own page.'}><Switch aria-label="Show your phone number" checked={s.showPhone} onCheckedChange={showPhone => void save({ showPhone })} /></Line>
          <Line label="Show your address" text={shown.address || 'On these pages and on your own page.'}><Switch aria-label="Show your address" checked={s.showAddress} onCheckedChange={showAddress => void save({ showAddress })} /></Line>
        </div>
      </div>
    </Group>
  )
}
