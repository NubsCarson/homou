import { TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { LeadSite, Rect } from '@shared/leads'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { tellApp, useSiteState } from './app'
import { hostOf } from './data'

const same = (a: Rect | null, b: Rect | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)
const painted = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
/** Whether something of the CRM lies over this place, such as a menu or a dialog. Looks at enough points that nothing slips through, but not at the very edge, where the handle of the panel next to it is. */
function covered(el: HTMLElement, r: Rect) {
  for (let row = 0; row <= 12; row++) for (let col = 0; col <= 8; col++) {
    const top = document.elementFromPoint(r.x + 8 + ((r.width - 16) * col) / 8, r.y + 4 + ((r.height - 8) * row) / 12)
    if (top && !el.contains(top)) return true
  }
  return false
}

/**
 * The place a platform fills in the Mac app. The platform itself is not part of this page: the app lays it on top, so
 * nothing here can ever cover it. When something has to, a picture of it takes its place meanwhile, and for a message at the
 * bottom it makes room.
 */
export function PlatformView({ site }: { site: LeadSite }) {
  const ref = useRef<HTMLDivElement>(null), state = useSiteState(site.id), [picture, setPicture] = useState<string | null>(null)
  const live = !!state?.ready && !state.problem, zoom = state?.zoom, shot = useRef(false)
  shot.current = picture !== null
  // Bigger or smaller while the menu that does it lies on top.
  useEffect(() => {
    if (!shot.current) return
    const timer = setTimeout(() => void tellApp({ do: 'picture' })?.then(next => { if (shot.current && typeof next === 'string') setPicture(next) }), 80)
    return () => clearTimeout(timer)
  }, [zoom])
  useEffect(() => { void tellApp({ do: 'open', id: site.id, url: site.url }) }, [site.id, site.url])
  useEffect(() => {
    const el = ref.current!
    let frame = 0, placed: Rect | null = null, turn = 0, under = false, warm: { at: number; shot: Promise<unknown> } | null = null
    const place = (rect: Rect | null) => { if (!same(rect, placed)) { placed = rect; void tellApp({ do: 'place', rect }) } }
    const take = () => tellApp({ do: 'picture' }) ?? Promise.resolve(null)
    const look = async () => {
      frame = 0
      const box = el.getBoundingClientRect(), rect = { x: box.x, y: box.y, width: box.width, height: box.height }
      for (const t of document.querySelectorAll('[data-sonner-toast]:not([data-removed=true])')) { const b = t.getBoundingClientRect(); if (b.height && b.right > box.left && b.left < box.right && b.top < box.bottom && b.bottom > box.top) rect.height = Math.min(rect.height, Math.max(80, b.top - 8 - box.top)) }
      const over = rect.width > 20 && rect.height > 20 && covered(el, rect)
      if (!over) {
        place(rect)
        if (!under) return
        under = false
        const mine = ++turn
        await painted()
        if (mine === turn) setPicture(null)
        return
      }
      if (under) return
      under = true
      const mine = ++turn, shot = await (warm && Date.now() - warm.at < 600 ? warm.shot : take())
      if (mine !== turn) return
      if (typeof shot === 'string') { setPicture(shot); await painted() }
      if (mine === turn) place(null)
    }
    const ask = () => { frame ||= requestAnimationFrame(() => void look()) }
    // Most of what covers it starts with a click or a key, so the picture is ready by the time it is needed.
    const ahead = () => { if (!under && placed) warm = { at: Date.now(), shot: take() } }
    if (!live) { place(null); return }
    const size = new ResizeObserver(ask), changes = new MutationObserver(ask)
    size.observe(el)
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'data-state', 'data-removed', 'data-visible'] })
    addEventListener('resize', ask); addEventListener('transitionend', ask, true); addEventListener('animationend', ask, true); addEventListener('pointerdown', ahead, true)
    ask()
    return () => {
      size.disconnect(); changes.disconnect(); cancelAnimationFrame(frame); turn++
      removeEventListener('resize', ask); removeEventListener('transitionend', ask, true); removeEventListener('animationend', ask, true); removeEventListener('pointerdown', ahead, true)
      setPicture(null)
      void tellApp({ do: 'place', rect: null })
    }
  }, [live, site.id])
  return (
    <div ref={ref} data-platform={site.id} className="relative min-h-0 flex-1 overflow-hidden bg-background">
      {picture && live && <img src={picture} alt="" className="absolute top-0 left-0 w-full" />}
      {state?.problem ? (
        <div className="grid h-full place-items-center overflow-auto"><EmptyState icon={TriangleAlert} title={`${site.name} did not open`} description={`${state.problem}.`}><div className="flex flex-wrap justify-center gap-2"><Button variant="outline" onClick={() => void tellApp({ do: 'reload', id: site.id })}>Try again</Button><Button variant="ghost" onClick={() => void tellApp({ do: 'outside', url: state.url })}>Open in your browser</Button></div></EmptyState></div>
      ) : !live && <div role="status" className="grid h-full place-items-center text-[13px] text-muted-foreground"><span className="flex items-center gap-2"><Spinner />Opening {hostOf(site.url)}</span></div>}
    </div>
  )
}
