import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

const MOST_MS = 700
/**
 * Which conversation is on screen while `id` is being opened. The one before stays until the next has everything, so opening one is a
 * single change instead of an empty page, grey blocks and then the messages. Both are drawn meanwhile, the next one out of sight.
 */
export function useShown(id: string | undefined): string | undefined {
  const qc = useQueryClient()
  const [shown, setShown] = useState(() => (id && qc.getQueryData(['conversations', 'one', id]) ? id : undefined))
  useEffect(() => {
    if (id === shown) return
    if (!id) return setShown(undefined)
    let quiet = 0, frame = 0
    const until = performance.now() + MOST_MS
    // One answer can lead to the next question, so it has to stay quiet for a moment.
    const look = () => {
      quiet = qc.isFetching({ predicate: q => q.state.data === undefined }) ? 0 : quiet + 1
      if (quiet > 1 || performance.now() > until) setShown(id)
      else frame = requestAnimationFrame(look)
    }
    look()
    return () => cancelAnimationFrame(frame)
  }, [id, shown, qc])
  return id && shown
}
