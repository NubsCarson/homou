import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Maximize2, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { TabButton } from '@/components/app/tab-bar'
import { Button } from '@/components/ui/button'
import { SheetTitle } from '@/components/ui/sheet'
import { api, showError, type ApiError } from '@/lib/api'
import { useAskRoom } from '@/lib/ask-room'
import { keys } from '@/lib/keys'
import { queryClient } from '@/lib/queries'
import { becomes, type useDraft } from './draft'
import { useNeighbours, useSheet, type Kind, type SheetTab } from './sheets'

const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
const TABS: Record<SheetTab, string> = { details: 'Details', messages: 'Messages', activity: 'Activity' }

/** The bar on top of every sheet: what to look at, the previous and next one, the full page, the menu and the way out. */
export function SheetHead({ kind, id, title, tabs, page, menu }: { kind: Kind; id: string; title: string; tabs?: SheetTab[]; page?: string; menu?: ReactNode }) {
  const { tab, setTab, open, close, back } = useSheet()
  const { at, total, previous, next } = useNeighbours(kind, id), room = useAskRoom()
  const go = useRef<(to: string | undefined) => void>(() => {})
  go.current = to => { if (to) open(kind, to) }
  const steps = useRef({ previous, next })
  steps.current = { previous, next }
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.key !== 'j' && e.key !== 'k') || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target)) return
      // Not while a menu or another window lies on top.
      if ([...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]')].some(el => !el.contains(bar.current))) return
      e.preventDefault()
      go.current(e.key === 'j' ? steps.current.next : steps.current.previous)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')], from = all.indexOf(e.target as HTMLElement)
    if (step && from >= 0) { e.preventDefault(); const to = all[(from + step + all.length) % all.length]; to.focus(); to.click() }
  }
  return (
    <>
      <div ref={bar} className="flex h-12 shrink-0 items-center border-b pr-2 pl-2 sm:pr-3">
        {back && <Button variant="ghost" size="icon-sm" aria-label="Back to the one before" title="Back" className="text-muted-foreground" onClick={back}><ArrowLeft /></Button>}
        {tabs ? <SheetTitle className="sr-only">{title}</SheetTitle> : <SheetTitle className="px-2 text-[15px]">{title}</SheetTitle>}
        {tabs && <div role="tablist" aria-label="Show" className="flex h-full" onKeyDown={onKeyDown}>{tabs.map(t => <TabButton key={t} active={tab === t} tabIndex={tab === t ? 0 : -1} className="h-full px-2 sm:px-2.5" onClick={() => setTab(t)}>{TABS[t]}</TabButton>)}</div>}
        <div className="ml-auto flex items-center text-muted-foreground">
          {/* The sheet lies over the button of the frame. Where the panel has no place next to the sheet, there is none here either. */}
          {!room && <Button variant="ghost" size="icon-sm" aria-label="Ask AI about this" title={`Ask AI about this (${keys('⌘J')})`} className="text-brand hover:text-brand max-lg:hidden" onClick={() => window.dispatchEvent(new CustomEvent('crm:ask'))}><Sparkles /></Button>}
          {total > 1 && (
            <>
              <Button variant="ghost" size="icon-sm" aria-label="Previous" title={`Previous (K), ${(at + 1).toLocaleString()} of ${total.toLocaleString()}`} disabled={!previous} onClick={() => go.current(previous)}><ChevronLeft /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Next" title={`Next (J), ${(at + 1).toLocaleString()} of ${total.toLocaleString()}`} disabled={!next} onClick={() => go.current(next)}><ChevronRight /></Button>
            </>
          )}
          {page && <Button asChild variant="ghost" size="icon-sm"><Link to={page} aria-label="Open full page" title="Open full page"><Maximize2 /></Link></Button>}
          {menu}
          <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close (Esc)" onClick={close}><X /></Button>
        </div>
      </div>
      {/* The details start with the name. Anything else would not say whose it is. */}
      {tabs && tab !== 'details' && <p className="shrink-0 truncate border-b px-4 py-2 font-medium">{title}</p>}
    </>
  )
}
/** Toasts sit above the buttons at the bottom instead of on top of them. */
const LIFT = <style>{'[data-sonner-toaster] { --offset-bottom: 5rem !important; --mobile-offset-bottom: 5rem !important }'}</style>
export const SheetFoot = ({ children }: { children: ReactNode }) => <>{LIFT}<div className="flex shrink-0 gap-2 border-t px-4 py-3 *:flex-1">{children}</div></>

/** Adding what was typed. The sheet then becomes the new record, or starts over for the next one. */
export function useAdd<T extends { id: string; name: string }>(kind: Kind, topic: string, draft: ReturnType<typeof useDraft<any>>, input: () => object, ready: boolean) {
  const { open, id } = useSheet()
  const focusName = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-new-name]')?.focus())
  const save = useMutation({
    mutationFn: (_another: boolean) => api.post<T>(`/${topic}`, input()),
    onSuccess: (made, another) => {
      queryClient.setQueryData([topic, 'one', made.id], made)
      if (another) { draft.restart(); focusName(); return }
      becomes(kind, made.id)
      // The field that had the cursor turns into plain text now, and the keys should go on working.
      document.querySelector<HTMLElement>('[data-slot=sheet-content]')?.focus()
      open(kind, made.id, undefined, true)
    },
    onError: (err: ApiError) => { if (err.code === 'duplicate') toast.error(err.message, { action: { label: 'Open them', onClick: () => open('contact', err.data.contactId) } }); else showError(err) },
  })
  const submit = (another = false) => {
    // What is still being typed counts too. A field saves when you leave it.
    if (document.activeElement instanceof HTMLElement && !document.activeElement.matches('[data-new-name]')) document.activeElement.blur()
    if (ready && !save.isPending) save.mutate(another)
  }
  return {
    submit, ready, pending: save.isPending, added: id === 'new' && save.variables && !save.isPending ? save.data : undefined,
    onKeyDown: (e: KeyboardEvent) => { if (id === 'new' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() } },
    restart: () => { draft.restart(); focusName() },
  }
}
/** The bottom of a sheet that is being filled in. `notice` is about someone or something that is here already. */
export function AddFoot<T extends { id: string; name: string }>({ kind, label, add, kept, notice }: { kind: Kind; label: string; add: ReturnType<typeof useAdd<T>>; kept: boolean; notice?: ReactNode }) {
  const { open } = useSheet()
  return (
    <div className="shrink-0 border-t">
      {LIFT}
      {notice}
      <div className="flex items-center gap-2 px-4 py-3">
        <div role="status" className="mr-auto min-w-0 text-[13px] text-muted-foreground">
          {add.added ? <p className="flex items-center gap-1.5"><Check className="size-4 shrink-0 text-success" /><span className="truncate">{add.added.name} added</span><Button variant="link" size="xs" className="px-1 text-brand" onClick={() => open(kind, add.added!.id)}>Open</Button></p>
            : kept && <p className="flex items-center gap-1"><span className="truncate">Your draft from before</span><Button variant="link" size="xs" className="px-1 text-brand" onClick={add.restart}>Start over</Button></p>}
        </div>
        <Button variant="ghost" disabled={!add.ready || add.pending} title="Adds this one and starts the next" onClick={() => add.submit(true)}>Add another</Button>
        <Button disabled={!add.ready || add.pending} title={`${label} (${keys('⌘↵')})`} onClick={() => add.submit()}>{label}</Button>
      </div>
    </div>
  )
}
