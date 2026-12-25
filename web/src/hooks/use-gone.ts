import { useRef } from 'react'

/** Whether a link points at something that was deleted. `all` is every one there is, once they are known. What you delete while it is open is no news to you. */
export function useGone(id: string | null, all: { id: string }[] | undefined) {
  const seen = useRef<string | null>(null), here = !!id && !!all?.some(x => x.id === id)
  if (here) seen.current = id
  return !!id && !!all && !here && seen.current !== id
}
