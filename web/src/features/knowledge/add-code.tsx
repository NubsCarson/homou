import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, ExternalLink, FolderClosed, Lock, Search } from 'lucide-react'
import { useState } from 'react'
import type { GithubStatus, KnowledgeView } from '@shared/ai'
import { GithubLogo } from '@/components/app/brand-logo'
import { MultiSelect } from '@/components/app/multi-select'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'
import { addSource, setGithub, useCodeWarning, useFolders, useGithub, useRepos } from './data'

type Props = { open: boolean; onOpenChange: (open: boolean) => void; agentIds: string[] | null; onAdded: (k: KnowledgeView) => void }
/** Connect GitHub, pick a repository, and optionally only some of its folders. */
export function AddCode({ open, onOpenChange, ...rest }: Props) {
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="flex max-h-[min(38rem,calc(100svh-3rem-var(--room-top)))] flex-col sm:max-w-lg"><Steps {...rest} onDone={() => onOpenChange(false)} /></DialogContent></Dialog>
}
function Steps({ agentIds, onAdded, onDone }: Omit<Props, 'open' | 'onOpenChange'> & { onDone: () => void }) {
  const { data: github } = useGithub()
  const [repo, setRepo] = useState<string | null>(null)
  return (
    <>
      <DialogHeader><DialogTitle className="flex items-center gap-2"><GithubLogo />Add code from GitHub</DialogTitle><DialogDescription>So answers can be checked against how things really work. It is only ever read. Files that hold secrets are left out, and anything that looks like a key or password is blanked out before it is saved.</DialogDescription></DialogHeader>
      {!github ? <Skeleton className="h-40" /> : repo ? <Folders key={repo} repo={repo} agentIds={agentIds} onBack={() => setRepo(null)} onAdded={k => { onAdded(k); onDone() }} />
        : github.connected ? <Repos github={github} onPick={setRepo} /> : <div className="-mx-1 space-y-5 overflow-y-auto px-1"><ConnectGithub github={github} /><PublicRepo onPick={setRepo} /></div>}
    </>
  )
}

export function ConnectGithub({ github }: { github: GithubStatus }) {
  const [token, setToken] = useState('')
  const connect = useMutation({ onError: () => {}, mutationFn: (input: { mode: 'mac' } | { mode: 'token'; token: string }) => api.post<GithubStatus>('/knowledge/github/connect', input), onSuccess: setGithub })
  const mac = connect.variables?.mode === 'mac', problem = connect.isError && <p role="alert" className="text-[13px] text-destructive">{connect.error.message}</p>
  return (
    <div className="space-y-5 overflow-y-auto">
      {github.macAvailable && (
        <div className="space-y-2 rounded-lg border p-4">
          <p className="font-medium">You are signed in to GitHub on this computer</p>
          <p className="text-[13px] text-pretty text-muted-foreground">Use that sign-in. The CRM asks this computer for it each time and never keeps a copy.</p>
          <Button size="sm" disabled={connect.isPending} onClick={() => connect.mutate({ mode: 'mac' })}>{connect.isPending && mac ? <Spinner /> : <GithubLogo className="size-4 invert dark:invert-0" />}Connect GitHub</Button>
          {mac && problem}
        </div>
      )}
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); if (token.trim()) connect.mutate({ mode: 'token', token: token.trim() }) }}>
        <label htmlFor="github-token" className="block font-medium">{github.macAvailable ? 'Or paste a token that can only read' : 'Paste a token that can only read'}</label>
        <ol className="list-decimal space-y-1 pl-5 text-[13px] text-pretty text-muted-foreground">
          <li><a href={github.tokenUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4">Open this page on GitHub<ExternalLink className="size-3" /></a>. The right box is ticked already.</li>
          <li>Under "Repository access", choose which ones it may read.</li>
          <li>Press "Generate token", copy it and paste it here.</li>
        </ol>
        <div className="flex gap-2"><Input id="github-token" type="password" autoComplete="off" placeholder="github_pat_..." value={token} onChange={e => { setToken(e.target.value); connect.reset() }} /><Button type="submit" variant={github.macAvailable ? 'outline' : 'default'} disabled={!token.trim() || connect.isPending}>{connect.isPending && !mac && <Spinner />}Connect</Button></div>
        {!mac && problem}
      </form>
    </div>
  )
}

/** "owner/name" when that is what someone typed or pasted, also as the address of a page on GitHub. */
const repoIn = (text: string) => /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(text.trim())?.[1] ?? null
function PublicRepo({ onPick }: { onPick: (repo: string) => void }) {
  const [text, setText] = useState(''), repo = repoIn(text)
  return (
    <form className="space-y-2 border-t pt-4" onSubmit={e => { e.preventDefault(); if (repo) onPick(repo) }}>
      <label htmlFor="public-repo" className="block font-medium">Or read a public repository</label>
      <p className="text-[13px] text-pretty text-muted-foreground">Code that everyone can see needs no sign-in.</p>
      <div className="flex gap-2"><Input id="public-repo" autoComplete="off" spellCheck={false} placeholder="github.com/owner/name" value={text} onChange={e => setText(e.target.value)} /><Button type="submit" variant="outline" disabled={!repo}>Next</Button></div>
    </form>
  )
}

