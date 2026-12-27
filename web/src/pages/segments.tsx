import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, Pause, Play, Plus, RotateCcw, Target, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { Segment, SegmentView } from '@shared/types'
import { useConfirm } from '@/components/app/confirm'
import { EmptyState, Page } from '@/components/app/page'
import { SearchInput } from '@/components/app/search-input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useMay } from '@/features/records/assign'
import { api } from '@/lib/api'
import { plural } from '@/lib/format'
import { useActiveProject, usePipelines, useSegments } from '@/lib/queries'
import { cn } from '@/lib/utils'

const STATUS_STYLE: Record<Segment['status'], { label: string; className: string }> = {
  active: { label: 'Active', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  testing: { label: 'Testing', className: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300' },
  paused: { label: 'Paused', className: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  ignored: { label: 'Ignored', className: 'border-border bg-muted text-muted-foreground' },
}

const NONE = '__none__'

export default function SegmentsPage() {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const may = useMay()
  const { projectId, project, projects } = useActiveProject()
  const { data: pipelines = [] } = usePipelines(projectId)
  const [search, setSearch] = useState('')
  const [showIgnored, setShowIgnored] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [ignoring, setIgnoring] = useState<SegmentView | null>(null)
  const [ignoreReason, setIgnoreReason] = useState('')

  const [name, setName] = useState('')
  const [newProjectId, setNewProjectId] = useState<string>(NONE)
  const [newPipelineId, setNewPipelineId] = useState<string>(NONE)
  const [newStatus, setNewStatus] = useState<Segment['status']>('testing')
  const [icpSummary, setIcpSummary] = useState('')
  const [disqualifiers, setDisqualifiers] = useState('')
  const [demandScore, setDemandScore] = useState('')
  const [aeoScore, setAeoScore] = useState('')
  const [notes, setNotes] = useState('')

  const { data: allSegments = [], isPending, isError, error, refetch } = useSegments({
    projectId,
    includeIgnored: true,
    search: search.trim() || undefined,
  })

  const ignoredCount = useMemo(() => allSegments.filter(s => s.status === 'ignored').length, [allSegments])
  const visibleSegments = useMemo(
    () => (showIgnored ? allSegments : allSegments.filter(s => s.status !== 'ignored')),
    [allSegments, showIgnored],
  )

  const groups = useMemo(() => {
    const byPipeline = new Map<string, { id: string; name: string; items: SegmentView[] }>()
    for (const s of visibleSegments) {
      const key = s.pipelineId ?? '__unassigned__'
      const label = s.pipelineName ?? 'No pipeline'
      const entry = byPipeline.get(key) ?? { id: key, name: label, items: [] }
      entry.items.push(s)
      byPipeline.set(key, entry)
    }
    return [...byPipeline.values()].sort((a, b) => {
      if (a.id === '__unassigned__') return 1
      if (b.id === '__unassigned__') return -1
      return a.name.localeCompare(b.name)
    })
  }, [visibleSegments])

  const setStatus = useMutation({
    mutationFn: ({ id, status, ignoredReason }: { id: string; status: Segment['status']; ignoredReason?: string }) =>
      api.post<SegmentView>(`/segments/${id}/status`, { status, ignoredReason }),
    onSuccess: updated => {
      void qc.invalidateQueries({ queryKey: ['segments'] })
      void qc.invalidateQueries({ queryKey: ['projects'] })
      toast.success(`${updated.name}: ${STATUS_STYLE[updated.status].label.toLowerCase()}`)
    },
  })

  const create = useMutation({
    mutationFn: () => api.post<SegmentView>('/segments', {
      name: name.trim(),
      projectId: newProjectId === NONE ? (projectId ?? null) : newProjectId,
      pipelineId: newPipelineId === NONE ? null : newPipelineId,
      status: newStatus,
      icpSummary: icpSummary.trim() || undefined,
      disqualifiers: disqualifiers.trim() || undefined,
      demandScore: demandScore.trim() ? Number(demandScore) : undefined,
      aeoScore: aeoScore.trim() ? Number(aeoScore) : undefined,
      notes: notes.trim() || undefined,
    }),
    onSuccess: created => {
      void qc.invalidateQueries({ queryKey: ['segments'] })
      void qc.invalidateQueries({ queryKey: ['projects'] })
      setName('')
      setIcpSummary('')
      setDisqualifiers('')
      setDemandScore('')
      setAeoScore('')
      setNotes('')
      setNewStatus('testing')
      setAddOpen(false)
      toast.success(`Segment "${created.name}" added`)
    },
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/segments/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['segments'] })
      void qc.invalidateQueries({ queryKey: ['projects'] })
      toast.success('Segment deleted')
    },
  })

  const openAdd = () => {
    setNewProjectId(projectId ?? NONE)
    setNewPipelineId(pipelines[0]?.id ?? NONE)
    setAddOpen(true)
  }

  return (
    <Page
      title={project ? `Segments · ${project.name}` : 'Segments'}
      count={visibleSegments.length}
      actions={may('write') && (
        <Button size="sm" onClick={openAdd}>
          <Plus />
          <span>Add segment</span>
        </Button>
      )}
      toolbar={(
        <>
          <SearchInput placeholder="Search segments" value={search} onChange={setSearch} />
          {ignoredCount > 0 && (
            <Button
              variant={showIgnored ? 'secondary' : 'ghost'}
              size="sm"
              className="font-normal"
              onClick={() => setShowIgnored(v => !v)}
            >
              {showIgnored ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              <span>{showIgnored ? `Hide ignored (${ignoredCount})` : `Show ignored (${ignoredCount})`}</span>
            </Button>
          )}
        </>
      )}
    >
      {isError ? (
        <EmptyState icon={Target} title="Could not load segments" description={error.message}>
          <Button variant="outline" onClick={() => void refetch()}>Try again</Button>
        </EmptyState>
      ) : isPending ? (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : visibleSegments.length === 0 ? (
        <EmptyState
          icon={Target}
          title={search ? `No segment matches "${search}"` : 'No segments yet'}
          description={search ? 'Try another search term.' : 'Define target segments to organize pipelines, companies, contacts and outreach by ICP wedge.'}
        >
          {search ? (
            <Button variant="outline" onClick={() => setSearch('')}>Clear search</Button>
          ) : may('write') && (
            <Button variant="outline" onClick={openAdd}><Plus />Add segment</Button>
          )}
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {groups.map(group => (
            <section key={group.id} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight">{group.name}</h2>
                <span className="text-xs text-muted-foreground tabular-nums">{group.items.length}</span>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {group.items.map(segment => {
                  const style = STATUS_STYLE[segment.status]
                  return (
                    <div
                      key={segment.id}
                      className={cn(
                        'flex flex-col justify-between gap-3 rounded-lg border bg-card p-4 transition-colors',
                        segment.status === 'ignored' && 'opacity-70',
                      )}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-medium">{segment.name}</p>
                            {segment.projectName && !projectId && (
                              <p className="truncate text-xs text-muted-foreground">{segment.projectName}</p>
                            )}
                          </div>
                          <Badge variant="outline" className={cn('shrink-0 text-[11px] font-medium', style.className)}>
                            {style.label}
                          </Badge>
                        </div>

                        {segment.icpSummary && (
                          <p className="line-clamp-2 text-[13px] text-muted-foreground">{segment.icpSummary}</p>
                        )}

                        {segment.disqualifiers && (
                          <p className="line-clamp-1 text-xs text-muted-foreground">
                            Skip: {segment.disqualifiers}
                          </p>
                        )}

                        {segment.status === 'ignored' && segment.ignoredReason && (
                          <p className="rounded bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
                            Ignored: {segment.ignoredReason}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                          <span>{plural(segment.companyCount, 'company', 'companies')}</span>
                          <span>{plural(segment.contactCount, 'contact', 'contacts')}</span>
                          <span>{plural(segment.opportunityCount, 'deal', 'deals')}</span>
                          {segment.demandScore != null && <span>Demand {segment.demandScore}/100</span>}
                          {segment.aeoScore != null && <span>AEO {segment.aeoScore}/100</span>}
                        </div>
                      </div>

                      {may('write') && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t pt-2.5">
                          {segment.status === 'ignored' ? (
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={setStatus.isPending}
                              onClick={() => setStatus.mutate({ id: segment.id, status: 'testing' })}
                            >
                              <RotateCcw className="size-3" />
                              Restore
                            </Button>
                          ) : (
                            <>
                              {segment.status !== 'active' && (
                                <Button
                                  variant="outline"
                                  size="xs"
                                  disabled={setStatus.isPending}
                                  onClick={() => setStatus.mutate({ id: segment.id, status: 'active' })}
                                >
                                  <Play className="size-3" />
                                  Activate
                                </Button>
                              )}
                              {segment.status !== 'paused' && (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  disabled={setStatus.isPending}
                                  onClick={() => setStatus.mutate({ id: segment.id, status: 'paused' })}
                                >
                                  <Pause className="size-3" />
                                  Pause
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="xs"
                                className="text-muted-foreground"
                                disabled={setStatus.isPending}
                                onClick={() => {
                                  setIgnoring(segment)
                                  setIgnoreReason(segment.ignoredReason ?? '')
                                }}
                              >
                                <EyeOff className="size-3" />
                                Ignore
                              </Button>
                            </>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="ml-auto text-muted-foreground hover:text-destructive"
                            aria-label={`Delete ${segment.name}`}
                            onClick={async () => {
                              const ok = await confirm({
                                title: `Delete "${segment.name}"?`,
                                description: 'Companies, contacts and opportunities stay in the CRM, but will no longer be tagged with this segment.',
                                action: 'Delete',
                                destructive: true,
                              })
                              if (ok) remove.mutate(segment.id)
                            }}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add segment</DialogTitle>
            <DialogDescription>Create a target segment and link it to a project and pipeline.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={e => {
              e.preventDefault()
              if (name.trim() && !create.isPending) create.mutate()
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="segment-name">Name</Label>
              <Input id="segment-name" autoFocus placeholder="Series A DevTools" value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Project</Label>
                <Select value={newProjectId} onValueChange={setNewProjectId}>
                  <SelectTrigger><SelectValue placeholder="No project" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>No project</SelectItem>
                    {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Pipeline</Label>
                <Select value={newPipelineId} onValueChange={setNewPipelineId}>
                  <SelectTrigger><SelectValue placeholder="No pipeline" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>No pipeline</SelectItem>
                    {pipelines.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={newStatus} onValueChange={v => setNewStatus(v as Segment['status'])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="testing">Testing</SelectItem>
                    <SelectItem value="paused">Paused</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="segment-demand">Demand score (0-100)</Label>
                <Input id="segment-demand" type="number" min={0} max={100} placeholder="75" value={demandScore} onChange={e => setDemandScore(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="segment-aeo">AEO score (0-100)</Label>
                <Input id="segment-aeo" type="number" min={0} max={100} placeholder="60" value={aeoScore} onChange={e => setAeoScore(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="segment-icp">ICP summary</Label>
              <Textarea id="segment-icp" rows={2} placeholder="Who buys, company size, pain point" value={icpSummary} onChange={e => setIcpSummary(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="segment-disqualifiers">Disqualifiers</Label>
              <Input id="segment-disqualifiers" placeholder="Who to skip (e.g., agencies, pre-revenue)" value={disqualifiers} onChange={e => setDisqualifiers(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="segment-notes">Notes</Label>
              <Textarea id="segment-notes" rows={2} placeholder="Optional research notes" value={notes} onChange={e => setNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!name.trim() || create.isPending}>Add segment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!ignoring} onOpenChange={open => { if (!open) setIgnoring(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ignore "{ignoring?.name}"</DialogTitle>
            <DialogDescription>Ignored segments are hidden from the default view. You can restore them at any time.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={e => {
              e.preventDefault()
              if (!ignoring) return
              setStatus.mutate(
                { id: ignoring.id, status: 'ignored', ignoredReason: ignoreReason.trim() || undefined },
                { onSuccess: () => setIgnoring(null) },
              )
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="ignore-reason">Reason (optional)</Label>
              <Input id="ignore-reason" autoFocus placeholder="Low demand, wrong timing, or out of scope" value={ignoreReason} onChange={e => setIgnoreReason(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIgnoring(null)}>Cancel</Button>
              <Button type="submit" disabled={setStatus.isPending}>Ignore segment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
