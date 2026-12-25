import { useState } from 'react'
import type { ChangeCheck, Check } from '@shared/campaigns'
import type { WorkflowSummary } from '@shared/views'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { plural } from '@/lib/format'
import { useChanges, useCheck } from './data'
import { MissingNotes } from './needs'
import { people } from './people-data'
import { isList } from './state'

export type How = { practice?: boolean; people?: 'move' | 'stay'; finished?: boolean }
const both = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)
/** "12 texts and 3 tasks", or null when nothing was held back. */
export function dueText({ texts, tasks, other }: Check['due']) {
  const all = [texts && plural(texts, 'text'), tasks && plural(tasks, 'task'), other && plural(other, 'other step')].filter(x => typeof x === 'string')
  return all.length ? both(all) : null
}
/** What a change does to the people who are in the middle, one line per step it is about. */
export const changeLines = (c: Pick<ChangeCheck, 'gone' | 'past'>): string[] => [
  ...c.gone.filter(g => g.people).map(g => `${people(g.people)} ${g.people === 1 ? 'stands' : 'stand'} at "${g.name}", which you deleted. ${g.people === 1 ? 'That person goes' : 'They go'} on to ${g.next ?? 'the end'}.`),
  ...[...Map.groupBy(c.past.filter(p => p.people), p => p.people)].map(([n, steps]) => `${people(n)} ${n === 1 ? 'is' : 'are'} past ${both(steps.map(s => `"${s.name}"`))} already and ${n === 1 ? 'does' : 'do'} not get ${steps.length === 1 ? 'it' : 'them'}.`),
]

/** Before steps that were changed count, or before it carries on after a pause: who gets the changes, and what goes out at once. */
export function MakeLive({ workflow: w, onGo, onClose }: { workflow: WorkflowSummary; onGo: (how: How) => Promise<boolean>; onClose: () => void }) {
  const paused = w.status === 'paused', ask = w.hasUnpublishedChanges, { data: changes, error } = useChanges(w.id, ask), { data: check } = useCheck(w.id, w.practice, paused)
  const [who, setWho] = useState<'move' | 'stay'>(isList(w) ? 'move' : 'stay'), [finished, setFinished] = useState(false), [busy, setBusy] = useState(false)
  const due = paused && check ? dueText(check.due) : null, lines = who === 'move' && changes ? changeLines(changes) : [], inIt = changes?.people ?? 0
  const go = async () => { setBusy(true); if (await onGo(ask ? { people: who, ...(who === 'move' && finished && { finished }) } : {})) onClose(); setBusy(false) }
  return (
    <>
      <DialogHeader><DialogTitle>{paused ? `Carry on with "${w.name}"?` : 'Make your changes live?'}</DialogTitle><DialogDescription>{paused ? (due ? `While it was paused, ${due} came due. They happen at once.` : 'Everyone goes on from where they are.') : ask && !changes && !error ? 'Looking at who is in it.' : inIt ? `${people(inIt)} ${inIt === 1 ? 'is' : 'are'} in it right now.` : 'New people get the changed steps.'}{paused && ask && ' You also changed some steps.'}</DialogDescription></DialogHeader>
      {ask && (error ? <p className="text-[13px] text-muted-foreground">{error.message}</p> : !changes ? <Skeleton className="h-20" /> : (inIt > 0 || changes.finished > 0) && (
        <div className="space-y-4">
          {inIt > 0 && (
            <RadioGroup aria-label="Who gets the changes" value={who} onValueChange={v => setWho(v as 'move' | 'stay')} className="gap-2.5">
              <label className="flex cursor-pointer items-start gap-2.5"><RadioGroupItem value="move" className="mt-0.5" /><span>Also for the {people(inIt)} in it<span className="block text-[13px] text-pretty text-muted-foreground">Nobody gets an email twice.</span></span></label>
              <label className="flex cursor-pointer items-start gap-2.5"><RadioGroupItem value="stay" className="mt-0.5" /><span>Only for new people<span className="block text-[13px] text-pretty text-muted-foreground">Whoever is in it finishes the way it was.</span></span></label>
            </RadioGroup>
          )}
          {lines.length > 0 && <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border bg-muted/30 px-3 py-2.5 text-[13px]">{lines.map(l => <li key={l} className="text-pretty">{l}</li>)}</ul>}
          {changes.finished > 0 && (who === 'move' || !inIt) && <label className="flex cursor-pointer items-start gap-2.5"><Checkbox checked={finished} onCheckedChange={v => { setFinished(v === true); if (v) setWho('move') }} className="mt-0.5" /><span>Also for the {people(changes.finished)} who {changes.finished === 1 ? 'is' : 'are'} through<span className="block text-[13px] text-pretty text-muted-foreground">They go on with what comes after their last step.</span></span></label>}
        </div>
      ))}
      {!w.practice && <MissingNotes graph={w.draft} />}
      <DialogFooter><Button variant="outline" onClick={onClose}>Not yet</Button><Button disabled={busy || (ask && !changes && !error)} onClick={() => void go()}>{busy && <Spinner />}{paused ? 'Carry on' : 'Make changes live'}</Button></DialogFooter>
    </>
  )
}
