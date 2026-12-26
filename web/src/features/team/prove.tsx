import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { shared } from '@/features/needs/ask'
import { api, prove } from '@/lib/api'
import { PasswordInput } from './password'

const asking = shared<((ok: boolean) => void) | null>(null)
let going: Promise<boolean> | null = null
// At the computer the CRM runs on nobody is ever asked. Several things that ask at once share one window.
prove.ask = () => going ??= (async () => {
  // Whatever was clicked, such as a list, closes first and gives the keys back. Two of them at once would take them from each other.
  await new Promise(done => setTimeout(done, 250))
  return new Promise<boolean>(done => asking.set(done))
})().finally(() => { going = null })
export function ProveWindow() {
  const answer = asking.use(), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [wrong, setWrong] = useState('')
  const close = (ok: boolean) => { asking.set(null); setTyped(''); setWrong(''); answer?.(ok) }
  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try { await api.post('/me/prove', { password: typed }); close(true) } catch (err) { setWrong((err as Error).message) }
    setBusy(false)
  }
  return (
    <Dialog open={!!answer} onOpenChange={o => { if (!o) close(false) }}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={go} className="grid gap-4">
          <DialogHeader><DialogTitle>Type your password once more</DialogTitle><DialogDescription>So nobody else does this at a computer you left open.</DialogDescription></DialogHeader>
          <PasswordInput value={typed} onChange={v => { setTyped(v); setWrong('') }} autoComplete="current-password" aria-label="Your password" error={wrong} />
          <DialogFooter><Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button><Button type="submit" disabled={!typed || busy}>{busy && <Spinner />}Continue</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
