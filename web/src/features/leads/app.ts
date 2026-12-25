import { useSyncExternalStore } from 'react'
import type { AppAbout, AppBridge, AppCommand, SiteState } from '@shared/leads'

/** The desktop app around this page, or undefined in a normal browser. */
export const macApp = (window as { crmApp?: AppBridge }).crmApp
export const tellApp = (command: AppCommand) => macApp?.send(command).catch(err => { console.error(err) })

const states = new Map<string, SiteState>(), listeners = new Set<() => void>()
let about: AppAbout | null = null
macApp?.listen(news => {
  if (news.on === 'site') states.set(news.state.id, news.state)
  else if (news.on === 'about') about = news.about
  else return
  for (const fn of listeners) fn()
})
void tellApp({ do: 'about' })?.then(is => { about = is as AppAbout | null ?? null; for (const fn of listeners) fn() })
/** Null in a browser, and in an app that is only the window of a CRM in a folder. */
export const useAppAbout = () => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => about)
export const useSiteState = (id: string | undefined) => useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => states.get(id ?? ''))
