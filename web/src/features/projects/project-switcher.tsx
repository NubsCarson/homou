import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronsUpDown, FolderKanban, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { ProjectView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { useActiveProject } from '@/lib/queries'

export function ProjectSwitcher() {
  const qc = useQueryClient()
  const { projects, project, projectId, setProjectId } = useActiveProject()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [domain, setDomain] = useState('')
  const [description, setDescription] = useState('')

  const create = useMutation({
    mutationFn: () => api.post<ProjectView>('/projects', { name: name.trim(), domain: domain.trim() || undefined, description: description.trim() || undefined }),
    onSuccess: created => {
      void qc.invalidateQueries({ queryKey: ['projects'] })
      setProjectId(created.id)
      setName('')
      setDomain('')
      setDescription('')
      setOpen(false)
      toast.success(`Project "${created.name}" created`)
    },
  })

  const visibleProjects = projects.filter(p => p.status !== 'archived')

  return (
    <>
      {visibleProjects.length === 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-full justify-start gap-2 px-2 text-xs font-normal text-muted-foreground"
          onClick={() => setOpen(true)}
        >
          <Plus className="size-3.5" />
          <span>New project</span>
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 w-full justify-between gap-2 px-2 text-xs font-medium">
              <span className="flex min-w-0 items-center gap-1.5">
                <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{project ? project.name : 'All projects'}</span>
              </span>
              <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <DropdownMenuItem onSelect={() => setProjectId(null)}>
              <span className="flex-1 truncate">All projects</span>
              {!projectId && <Check className="size-3.5 text-brand" />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {visibleProjects.map(p => (
              <DropdownMenuItem key={p.id} onSelect={() => setProjectId(p.id)}>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.activeSegmentCount > 0 && <span className="text-[11px] text-muted-foreground tabular-nums">{p.activeSegmentCount}</span>}
                {projectId === p.id && <Check className="size-3.5 text-brand" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setOpen(true)}>
              <Plus className="size-3.5" />
              <span>New project</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>Group pipelines, segments, companies and contacts under one product or business line.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={e => {
              e.preventDefault()
              if (name.trim() && !create.isPending) create.mutate()
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="project-name">Name</Label>
              <Input id="project-name" autoFocus placeholder="Acme Cloud" value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-domain">Website or domain</Label>
              <Input id="project-domain" placeholder="acme.example.com" value={domain} onChange={e => setDomain(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-desc">Description</Label>
              <Textarea id="project-desc" rows={2} placeholder="Optional notes on this project" value={description} onChange={e => setDescription(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!name.trim() || create.isPending}>Create project</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
