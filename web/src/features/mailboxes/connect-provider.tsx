import { useMutation } from '@tanstack/react-query'
import { Check, ChevronDown, Copy, KeyRound, Mail, Plus, RefreshCw, Send, Server } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import type { EmailProvider, MailboxView } from '@shared/campaigns'
import { GoogleLogo } from '@/components/app/brand-logo'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useOnline } from '@/features/needs/sleep'
import { CopyLine } from '@/features/settings/google-sign-in'
import { api } from '@/lib/api'
import { queryClient as qc, useMailboxProviders } from '@/lib/queries'
import { cn } from '@/lib/utils'

const PROVIDER_LABELS: Record<EmailProvider, string> = { google: 'Google', resend: 'Resend', smtp: 'SMTP' }

export function ProviderBadge({ provider, className }: { provider: EmailProvider; className?: string }) {
  if (provider === 'google') return null
  return <span className={cn('shrink-0 rounded-md bg-muted px-1.5 text-xs leading-5 text-muted-foreground', className)}>{PROVIDER_LABELS[provider]}</span>
}

export function ProviderIcon({ provider, className }: { provider: EmailProvider; className?: string }) {
  if (provider === 'google') return <GoogleLogo className={cn('size-5 shrink-0', className)} />
  if (provider === 'resend') return <span className={cn('grid size-5 shrink-0 place-items-center rounded bg-muted text-foreground', className)}><Send className="size-3" /></span>
  return <span className={cn('grid size-5 shrink-0 place-items-center rounded bg-muted text-foreground', className)}><Server className="size-3" /></span>
}

/** Ready-to-deploy Cloudflare Email Routing Worker that forwards incoming mail into Homou. */
export function cloudflareWorkerSnippet(webhookUrl: string): string {
  return [
    'export default {',
    '  async email(message, env) {',
    '    const raw = await new Response(message.raw).text()',
    `    const res = await fetch(${JSON.stringify(webhookUrl)}, {`,
    "      method: 'POST',",
    '      headers: {',
    "        'Content-Type': 'application/json',",
    "        'X-Homou-Webhook-Secret': env.HOMOU_WEBHOOK_SECRET,",
    '      },',
    '      body: JSON.stringify({ from: message.from, to: message.to, raw }),',
    '    })',
    '    if (!res.ok) message.setReject(`Delivery failed (${res.status})`)',
    '  },',
    '}',
  ].join('\n')
}

