import { ArrowUp, Brain, Eye, Mic, Paperclip, Square, Volume2, VolumeX, X, Zap } from 'lucide-react'
import { useRef, type Ref } from 'react'
import TextareaAutosize from 'react-textarea-autosize'
import { AI_EFFORTS, EFFORT_LABELS, NO_GIFS, type AiEffort, type Model, type ModelChoice, type ModelsView } from '@shared/models'
import { BrandLogo } from '@/components/app/brand-logo'
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentGroup, AttachmentMedia, AttachmentTitle } from '@/components/ui/attachment'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { iconOf, kindOf } from '@/features/files/files'
import { insteadOf, resolve, shortName, useModels } from '@/features/models/data'
import { ModelPicker } from '@/features/models/picker'
import { fileSize } from '@/lib/format'
import { cn } from '@/lib/utils'
import { addFiles, dropFile } from './add-files'
import { draftOf, setDraft, useChatEffort, useChatModel, useChatSpeed, useDraft } from './store'
import { canDictate, canSpeak, stopSpeaking, useVoiceDictation } from './voice'

type Props = {
  threadId: string | null
  /** The answer that is being written now, or 'starting' before it has a name. */
  running?: string
  onSend: () => void
  onStop: () => void
  /** What is on screen and goes along, or null when that was taken out. Undefined where there is no screen beside it. */
  about?: string | null
  onAbout?: (on: boolean) => void
  /** Up in an empty box changes the last question. */
  onEditLast?: () => void
  /** Read assistant answers aloud automatically. */
  autoSpeak?: boolean
  onAutoSpeak?: (on: boolean) => void
  placeholder: string
  big?: boolean
  ref?: Ref<HTMLTextAreaElement>
}
const SHORT_EFFORT: Record<AiEffort, string> = { off: 'Off', minimal: 'Min', low: 'Low', medium: 'Med', high: 'High', xhigh: 'Max' }
export function Composer({ threadId, running, onSend, onStop, about, onAbout, onEditLast, autoSpeak, onAutoSpeak, placeholder, big, ref }: Props) {
  const { text, files } = useDraft(threadId)
  const [model, setModel] = useChatModel(threadId)
  const [effort, setEffort] = useChatEffort(threadId)
  const [speed, setSpeed] = useChatSpeed(threadId)
  const picker = useRef<HTMLInputElement>(null)
  const { data: view } = useModels(), chosen = resolve(view, model), now = chosen.model, pictures = files.filter(f => !f.error && kindOf(f) === 'image'), gif = pictures.some(f => f.mime === 'image/gif'), blind = now && pictures.length > 0 && !seesAll(now, gif) ? now : null
  const waiting = files.some(f => !f.row && !f.error), ready = !waiting && !blind && (!!text.trim() || files.some(f => f.row))
  const voice = useVoiceDictation({ getText: () => draftOf(threadId).text, setText: next => setDraft(threadId, { text: next }) })
  const hasThinking = !!now?.efforts?.length
  const hasFast = !!now?.fast && chosen.state?.mode !== 'signin'
  const submit = () => { if (!ready) return; voice.stop(false); onSend() }
  return (
    <form onSubmit={e => { e.preventDefault(); submit() }}
      className="rounded-xl border bg-card shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20">
      {files.length > 0 && (
        <AttachmentGroup className="gap-2 px-2 pt-2 pb-0">
          {files.map(f => {
            const Icon = iconOf(f)
            return (
              <Attachment key={f.key} size="sm" state={f.error ? 'error' : f.row ? 'done' : 'uploading'} className="max-w-56">
                <AttachmentMedia variant={f.preview ? 'image' : 'icon'}>{f.preview ? <img src={f.preview} alt="" /> : <Icon />}</AttachmentMedia>
                <AttachmentContent><AttachmentTitle title={f.name}>{f.name}</AttachmentTitle><AttachmentDescription title={f.error}>{f.error ?? (f.row ? fileSize(f.row.size) : 'Adding')}</AttachmentDescription></AttachmentContent>
                <AttachmentActions className="pr-1"><AttachmentAction type="button" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => dropFile(threadId, f)}><X /></AttachmentAction></AttachmentActions>
              </Attachment>
            )
          })}
        </AttachmentGroup>
      )}
      {blind && <CannotSee view={view!} model={blind} gif={gif} onSwitch={setModel} />}
      <TextareaAutosize ref={ref} data-ask-box minRows={big ? 2 : 1} maxRows={12} aria-label="Ask AI" placeholder={placeholder} value={text} onChange={e => setDraft(threadId, { text: e.target.value })}
        onPaste={e => { const pasted = [...e.clipboardData.files]; if (pasted.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); addFiles(threadId, pasted) } }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
          if (e.key === 'ArrowUp' && !text && onEditLast) { e.preventDefault(); onEditLast() }
        }}
        className={cn('block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-base leading-relaxed outline-none placeholder:text-muted-foreground md:text-sm', big && 'md:text-[15px]')} />
      <div className="flex flex-wrap items-center gap-1 p-1.5">
        <input ref={picker} type="file" multiple hidden aria-label="Choose files" onChange={e => { addFiles(threadId, [...e.target.files ?? []]); e.target.value = '' }} />
        <Button type="button" variant="ghost" size="icon-sm" className="shrink-0 rounded-lg text-muted-foreground" aria-label="Add files" title="Add pictures, PDF, Word, CSV or text files" onClick={() => picker.current?.click()}><Paperclip /></Button>
        {canDictate() && (
          <Button type="button" variant={voice.state === 'listening' ? 'secondary' : 'ghost'} size="icon-sm" disabled={voice.state === 'transcribing'}
            className={cn('shrink-0 rounded-lg text-muted-foreground', voice.state === 'listening' && 'text-destructive')}
            aria-label={voice.state === 'listening' ? 'Stop voice dictation' : voice.state === 'transcribing' ? 'Transcribing voice' : 'Dictate with voice'}
            aria-pressed={voice.state === 'listening'}
            title={voice.state === 'listening' ? 'Stop listening' : voice.state === 'transcribing' ? 'Transcribing…' : 'Dictate with voice'}
            onClick={voice.toggle}>
            {voice.state === 'transcribing' ? <Spinner /> : voice.state === 'listening' ? <Square className="size-3 fill-current" /> : <Mic />}
          </Button>
        )}
        {onAutoSpeak && canSpeak() && (
          <Button type="button" variant="ghost" size="icon-sm"
            className={cn('shrink-0 rounded-lg text-muted-foreground', autoSpeak && 'text-brand')}
            aria-label={autoSpeak ? 'Turn off spoken replies' : 'Read replies aloud'}
            aria-pressed={!!autoSpeak}
            title={autoSpeak ? 'Spoken replies on' : 'Read replies aloud'}
            onClick={() => { if (autoSpeak) stopSpeaking(); onAutoSpeak(!autoSpeak) }}>
            {autoSpeak ? <Volume2 /> : <VolumeX />}
          </Button>
        )}
        {about ? (
          <span className="flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-muted pr-0.5 pl-2 text-xs text-muted-foreground" title={`AI can see what is on your screen: ${about}`}>
            <Eye className="size-3.5 shrink-0" /><span className="truncate">{about}</span>
            <Button type="button" variant="ghost" size="icon-xs" className="size-5 shrink-0" aria-label={`Leave out what is on screen: ${about}`} title="Leave out what is on screen" onClick={() => onAbout?.(false)}><X /></Button>
          </span>
        ) : about === null && <Button type="button" variant="ghost" size="xs" className="min-w-0 font-normal text-muted-foreground" title="Let AI see what is on your screen" onClick={() => onAbout?.(true)}><Eye /><span className="truncate">Add screen</span></Button>}
        <div className="ml-auto flex min-w-0 items-center gap-0.5">
          {hasThinking && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className={cn('gap-1 rounded-lg px-2 font-normal text-muted-foreground', effort !== 'low' && 'text-foreground')}
                  aria-label={`Thinking effort: ${EFFORT_LABELS[effort]}`} title={`Thinking effort: ${EFFORT_LABELS[effort]}`}>
                  <Brain className="size-3.5" /><span className="hidden text-xs sm:inline">{SHORT_EFFORT[effort]}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={effort} onValueChange={v => setEffort(v as AiEffort)}>
                  {AI_EFFORTS.map(level => <DropdownMenuRadioItem key={level} value={level}>{EFFORT_LABELS[level]}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {hasFast && (
            <Button type="button" variant="ghost" size="icon-sm" className={cn('shrink-0 rounded-lg text-muted-foreground', speed === 'fast' && 'text-brand')}
              aria-label={speed === 'fast' ? 'Speed: Fast (click for standard)' : 'Speed: Standard (click for fast)'}
              aria-pressed={speed === 'fast'}
              title={speed === 'fast' ? 'Fast speed on' : 'Switch to fast speed'}
              onClick={() => setSpeed(speed === 'fast' ? 'standard' : 'fast')}>
              <Zap className="size-3.5" />
            </Button>
          )}
          <ModelPicker look="quiet" value={model} onChange={setModel} follows={['smart']} />
          {running ? <Button type="button" size="icon-sm" variant="outline" className="shrink-0 rounded-lg" aria-label="Stop" title="Stop" disabled={running === 'starting'} onClick={onStop}><Square className="size-3 fill-current" /></Button>
            : <Button type="submit" size="icon-sm" className="shrink-0 rounded-lg" aria-label="Send" title={waiting ? 'Still adding files' : blind ? 'This model cannot see what you added' : 'Send'} disabled={!ready}><ArrowUp /></Button>}
        </div>
      </div>
    </form>
  )
}
const seesAll = (m: Model, gif: boolean) => m.can.pictures && !(gif && NO_GIFS.includes(m.company))
/** Said while the question is being written, and not found out from the answer. */
function CannotSee({ view, model, gif, onSwitch }: { view: ModelsView; model: Model; gif: boolean; onSwitch: (choice: ModelChoice) => void }) {
  const sees = view.models.find(x => x.company === model.company && x.top && x.can.tools && seesAll(x, gif)) ?? insteadOf(view, { company: model.company, model: model.id }).find(x => seesAll(x, gif)), what = model.can.pictures ? 'GIF pictures. Save it as PNG or JPG' : 'pictures. Take them out'
  return <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 pt-2.5 text-[13px] text-pretty text-muted-foreground"><span className="min-w-40 flex-1">{shortName(model)} cannot see {what}{sees ? ', or use another model' : ' first'}.</span>{sees && <Button type="button" size="xs" variant="outline" onClick={() => onSwitch(sees.id)}><BrandLogo brand={sees.company} className="size-3.5" />Use {shortName(sees)}</Button>}</p>
}
