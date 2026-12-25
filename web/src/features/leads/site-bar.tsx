import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Ellipsis, ExternalLink, Minus, Plus, RotateCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { LeadSite } from '@shared/leads'
import { BrandLogo, brandAt } from '@/components/app/brand-logo'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { macApp, tellApp, useSiteState } from './app'

const Tool = ({ label, ...props }: { label: string } & React.ComponentProps<typeof Button>) => <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} {...props} />

/** What a browser has above the page: back, forward, the address, and a place to search on the page. Only in the Mac app. */
export function SiteBar({ site }: { site: LeadSite }) {
  const state = useSiteState(site.id), [typed, setTyped] = useState<string | null>(null), [finding, setFinding] = useState<string | null>(null), { id } = site
  const address = useRef<HTMLInputElement>(null), finder = useRef<HTMLInputElement>(null)
  useEffect(() => { setTyped(null); setFinding(null) }, [id])
  useEffect(() => macApp?.listen(news => {
    if (news.on !== 'key') return
    if (news.key === 'address') { setFinding(null); requestAnimationFrame(() => address.current?.select()) } else { setFinding(f => f ?? ''); requestAnimationFrame(() => finder.current?.select()) }
  }), [])
  const find = (text: string, step: -1 | 0 | 1 = 0) => { setFinding(text); void tellApp({ do: 'find', id, text, step }) }
  const stop = () => { setFinding(null); void tellApp({ do: 'find', id, text: '', step: 0 }) }
  const go = () => {
    const text = typed?.trim(), url = text && !/\s/.test(text) && URL.parse(/^https?:\/\//i.test(text) ? text : `${/^(localhost|127\.0\.0\.1)\b/.test(text) ? 'http' : 'https'}://${text}`)
    if (!url || !/[.:]/.test(url.host)) return void toast.error('That is not a web address. It should look like app.example.com')
    address.current?.blur()
    void tellApp({ do: 'go', id, url: url.href })
  }
  const url = state?.url ?? site.url, brand = state && brandAt(url), percent = Math.round((state?.zoom ?? 1) * 100)
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5 py-1 pr-2 pl-1">
      <Tool label="Back" disabled={!state?.back} onClick={() => void tellApp({ do: 'back', id })}><ArrowLeft /></Tool>
      <Tool label="Forward" disabled={!state?.forward} onClick={() => void tellApp({ do: 'forward', id })}><ArrowRight /></Tool>
      <Tool label={state?.loading ? 'Stop' : 'Reload'} disabled={!state} onClick={() => void tellApp({ do: state?.loading ? 'stop' : 'reload', id })}>{state?.loading ? <X /> : <RotateCw />}</Tool>
      {finding === null ? (
        <form className="relative mx-1 min-w-0 flex-1" onSubmit={e => { e.preventDefault(); go() }}>
          <Input ref={address} aria-label="Address" title={url} spellCheck={false} autoComplete="off" value={typed ?? (state ? shown(url) : '')} onFocus={e => { setTyped(url); const box = e.currentTarget; requestAnimationFrame(() => box.select()) }} onChange={e => setTyped(e.target.value)} onBlur={() => setTyped(null)} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur() }} className={cn('h-7 border-transparent bg-muted text-[13px] text-ellipsis shadow-none dark:bg-muted', brand && 'pl-7.5')} />
          {brand && <BrandLogo brand={brand} className="pointer-events-none absolute top-1.5 left-2.5 size-4" />}
        </form>
      ) : (
        <form role="search" className="mx-1 flex min-w-0 flex-1 items-center gap-0.5" onSubmit={e => { e.preventDefault(); find(finding, 1) }}>
          <Input ref={finder} autoFocus aria-label="Find on the page" placeholder="Find on the page" value={finding} onChange={e => find(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); stop() } if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); find(finding, -1) } }} className="h-7 min-w-0 flex-1 text-[13px] shadow-none" />
          <span role="status" className="shrink-0 px-1.5 text-xs text-muted-foreground tabular-nums">{finding && state?.found ? state.found.of ? `${state.found.at} of ${state.found.of}` : 'Not found' : ''}</span>
          <Tool label="The one before" disabled={!state?.found?.of} onClick={() => find(finding, -1)}><ChevronUp /></Tool>
          <Tool label="The next one" disabled={!state?.found?.of} onClick={() => find(finding, 1)}><ChevronDown /></Tool>
          <Tool label="Stop searching" onClick={stop}><X /></Tool>
        </form>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Tool label="More"><Ellipsis /></Tool></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => { setFinding(''); setTimeout(() => finder.current?.focus(), 50) }}><Search />Find on the page<DropdownMenuShortcut>⌘F</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void tellApp({ do: 'outside', url })}><ExternalLink />Open in your browser</DropdownMenuItem>
          <DropdownMenuSeparator />
          <div className="flex items-center gap-1 pr-1">
            <DropdownMenuLabel className="mr-auto font-normal">Size</DropdownMenuLabel>
            <Tool label="Smaller" disabled={percent <= 50} onClick={() => void tellApp({ do: 'zoom', id, by: -1 })}><Minus /></Tool>
            <button type="button" title="Back to normal size" onClick={() => void tellApp({ do: 'zoom', id, by: 0 })} className="w-11 rounded-sm text-center text-[13px] tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{percent}%</button>
            <Tool label="Bigger" disabled={percent >= 200} onClick={() => void tellApp({ do: 'zoom', id, by: 1 })}><Plus /></Tool>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
/** Without "https://", which every one of them has. An address without it is worth noticing. */
const shown = (url: string) => url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')
