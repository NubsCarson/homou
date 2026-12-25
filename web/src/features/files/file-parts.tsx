import { Upload as UploadIcon, X } from 'lucide-react'
import { useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { FileRow } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { fileUrl, iconOf, kindOf, uploadFiles, useUploads, type FileLinks } from './files'

export function FileThumb({ file, className }: { file: FileRow; className?: string }) {
  const [broken, setBroken] = useState(false)
  const Icon = iconOf(file)
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground', className)}>
      {kindOf(file) === 'image' && !broken ? <img src={fileUrl(file)} alt="" loading="lazy" draggable={false} className="size-full object-cover" onError={() => setBroken(true)} /> : <Icon className="size-[45%] max-h-8 max-w-8" strokeWidth={1.5} />}
    </span>
  )
}

type Target = FileLinks & { folder?: string }
/** Accepts files dragged in from the computer. */
export function DropZone({ target, onUploaded, children, className, hint = 'Drop to upload' }: { target: Target; onUploaded?: (files: FileRow[]) => void; children: ReactNode; className?: string; hint?: string }) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  // A dialog's events also reach the page it was opened from, which may take files too. This one is taken here.
  const has = (e: React.DragEvent) => { const files = e.dataTransfer.types.includes('Files'); if (files) e.stopPropagation(); return files }
  const leave = () => { depth.current = 0; setOver(false) }
  return (
    <div className={cn('relative', className)}
      onDragEnter={e => { if (has(e)) { depth.current++; setOver(true) } }} onDragLeave={e => { if (has(e) && --depth.current <= 0) leave() }} onDragOver={e => { if (has(e)) e.preventDefault() }}
      onDrop={e => { if (!has(e)) return; e.preventDefault(); leave(); void uploadFiles(e.dataTransfer.files, target).then(rows => { if (rows.length) onUploaded?.(rows) }) }}>
      {children}
      {over && <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-lg border-2 border-dashed border-brand bg-background/80"><span className="flex items-center gap-2 font-medium text-brand"><UploadIcon className="size-4" />{hint}</span></div>}
    </div>
  )
}
export function UploadButton({ target, onUploaded, children, ...props }: { target: Target; onUploaded?: (files: FileRow[]) => void } & Omit<ComponentProps<typeof Button>, 'onClick'>) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" multiple hidden aria-label="Choose files to upload" onChange={async e => { const files = [...e.target.files ?? []]; e.target.value = ''; const rows = await uploadFiles(files, target); if (rows.length) onUploaded?.(rows) }} />
      <Button {...props} onClick={() => input.current?.click()}><UploadIcon />{children}</Button>
    </>
  )
}
/** Progress of uploads going to the same place as this list. */
export function UploadProgress({ target }: { target: Target }) {
  const mine = useUploads().filter(u => (['contactId', 'companyId', 'opportunityId'] as const).every(k => u.links[k] === target[k]))
  if (!mine.length) return null
  return (
    <ul aria-label="Uploads" className="mb-3 divide-y rounded-lg border">
      {mine.map(u => (
        <li key={u.key} className="flex h-10 items-center gap-3 px-3 text-[13px]">
          <span className="min-w-0 flex-1 truncate">{u.name}</span>
          {u.error ? <><span className="truncate text-destructive">{u.error}</span><Button variant="outline" size="xs" onClick={u.retry}>Try again</Button></> : <><Progress value={u.percent} aria-label={`Uploading ${u.name}`} className="h-1 w-24 bg-muted" /><span className="w-9 text-right text-muted-foreground tabular-nums">{u.percent}%</span></>}
          {u.error && <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={u.dismiss}><X /></Button>}
        </li>
      ))}
    </ul>
  )
}
