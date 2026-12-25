import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { GithubStatus } from '@shared/ai'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ConnectGithub } from '@/features/knowledge/add-code'
import { setGithub, useGithub } from '@/features/knowledge/data'
import { api } from '@/lib/api'

export function GithubSettings() {
  const { data: github, error, refetch } = useGithub(), confirm = useConfirm()
  const leave = useMutation({ mutationFn: () => api.post<GithubStatus>('/knowledge/github/disconnect'), onSuccess: setGithub })
  if (error && !github) return <div className="flex items-center gap-3"><p className="flex-1 text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  if (!github) return <Skeleton className="h-32" />
  if (!github.connected) return <ConnectGithub github={github} />
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="min-w-56 flex-1 text-pretty text-muted-foreground">AI only reads the repositories you pick, for all agents or for one of them. Files that hold secrets are left out.</p>
      <div className="flex gap-2">
        <Button asChild size="sm" variant="outline"><Link to="/settings/knowledge">Pick what AI reads</Link></Button>
        <Button size="sm" variant="ghost" disabled={leave.isPending} onClick={async () => { if (await confirm({ title: 'Disconnect GitHub?', description: 'What AI read so far stays, but is not kept up to date any more.', action: 'Disconnect' })) leave.mutate() }}>{leave.isPending && <Spinner />}Disconnect</Button>
      </div>
    </div>
  )
}
