import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, Phone, RefreshCw, ShieldAlert } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useLocation } from 'react-router'
import { toast } from 'sonner'
import { BLUEBOX_MODES, type BlueboxMode, type BlueboxStatus } from '@shared/calls'
import { Button, buttonVariants } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { api, showError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { WHOLE } from './connection-topics'

const KEY = ['connections', 'bluebox']
const MODE_LABELS: Record<BlueboxMode, string> = {
  Rehearsal: 'Rehearsal (safe local practice)',
  MacContinuity: 'MacContinuity (iPhone Continuity)',
  Carrier: 'Carrier (Bluebox SIP or stream)',
}

/** Local-only Bluebox Voice & Agent Phone card under Settings → Connections (Texts and calls). */
export function BlueboxSettings() {
  const location = useLocation(), qc = useQueryClient(), id = useId(), panelId = useId()
  const [open, setOpen] = useState(() => location.hash === '#bluebox')
  const { data: status } = useQuery({ queryKey: KEY, queryFn: () => api.get<BlueboxStatus>('/phone/bluebox'), retry: false })
  const [url, setUrl] = useState('http://127.0.0.1:4290')
  const [mode, setMode] = useState<BlueboxMode>('Rehearsal')
  const [voiceId, setVoiceId] = useState('')
  const [edited, setEdited] = useState(false)

  useEffect(() => {
    if (location.hash === '#bluebox') {
      setOpen(true)
      requestAnimationFrame(() => document.getElementById('bluebox')?.scrollIntoView({ block: 'start' }))
    }
  }, [location.hash])

  useEffect(() => {
    if (!status || edited) return
    setUrl(status.url)
    setMode(status.mode)
    setVoiceId(status.voiceId ?? '')
  }, [status, edited])

  const sync = (next: BlueboxStatus) => {
    qc.setQueryData(KEY, next)
    void qc.invalidateQueries({ queryKey: ['connections', 'phone-ready'] })
  }

  const save = useMutation({
    mutationFn: (payload: { enabled?: boolean; url?: string; mode?: BlueboxMode; voiceId?: string | null }) =>
      api.post<BlueboxStatus>('/phone/bluebox', payload),
    onSuccess: next => {
      sync(next)
      setUrl(next.url)
      setMode(next.mode)
      setVoiceId(next.voiceId ?? '')
      setEdited(false)
      toast.success('Bluebox settings saved')
    },
    onError: showError,
  })

  const test = useMutation({
    mutationFn: () => api.post<BlueboxStatus>('/phone/bluebox', { test: true, url }),
    onSuccess: next => {
      sync(next)
      if (next.health.online) toast.success(`Bluebox is online${next.health.posture ? ` (${next.health.posture})` : ''}`)
      else toast.error(next.health.error ?? `Bluebox did not answer at ${next.url}`)
    },
    onError: showError,
  })

  const enabled = !!status?.enabled
  const health = status?.health
  const dirty = !!status && (url.trim() !== status.url || mode !== status.mode || voiceId.trim() !== (status.voiceId ?? ''))
  const subtitle = enabled
    ? health?.online
      ? `${status.mode}${health.posture ? ` · ${health.posture}` : ''} · ${status.url}`
      : `${status.mode} · Bluebox not reachable on this computer`
    : 'Local iPhone Continuity, rehearsal and zero-cost transcripts on this computer.'

  return (
    <div id="bluebox" className="scroll-mt-6 border-t">
      <div className="group relative flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
          <Phone className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h4 className="font-medium">
              <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(o => !o)} className={WHOLE}>
                Bluebox (Local Phone &amp; Rehearsal)
              </button>
            </h4>
            <span className="rounded bg-muted px-1.5 text-xs whitespace-nowrap text-muted-foreground">Local</span>
            <p className="text-xs text-muted-foreground">Free on this computer</p>
          </div>
          <p className="text-[13px] text-pretty wrap-anywhere text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2.5 text-[13px] text-muted-foreground">
          {status && (enabled ? (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className={cn('size-1.5 rounded-full', health?.online ? 'bg-success' : 'bg-warning')} />
              {health?.online ? 'Connected' : 'Offline'}
            </span>
          ) : (
            <span aria-hidden className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), 'text-foreground group-hover:bg-accent dark:group-hover:bg-input/50')}>
              Set up
            </span>
          ))}
          <ChevronDown aria-hidden className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')} />
        </div>
      </div>

      <div id={panelId} hidden={!open}>
        {open && (
          <div className="space-y-4 border-t p-4">
            {status && !status.available ? (
              <p className="text-[13px] text-pretty text-muted-foreground">Bluebox only runs on this computer, not while the CRM is hosted online.</p>
            ) : (
              <>
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">Use Bluebox for local calls</p>
                    <p className="text-[13px] text-pretty text-muted-foreground">Prepares calls in local Bluebox while keeping SMS on Twilio. Live dialing always waits for your confirmation in Bluebox Console.</p>
                  </div>
                  <Switch
                    aria-label="Use Bluebox for local calls"
                    checked={enabled}
                    disabled={save.isPending || !status}
                    onCheckedChange={next => save.mutate({ enabled: next, url, mode, voiceId: voiceId.trim() || null })}
                  />
                </div>

                {health && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border bg-muted/40 px-3 py-2.5 text-[13px]">
                    <span className="flex items-center gap-1.5 font-medium">
                      <span aria-hidden className={cn('size-2 rounded-full', health.online ? 'bg-success' : 'bg-muted-foreground/40')} />
                      {health.online ? 'Bluebox online' : 'Bluebox offline'}
                    </span>
                    {health.online && health.posture && <span className="text-muted-foreground">Posture: <b className="font-medium text-foreground">{health.posture}</b></span>}
                    {health.online && health.daemonStatus && <span className="text-muted-foreground">Voice: <b className="font-medium text-foreground">{health.daemonStatus}</b></span>}
                    {health.online && <span className="text-muted-foreground tabular-nums">Active calls: <b className="font-medium text-foreground">{health.activeCalls}</b></span>}
                    {health.online && health.killSwitch && (
                      <span className="inline-flex items-center gap-1 font-medium text-destructive">
                        <ShieldAlert className="size-3.5" />
                        Kill switch engaged
                      </span>
                    )}
                    {!health.online && <span className="text-muted-foreground">{health.error ?? 'Start Bluebox locally with bluebox serve.'}</span>}
                    <Button asChild variant="outline" size="xs" className="ml-auto">
                      <a href={health.consoleUrl} target="_blank" rel="noreferrer">Open Console<ExternalLink /></a>
                    </Button>
                  </div>
                )}

                <form
                  className="max-w-xl space-y-4"
                  onSubmit={e => {
                    e.preventDefault()
                    save.mutate({ url, mode, voiceId: voiceId.trim() || null })
                  }}
                >
                  <Field>
                    <FieldLabel htmlFor={`${id}-url`}>Loopback URL</FieldLabel>
                    <Input
                      id={`${id}-url`}
                      value={url}
                      placeholder="http://127.0.0.1:4290"
                      spellCheck={false}
                      autoComplete="off"
                      onChange={e => { setUrl(e.target.value); setEdited(true) }}
                    />
                    <FieldDescription>Loopback only: http://127.0.0.1:&lt;port&gt; or http://localhost:&lt;port&gt;. Never synced to Supabase.</FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor={`${id}-mode`}>Calling mode</FieldLabel>
                    <Select value={mode} onValueChange={v => { setMode(v as BlueboxMode); setEdited(true) }}>
                      <SelectTrigger id={`${id}-mode`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {BLUEBOX_MODES.map(m => <SelectItem key={m} value={m}>{MODE_LABELS[m]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <FieldDescription>Defaults to Rehearsal so no live phone call goes out until you choose MacContinuity or Carrier and confirm in Bluebox.</FieldDescription>
                  </Field>

                  <Field>
                    <FieldLabel htmlFor={`${id}-voice`}>Voice ID (optional)</FieldLabel>
                    <Input
                      id={`${id}-voice`}
                      value={voiceId}
                      placeholder="Leave blank for Bluebox default voice"
                      spellCheck={false}
                      autoComplete="off"
                      onChange={e => { setVoiceId(e.target.value); setEdited(true) }}
                    />
                  </Field>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="submit" size="sm" disabled={save.isPending || !dirty}>
                      {save.isPending && <Spinner />}
                      Save settings
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                      {test.isPending ? <Spinner /> : <RefreshCw />}
                      Test connection
                    </Button>
                  </div>
                </form>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
