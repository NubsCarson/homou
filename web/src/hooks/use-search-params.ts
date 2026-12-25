import { useCallback } from 'react'
import { createSearchParams, useNavigate, useSearchParams as useRouterParams, type NavigateOptions, type URLSearchParamsInit } from 'react-router'

/** A change of the address that the router is still busy with. */
let onItsWay: { search: string; options: NavigateOptions } | null = null
/**
 * The router's own, except that a change always starts from the newest address. The router's starts from the one on screen, so of two changes
 * within milliseconds, such as a filter and a search, the second would undo the first.
 */
export function useSearchParams() {
  const [params] = useRouterParams(), navigate = useNavigate()
  const set = useCallback((next: URLSearchParamsInit | ((now: URLSearchParams) => URLSearchParamsInit), options: NavigateOptions = {}) => {
    const search = `?${createSearchParams(typeof next === 'function' ? next(new URLSearchParams(onItsWay?.search ?? window.location.search)) : next)}`
    // They become one step. Back has to undo it when the first was a step of its own, and what that one left for the page stays.
    const mine = onItsWay = { search, options: onItsWay ? { ...onItsWay.options, ...options, replace: onItsWay.options.replace && options.replace } : options }
    void Promise.resolve(navigate(search, mine.options)).finally(() => { if (onItsWay === mine) onItsWay = null })
  }, [navigate])
  return [params, set] as const
}
