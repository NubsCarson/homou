import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { Notification } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api, showError } from '@/lib/api'
import { shortWhen } from '@/lib/format'
import { cn } from '@/lib/utils'

const KEY = ['notifications']
export function NotificationsMenu({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => api.get<Notification[]>('/notifications') })
  const rows = data ?? []
  const unread = rows.filter(n => !n.readAt).length
  /** All of them, or just one. */
  const markRead = (id?: string) => {
    qc.setQueryData<Notification[]>(KEY, old => old?.map(n => (n.readAt || (id && n.id !== id) ? n : { ...n, readAt: Date.now() })))
    api.post('/notifications/read', { id }).catch(err => { showError(err); void qc.invalidateQueries({ queryKey: KEY }) })
  }
  const go = (n: Notification) => { if (!n.readAt) markRead(n.id); if (n.link) { setOpen(false); void navigate(n.link) } }
  // While you are in another window, the Mac itself shows what is new.
  const [allowed, setAllowed] = useState(() => ('Notification' in window ? window.Notification.permission : 'denied'))
  const newest = useRef<number | null>(null)
  useEffect(() => {
    if (!data) return
    const since = newest.current
    newest.current = Math.max(since ?? 0, data[0]?.createdAt ?? 0)
    if (since === null || document.hasFocus() || !('Notification' in window) || window.Notification.permission !== 'granted') return
    for (const n of data.filter(n => !n.readAt && n.createdAt > since).slice(0, 3)) {
      // With several tabs open they all get here. The tag keeps it to one.
      const alert = new window.Notification(n.title, { body: n.body ?? undefined, tag: n.id })
      alert.onclick = () => { window.focus(); go(n); alert.close() }
    }
  }, [data])
  const label = unread ? `Notifications, ${unread} new` : 'Notifications'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} title={label} className={cn('relative size-7', className)}>
          <Bell />
          {unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-brand ring-2 ring-sidebar" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-1rem))] p-0" collisionPadding={8}>
        <div className="flex h-10 items-center border-b pr-1.5 pl-3">
          <h2 className="font-medium">Notifications</h2>
          {unread > 0 && <Button variant="ghost" size="xs" className="ml-auto text-muted-foreground" onClick={() => markRead()}>Mark all read</Button>}
        </div>
        {!rows.length ? <p className="px-6 py-8 text-center text-[13px] text-pretty text-muted-foreground">{error ? error.message : 'Nothing yet. New messages, missed calls and things that need your OK show up here.'}</p> : (
          <ul className="max-h-[min(26rem,60vh)] overflow-y-auto p-1">
            {rows.map(n => (
              <li key={n.id}>
                <button type="button" onClick={() => go(n)} className="flex w-full gap-2.5 rounded-md px-2 py-2 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', !n.readAt && 'bg-brand')}>{!n.readAt && <span className="sr-only">New</span>}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2"><span className={cn('line-clamp-2 min-w-0 flex-1 text-pretty', !n.readAt && 'font-medium')}>{n.title}</span><span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortWhen(n.createdAt)}</span></span>
                    {n.body && <span className="line-clamp-2 text-[13px] text-muted-foreground">{n.body}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {allowed === 'default' && (
          <div className="flex items-center gap-3 border-t py-2 pr-2 pl-3 text-[13px] text-muted-foreground">
            <p className="flex-1 text-pretty">Also show them on your computer while you are in another window.</p>
            <Button variant="outline" size="sm" onClick={() => void window.Notification.requestPermission().then(setAllowed)}>Turn on</Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
