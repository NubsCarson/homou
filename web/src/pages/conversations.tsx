import { Archive, ArchiveRestore, ArrowLeft, Clock, Ellipsis, Keyboard, ListFilter, Mail, MailX, MessagesSquare, PanelRight, Phone, SquarePen, Star, UserRound } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { ConversationView } from '@shared/types'
import { ContactAvatar, ContactLink } from '@/components/app/contact'
import { EmptyState } from '@/components/app/page'
import { SearchInput } from '@/components/app/search-input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { labelAnswer } from '@/features/workflows/people-data'
import { InterestMenu } from '@/features/workflows/parts'
import { ContactPanel } from '@/features/contacts/contact-panel'
import { useConversations, useCounts, usePatchConversation, VIEWS, type ConversationPatch, type View } from '@/features/conversations/actions'
import { focusComposer } from '@/features/conversations/composer'
import { ConversationList, ViewSwitch } from '@/features/conversations/conversation-list'
import { notice, useConversation } from '@/features/conversations/data'
import { LaterItems, PickTimeDialog } from '@/features/conversations/later'
import { LeftOutDialog, useLeftOut } from '@/features/conversations/left-out'
import { NewMessage } from '@/features/conversations/new-message'
import { ScheduledDialog } from '@/features/conversations/scheduled'
import { Thread } from '@/features/conversations/thread'
import { useShown } from '@/features/conversations/use-shown'
import { fullName, shortName } from '@/features/phone/numbers'
import { usePhone } from '@/features/phone/phone-provider'
import { useIsMobile } from '@/hooks/use-mobile'
import { useNow } from '@/hooks/use-now'
import { useSearchParams } from '@/hooks/use-search-params'
import { useWide } from '@/hooks/use-wide'
import { dateTime, plural } from '@/lib/format'
import { keys } from '@/lib/keys'
import { useConnections, useMailboxes, usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { windowRoom } from '@/lib/window-room'

const PAGE = 60
/** Where you were in the list, for when you come back from another page. */
let place = { key: '', limit: PAGE, top: 0 }
const CHANNELS = [{ value: '', label: 'Every channel' }, { value: 'sms', label: 'Texts' }, { value: 'email', label: 'Emails' }, { value: 'call', label: 'Calls' }, { value: 'campaign', label: 'Email campaigns' }]
const SHORTCUTS = [['J', 'Next conversation'], ['K', 'Previous conversation'], ['R', 'Reply'], ['E', 'Close, or reopen'], ['S', 'Star'], ['U', 'Mark as unread'], ['C', 'New message'], ['/', 'Search'], ['Esc', 'Leave the message box'], [keys('⌘ Enter'), 'Send'], ['?', 'Show this list']]

export default function ConversationsPage() {
  // Draws again as time passes, so "9:41 AM" becomes "Yesterday" here and in the thread.
  useNow()
  const { id } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const view = VIEWS.find(v => v.value === params.get('view'))?.value ?? 'open'
  const { data: connections } = useConnections(), numbers = connections?.phone.numbers ?? [], { data: mailboxes = [] } = useMailboxes(!!connections?.google.connected)
  const channel = params.get('channel') ?? '', number = params.get('number') ?? '', mailbox = params.get('mailbox') ?? '', search = params.get('q') ?? ''
  const filtered = !!(channel || number || mailbox)
  const layoutRef = useRef<HTMLDivElement>(null)
  // Next to the window's own buttons on Windows two columns need more room, so there they become one a little sooner.
  const [room] = useState(() => windowRoom('right')), phone = useIsMobile(), mobile = !useWide(layoutRef, room && 700 + room) || phone, wide = useWide(layoutRef, 960)
  const [sizes, setSizes, sizesPending] = usePref('inbox-sizes', { list: 320, panel: 310 })
  const [panelOn, setPanelOn] = usePref('inbox-panel', true)
  const [panelSheet, setPanelSheet] = useState(false)
  const [composing, setComposing] = useState(false)
  const [help, setHelp] = useState(false)
  const [scheduled, setScheduled] = useState(false)
  const [leftOutOpen, setLeftOutOpen] = useState(false)
  const { data: leftOut } = useLeftOut()
  const [snoozing, setSnoozing] = useState<ConversationView | null>(null)
  const now = [view, channel, number, mailbox, search].join('\n'), [limit, setLimit] = useState(place.key === now ? place.limit : PAGE)
  const searchBox = useRef<HTMLInputElement>(null)

  const { data: counts } = useCounts()
  const list = useConversations({ view, channel, number, mailbox, search, limit })
  // Until another tab or filter has loaded, the list stays what it was, and speaks of the tab it came from.
  const [listed, setListed] = useState({ key: now, view, narrowed: !!(search || filtered) })
  if (!list.isPlaceholderData && listed.key !== now) setListed({ key: now, view, narrowed: !!(search || filtered) })
  const listBox = useRef<HTMLDivElement>(null), topOf = useRef(listed.key)
  useLayoutEffect(() => { if (topOf.current !== listed.key) { topOf.current = listed.key; listBox.current?.scrollTo(0, 0) } }, [listed.key])
  useLayoutEffect(() => { if (place.key === topOf.current) listBox.current?.scrollTo(0, place.top) }, [mobile, sizesPending])
  const conversation = useConversation(id).data
  const shown = useShown(id)
  // This page was opened with a conversation in its address, which is still loading. Nothing else belongs in its place meanwhile.
  const arriving = useRef(!!id)
  if (shown || !id) arriving.current = false
  const patch = usePatchConversation()

  // Reading a message takes it out of Unread. Keep the open one in its place until another is opened.
  const [held, setHeld] = useState<{ id: string; above: string[]; view: View } | null>(null)
  const rows = useMemo(() => {
    const data = list.data
    if (!data || !conversation || held?.id !== conversation.id || held.view !== listed.view || conversation.status === 'closed' || data.some(c => c.id === conversation.id)) return data
    return listed.view === 'unread' || listed.view === 'needs_reply' ? data.toSpliced(data.findLastIndex(c => held.above.includes(c.id)) + 1, 0, conversation) : data
  }, [list.data, conversation, held, listed.view])

  // The address follows a moment after a key or a click. The next key already means where that leads.
  const at = useRef(id)
  useEffect(() => { at.current = id }, [id])
  const go = useCallback((to: string | undefined) => { at.current = to; void navigate({ pathname: to ? `/conversations/${to}` : '/conversations', search: params.toString() }) }, [navigate, params])
  const open = (next: string) => { setHeld({ id: next, above: rows?.slice(0, rows.findIndex(c => c.id === next)).map(c => c.id) ?? [], view }); go(next) }
  // Typing stays in the box and reaches the address a moment later, so fast typing never drops a letter.
  const [typed, setTyped] = useState(search)
  const pushed = useRef(search)
  useEffect(() => { if (search !== pushed.current) { pushed.current = search; setTyped(search) } }, [search])
  const setSearch = (value: string) => { pushed.current = value; setTyped(value) }
  useEffect(() => {
    if (typed === search) return
    const timer = setTimeout(() => setParam('q', typed), 150)
    return () => clearTimeout(timer)
    // Starts over when anything else in the address changes, or it would bring back a tab or filter that was left meanwhile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, params])
  const setParam = (key: string, value: string) => { setLimit(PAGE); setParams(p => { if (value) p.set(key, value); else p.delete(key); return p }, { replace: true }) }
  const step = (by: 1 | -1) => {
    if (!rows?.length) return
    const i = rows.findIndex(c => c.id === at.current)
    open(rows[i < 0 ? 0 : Math.min(Math.max(i + by, 0), rows.length - 1)].id)
  }
  const moveOn = (from: string) => {
    const i = rows?.findIndex(r => r.id === from) ?? -1
    const next = i < 0 ? undefined : rows![i + 1] ?? rows![i - 1]
    if (next && !mobile) open(next.id)
    else go(undefined)
  }
  /** Closing and snoozing are both "done for now": move on to the next one, and allow going back. */
  const finish = (c: ConversationView, change: ConversationPatch, label: string) => {
    const opened = c.id === at.current
    if (opened) moveOn(c.id)
    patch({ id: c.id, patch: change })
    notice(label, { action: { label: 'Undo', onClick: () => { patch({ id: c.id, patch: { status: c.status, snoozedUntil: c.snoozedUntil, unread: c.unread } }); if (opened) go(c.id) } } })
  }
  const close = (c: ConversationView) => finish(c, { status: 'closed' }, `Closed ${c.contact.name}`)
  const snooze = (c: ConversationView, until: number) => finish(c, { snoozedUntil: until }, `Snoozed ${c.contact.name} until ${dateTime(until).replace(/^To/, 'to')}`)
  const toggleClosed = (c: ConversationView) => (c.status === 'closed' ? patch({ id: c.id, patch: { status: 'open' } }) : close(c))
  const togglePanel = () => (wide ? setPanelOn(!panelOn) : setPanelSheet(true))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || el.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"], [role="listbox"], [data-composer]') || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      const c = conversation?.id === at.current ? conversation : rows?.find(r => r.id === at.current)
      const run: Record<string, (() => void) | undefined | false | null> = {
        j: () => step(1), k: () => step(-1), c: () => setComposing(true), '/': () => { if (mobile && id) go(undefined); searchBox.current?.focus() }, '?': () => setHelp(true),
        r: c && (() => focusComposer(c.contactId)), e: c && (() => toggleClosed(c)), s: c && (() => patch({ id: c.id, patch: { starred: !c.starred } })), u: c && (() => patch({ id: c.id, patch: { unread: 1 } })),
      }
      const act = run[e.key.toLowerCase()]
      if (act) { e.preventDefault(); act() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const listPane = (
    <div className="glass-pane flex h-full min-h-0 flex-col">
      <header className={cn('top-row flex h-(--top-h) shrink-0 items-center gap-1 border-b pr-4 pl-(--top-start)', mobile && 'pr-(--top-end)')}>
        <SidebarTrigger className="-ml-1 md:hidden" />
        <h1 className="mr-auto truncate text-[15px] font-semibold tracking-tight">Conversations</h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More options"><Ellipsis /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setScheduled(true)}><Clock />Scheduled messages</DropdownMenuItem>
            {mailboxes.length > 0 && <DropdownMenuItem onSelect={() => setLeftOutOpen(true)}><MailX />Left-out emails</DropdownMenuItem>}
            {!mobile && <DropdownMenuItem onSelect={() => setHelp(true)}><Keyboard />Keyboard shortcuts</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="icon-sm" aria-label="New message" title="New message (C)" onClick={() => setComposing(true)}><SquarePen /></Button>
      </header>
      <div className="shrink-0 space-y-2 border-b px-3 py-2.5">
        <div className="flex gap-1.5">
          <SearchInput ref={searchBox} placeholder="Search conversations" title="Names, numbers and what was said" value={typed} onChange={setSearch} className="min-w-0 flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size={filtered ? 'sm' : 'icon-sm'} aria-label="Filter" title="Filter" className={cn('max-w-40', filtered && 'text-brand')}><ListFilter />{filtered && <span className="truncate">{[CHANNELS.find(c => c.value && c.value === channel)?.label, number && shortName(numbers.find(n => n.number === number) ?? { number, label: null }), mailbox && (mailboxes.find(m => m.id === mailbox)?.email ?? 'One mailbox')].filter(Boolean).join(', ')}</span>}</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuRadioGroup value={channel} onValueChange={v => setParam('channel', v)}>{CHANNELS.map(c => <DropdownMenuRadioItem key={c.value} value={c.value}>{c.label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup>
              {(numbers.length > 1 || number) && <><DropdownMenuSeparator /><DropdownMenuLabel>Your number</DropdownMenuLabel><DropdownMenuRadioGroup value={number} onValueChange={v => setParam('number', v)}><DropdownMenuRadioItem value="">Every number</DropdownMenuRadioItem>{numbers.map(n => <DropdownMenuRadioItem key={n.number} value={n.number} className="tabular-nums">{fullName(n)}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></>}
              {(mailboxes.length > 1 || mailbox) && <><DropdownMenuSeparator /><DropdownMenuLabel>Your mailbox</DropdownMenuLabel><DropdownMenuRadioGroup value={mailbox} onValueChange={v => setParam('mailbox', v)}><DropdownMenuRadioItem value="">Every mailbox</DropdownMenuRadioItem>{mailboxes.map(m => <DropdownMenuRadioItem key={m.id} value={m.id}><span className="truncate">{m.email}</span></DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ViewSwitch view={view} counts={counts ?? {}} onChange={v => setParam('view', v === 'open' ? '' : v)} />
      </div>
      <div ref={listBox} className="min-h-0 flex-1 overflow-y-auto" onScroll={e => { place = { key: listed.key, limit, top: e.currentTarget.scrollTop } }}>
        <ConversationList rows={rows} error={list.error} onRetry={() => void list.refetch()} view={listed.view} filtered={listed.narrowed} activeId={id} more={(list.data?.length ?? 0) >= limit} onMore={() => setLimit(limit + PAGE)} onOpen={open} onPatch={(cid, p) => patch({ id: cid, patch: p })} onDone={close} onClearFilters={() => { setLimit(PAGE); setSearch(''); setParams(p => { p.delete('q'); p.delete('channel'); p.delete('number'); p.delete('mailbox'); return p }, { replace: true }) }} onSearchAll={() => setParam('view', 'all')} onNew={() => setComposing(true)} />
      </div>
      {!!leftOut?.today && <button type="button" className="shrink-0 border-t px-4 py-2 text-left text-xs text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset" title="Newsletters, receipts, notices and warm-up mail" onClick={() => setLeftOutOpen(true)}>{plural(leftOut.today, 'email')} left out today</button>}
    </div>
  )

  // The first one opened brings a column with it. That is loaded, and its room kept free, before anything shows.
  const column = wide && panelOn && !shown && id ? sizes.panel : 0
  const threadLayers = <Layers shown={shown} id={id} right={column}>{cid => <OpenConversation id={cid} onBack={() => go(undefined)} onGone={moveOn} header={c => <ThreadHeader conversation={c} mobile={mobile} panelOn={wide && panelOn} onBack={() => go(undefined)} onPatch={p => patch({ id: c.id, patch: p })} onToggleClosed={() => toggleClosed(c)} onSnooze={at => snooze(c, at)} onSnoozeCustom={() => setSnoozing(c)} onPanel={togglePanel} />} />}</Layers>

  const showPanel = wide && panelOn && !!shown
  const saveSizes = () => {
    const width = (name: string) => layoutRef.current?.querySelector(`#${name}`)?.getBoundingClientRect().width
    setSizes({ list: Math.round(width('inbox-list') ?? sizes.list), panel: Math.round(width('inbox-contact') ?? sizes.panel) })
  }
  return (
    <div ref={layoutRef} className="h-full min-h-0">
      {mobile ? <div className="relative h-full"><div inert={!!shown || arriving.current} className={cn('h-full', (shown || arriving.current) && 'opacity-0')}>{listPane}</div>{threadLayers}</div> : !sizesPending && (
        <ResizablePanelGroup orientation="horizontal" onLayoutChanged={(_, { isUserInteraction }) => { if (isUserInteraction) saveSizes() }}>
          <ResizablePanel id="inbox-list" defaultSize={sizes.list} minSize={260} maxSize={460} groupResizeBehavior="preserve-pixel-size">{listPane}</ResizablePanel>
          <ResizableHandle aria-label="Resize the list" />
          <ResizablePanel id="inbox-thread" minSize={360}>
            <div className="relative h-full">
              {!shown && !arriving.current && <div className="flex h-full flex-col"><div className="top-row h-(--top-h) shrink-0" /><EmptyState className="glass-work -translate-y-[calc(var(--top-h)/2)] in-[.glass]:translate-y-0" icon={MessagesSquare} title="Pick a conversation" description={<>Or press <Kbd>J</Kbd> to open the first one.</>}><Button variant="outline" size="sm" onClick={() => setHelp(true)}><Keyboard />Keyboard shortcuts</Button></EmptyState></div>}
              {threadLayers}
              {!!column && <div inert className="absolute inset-y-0 right-0 opacity-0" style={{ width: column }}><OpenPanel id={id!} /></div>}
            </div>
          </ResizablePanel>
          {showPanel && <ResizableHandle aria-label="Resize the contact panel" />}
          {showPanel && <ResizablePanel id="inbox-contact" defaultSize={sizes.panel} minSize={260} maxSize={460} groupResizeBehavior="preserve-pixel-size"><div className="relative h-full"><Layers shown={shown} id={id}>{cid => <OpenPanel id={cid} />}</Layers></div></ResizablePanel>}
        </ResizablePanelGroup>
      )}
      <Sheet open={panelSheet && !!conversation && !wide} onOpenChange={setPanelSheet}>
        <SheetContent className="w-full gap-0 p-0 sm:max-w-sm">
          <SheetHeader className="sr-only"><SheetTitle>{conversation?.contact.name}</SheetTitle><SheetDescription>Contact details</SheetDescription></SheetHeader>
          {conversation && <ContactPanel contactId={conversation.contactId} className="h-full overflow-y-auto" />}
        </SheetContent>
      </Sheet>
      <NewMessage open={composing} onOpenChange={setComposing} />
      <ScheduledDialog open={scheduled} onOpenChange={setScheduled} />
      <LeftOutDialog open={leftOutOpen} onOpenChange={setLeftOutOpen} onOpen={go} />
      <PickTimeDialog open={!!snoozing} onOpenChange={o => { if (!o) setSnoozing(null) }} onPick={at => snoozing && snooze(snoozing, at)} title="Snooze until" description="It leaves your inbox and comes back unread at this time." action="Snooze until" />
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription className="sr-only">Keys that work on this screen</DialogDescription></DialogHeader>
          <dl className="space-y-2">{SHORTCUTS.map(([key, what]) => <div key={key} className="flex items-center justify-between"><dt>{what}</dt><dd className="flex gap-1">{key.split(' ').map(k => <Kbd key={k}>{k}</Kbd>)}</dd></div>)}</dl>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The conversation on screen, and out of sight on top of it the next one while it loads. See-through and not hidden, because buttons take a moment to come out of hiding. */
function Layers({ shown, id, right = 0, children }: { shown: string | undefined; id: string | undefined; right?: number; children: (id: string) => ReactNode }) {
  return [...new Set([shown, id])].filter(x => x != null).map(x => <div key={x} inert={x !== shown} className={cn('absolute inset-0', x !== shown && 'opacity-0')} style={{ right }}>{children(x)}</div>)
}
function OpenConversation({ id, header, onBack, onGone }: { id: string; header: (c: ConversationView) => ReactNode; onBack: () => void; onGone: (id: string) => void }) {
  const { data: c, error } = useConversation(id)
  if (error) return <EmptyState className="h-full" icon={MessagesSquare} title="This conversation did not open" description={error.message}><Button variant="outline" size="sm" onClick={onBack}>Back to the list</Button></EmptyState>
  return (
    <div className="flex h-full min-h-0 flex-col">
      {c ? header(c) : <div className="top-row glass-pane flex h-(--top-h) shrink-0 items-center gap-3 border-b px-4 max-md:pl-[max(1rem,var(--room-left))]"><Skeleton className="size-8 rounded-full" /><Skeleton className="h-4 w-36" /></div>}
      {c && <Thread key={c.contactId} contactId={c.contactId} className="glass-work flex-1 overflow-clip" onGone={() => onGone(id)} />}
    </div>
  )
}
function OpenPanel({ id }: { id: string }) {
  const { data: c } = useConversation(id)
  return c && (
    <div className="flex h-full flex-col">
      <header className="top-row glass-pane flex h-(--top-h) shrink-0 items-center border-b px-4"><h2 className="font-medium">Contact</h2></header>
      <ContactPanel key={c.contactId} contactId={c.contactId} className="glass-work min-h-0 flex-1" />
    </div>
  )
}

type HeaderProps = { conversation: ConversationView; mobile: boolean; panelOn: boolean; onBack: () => void; onPatch: (patch: ConversationPatch) => void; onToggleClosed: () => void; onSnooze: (at: number) => void; onSnoozeCustom: () => void; onPanel: () => void }
function ThreadHeader({ conversation: c, mobile, panelOn, onBack, onPatch, onToggleClosed, onSnooze, onSnoozeCustom, onPanel }: HeaderProps) {
  const { call } = usePhone()
  const { contact } = c
  const snoozed = !!c.snoozedUntil && c.snoozedUntil > Date.now(), closed = c.status === 'closed'
  return (
    <header className="top-row glass-pane @container h-(--top-h) shrink-0 border-b"><div className={cn('flex h-full items-center gap-1 px-3 max-md:pl-[max(0.75rem,var(--room-left))] md:px-4', !panelOn && 'pr-(--top-end) md:pr-(--top-end)')}>
      {mobile && <Button variant="ghost" size="icon-sm" aria-label="Back to conversations" className="-ml-1" onClick={onBack}><ArrowLeft /></Button>}
      <ContactAvatar name={contact.name} className="mr-2" />
      <div className="mr-auto min-w-0 leading-tight">
        <h2 className="flex items-center gap-1.5 font-semibold"><ContactLink id={contact.id} name={contact.name} />{c.starred && <Star className="size-3 shrink-0 fill-warning text-warning" aria-label="Starred" />}{c.campaign && <span className="min-w-0 shrink-[9999] font-normal"><InterestMenu value={c.campaign.interest} name={contact.name} onChange={interest => { const { campaign } = c; if (campaign) void labelAnswer({ workflowId: campaign.id, personId: campaign.personId }, interest) }} /></span>}</h2>
        {(snoozed || closed) && <p className="truncate text-xs text-muted-foreground">{snoozed ? `Snoozed until ${dateTime(c.snoozedUntil!).replace(/^To/, 'to')}` : 'Closed'}</p>}
      </div>
      {contact.phone && <Button variant="ghost" size="icon-sm" aria-label={`Call ${contact.name}`} title="Call" onClick={() => call({ phone: contact.phone!, contactId: contact.id, name: contact.name })}><Phone /></Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Snooze" title="Snooze" className={cn(snoozed && 'text-brand')}><Clock /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
          <LaterItems onPick={onSnooze} onCustom={onSnoozeCustom} />
          {snoozed && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => onPatch({ snoozedUntil: null })}>Stop snoozing</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="sm" className="px-2" aria-label={closed ? 'Reopen conversation' : 'Close conversation'} title={closed ? 'Reopen (E)' : 'Close (E)'} onClick={onToggleClosed}>{closed ? <ArchiveRestore /> : <Archive />}<span className="hidden @lg:inline">{closed ? 'Reopen' : 'Close'}</span></Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More for this conversation"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onPatch({ starred: !c.starred })}><Star />{c.starred ? 'Remove star' : 'Star'}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onPatch({ unread: 1 })}><Mail />Mark as unread</DropdownMenuItem>
          <DropdownMenuItem asChild><Link to={`/contacts/${contact.id}`}><UserRound />Open contact</Link></DropdownMenuItem>
          {mobile && <DropdownMenuItem onSelect={onPanel}><PanelRight />Contact details</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {!mobile && <Button variant="ghost" size="icon-sm" aria-label="Contact details" aria-pressed={panelOn} title={panelOn ? 'Hide contact details' : 'Show contact details'} className={cn(panelOn && 'bg-accent')} onClick={onPanel}><PanelRight /></Button>}
    </div></header>
  )
}