export function WebhookSetup({
  webhookUrl,
  webhookSecret,
  hasSecret,
  onRotate,
  rotating,
}: {
  webhookUrl: string
  webhookSecret?: string | null
  hasSecret?: boolean
  onRotate?: () => void
  rotating?: boolean
}) {
  const [showWorker, setShowWorker] = useState(!!webhookSecret)
  const [copiedWorker, setCopiedWorker] = useState(false)
  const snippet = cloudflareWorkerSnippet(webhookUrl)
  const copyWorker = () => {
    void navigator.clipboard.writeText(snippet)
    setCopiedWorker(true)
    toast.success('Copied Worker code')
    setTimeout(() => setCopiedWorker(false), 1_800)
  }

  return (
    <div className="space-y-3 rounded-lg border p-3.5 text-[13px]">
      <div className="space-y-1">
        <p className="font-medium">Inbound webhook URL</p>
        <p className="text-pretty text-muted-foreground">Forward incoming email or Resend webhooks to this address so replies, bounces and opt-outs show up in Homou.</p>
        <CopyLine text={webhookUrl} label="Copy webhook URL" />
      </div>

      {webhookSecret ? (
        <div className="space-y-1 rounded-md border border-warning/40 bg-warning/5 p-3">
          <p className="font-medium">Webhook secret (shown once)</p>
          <p className="text-pretty text-muted-foreground">Save this as <code className="rounded bg-muted px-1">HOMOU_WEBHOOK_SECRET</code> in your Cloudflare Email Worker or send it in the <code className="rounded bg-muted px-1">X-Homou-Webhook-Secret</code> header. It will not be shown again.</p>
          <CopyLine text={webhookSecret} label="Copy webhook secret" />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">{hasSecret ? 'A signing secret is saved on this computer.' : 'No signing secret saved yet.'}</p>
          {onRotate && (
            <Button type="button" size="xs" variant="outline" disabled={rotating} onClick={onRotate}>
              {rotating ? <Spinner /> : <RefreshCw />}
              {hasSecret ? 'Rotate secret' : 'Generate secret'}
            </Button>
          )}
        </div>
      )}

      <Collapsible open={showWorker} onOpenChange={setShowWorker}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="xs" className="-ml-2 text-muted-foreground">
            <ChevronDown className={cn('size-3.5 transition-transform', showWorker && 'rotate-180')} />
            Cloudflare Email Routing Worker snippet
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-2 space-y-2">
          <p className="text-pretty text-muted-foreground">In Cloudflare Dashboard, go to Email Routing, Email Workers, create a Worker with this code, add the secret <code className="rounded bg-muted px-1">HOMOU_WEBHOOK_SECRET</code>, and route your address to it.</p>
          <div className="relative">
            <pre className="max-h-56 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{snippet}</pre>
            <Button type="button" size="xs" variant="outline" className="absolute top-2 right-2 bg-background" onClick={copyWorker}>
              {copiedWorker ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
              {copiedWorker ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

type SmtpPreset = { id: string; label: string; smtpHost: string; smtpPort: string; smtpSecure: boolean; imapHost: string; imapPort: string; imapSecure: boolean }
const SMTP_PRESETS: SmtpPreset[] = [
  { id: 'custom', label: 'Custom server', smtpHost: '', smtpPort: '587', smtpSecure: false, imapHost: '', imapPort: '993', imapSecure: true },
  { id: 'proton', label: 'Proton Mail Bridge (local)', smtpHost: '127.0.0.1', smtpPort: '1025', smtpSecure: false, imapHost: '127.0.0.1', imapPort: '1143', imapSecure: false },
  { id: 'fastmail', label: 'Fastmail', smtpHost: 'smtp.fastmail.com', smtpPort: '465', smtpSecure: true, imapHost: 'imap.fastmail.com', imapPort: '993', imapSecure: true },
  { id: 'zoho', label: 'Zoho Mail', smtpHost: 'smtp.zoho.com', smtpPort: '465', smtpSecure: true, imapHost: 'imap.zoho.com', imapPort: '993', imapSecure: true },
]

export function AddMailboxMenu({
  label,
  variant = 'default',
  onGoogle,
  onProvider,
}: {
  label: string
  variant?: 'default' | 'outline'
  onGoogle: () => void
  onProvider: (provider: 'resend' | 'smtp') => void
}) {
  const online = useOnline()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={variant}><Plus />{label}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onSelect={onGoogle}>
          <GoogleLogo className="size-4" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Google</p>
            <p className="text-xs text-muted-foreground">Gmail and Google Workspace</p>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onProvider('resend')}>
          <Send className="size-4 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Resend</p>
            <p className="text-xs text-muted-foreground">API sending + inbound webhook</p>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onProvider('smtp')}>
          <Server className="size-4 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">SMTP / IMAP</p>
            <p className="text-xs text-muted-foreground">{online ? 'Local computer only' : 'Proton Bridge, Fastmail, Zoho, custom'}</p>
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type ConnectResponse = { mailbox: MailboxView; webhookSecret?: string }

export function ConnectProviderDialog({
  open,
  onOpenChange,
  initialProvider = 'resend',
  editing,
  onConnected,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialProvider?: 'resend' | 'smtp'
  editing?: MailboxView | null
  onConnected?: (mailbox: MailboxView) => void
}) {
  const id = useId()
  const online = useOnline()
  const { data: providers } = useMailboxProviders(open)
  const smtpSupported = !online && providers?.smtpSupported !== false

  const [provider, setProvider] = useState<'resend' | 'smtp'>(editing?.provider === 'smtp' ? 'smtp' : initialProvider)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  // Resend fields
  const [apiKey, setApiKey] = useState('')
  const [resendInbound, setResendInbound] = useState<'cloudflare' | 'resend' | 'none'>('cloudflare')
  const [webhookSecretInput, setWebhookSecretInput] = useState('')
  // SMTP / IMAP fields
  const [preset, setPreset] = useState('custom')
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('587')
  const [smtpSecure, setSmtpSecure] = useState(false)
  const [smtpUser, setSmtpUser] = useState('')
  const [smtpPass, setSmtpPass] = useState('')
  const [useImap, setUseImap] = useState(true)
  const [imapHost, setImapHost] = useState('')
  const [imapPort, setImapPort] = useState('993')
  const [imapSecure, setImapSecure] = useState(true)
  const [imapUser, setImapUser] = useState('')
  const [imapPass, setImapPass] = useState('')
  const [imapMailbox, setImapMailbox] = useState('INBOX')

  // Post-connect webhook confirmation step (shown once when a webhook secret was generated)
  const [ready, setReady] = useState<ConnectResponse | null>(null)

  useEffect(() => {
    if (!open) return
    setReady(null)
    if (editing && (editing.provider === 'resend' || editing.provider === 'smtp')) {
      setProvider(editing.provider)
      setEmail(editing.email)
      setName(editing.name)
      setApiKey('')
      setResendInbound(editing.inbound === 'none' ? 'none' : editing.config?.resend?.inboundMode ?? 'cloudflare')
      setWebhookSecretInput('')
      setPreset('custom')
      setSmtpHost(editing.config?.smtp?.host ?? '')
      setSmtpPort(String(editing.config?.smtp?.port ?? 587))
      setSmtpSecure(!!editing.config?.smtp?.secure)
      setSmtpUser(editing.config?.smtp?.user ?? editing.email)
      setSmtpPass('')
      setUseImap(editing.inbound === 'imap' || !!editing.config?.imap?.host)
      setImapHost(editing.config?.imap?.host ?? '')
      setImapPort(String(editing.config?.imap?.port ?? 993))
      setImapSecure(editing.config?.imap?.secure ?? true)
      setImapUser(editing.config?.imap?.user ?? '')
      setImapPass('')
      setImapMailbox(editing.config?.imap?.mailbox ?? 'INBOX')
    } else {
      setProvider(initialProvider)
      setEmail('')
      setName('')
      setApiKey('')
      setResendInbound('cloudflare')
      setWebhookSecretInput('')
      setPreset('custom')
      setSmtpHost('')
      setSmtpPort('587')
      setSmtpSecure(false)
      setSmtpUser('')
      setSmtpPass('')
      setUseImap(true)
      setImapHost('')
      setImapPort('993')
      setImapSecure(true)
      setImapUser('')
      setImapPass('')
      setImapMailbox('INBOX')
    }
  }, [open, editing, initialProvider])

  const applyPreset = (presetId: string) => {
    setPreset(presetId)
    const p = SMTP_PRESETS.find(x => x.id === presetId)
    if (!p || presetId === 'custom') return
    setSmtpHost(p.smtpHost)
    setSmtpPort(p.smtpPort)
    setSmtpSecure(p.smtpSecure)
    setImapHost(p.imapHost)
    setImapPort(p.imapPort)
    setImapSecure(p.imapSecure)
    setUseImap(true)
  }

  const save = useMutation({
    mutationFn: async () => {
      if (editing) {
        if (provider === 'resend') {
          return api.patch<ConnectResponse>(`/mailboxes/${editing.id}/credentials`, {
            ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
            inbound: resendInbound === 'none' ? 'none' : 'webhook',
            inboundMode: resendInbound,
            ...(webhookSecretInput.trim() ? { webhookSecret: webhookSecretInput.trim() } : {}),
          })
        }
        return api.patch<ConnectResponse>(`/mailboxes/${editing.id}/credentials`, {
          smtp: { host: smtpHost.trim(), port: Number(smtpPort), secure: smtpSecure, user: (smtpUser.trim() || email.trim()) },
          ...(smtpPass ? { smtpPass } : {}),
          imap: useImap && imapHost.trim() ? { host: imapHost.trim(), port: Number(imapPort), secure: imapSecure, user: (imapUser.trim() || smtpUser.trim() || email.trim()), mailbox: imapMailbox.trim() || 'INBOX' } : null,
          ...(imapPass ? { imapPass } : {}),
          inbound: useImap && imapHost.trim() ? 'imap' : 'none',
        })
      }

      if (provider === 'resend') {
        return api.post<ConnectResponse>('/mailboxes/connect', {
          provider: 'resend',
          email: email.trim(),
          name: name.trim() || undefined,
          apiKey: apiKey.trim(),
          inbound: resendInbound === 'none' ? 'none' : 'webhook',
          inboundMode: resendInbound,
          webhookSecret: webhookSecretInput.trim() || undefined,
        })
      }

      return api.post<ConnectResponse>('/mailboxes/connect', {
        provider: 'smtp',
        email: email.trim(),
        name: name.trim() || undefined,
        smtp: { host: smtpHost.trim(), port: Number(smtpPort), secure: smtpSecure, user: (smtpUser.trim() || email.trim()) },
        smtpPass,
        ...(useImap && imapHost.trim() ? {
          imap: { host: imapHost.trim(), port: Number(imapPort), secure: imapSecure, user: (imapUser.trim() || smtpUser.trim() || email.trim()), mailbox: imapMailbox.trim() || 'INBOX' },
          ...(imapPass ? { imapPass } : {}),
        } : {}),
        inbound: useImap && imapHost.trim() ? 'imap' : 'none',
      })
    },
    onSuccess: res => {
      void qc.invalidateQueries({ queryKey: ['mailboxes'] })
      void qc.invalidateQueries({ queryKey: ['connections'] })
      void qc.invalidateQueries({ queryKey: ['needs'] })
      onConnected?.(res.mailbox)
      if (res.webhookSecret && res.mailbox.webhookUrl) {
        setReady(res)
        toast.success(editing ? 'Connection updated' : `${res.mailbox.email} is connected`)
      } else {
        toast.success(editing ? 'Connection updated' : `${res.mailbox.email} is connected`)
        onOpenChange(false)
      }
    },
  })

  const canSubmit = provider === 'resend'
    ? (editing ? true : !!email.trim() && !!apiKey.trim())
    : smtpSupported && !!smtpHost.trim() && Number(smtpPort) > 0 && (editing ? true : !!email.trim() && !!smtpPass)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        {ready && ready.mailbox.webhookUrl ? (
          <>
            <DialogHeader>
              <DialogTitle>{ready.mailbox.email} is connected</DialogTitle>
              <DialogDescription>Set up inbound forwarding so replies and bounces arrive in Homou.</DialogDescription>
            </DialogHeader>
            <WebhookSetup webhookUrl={ready.mailbox.webhookUrl} webhookSecret={ready.webhookSecret} hasSecret />
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{editing ? `Edit connection for ${editing.email}` : provider === 'resend' ? 'Connect Resend' : 'Connect SMTP / IMAP'}</DialogTitle>
              <DialogDescription>
                {provider === 'resend'
                  ? 'Send with Resend API and receive replies through Cloudflare Email Routing or Resend webhooks. Works on your computer and online.'
                  : 'Connect Proton Mail Bridge, Fastmail, Zoho Mail, or any standard SMTP and IMAP server.'}
              </DialogDescription>
            </DialogHeader>

            {!editing && (
              <div role="tablist" aria-label="Email provider" className="grid grid-cols-2 gap-2">
                <Button type="button" role="tab" aria-selected={provider === 'resend'} size="sm" variant={provider === 'resend' ? 'secondary' : 'outline'} onClick={() => setProvider('resend')}>
                  <Send className="size-3.5" />Resend
                </Button>
                <Button type="button" role="tab" aria-selected={provider === 'smtp'} size="sm" variant={provider === 'smtp' ? 'secondary' : 'outline'} onClick={() => setProvider('smtp')}>
                  <Server className="size-3.5" />SMTP / IMAP
                </Button>
              </div>
            )}

            {provider === 'smtp' && !smtpSupported ? (
              <div className="space-y-3 rounded-lg border bg-muted/40 p-4 text-[13px]">
                <p className="font-medium">SMTP and IMAP only work on your own computer</p>
                <p className="text-pretty text-muted-foreground">When Homou runs online at Cloudflare, outbound SMTP and persistent IMAP sockets are blocked by the host. Use Resend with Cloudflare Email Routing instead, or run Homou on your own computer.</p>
                {!editing && <Button type="button" size="sm" variant="outline" onClick={() => setProvider('resend')}>Switch to Resend</Button>}
              </div>
            ) : (
              <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (canSubmit && !save.isPending) save.mutate() }}>
                {!editing && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor={`${id}-email`} className="block text-[13px] font-medium">From email</label>
                      <Input id={`${id}-email`} type="email" required autoFocus placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor={`${id}-name`} className="block text-[13px] font-medium">Sender name</label>
                      <Input id={`${id}-name`} type="text" placeholder="Optional" value={name} onChange={e => setName(e.target.value)} />
                    </div>
                  </div>
                )}

                {provider === 'resend' ? (
                  <>
                    <div className="space-y-1.5">
                      <label htmlFor={`${id}-key`} className="block text-[13px] font-medium">Resend API key</label>
                      <Input id={`${id}-key`} type="password" autoComplete="off" placeholder={editing ? 'Leave blank to keep saved key' : 're_...'} value={apiKey} onChange={e => setApiKey(e.target.value)} />
                      <p className="text-xs text-muted-foreground">Saved encrypted on this computer and never synced. Verify your domain in Resend first.</p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor={`${id}-inbound`} className="block text-[13px] font-medium">Incoming replies</label>
                      <Select value={resendInbound} onValueChange={v => setResendInbound(v as 'cloudflare' | 'resend' | 'none')}>
                        <SelectTrigger id={`${id}-inbound`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cloudflare">Cloudflare Email Routing webhook</SelectItem>
                          <SelectItem value="resend">Resend inbound webhook</SelectItem>
                          <SelectItem value="none">Send only (no inbound webhook)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {resendInbound !== 'none' && (
                      <div className="space-y-1.5">
                        <label htmlFor={`${id}-whsec`} className="block text-[13px] font-medium">Webhook signing secret (optional)</label>
                        <Input id={`${id}-whsec`} type="password" autoComplete="off" placeholder={editing?.hasWebhookSecret ? 'Leave blank to keep saved secret' : 'Leave blank to generate one'} value={webhookSecretInput} onChange={e => setWebhookSecretInput(e.target.value)} />
                        <p className="text-xs text-muted-foreground">For Resend webhooks, paste the whsec_ secret from Resend. For Cloudflare Email Routing, leave blank to generate a secret.</p>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {!editing && (
                      <div className="space-y-1.5">
                        <label htmlFor={`${id}-preset`} className="block text-[13px] font-medium">Mail server preset</label>
                        <Select value={preset} onValueChange={applyPreset}>
                          <SelectTrigger id={`${id}-preset`}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {SMTP_PRESETS.map(p => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div className="space-y-3 rounded-lg border p-3.5">
                      <p className="text-[13px] font-medium">Outgoing mail (SMTP)</p>
                      <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
                        <div className="space-y-1">
                          <label htmlFor={`${id}-shost`} className="block text-xs font-medium text-muted-foreground">Host</label>
                          <Input id={`${id}-shost`} required placeholder="smtp.example.com" value={smtpHost} onChange={e => setSmtpHost(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor={`${id}-sport`} className="block text-xs font-medium text-muted-foreground">Port</label>
                          <Input id={`${id}-sport`} type="number" min={1} max={65535} required value={smtpPort} onChange={e => setSmtpPort(e.target.value)} />
                        </div>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label htmlFor={`${id}-suser`} className="block text-xs font-medium text-muted-foreground">Username</label>
                          <Input id={`${id}-suser`} placeholder={email || 'you@example.com'} value={smtpUser} onChange={e => setSmtpUser(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor={`${id}-spass`} className="block text-xs font-medium text-muted-foreground">Password / App password</label>
                          <Input id={`${id}-spass`} type="password" autoComplete="off" placeholder={editing ? 'Leave blank to keep saved' : 'Required'} value={smtpPass} onChange={e => setSmtpPass(e.target.value)} />
                        </div>
                      </div>
                      <label className="flex items-center justify-between gap-3 text-[13px]">
                        <span>Use implicit TLS (port 465)</span>
                        <Switch checked={smtpSecure} onCheckedChange={setSmtpSecure} />
                      </label>
                    </div>

                    <div className="space-y-3 rounded-lg border p-3.5">
                      <label className="flex items-center justify-between gap-3 text-[13px] font-medium">
                        <span>Bring in replies over IMAP</span>
                        <Switch checked={useImap} onCheckedChange={setUseImap} />
                      </label>
                      {useImap && (
                        <>
                          <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
                            <div className="space-y-1">
                              <label htmlFor={`${id}-ihost`} className="block text-xs font-medium text-muted-foreground">IMAP host</label>
                              <Input id={`${id}-ihost`} placeholder="imap.example.com" value={imapHost} onChange={e => setImapHost(e.target.value)} />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor={`${id}-iport`} className="block text-xs font-medium text-muted-foreground">Port</label>
                              <Input id={`${id}-iport`} type="number" min={1} max={65535} value={imapPort} onChange={e => setImapPort(e.target.value)} />
                            </div>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <label htmlFor={`${id}-iuser`} className="block text-xs font-medium text-muted-foreground">IMAP username</label>
                              <Input id={`${id}-iuser`} placeholder="Same as SMTP" value={imapUser} onChange={e => setImapUser(e.target.value)} />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor={`${id}-ipass`} className="block text-xs font-medium text-muted-foreground">IMAP password</label>
                              <Input id={`${id}-ipass`} type="password" autoComplete="off" placeholder="Same as SMTP" value={imapPass} onChange={e => setImapPass(e.target.value)} />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="flex items-center gap-2 text-[13px]">
                              <Switch checked={imapSecure} onCheckedChange={setImapSecure} />
                              <span>Use TLS (port 993)</span>
                            </label>
                            <div className="flex items-center gap-2">
                              <label htmlFor={`${id}-ibox`} className="text-xs text-muted-foreground">Folder</label>
                              <Input id={`${id}-ibox`} className="h-8 w-28" value={imapMailbox} onChange={e => setImapMailbox(e.target.value)} />
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}

                <DialogFooter>
                  <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
                  <Button type="submit" disabled={!canSubmit || save.isPending}>
                    {save.isPending ? <Spinner /> : editing ? <KeyRound /> : <Mail />}
                    {editing ? 'Save connection' : 'Test and connect'}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
