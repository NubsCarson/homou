import { Copy, Eye, EyeOff } from 'lucide-react'
import { useEffect, useId, useState, type ComponentProps } from 'react'
import { toast } from 'sonner'
import { qrCode } from '@shared/qr'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { api, ApiError, showError } from '@/lib/api'
import { cn } from '@/lib/utils'

/** With an eye to look at what was typed. */
export function PasswordInput({ value, onChange, error, className, ...props }: Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & { value: string; onChange: (value: string) => void; error?: string }) {
  const [shown, setShown] = useState(false), id = useId()
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Input autoFocus {...props} type={shown ? 'text' : 'password'} value={value} onChange={e => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? id : undefined} maxLength={200} className={cn('pr-9', className)} />
        <Button type="button" variant="ghost" size="icon-xs" aria-label={shown ? 'Hide the password' : 'Show the password'} className="absolute inset-y-0 right-1.5 my-auto text-muted-foreground" onClick={() => setShown(s => !s)}>{shown ? <EyeOff /> : <Eye />}</Button>
      </div>
      {error && <p id={id} role="alert" className="text-[13px] text-pretty text-destructive">{error}</p>}
    </div>
  )
}

/** Sets a password, or a new one. For My profile, and for whoever switches on the way in from other computers. */
export function PasswordForm({ onDone, action = 'Save' }: { onDone: () => void; action?: string }) {
  const [typed, setTyped] = useState(''), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false)
  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try { await api.post('/me/password', { password: typed }); toast.success('Password saved'); onDone() } catch (err) { if ((err as ApiError).code !== 'cancelled') setWrong((err as Error).message) }
    setBusy(false)
  }
  return (
    <form onSubmit={go} className="grid gap-4">
      <div><PasswordInput value={typed} onChange={v => { setTyped(v); setWrong('') }} autoComplete="new-password" aria-label="New password" placeholder="New password" error={wrong} />{!wrong && <p className="mt-1.5 text-[13px] text-muted-foreground">At least 12 characters. A few words that do not belong together work well.</p>}</div>
      <Button type="submit" className="justify-self-end" disabled={!typed || busy}>{busy && <Spinner />}{action}</Button>
    </form>
  )
}

/** The picture for the app on the phone. Always dark on white, or a phone cannot read it. */
function Picture({ text }: { text: string }) {
  const rows = qrCode(text)
  if (!rows) return null
  const size = rows.length + 8, path = rows.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('')
  return <svg role="img" aria-label="Picture to scan with your phone" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-44 shrink-0 rounded-lg bg-white"><path d={path} fill="#000" /></svg>
}
/** The six digits: scan, type one, keep the eight for a lost phone. */
export function CodeSetup({ onDone }: { onDone: () => void }) {
  const [app, setApp] = useState<{ secret: string; link: string }>(), [typed, setTyped] = useState(''), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false), [codes, setCodes] = useState<string[]>()
  const start = () => { setTyped(''); api.post<{ secret: string; link: string }>('/me/code').then(setApp, err => { if (err.code !== 'cancelled') showError(err); onDone() }) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(start, [])
  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try { setCodes((await api.post<{ codes: string[] }>('/me/code', { code: typed })).codes) } catch (err) { setWrong((err as Error).message); if ((err as ApiError).code === 'start_over') start() }
    setBusy(false)
  }
  if (codes) return (
    <div className="grid gap-4">
      <p className="text-[13px] text-pretty text-muted-foreground">Keep these eight codes somewhere safe. If you ever lose your phone, each of them lets you in once instead of the six digits. They are not shown again.</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg bg-muted/60 px-4 py-3 font-mono text-[13px] tabular-nums max-sm:text-xs">{codes.map(c => <li key={c}>{c}</li>)}</ul>
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('Copied'))}><Copy />Copy them</Button><Button onClick={onDone}>I kept them</Button></div>
    </div>
  )
  return (
    <form onSubmit={go} className="grid gap-4">
      <div className="flex gap-4 max-sm:flex-col">
        {app ? <Picture text={app.link} /> : <div className="size-44 shrink-0 animate-pulse rounded-lg bg-muted" />}
        <div className="min-w-0 space-y-2.5 text-[13px] text-pretty text-muted-foreground">
          <p>Scan this with an app that shows codes, such as Google Authenticator, 1Password or the passwords app of your phone.</p>
          <p>No camera? Type this in instead: <button type="button" title="Copy" className="text-left font-mono text-xs text-foreground outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => app && navigator.clipboard.writeText(app.secret).then(() => toast('Copied'))}>{app?.secret.match(/.{4}/g)!.join(' ')}</button></p>
        </div>
      </div>
      <CodeInput value={typed} onChange={v => { setTyped(v); setWrong('') }} error={wrong} label="The six digits your app shows now" />
      <Button type="submit" className="justify-self-end" disabled={typed.length < 6 || busy}>{busy && <Spinner />}Turn on</Button>
    </form>
  )
}
export function CodeInput({ value, onChange, error, label }: { value: string; onChange: (value: string) => void; error?: string; label: string }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">{label}</label>
      <Input id={id} autoFocus autoComplete="one-time-code" inputMode="numeric" placeholder="123 456" value={value} onChange={e => onChange(e.target.value)} aria-invalid={!!error} maxLength={40} className="tabular-nums" />
      {error && <p role="alert" className="mt-1.5 text-[13px] text-pretty text-destructive">{error}</p>}
    </div>
  )
}
