import { MessageCircleX, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import type { ModelChoice } from '@shared/models'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from '@/components/ui/message-scroller'
import { Skeleton } from '@/components/ui/skeleton'
import { useAiConnected } from '@/features/ai/data'
import { AiNotice, NOT_CONNECTED } from '@/features/ai/notice'
import { answeredBy, brokenAt, useModels } from '@/features/models/data'
import { useOnline } from '@/features/needs/sleep'
import { dateTime } from '@/lib/format'
import { usePref } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { addFiles } from './add-files'
import { Composer } from './composer'
import { ask, draftOf, keyOf, setDraft, stop, useChatEffort, useChatModel, useChatSpeed, useLive, useScreenInfo, useThread } from './store'
import { Answer, Question } from './turn'
import { speakText, stopSpeaking } from './voice'

type Props = {
  threadId: string | null
  /** A first question starts a chat of its own. */
  onThread: (id: string | null) => void
  /** The address of the screen beside the chat, which goes along with a question. */
  path?: string
  /** A click on a link inside the CRM. Answering true means it has been dealt with. */
  onNavigate: (href: string) => boolean | void
  /** Room for a page of its own: a comfortable reading width, and the box in the middle at the start. */
  page?: boolean
  start: ReactNode
}
/** A whole chat, the same on its own page and in the panel beside your work. */
export function Conversation({ threadId, onThread, path, onNavigate, page, start }: Props) {
  const connected = useAiConnected(), [model] = useChatModel(threadId), [effort] = useChatEffort(threadId), [speed] = useChatSpeed(threadId), { data: view } = useModels(), online = useOnline()
  const [autoSpeak, setAutoSpeak] = usePref('ai_voice_replies', false)
  const { data: saved, error, refetch } = useThread(threadId), live = useLive(threadId)
  // Taken out for this screen only. The next one goes along again.
  const [without, setWithout] = useState<string | null>(null)
  const seen = path && without !== path ? path : null
  const { data: info } = useScreenInfo(path ?? '/chat')
  const [editing, setEditing] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null), spokenRef = useRef<string | null>(null), wasLiveRef = useRef<string | null>(null)
  // While a question is being sent it is here twice, and the one it takes the place of is on its way out.
  const runs = (saved ?? []).filter(r => r.id !== live?.runId && r.id !== live?.replaces && !(live && !live.runId && !live.problem && r.status === 'running'))
  const running = live ? (live.problem ? undefined : live.runId ?? 'starting') : runs.find(r => r.status === 'running')?.id
  const empty = !live && !runs.length && (!threadId || !!saved), gone = !!threadId && !!saved && empty
  const ideas = (info?.ideas ?? []).slice(0, page ? 4 : 3)

  const send = useCallback((text: string, more: { files?: NonNullable<Parameters<typeof ask>[1]['files']>; replaces?: string; model?: ModelChoice } = {}) => {
    stopSpeaking()
    const id = ask(threadId, { text, model, effort, speed, path: seen ?? undefined, ...more })
    if (id && id !== threadId) onThread(id)
    return !!id
  }, [threadId, model, effort, speed, seen, onThread])
  const pick = (text: string) => { if (!send(text)) setDraft(threadId, { text }) }
  const sendDraft = () => {
    if (running) return
    const draft = draftOf(threadId), files = draft.files.flatMap(f => f.row ?? [])
    if (send(draft.text.trim(), { files })) setDraft(threadId, { text: '', files: [] })
  }
  const last = runs.at(-1), latest = live ? { id: live.runId, prompt: live.prompt, files: live.files } : last && { id: last.id, prompt: last.prompt, files: last.files ?? [] }
  const again = (text: string, model?: ModelChoice) => { if (latest && !running) send(text, { files: latest.files, replaces: latest.id, ...(model && { model }) }) }
  // One function for good, so the answers above are not drawn again with every word.
  const repeat = useRef((_model?: ModelChoice) => {})
  // Only this chat moves to another model when one fails. New ones start as before.
  repeat.current = model => again(latest?.prompt ?? '', model)
  const retry = useCallback(() => repeat.current(), []), retryWith = useCallback((model: ModelChoice) => repeat.current(model), [])

  useEffect(() => { setEditing(null); if (matchMedia('(pointer: fine)').matches) box.current?.focus({ preventScroll: true }) }, [threadId])

  // Speak newly finished replies when spoken replies are switched on.
  useEffect(() => {
    if (live?.runId) wasLiveRef.current = live.runId
    const finished = !live && last && last.id === wasLiveRef.current && last.status !== 'running' && last.output
    if (autoSpeak && finished && spokenRef.current !== last.id) {
      spokenRef.current = last.id
      void speakText(last.output!, { online })
    }
  }, [autoSpeak, live, last, online])
  useEffect(() => () => stopSpeaking(), [])

  // The panel remembers a chat that was deleted since. It just starts a new one.
  useEffect(() => { if (gone && !page) onThread(null) }, [gone, page, onThread])

  // Files can be dropped anywhere on the chat.
  const [over, setOver] = useState(false), depth = useRef(0)
  const hasFiles = (e: DragEvent) => connected !== false && e.dataTransfer.types.includes('Files')
  const leave = () => { depth.current = 0; setOver(false) }

  const column = cn('w-full', page && empty && 'mx-auto max-w-3xl')
  const turns = [
    ...runs.map(r => ({ key: keyOf(r), id: r.id, prompt: r.prompt, files: r.files ?? [], steps: r.steps, text: r.status === 'running' ? '' : r.output ?? '', working: r.status === 'running', live: false, note: [answeredBy(view, r.model), dateTime(r.createdAt)].filter(Boolean).join(', '), problem: r.status === 'failed' ? { code: r.error === 'Stopped' ? 'stopped' : 'failed', message: r.error ?? '', data: brokenAt(view, r.model) } : undefined })),
    ...(live ? [{ key: live.key, id: live.runId, prompt: live.prompt, files: live.files, steps: live.steps, text: live.text, working: !live.problem, live: true, note: undefined, problem: live.problem }] : []),
  ]
  return (
    <div className="relative flex min-h-0 flex-1 flex-col" onDragEnter={e => { if (hasFiles(e)) { depth.current++; setOver(true) } }} onDragLeave={e => { if (hasFiles(e) && --depth.current <= 0) leave() }} onDragOver={e => { if (hasFiles(e)) e.preventDefault() }}
      onDrop={e => { if (!hasFiles(e)) return; e.preventDefault(); leave(); addFiles(threadId, [...e.dataTransfer.files]) }}>
      {gone ? <EmptyState icon={MessageCircleX} title="This chat is not here any more" description="It was deleted, or the link is not complete."><Button variant="outline" onClick={() => onThread(null)}>Start a new chat</Button></EmptyState>
        : error && !live ? <EmptyState icon={MessageCircleX} title="This chat did not load" description={error.message}><Button variant="outline" onClick={() => void refetch()}>Try again</Button></EmptyState>
        : empty ? <div className={cn('flex min-h-0 flex-1 flex-col justify-end overflow-y-auto p-4', page && 'pb-6')}><div className={column}>{start}{!page && connected && <Ideas ideas={ideas} onPick={pick} className="mt-3 flex-col items-start" />}</div></div>
        : !turns.length ? <div className="min-h-0 flex-1 overflow-hidden p-4 md:py-6"><div className={cn(column, 'animate-in space-y-6 delay-200 duration-200 fill-mode-both fade-in')}><Skeleton className="ml-auto h-9 w-2/5 max-w-[38rem] rounded-xl" /><div className="max-w-3xl space-y-2.5"><Skeleton className="h-4 w-11/12" /><Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-3/5" /></div></div></div>
        : (
          <MessageScrollerProvider key={threadId} autoScroll defaultScrollPosition="last-anchor" scrollPreviousItemPeek={24}>
            <MessageScroller className="flex-1">
              {/* It hides itself until it has scrolled, which would show as an empty frame. By then it has scrolled already. */}
              <MessageScrollerViewport aria-label="Chat" className="overflow-x-hidden data-pending-scroll:visible">
                <MessageScrollerContent aria-busy={!!running} className={cn('gap-1 p-4', page && 'md:pt-6')}>
                  {turns.flatMap((t, i) => {
                    const lastOne = i === turns.length - 1
                    return [
                      <MessageScrollerItem key={`${t.key}-q`} messageId={`${t.key}-q`} scrollAnchor className={cn('[content-visibility:visible]', i > 0 && 'mt-3')}><Question prompt={t.prompt} files={t.files} editing={editing === t.key} setEditing={on => setEditing(on ? t.key : null)} onEdit={lastOne && !t.working ? text => again(text) : undefined} /></MessageScrollerItem>,
                      <MessageScrollerItem key={`${t.key}-a`} messageId={`${t.key}-a`} className="[content-visibility:visible]"><Answer steps={t.steps} text={t.text} working={t.working} live={t.live} problem={t.problem} last={lastOne} note={t.note} onNavigate={onNavigate} onRetry={retry} onSwitch={retryWith} /></MessageScrollerItem>,
                    ]
                  })}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton aria-label="Go to the end" title="Go to the end" className="rounded-full shadow-sm" />
            </MessageScroller>
          </MessageScrollerProvider>
        )}
      {!gone && (
        <div className={cn('shrink-0 px-3 pb-3', page && 'px-4 md:pb-4')}>
          <div className={column}>
            {connected === false ? <AiNotice problem={NOT_CONNECTED} use="ask questions and hand over work" className="rounded-lg border p-3" />
              : <Composer ref={box} threadId={threadId} running={running} onSend={sendDraft} onStop={() => { if (running && running !== 'starting') stop(running) }} onEditLast={turns.length && !running ? () => setEditing(turns.at(-1)!.key) : undefined}
                autoSpeak={autoSpeak} onAutoSpeak={setAutoSpeak}
                about={path ? (seen ? info?.label || undefined : null) : undefined} onAbout={on => setWithout(on ? null : path ?? null)} big={page && empty} placeholder={empty ? 'Ask anything, or say what needs doing' : 'Ask something else'} />}
          </div>
        </div>
      )}
      {page && empty && !gone && <div className="min-h-0 flex-[1.4] overflow-y-auto px-4 pb-4">{connected && <Ideas ideas={ideas} onPick={pick} className={cn(column, 'justify-center')} />}</div>}
      {over && <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-dashed border-brand bg-background/85"><span className="flex items-center gap-2 font-medium"><Upload className="size-4" />Drop to add to your question</span></div>}
    </div>
  )
}
function Ideas({ ideas, onPick, className }: { ideas: string[]; onPick: (text: string) => void; className?: string }) {
  return <div className={cn('flex flex-wrap gap-1.5', className)}>{ideas.map(idea => <Button key={idea} type="button" variant="outline" size="sm" className="h-auto min-h-8 max-w-full py-1.5 text-left font-normal whitespace-normal" onClick={() => onPick(idea)}>{idea}</Button>)}</div>
}
