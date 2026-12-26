import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Copy, Ellipsis, FileText, Lock, Mail, MessageSquare, Plus, Trash2, UsersRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Template } from '@shared/types'
import { ContactPicker } from '@/components/app/contact'
import { MergeField } from '@/components/app/merge-field'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { fillTemplate, plainText, readable, tagLabel } from '@/features/conversations/data'
import { EmailBody } from '@/features/conversations/email-body'
import { EmailEditor } from '@/features/conversations/email-editor'
import { useTemplates } from '@/features/conversations/template-menu'
import { WaitingNotes } from '@/features/needs/line'
import { useWaiting } from '@/features/needs/use-need'
import { useSearchParams } from '@/hooks/use-search-params'
import { useMay } from '@/features/records/assign'
import { api, showError, type ApiError } from '@/lib/api'
import { ago } from '@/lib/format'
import { useContactSearch, useMe, usePref, useTeam } from '@/lib/queries'

type Editable = Pick<Template, 'name' | 'subject' | 'body'>
const icon = (t: Pick<Template, 'channel'>) => (t.channel === 'sms' ? MessageSquare : Mail)

export function TemplateSettings() {
  const [params, setParams] = useSearchParams()
  const { data: templates, error, refetch } = useTemplates(), team = useTeam().length > 0
  const open = templates?.find(t => t.id === params.get('template'))
  const show = (id: string | null) => setParams(id ? { template: id } : {})
  const create = useMutation({
    mutationFn: (channel: Template['channel']) => api.post<Template>('/templates', { name: `New ${channel === 'sms' ? 'text' : 'email'}`, channel, subject: null, body: '' }),
    onSuccess: async t => { await refetch(); show(t.id) },
  })
  const remove = useMutation({
    mutationFn: (t: Template) => api.del(`/templates/${t.id}`),
    onMutate: () => show(null),
    onSuccess: (_, t) => toast(`Deleted ${t.name}`, { action: { label: 'Undo', onClick: () => void api.post('/templates', { name: t.name, channel: t.channel, subject: t.subject, body: t.body, shared: !t.memberId }).catch(showError) } }),
  })
  if (error) return <EmptyState icon={FileText} title="Templates did not load" description={error.message}><Button variant="outline" onClick={() => void refetch()}>Try again</Button></EmptyState>
  if (!templates) return <div className="space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-14" />)}</div>
  if (open) return <TemplateEditor key={open.id} template={open} onBack={() => show(null)} onOpen={async id => { await refetch(); show(id) }} onDelete={current => remove.mutate({ ...open, ...current })} />

  const add = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="sm" variant="outline" disabled={create.isPending}><Plus />Add template</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => create.mutate('sms')}><MessageSquare />Text</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => create.mutate('email')}><Mail />Email</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (!templates.length) return <EmptyState icon={FileText} title="No templates yet" description="Save a message you send often, then type / in an empty message to use it.">{add}</EmptyState>
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3"><p className="text-[13px] text-muted-foreground">Type / in an empty message to use one.</p>{add}</div>
      <ul className="divide-y rounded-lg border">
        {templates.map(t => {
          const Icon = icon(t)
          return (
            <li key={t.id}>
              <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-accent/50 focus-visible:bg-accent" onClick={() => show(t.id)}>
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-label={t.channel === 'sms' ? 'Text' : 'Email'} />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{t.name}</span><span className="block truncate text-[13px] text-muted-foreground">{readable(t.subject || (t.channel === 'email' ? plainText(t.body) : t.body)) || 'Empty'}</span></span>
                {team && t.memberId && <OnlyYou />}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const OnlyYou = () => <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" />Only you</span>

function TemplateEditor({ template, onBack, onOpen, onDelete }: { template: Template; onBack: () => void; onOpen: (id: string) => Promise<void>; onDelete: (current: Editable) => void }) {
  const qc = useQueryClient(), me = useMe(), may = useMay(), team = !!me && !me.alone
  // What is everybody's needs the right to set things up. Your own you always change.
  const mine = !team || template.memberId === me.id || may('setup')
  const [openedAt] = useState(template.editedAt ?? 1), [stale, setStale] = useState<{ by: string; at: number } | null>(null)
  const copy = useMutation({ mutationFn: (v: Editable) => api.post<Template>('/templates', { ...v, name: `${v.name.trim() || template.name} copy`, channel: template.channel }), onSuccess: t => onOpen(t.id), onError: showError })
  const share = useMutation({ mutationFn: (shared: boolean) => api.patch(`/templates/${template.id}`, { shared }), onSuccess: (_, shared) => toast(shared ? 'Your whole team has this template now' : 'Only you have this template now'), onError: showError })
  const email = template.channel === 'email'
  const [value, setValue] = useState<Editable>({ name: template.name, subject: template.subject, body: template.body })
  const save = useMutation({
    mutationFn: (v: Editable) => api.patch(`/templates/${template.id}`, { ...v, name: v.name.trim() || template.name, openedAt }),
    onError: (err: ApiError) => { if (err.code === 'stale') setStale(err.data as { by: string; at: number }); else showError(err) },
    onMutate: v => { qc.setQueriesData<Template[]>({ queryKey: ['templates'] }, rows => rows?.map(t => (t.id === template.id ? { ...t, ...v, name: v.name.trim() || t.name } : t))) },
  })
  // Saves shortly after typing stops, and right away when leaving.
  const waiting = useRef<{ timer: number; value: Editable } | null>(null)
  const flush = () => { if (waiting.current && stale) waiting.current = null; if (waiting.current) { clearTimeout(waiting.current.timer); save.mutate(waiting.current.value); waiting.current = null } }
  const latest = useRef(flush)
  latest.current = flush
  useEffect(() => () => latest.current(), [])
  const change = (patch: Partial<Editable>) => {
    const next = { ...value, ...patch }
    setValue(next)
    if (waiting.current) clearTimeout(waiting.current.timer)
    waiting.current = { value: next, timer: window.setTimeout(() => latest.current(), 600) }
  }
  // Opened and left again without a word: nothing stays behind in the list.
  const back = () => { if (/^New (text|email)$/.test(value.name) && mine && !value.subject && !plainText(value.body).trim()) { if (waiting.current) clearTimeout(waiting.current.timer); waiting.current = null; void api.del(`/templates/${template.id}`).catch(showError) } onBack() }
  const drop = () => { if (waiting.current) clearTimeout(waiting.current.timer); waiting.current = null; onDelete({ ...value, name: value.name.trim() || template.name }) }
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground" onClick={back}><ArrowLeft />All templates</Button>
        <div className="flex items-center gap-2"><span role="status" className="text-xs text-muted-foreground">{save.isPending ? 'Saving' : save.isError ? 'Not saved' : save.isSuccess ? 'Saved' : ''}</span>{team && template.memberId && <OnlyYou />}
          {!team ? <Button variant="ghost" size="icon-sm" aria-label="Delete template" title="Delete" onClick={drop}><Trash2 /></Button> : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More actions" title="More"><Ellipsis /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {mine && template.memberId && <DropdownMenuItem onSelect={() => share.mutate(true)}><UsersRound />Share with the team</DropdownMenuItem>}
                {mine && !template.memberId && <DropdownMenuItem onSelect={() => share.mutate(false)}><Lock />Keep it for myself</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => copy.mutate(value)}><Copy />Make a copy</DropdownMenuItem>
                {mine && <DropdownMenuItem variant="destructive" onSelect={drop}><Trash2 />Delete template</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}</div>
      </div>
      {stale && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[13px]">
          <p className="mr-auto">{stale.by} changed this {ago(stale.at)}. What you typed since is not saved.</p>
          <Button size="sm" variant="outline" onClick={() => { onBack(); void onOpen(template.id) }}>Look at it</Button>
          <Button size="sm" variant="ghost" onClick={() => copy.mutate(value)}>Keep mine as a copy</Button>
        </div>
      )}
      {!mine && <p className="text-[13px] text-muted-foreground">This template is the whole team's. To change it, make a copy of your own.</p>}
      <div className="grid items-start gap-5 @5xl:grid-cols-2 @5xl:gap-x-8">
      <fieldset disabled={!mine} className="min-w-0 space-y-5 disabled:opacity-70">
      <div className="space-y-2"><Label htmlFor="template-name">Name</Label><Input id="template-name" autoFocus={!template.body} value={value.name} onFocus={e => { if (!template.body) e.target.select() }} onChange={e => change({ name: e.target.value })} /></div>
      {email && <div className="space-y-2"><Label htmlFor="template-subject">Subject</Label><MergeField id="template-subject" multiline={false} value={value.subject ?? ''} onChange={subject => change({ subject })} /></div>}
      <div className="space-y-2">
        <Label htmlFor={email ? undefined : 'template-body'}>Message</Label>
        {email ? <EmailEditor value={value.body} onChange={body => change({ body })} /> : <MergeField id="template-body" rows={5} value={value.body} onChange={body => change({ body })} placeholder="Hi {{contact.first_name}}, thanks for getting in touch." />}
      </div>
      </fieldset>
      <Preview template={value} email={email} />
      </div>
    </div>
  )
}

function Preview({ template, email }: { template: Editable; email: boolean }) {
  const [saved, setContact] = usePref<string | null>('template-preview-contact', null)
  const { data: people } = useContactSearch('')
  const contactId = saved ?? people?.rows[0]?.id, waiting = useWaiting(`${template.subject ?? ''} ${template.body}`)
  const { data, error } = useQuery({
    queryKey: ['contacts', 'template-preview', contactId, email, template.subject, template.body, waiting.join()],
    queryFn: async () => {
      const [subject, body] = await Promise.all([fillTemplate(contactId, [template.subject ?? '']), fillTemplate(contactId, [template.body], email)])
      return { subject: readable(subject.texts[0]), body: readable(body.texts[0]), missing: [...new Set([...subject.missing, ...body.missing])] }
    },
    placeholderData: prev => prev, gcTime: 60_000,
  })
  return (
    <section aria-label="Preview" className="rounded-xl border bg-muted/30 p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">Preview</h3><div className="flex items-center gap-2 text-[13px] text-muted-foreground">for<ContactPicker value={contactId} onChange={setContact} allowCreate={false} className="h-8 w-52 bg-background" /></div></div>
      {error ? <p className="text-[13px] text-destructive">{error.message}</p>
        : !data?.body && !data?.subject ? <p className="text-[13px] text-muted-foreground">Write a message above to see it here.</p>
          : email ? <div className="rounded-lg border bg-card p-4"><p className="mb-3 border-b pb-3 font-medium">{data.subject || <span className="text-muted-foreground">No subject</span>}</p><EmailBody html={data.body} text="" title="Preview" /></div>
            : <div className="ml-auto w-fit max-w-[85%] rounded-2xl bg-brand-soft px-3.5 py-2 leading-relaxed wrap-anywhere whitespace-pre-wrap">{data.body}</div>}
      {!!data?.missing.length && <p className="mt-3 text-[13px] text-muted-foreground">Left blank for this person: {data.missing.map(tagLabel).join(', ')}.</p>}
      <WaitingNotes names={waiting} className="mt-3 bg-background" />
    </section>
  )
}