const ROW = 'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50'
function Repos({ github, onPick }: { github: GithubStatus; onPick: (repo: string) => void }) {
  const { data: repos, error, refetch, isFetching } = useRepos(true)
  const [search, setSearch] = useState('')
  const leave = useMutation({ mutationFn: () => api.post<GithubStatus>('/knowledge/github/disconnect'), onSuccess: setGithub })
  const words = search.toLowerCase().split(/\s+/).filter(Boolean), shown = repos?.filter(r => words.every(w => `${r.name} ${r.description ?? ''}`.toLowerCase().includes(w)))
  const typed = repoIn(search), other = typed && !repos?.some(r => r.name.toLowerCase() === typed.toLowerCase()) ? typed : null
  return (
    <>
      <InputGroup className="h-8 shrink-0"><InputGroupAddon><Search /></InputGroupAddon><InputGroupInput autoFocus aria-label="Search repositories" placeholder="Search, or paste the address of a public one" value={search} onChange={e => setSearch(e.target.value)} /></InputGroup>
      <div className="-mx-2 min-h-48 flex-1 overflow-y-auto px-2">
        {error ? <div className="space-y-2 py-6 text-center"><p className="text-pretty text-muted-foreground">{error.message}</p><Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>Try again</Button></div>
          : !shown ? <div className="space-y-2">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-11" />)}</div>
          : !shown.length && other ? <button type="button" onClick={() => onPick(other)} className={ROW}><span className="min-w-0 flex-1"><span className="block truncate font-medium">{other}</span><span className="block text-[13px] text-muted-foreground">Not on your list. Read it if it is public.</span></span><ChevronRight className="size-4 shrink-0 text-muted-foreground" /></button>
          : !shown.length ? <p className="py-10 text-center text-pretty text-muted-foreground">{repos?.length ? `No repository matches "${search}"` : 'This sign-in cannot see any repositories. Give the token access to the ones you need.'}</p>
          : shown.map(r => (
            <button key={r.name} type="button" onClick={() => onPick(r.name)} className={ROW}>
              <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><span className="truncate font-medium">{r.name}</span>{r.private && <Lock aria-label="Private" className="size-3 shrink-0 text-muted-foreground" />}</span><span className="block truncate text-[13px] text-muted-foreground">{[r.description, `changed ${ago(r.updatedAt)}`].filter(Boolean).join(' · ')}</span></span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
      </div>
      <p className="flex items-center gap-2 border-t pt-3 text-[13px] text-muted-foreground">Connected as {github.login}{github.viaMac && ', through this computer'}<Button size="xs" variant="ghost" className="ml-auto" disabled={leave.isPending} onClick={() => leave.mutate()}>Disconnect</Button></p>
    </>
  )
}
function Folders({ repo, agentIds, onBack, onAdded }: { repo: string; agentIds: string[] | null; onBack: () => void; onAdded: (k: KnowledgeView) => void }) {
  const { data: folders, error } = useFolders(repo), sure = useCodeWarning()
  const [chosen, setChosen] = useState<string[]>([])
  const add = useMutation({ onError: () => {}, mutationFn: () => addSource({ kind: 'repo', config: { repo, folders: chosen }, agentIds }), onSuccess: onAdded })
  return (
    <>
      <div className="flex min-w-0 items-center gap-1"><Button size="icon-sm" variant="ghost" aria-label="Choose another repository" onClick={onBack}><ArrowLeft /></Button><span className="truncate font-medium">{repo}</span></div>
      {error ? <p className="py-4 text-pretty text-muted-foreground">{error.message}</p> : (
        <div className="space-y-1.5">
          {!folders ? <Skeleton className="h-9" /> : folders.length > 0 && <MultiSelect aria-label="Folders to read" options={folders.map(f => ({ value: f, label: f, mark: <FolderClosed /> }))} value={chosen} onChange={setChosen} all={{ label: 'All of it', value: [] }} />}
          <p className="text-[13px] text-muted-foreground">{folders?.length === 0 ? 'It has no folders to choose from.' : 'Read all of it, or choose only the folders that matter.'}</p>
        </div>
      )}
      {add.isError && <p role="alert" className="text-[13px] text-destructive">{add.error.message}</p>}
      <Button disabled={add.isPending || !folders} onClick={async () => { if (await sure(agentIds, repo)) add.mutate() }}>{add.isPending && <Spinner />}{chosen.length ? `Read ${chosen.length === 1 ? chosen[0] : `${chosen.length} folders`}` : 'Read all of it'}</Button>
    </>
  )
}
