import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { lookUp, needOfTag, NEEDS, tagsIn, type NeedKey, type UseKey } from '@shared/needs'
import { NEED_STATES, queryClient } from '@/lib/queries'
import { askFor, pageNumber, pathOf, setTrip } from './ask'

/**
 * Whether something can be used yet. Wrap what a click does in `or`: it runs when nothing is missing, and opens the window
 * that says what is missing otherwise. While it is not known yet, the click runs, and the server says no if it has to.
 */
export function useNeed(name: UseKey | NeedKey) {
  const { data } = useQuery(NEED_STATES), need = lookUp(name)!, state = data?.[need.key], missing = !!state && state !== 'on', ask = () => askFor(name)
  return { ...need, action: (state === 'soon' && need.next?.action) || need.action, state, missing, ask, or: (go: () => void) => () => { if (missing) ask(); else go() } }
}
/** What {{tags}} that come out blank are waiting for. Those about the person they are for are not in it. */
export const needsOfTags = (paths: string[]) => { const states = queryClient.getQueryData(NEED_STATES.queryKey); return [...new Set(paths.map(needOfTag).filter(n => n !== null).filter(n => states && states[lookUp(n)!.key] !== 'on'))] }
const ORDER = Object.keys(NEEDS), place = (name: UseKey | NeedKey) => ORDER.indexOf(lookUp(name)!.key)
/** The same for a text while it is being written. What takes longest comes first, details about you in the order of their boxes. */
export function useWaiting(text: string) { useQuery(NEED_STATES); return needsOfTags(tagsIn(text)).sort((a, b) => place(a) - place(b)) }

/** Leads to where something is set up. The screen you leave waits as it is, and you come back to it. */
export function useGo() {
  const navigate = useNavigate()
  return (name: UseKey | NeedKey, there?: string) => {
    // Half set up, it leads to what is left to do.
    const need = lookUp(name)!, state = queryClient.getQueryData(NEED_STATES.queryKey)?.[need.key], had = state === 'on', to = there ?? ((state === 'soon' && need.next?.to) || need.to!)
    // The setup has a way back of its own.
    if (![to.split(/[?#]/)[0], '/setup'].includes(location.pathname)) setTrip({ name, from: pathOf(location), to, at: pageNumber(), had })
    void navigate(to)
  }
}
