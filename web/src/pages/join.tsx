import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { firstName } from '@shared/people'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Frame } from '@/features/team/frame'
import { PasswordInput } from '@/features/team/password'
import { api, type ApiError } from '@/lib/api'

type Link = { kind: 'invite' | 'reset'; name: string; business: string; email: string | null }
/** Where a private link leads. What makes it work stands after the #, which a browser never sends along by itself. */
export default function Join() {
  const [token] = useState(() => location.hash.slice(1)), { data: link, error } = useQuery({ queryKey: ['join'], queryFn: () => api.post<Link>('/in/link', { token }), enabled: token.length > 20, retry: false })
  const [password, setPassword] = useState(''), [email, setEmail] = useState(''), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false)
  if (error || token.length <= 20) return <Frame title="This link does not work any more" text={(error as ApiError | null)?.code === 'used' ? error!.message.replace(/^[^.]*\. /, '') : error?.message ?? 'Part of it is missing. Copy all of it, or ask for a new one.'} foot={<a href="/" className="font-medium text-foreground underline-offset-4 hover:underline">Sign in instead</a>} />
  if (!link) return null
  const invited = link.kind === 'invite', go = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    // Not a step in the history, so Back never leads to a link that was used.
    try { await api.post('/in/accept', { token, password, ...(!link.email && { email }) }); return location.replace('/') } catch (err) { setWrong((err as Error).message) }
    setBusy(false)
  }
  return (
    <Frame title={invited ? `${firstName(link.name)}, you are invited${link.business ? ` to ${link.business}` : ''}` : 'Choose a new password'} text={link.email ? <>You sign in with <span className="text-foreground">{link.email}</span> and this password from now on.</> : 'You sign in with this email and password from now on.'}>
      <form onSubmit={go} className="grid gap-4">
        {/* So a password app saves it under the right name. */}
        {link.email ? <input type="email" name="email" autoComplete="username" value={link.email} readOnly hidden /> : <div><label htmlFor="email" className="mb-1.5 block text-[13px] font-medium">Your email</label><Input id="email" type="email" autoFocus autoComplete="username" value={email} onChange={e => { setEmail(e.target.value); setWrong('') }} /></div>}
        <div><label htmlFor="password" className="mb-1.5 block text-[13px] font-medium">Password</label><PasswordInput id="password" name="password" autoFocus={!!link.email} autoComplete="new-password" value={password} onChange={v => { setPassword(v); setWrong('') }} error={wrong} />{!wrong && <p className="mt-1.5 text-[13px] text-muted-foreground">At least 12 characters</p>}</div>
        <Button type="submit" disabled={busy || !password || (!link.email && !email.trim())}>{busy && <Spinner />}{invited ? 'Join' : 'Save and sign in'}</Button>
      </form>
    </Frame>
  )
}
