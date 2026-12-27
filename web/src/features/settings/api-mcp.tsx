import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'

type OutboundMode = 'always_ask' | 'follow_user'
type ApiTokenView = {
  id: string
  name: string
  prefix: string
  scopes: string[]
  outboundMode: OutboundMode
  lastUsedAt: number | null
  revokedAt: number | null
  createdAt: number
}
type CreatedToken = ApiTokenView & { token: string }

const CLIENTS = [
  { id: 'claude', label: 'Claude Code / Desktop' },
  { id: 'codex', label: 'Codex' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'chatgpt', label: 'ChatGPT (HTTP)' },
] as const

export function ApiMcpSettings() {
  const qc = useQueryClient()
  const { data: tokens = [], isPending } = useQuery({
    queryKey: ['tokens'],
    queryFn: () => api.get<ApiTokenView[]>('/tokens'),
  })

  const [name, setName] = useState('')
  const [outboundMode, setOutboundMode] = useState<OutboundMode>('always_ask')
  const [createdToken, setCreatedToken] = useState<CreatedToken | null>(null)
  const [client, setClient] = useState<(typeof CLIENTS)[number]['id']>('claude')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: () => api.post<CreatedToken>('/tokens', { name: name.trim(), outboundMode }),
    onSuccess: res => {
      setCreatedToken(res)
      setName('')
      void qc.invalidateQueries({ queryKey: ['tokens'] })
      toast.success('API token created')
    },
  })

  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/tokens/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tokens'] })
      toast.success('API token revoked')
    },
  })

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4747'
  const tokenPlaceholder = createdToken?.token ?? '<your-hm_live-token>'

  const snippet = useMemo(() => {
    const stdio = {
      command: 'homou',
      args: ['mcp', '--url', baseUrl],
      env: { CRM_URL: baseUrl, CRM_TOKEN: tokenPlaceholder },
    }
    if (client === 'chatgpt') {
      return JSON.stringify({
        type: 'streamable-http',
        url: `${baseUrl}/api/mcp`,
        headers: { Authorization: `Bearer ${tokenPlaceholder}` },
      }, null, 2)
    }
    if (client === 'codex') {
      return JSON.stringify({ mcp_servers: { homou: stdio } }, null, 2)
    }
    return JSON.stringify({ mcpServers: { homou: stdio } }, null, 2)
  }, [baseUrl, client, tokenPlaceholder])

  const copyText = (key: string, text: string, label: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key)
      toast.success(`${label} copied`)
      setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 1500)
    })
  }

  return (
    <div className="max-w-2xl space-y-8">
      <section className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Personal API tokens</h3>
          <p className="text-[13px] text-muted-foreground">Use a token to connect outside scripts or AI clients without browser cookies. Tokens follow your rights and visibility.</p>
        </div>

        <form
          className="flex flex-wrap items-end gap-2 rounded-lg border p-3.5"
          onSubmit={e => {
            e.preventDefault()
            if (name.trim() && !create.isPending) create.mutate()
          }}
        >
          <div className="min-w-44 flex-1 space-y-1.5">
            <Label htmlFor="token-name">Token name</Label>
            <Input id="token-name" placeholder="Local AI assistant" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div className="w-56 space-y-1.5">
            <Label>Outbound sending</Label>
            <Select value={outboundMode} onValueChange={v => setOutboundMode(v as OutboundMode)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="always_ask">Always ask before sending</SelectItem>
                <SelectItem value="follow_user">Follow my rights</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            <Plus />
            Create token
          </Button>
        </form>

        {createdToken && (
          <div className="space-y-2 rounded-lg border border-brand/40 bg-brand/5 p-3.5">
            <p className="text-[13px] font-medium">Copy your new token now. It will not be shown again.</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-background px-2.5 py-1.5 font-mono text-xs">{createdToken.token}</code>
              <Button variant="outline" size="sm" onClick={() => copyText('token', createdToken.token, 'Token')}>
                {copiedKey === 'token' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                Copy
              </Button>
            </div>
          </div>
        )}

        {isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : tokens.length === 0 ? (
          <div className="rounded-lg border border-dashed p-5 text-center text-[13px] text-muted-foreground">
            <KeyRound className="mx-auto mb-1.5 size-4 opacity-60" />
            No API tokens yet.
          </div>
        ) : (
          <div className="divide-y rounded-lg border">
            {tokens.map(t => (
              <div key={t.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{t.name}</span>
                    <Badge variant="outline" className="text-[11px] font-normal">
                      {t.outboundMode === 'always_ask' ? 'Always ask' : 'Follows your rights'}
                    </Badge>
                    {t.revokedAt && <Badge variant="secondary" className="text-[11px]">Revoked</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    <code className="font-mono">{t.prefix}…</code>
                    {' · '}
                    Created {ago(t.createdAt)}
                    {t.lastUsedAt ? ` · Last used ${ago(t.lastUsedAt)}` : ' · Never used'}
                  </p>
                </div>
                {!t.revokedAt && (
                  <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={revoke.isPending} onClick={() => revoke.mutate(t.id)}>
                    <Trash2 className="size-3.5" />
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3 border-t pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Connect via MCP</h3>
            <p className="text-[13px] text-muted-foreground">Paste this configuration into your AI client to give it live access to Homou over stdio or HTTP.</p>
          </div>
          <Select value={client} onValueChange={v => setClient(v as (typeof CLIENTS)[number]['id'])}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              {CLIENTS.map(c => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="relative rounded-lg border bg-muted/40 p-3">
          <pre className="overflow-x-auto font-mono text-xs leading-relaxed">{snippet}</pre>
          <Button
            variant="outline"
            size="xs"
            className="absolute top-2.5 right-2.5"
            onClick={() => copyText('snippet', snippet, 'MCP config')}
          >
            {copiedKey === 'snippet' ? <Check className="size-3" /> : <Copy className="size-3" />}
            Copy JSON
          </Button>
        </div>
      </section>
    </div>
  )
}
