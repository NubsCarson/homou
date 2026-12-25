import { useQueryClient } from '@tanstack/react-query'
import { useId, type ReactNode } from 'react'
import type { BookingRules } from '@shared/inputs'
import type { Calendar } from '@shared/types'
import { Label } from '@/components/ui/label'
import { api, showError } from '@/lib/api'

export type Rules = Pick<BookingRules, 'daysOff' | 'dailyLimits'>

/** Saves straight away and shows it at once. Puts the old values back if the server says no. */
export function useSave() {
  const qc = useQueryClient()
  async function send<T>(key: string[], next: (old: T) => T, request: () => Promise<unknown>) {
    await qc.cancelQueries({ queryKey: key, exact: true })
    const before = qc.getQueryData<T>(key)
    if (before) qc.setQueryData<T>(key, next(before))
    try { await request(); return true } catch (err) { qc.setQueryData(key, before); showError(err); return false }
  }
  return {
    type: (id: string, patch: Partial<Calendar>) => send<Calendar[]>(['calendars'], old => old.map(c => (c.id === id ? { ...c, ...patch, booking: { ...c.booking, ...patch.booking } } : c)), () => api.patch(`/calendars/${id}`, patch)),
    rules: (patch: Partial<Rules>) => send<Rules>(['calendars', 'rules'], old => ({ ...old, ...patch }), () => api.patch('/calendars/rules', patch)),
    makeDefault: (id: string) => send<{ primaryCalendarId: string | null }>(['settings', 'account'], old => ({ ...old, primaryCalendarId: id }), () => api.patch('/calendars/rules', { defaultId: id })),
  }
}

export const Heading = ({ title, text, action }: { title: string; text: string; action?: ReactNode }) => <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2"><div className="min-w-0"><h2 className="font-medium">{title}</h2><p className="text-[13px] text-pretty text-muted-foreground">{text}</p></div>{action}</div>
export const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur() }
/** Runs when focus leaves the whole group, not when it moves between its parts. */
export const leaving = (fn: () => void) => (e: React.FocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget)) fn() }
export function Stack({ label, help, children }: { label: string; help?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className="flex flex-col gap-1.5"><Label htmlFor={id}>{label}</Label>{children(id)}{help && <p className="text-[13px] text-pretty text-muted-foreground">{help}</p>}</div>
}
export const Line = ({ label, text, children }: { label: string; text?: string; children: ReactNode }) => <div className="flex items-center justify-between gap-4 px-3.5 py-2.5"><div className="min-w-0"><div className="font-medium">{label}</div>{text && <div className="text-[13px] text-pretty text-muted-foreground">{text}</div>}</div><div className="shrink-0">{children}</div></div>
