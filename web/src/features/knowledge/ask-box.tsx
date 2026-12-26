import { CornerDownLeft, SearchCheck } from 'lucide-react'
import { useState } from 'react'
import type { KnowledgeHit } from '@shared/ai'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { KINDS, useSearch } from './data'

/** Shows what AI would find for a question, without asking AI. So you can tell whether something is missing. */
export function AskBox({ agentId, onOpen, className }: { agentId?: string; onOpen: (sourceId: string, path: string) => void; className?: string }) {
  const [text, setText] = useState(''), [asked, setAsked] = useState('')
  const { data: hits, error } = useSearch(asked, agentId)
  return (
    <section aria-label="Ask what it knows" className={cn('rounded-lg border p-4', className)}>
      <h3 className="flex items-center gap-1.5 font-medium"><SearchCheck className="size-4 text-brand" />Ask what it knows</h3>
      <p className="mb-3 text-[13px] text-pretty text-muted-foreground">Type a question a customer could ask. You see what AI finds for it, before it writes an answer.</p>
      <form className="flex max-w-2xl gap-2" onSubmit={e => { e.preventDefault(); setAsked(text.trim()) }}>
        <Input aria-label="Question" placeholder="Can I get my money back?" value={text} onChange={e => { setText(e.target.value); if (!e.target.value.trim()) setAsked('') }} />
        <Button type="submit" variant="outline" disabled={!text.trim()}>Look<CornerDownLeft /></Button>
      </form>
      {asked && (error ? <p className="mt-3 text-[13px] text-destructive">{error.message}</p> : !hits ? <Skeleton className="mt-3 h-24" />
        : !hits.length ? <p className="mt-3 text-pretty text-muted-foreground">Nothing fits that. AI would say it does not know, and pass it on to you. Add a note with the answer to change that.</p>
        : <ol className="mt-3 divide-y border-t">{hits.map((h, i) => <Hit key={`${h.sourceId} ${h.path} ${i}`} hit={h} words={asked} onOpen={() => onOpen(h.sourceId, h.path)} />)}</ol>)}
    </section>
  )
}
function Hit({ hit: h, words, onOpen }: { hit: KnowledgeHit; words: string; onOpen: () => void }) {
  const { icon: Icon } = KINDS[h.kind], [open, setOpen] = useState(false)
  const where = h.kind === 'link' ? h.path.replace(/^https?:\/\/(www\.)?/, '') : h.kind === 'repo' ? `${h.path}${h.line ? `, line ${h.line}` : ''}` : h.path && h.path !== h.title ? h.path : ''
  return (
    <li className="py-3 last:pb-0">
      <button type="button" onClick={onOpen} className="flex max-w-full items-center gap-2 rounded text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"><Icon className="size-4 shrink-0 text-muted-foreground" /><span className="truncate font-medium">{h.kind === 'repo' ? h.source : h.title}</span></button>
      {where && <p className="truncate pl-6 text-xs text-muted-foreground">{where}</p>}
      <p className={cn('mt-1 pl-6 text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground', !open && 'line-clamp-4', h.kind === 'repo' && 'font-mono text-xs')}><Marked text={open ? h.text : h.kind === 'repo' ? around(h.text, words) : around(h.text.replace(/^#+ /gm, '').replace(/\n{2,}/g, '\n').replace(`${h.title}\n`, ''), words)} words={words} /></p>
      {h.text.length > 320 && <button type="button" onClick={() => setOpen(!open)} className="mt-1 ml-6 rounded text-[13px] font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{open ? 'Show less' : 'Show all of it'}</button>}
    </li>
  )
}
const LITTLE = /^(the|and|for|are|can|how|what|when|where|who|why|you|your|with|this|that|does|did|get|has|have|was|will|not)$/i
const pattern = (words: string) => { const list = (words.match(/[\p{L}\p{N}_]{3,}/gu) ?? []).filter(w => !LITTLE.test(w)).map(w => w.slice(0, Math.max(4, w.length - 2))); return list.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${list.join('|')})[\\p{L}\\p{N}]*`, 'giu') : null }
/** Starts just before the first word that fits, so the four lines on screen show why it was found. */
function around(text: string, words: string) {
  const at = pattern(words)?.exec(text)?.index ?? 0
  if (at < 200) return text
  const from = text.lastIndexOf('\n', at - 40)
  return `… ${text.slice(at - from < 300 && from > 0 ? from + 1 : at - 80).trimStart()}`
}
function Marked({ text, words }: { text: string; words: string }) {
  const find = pattern(words)
  if (!find) return text
  const out = []
  let last = 0
  for (const m of text.matchAll(find)) { out.push(text.slice(last, m.index), <mark key={m.index} className="rounded-[3px] bg-brand-soft px-px text-foreground">{m[0]}</mark>); last = m.index + m[0].length }
  return <>{out}{text.slice(last)}</>
}
