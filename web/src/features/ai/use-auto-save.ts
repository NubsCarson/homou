import { useEffect, useRef, useState } from 'react'

/** Long text that saves by itself: a moment after typing stops, when you click away and when you leave. `onSave` says whether it worked. */
export function useAutoSave(saved: string, onSave: (text: string) => Promise<boolean>) {
  const [draft, setDraft] = useState<string | null>(null)
  const latest = useRef({ draft, saved, onSave })
  latest.current = { draft, saved, onSave }
  /** Sent already. When another tab has changed the text since, this older one must not go out a second time. */
  const sent = useRef<string | null>(null)
  const flush = () => {
    const { draft, saved, onSave } = latest.current
    if (draft === null || draft === saved || draft === sent.current) return
    sent.current = draft
    // What could not be saved goes back in the box, so it is not lost and the next try can save it.
    void onSave(draft).then(ok => { if (!ok) { if (sent.current === draft) sent.current = null; setDraft(now => now ?? draft) } })
  }
  useEffect(() => { if (draft === null) return; const t = setTimeout(flush, 600); return () => clearTimeout(t) }, [draft])
  useEffect(() => { window.addEventListener('pagehide', flush); return () => { window.removeEventListener('pagehide', flush); flush() } }, [])
  return {
    text: draft ?? saved, type: setDraft, done: () => { flush(); setDraft(null); sent.current = null },
    /** Puts other text in its place, such as what AI made of it. */
    replace: (text: string) => { setDraft(null); sent.current = null; void onSave(text) },
  }
}
