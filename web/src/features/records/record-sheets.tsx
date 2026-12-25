import { useEffect, useReducer, useRef, useState, type ComponentType } from 'react'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { LostDialog } from '@/features/opportunities/lost-dialog'
import { showError } from '@/lib/api'
import { useAskRoom } from '@/lib/ask-room'
import { leave, sheetKey } from './draft'
import { useSheet, type Kind } from './sheets'

const load = { contact: () => import('@/features/contacts/contact-sheet'), company: () => import('@/features/companies/company-sheet'), deal: () => import('@/features/opportunities/deal-sheet') }
const BODY: Partial<Record<Kind, ComponentType<{ id: string }>>> = {}
/** Kept here instead of in a lazy(), which takes a moment even when everything is here. */
const fetchBody = (kind: Kind) => load[kind]().then(m => { BODY[kind] = m.default })
const fetchAhead = () => { for (const kind of ['contact', 'company', 'deal'] as const) fetchBody(kind).catch(() => { /* tried again when it is opened */ }) }
const inField = (el: Element) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName))

/** The one side sheet for people, companies and opportunities. It is part of the frame, so any page can open it. */
export function RecordSheets() {
  const { kind, id, close, back } = useSheet(), room = useAskRoom()
  useEffect(() => { const t = setTimeout(fetchAhead, 600); return () => clearTimeout(t) }, [])
  // Keeps showing the last one while the sheet slides away.
  const [last, setLast] = useState({ kind, id })
  if (id && (last.kind !== kind || last.id !== id)) setLast({ kind, id })
  const at = id ? { kind, id } : last, key = at.kind && at.id && sheetKey(at.kind, at.id)
  const Body = at.kind && BODY[at.kind], [, arrived] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { if (at.kind && !BODY[at.kind]) fetchBody(at.kind).then(arrived, showError) }, [at.kind])
  const drafting = useRef<Kind | null>(null), seen = useRef(false)
  useEffect(() => { if (!id) seen.current = false }, [id])
  useEffect(() => {
    if (id === 'new') drafting.current = kind
    else if (id && kind && kind === drafting.current && sheetKey(kind, id).startsWith('new')) drafting.current = null
    else if (!id && drafting.current) {
      // A field only hands over what is in it when you leave it.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      leave(drafting.current)
      drafting.current = null
    }
  }, [kind, id])
  return (
    <>
      <Sheet open={!!id} onOpenChange={o => { if (!o) close() }}>
        {/* Next to Ask AI on a small screen it gets narrower, so the list behind it stays of use. */}
        <SheetContent showCloseButton={false} aria-describedby={undefined} className="w-full gap-0 outline-none duration-200! sm:max-w-xl" style={room ? { maxWidth: `max(26rem, min(36rem, 100vw - ${room}px - 30rem))` } : undefined}
          onOpenAutoFocus={e => {
            e.preventDefault()
            const box = e.currentTarget as HTMLElement
            // It starts over when Ask AI opens next to it, and that is where you want to type then.
            if (seen.current) (document.querySelector<HTMLElement>('[data-ask-box]') ?? box).focus()
            else if (!box.contains(document.activeElement)) box.focus()
            seen.current = true
          }}
          onEscapeKeyDown={e => {
            const el = e.target as HTMLElement
            // A new task row in the sheet closes by itself.
            if (el.closest("[aria-label='Ask AI'], [data-draft]")) return e.preventDefault()
            // In a field Esc leaves the field first, without the change. A draft keeps everything, so there it closes right away.
            if (id === 'new' && inField(el)) el.blur()
            if (id !== 'new' && inField(el)) { e.preventDefault(); setTimeout(() => el.blur()) } else if (back) { e.preventDefault(); back() }
          }}>
          {Body && key && at.id && <Body key={key} id={at.id} />}
        </SheetContent>
      </Sheet>
      <LostDialog />
    </>
  )
}
