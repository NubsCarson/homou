import { ExternalLink, FileText, Link2, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import type { AgentShare } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NameInput } from '@/features/contacts/name-input'
import { FilePicker } from '@/features/files/file-picker'
import { useFiles } from '@/features/files/files'

/** Files and links an agent may give to people, each with when. */
export function AgentShares({ value, onChange }: { value: AgentShare[]; onChange: (shares: AgentShare[]) => unknown }) {
  const { rows: files } = useFiles()
  const [picking, setPicking] = useState(false), [linking, setLinking] = useState(false)
  const set = (id: string, patch: Partial<AgentShare>) => onChange(value.map(s => (s.id === id ? { ...s, ...patch } : s)))
  const add = (shares: Omit<AgentShare, 'id' | 'when'>[]) => onChange([...value, ...shares.map(s => ({ ...s, id: crypto.randomUUID(), when: '' }))])
  return (
    <div className="space-y-3">
      {!value.length && !linking && <p className="text-pretty text-muted-foreground">Nothing yet. For example a price list for when they ask what it costs, or a video that shows the first steps.</p>}
      {value.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {value.map(s => {
            const gone = !!s.fileId && !!files && !files.some(f => f.id === s.fileId), Icon = s.fileId ? FileText : Link2
            return (
              <li key={s.id} className="flex items-start gap-3 px-3 py-2.5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground/80"><Icon className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1"><NameInput value={s.title} label="Name" onSave={title => set(s.id, { title })} className="-ml-2 h-7 font-medium" />{s.url && <Button size="icon-xs" variant="ghost" asChild className="text-muted-foreground"><a href={s.url} target="_blank" rel="noreferrer" aria-label={`Open ${s.title}`} title={s.url}><ExternalLink /></a></Button>}<Button size="icon-xs" variant="ghost" aria-label={`Remove ${s.title}`} title="Remove" className="text-muted-foreground" onClick={() => onChange(value.filter(x => x.id !== s.id))}><Trash2 /></Button></div>
                  {gone ? <p className="text-[13px] text-destructive">This file was deleted, so it cannot be shared any more.</p> : <When value={s.when} onSave={when => set(s.id, { when })} />}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {linking ? <AddUrl onCancel={() => setLinking(false)} onAdd={s => { add([s]); setLinking(false) }} /> : <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" className="font-normal" onClick={() => setPicking(true)}><Plus />File</Button><Button size="sm" variant="outline" className="font-normal" onClick={() => setLinking(true)}><Plus />Link</Button></div>}
      {/* What was sent in a message goes when that conversation goes, so only files of your own can be picked. */}
      <FilePicker open={picking} onOpenChange={setPicking} title="Files it may share" verb="Add" fits={f => !f.messageId} onPick={rows => add(rows.filter(f => !value.some(s => s.fileId === f.id)).map(f => ({ title: f.name.replace(/\.\w+$/, ''), fileId: f.id })))} />
    </div>
  )
}
function When({ value, onSave }: { value: string; onSave: (when: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return <TextareaAutosize aria-label="When to share it" placeholder="When should it go out? For example: when they ask what it costs" value={draft ?? value} onChange={e => setDraft(e.target.value.replace(/\n/g, ' '))} onBlur={() => { if (draft !== null && draft.trim() !== value) onSave(draft.trim()); setDraft(null) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} className="-ml-2 block w-[calc(100%+0.5rem)] resize-none rounded-md border border-transparent bg-transparent px-2 py-0.5 text-[13px] text-muted-foreground outline-none hover:border-input focus-visible:border-ring focus-visible:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50" />
}
function AddUrl({ onAdd, onCancel }: { onAdd: (s: { title: string; url: string }) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(''), [text, setText] = useState('')
  const url = URL.parse(/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`), fine = !!url && url.hostname.includes('.')
  return (
    <form className="space-y-2 rounded-lg border p-3" onKeyDown={e => { if (e.key === 'Escape') onCancel() }} onSubmit={e => { e.preventDefault(); if (fine) onAdd({ title: title.trim() || url.hostname.replace(/^www\./, ''), url: url.href }) }}>
      <div className="grid gap-2 @md:grid-cols-[1fr_1.5fr]"><Input autoFocus aria-label="Name of the link" placeholder="Name, such as Demo video" value={title} onChange={e => setTitle(e.target.value)} /><Input aria-label="Web address" inputMode="url" placeholder="https://" value={text} onChange={e => setText(e.target.value)} /></div>
      <div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button><Button type="submit" size="sm" variant="outline" disabled={!fine}>Add link</Button></div>
    </form>
  )
}
