import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownToLine, ArrowUpFromLine, Lock, LockOpen, ShieldCheck, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'

type CfSyncStatus = {
  configured: boolean
  url: string
  projectId: string | null
  e2e: boolean
  deviceId: string | null
  cursor: number
  pendingChanges: number
  activeLocks: number
  stickyBlocked: number
  lastPushAt: number | null
  lastPullAt: number | null
  lastError: string | null
}

type ContactLock = {
  targetKey: string
  ownerId: string
  fencingToken: number
  expiresAt: number
  createdAt: number
  updatedAt: number
}

export function CfSyncSettings() {
  const qc = useQueryClient()
  const { data: status, isPending } = useQuery({
    queryKey: ['cf-sync', 'status'],
    queryFn: () => api.get<CfSyncStatus>('/sync/cloudflare/status'),
  })
  const { data: locks = [] } = useQuery({
    queryKey: ['locks'],
    queryFn: () => api.get<ContactLock[]>('/locks'),
  })

  const [url, setUrl] = useState('https://sync.homou.io')
  const [projectId, setProjectId] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [e2e, setE2e] = useState(true)
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    if (status && !hydrated) {
      setUrl(status.url || 'https://sync.homou.io')
      setProjectId(status.projectId ?? '')
      setE2e(status.configured ? status.e2e : true)
      setHydrated(true)
    }
  }, [status, hydrated])

  const save = useMutation({
    mutationFn: () => api.post('/sync/cloudflare/config', {
      url: url.trim(),
      projectId: projectId.trim(),
      ...(secretKey.trim() ? { secretKey: secretKey.trim() } : {}),
      e2e,
    }),
    onSuccess: () => {
      setSecretKey('')
      void qc.invalidateQueries({ queryKey: ['cf-sync'] })
      toast.success('Team sync settings saved')
    },
  })

  const disconnect = useMutation({
    mutationFn: () => api.del('/sync/cloudflare/config'),
    onSuccess: () => {
      setProjectId('')
      setSecretKey('')
      void qc.invalidateQueries({ queryKey: ['cf-sync'] })
      toast.success('Team sync disconnected')
    },
  })

  const push = useMutation({
    mutationFn: () => api.post<{ pushedOps: number; pushedLocks: number }>('/sync/cloudflare/push'),
    onSuccess: res => {
      void qc.invalidateQueries({ queryKey: ['cf-sync'] })
      toast.success(`Pushed ${res.pushedOps} change${res.pushedOps === 1 ? '' : 's'} and ${res.pushedLocks} lock${res.pushedLocks === 1 ? '' : 's'}`)
    },
  })

  const pull = useMutation({
    mutationFn: () => api.post<{ appliedOps: number; appliedLocks: number; appliedSuppressions: number }>('/sync/cloudflare/pull'),
    onSuccess: res => {
      void qc.invalidateQueries({ queryKey: ['cf-sync'] })
      void qc.invalidateQueries({ queryKey: ['locks'] })
      toast.success(`Pulled ${res.appliedOps} change${res.appliedOps === 1 ? '' : 's'} and ${res.appliedLocks} lock${res.appliedLocks === 1 ? '' : 's'}`)
    },
  })

  const release = useMutation({
    mutationFn: (lock: ContactLock) => api.post('/locks/release', { targetKey: lock.targetKey, ownerId: lock.ownerId, fencingToken: lock.fencingToken }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['locks'] })
      void qc.invalidateQueries({ queryKey: ['cf-sync'] })
      toast.success('Lock released')
    },
  })

  if (isPending) return <Skeleton className="h-48 max-w-2xl" />

  return (
    <div className="max-w-2xl space-y-8">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Cloudflare sync worker</h3>
            <p className="text-[13px] text-muted-foreground">Share updates, contact locks and permanent never-email entries across computers using a Cloudflare sync worker.</p>
          </div>
          <Badge variant={status?.configured ? 'default' : 'secondary'}>
            {status?.configured ? 'Connected' : 'Not connected'}
          </Badge>
        </div>

        <form
          className="space-y-3 rounded-lg border p-4"
          onSubmit={e => {
            e.preventDefault()
            if (projectId.trim() && !save.isPending) save.mutate()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="sync-url">Sync URL</Label>
            <Input id="sync-url" placeholder="https://sync.homou.io" value={url} onChange={e => setUrl(e.target.value)} />
            <p className="text-xs text-muted-foreground">Defaults to https://sync.homou.io. Point this to any compatible worker URL.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sync-project">Project ID</Label>
              <Input id="sync-project" placeholder="team-workspace" value={projectId} onChange={e => setProjectId(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-secret">Secret key</Label>
              <Input
                id="sync-secret"
                type="password"
                autoComplete="off"
                placeholder={status?.configured ? 'Leave blank to keep saved key' : 'Shared project secret'}
                value={secretKey}
                onChange={e => setSecretKey(e.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" />
              <div>
                <p className="text-[13px] font-medium">End-to-end encryption</p>
                <p className="text-xs text-muted-foreground">Encrypt record payloads with AES-256-GCM before they leave this computer.</p>
              </div>
            </div>
            <Switch checked={e2e} onCheckedChange={setE2e} aria-label="End-to-end encryption" />
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" disabled={!projectId.trim() || (!status?.configured && !secretKey.trim()) || save.isPending}>
              Save sync settings
            </Button>
            {status?.configured && (
              <>
                <Button type="button" variant="outline" disabled={push.isPending} onClick={() => push.mutate()}>
                  <ArrowUpFromLine className="size-3.5" />
                  Push now
                </Button>
                <Button type="button" variant="outline" disabled={pull.isPending} onClick={() => pull.mutate()}>
                  <ArrowDownToLine className="size-3.5" />
                  Pull now
                </Button>
                <Button type="button" variant="ghost" className="ml-auto text-destructive hover:text-destructive" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
                  <Unplug className="size-3.5" />
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </form>

        {status?.configured && (
          <div className="grid gap-3 rounded-lg border p-3.5 text-[13px] sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">Pending changes</p>
              <p className="font-medium tabular-nums">{status.pendingChanges}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Sync cursor</p>
              <p className="font-medium tabular-nums">#{status.cursor}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Last push</p>
              <p className="font-medium">{status.lastPushAt ? ago(status.lastPushAt) : 'Never'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Last pull</p>
              <p className="font-medium">{status.lastPullAt ? ago(status.lastPullAt) : 'Never'}</p>
            </div>
            {status.lastError && (
              <p className="sm:col-span-4 text-xs text-destructive">Last error: {status.lastError}</p>
            )}
          </div>
        )}
      </section>

      <section className="space-y-3 border-t pt-6">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Active contact locks</h3>
            <p className="text-[13px] text-muted-foreground">Short-lived leases stop two people or tools from messaging the same contact at once.</p>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">{locks.length} active</span>
        </div>

        {locks.length === 0 ? (
          <div className="rounded-lg border border-dashed p-5 text-center text-[13px] text-muted-foreground">
            <Lock className="mx-auto mb-1.5 size-4 opacity-60" />
            No active locks right now.
          </div>
        ) : (
          <div className="divide-y rounded-lg border">
            {locks.map(lock => (
              <div key={lock.targetKey} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-[13px]">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs font-medium">{lock.targetKey}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Held by {lock.ownerId} · Token #{lock.fencingToken} · Expires {new Date(lock.expiresAt).toLocaleTimeString()}
                  </p>
                </div>
                <Button variant="outline" size="xs" disabled={release.isPending} onClick={() => release.mutate(lock)}>
                  <LockOpen className="size-3" />
                  Release
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
