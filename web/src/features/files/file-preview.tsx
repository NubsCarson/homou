import { ChevronLeft, ChevronRight, Download, FolderClosed, Trash2, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { FileRow } from '@shared/types'
import { FIRST_ID } from '@shared/team'
import { ContactPicker } from '@/components/app/contact'
import { PersonName, usePeople } from '@/components/app/person'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { dateTime, fileSize } from '@/lib/format'
import { useMine } from '@/features/records/assign'
import { downloadUrl, fileUrl, folderOf, iconOf, kindOf, patchFile, removeFile } from './files'
import { MoveMenu } from './move-menu'

/** One file, large, with its details. Arrow keys go to the next and previous file of the list it was opened from. */
export function FilePreview({ files, openId, onOpen }: { files: FileRow[]; openId: string | null; onOpen: (id: string | null) => void }) {
  const at = files.findIndex(f => f.id === openId)
  const file = files[at], team = usePeople().team.length > 0, mine = useMine()
  const step = (by: number) => { const next = files[at + by]; if (next) onOpen(next.id) }
  useEffect(() => {
    if (!file) return
    const onKey = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest('input,textarea,audio,video')) return; if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <Dialog open={!!file} onOpenChange={o => { if (!o) onOpen(null) }}>
      <DialogContent showCloseButton={false} onOpenAutoFocus={e => e.preventDefault()} className="flex h-[88svh] max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogDescription className="sr-only">File preview</DialogDescription>
        {file && (
          <>
            <header className="flex h-13 shrink-0 items-center gap-1 border-b pr-2 pl-4">
              <DialogTitle asChild><div className="min-w-0 flex-1 text-sm"><RenameInput key={file.id + file.name} file={file} /></div></DialogTitle>
              {files.length > 1 && <><Button variant="ghost" size="icon-sm" aria-label="Previous file" disabled={at === 0} onClick={() => step(-1)}><ChevronLeft /></Button><Button variant="ghost" size="icon-sm" aria-label="Next file" disabled={at === files.length - 1} onClick={() => step(1)}><ChevronRight /></Button></>}
              <Button variant="ghost" size="sm" asChild><a href={downloadUrl(file)} download={file.name}><Download /><span className="hidden sm:inline">Download</span></a></Button>
              <DialogClose asChild><Button variant="ghost" size="icon-sm" aria-label="Close"><X /></Button></DialogClose>
            </header>
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              <div className="grid min-h-0 flex-1 place-items-center overflow-auto bg-muted/40 p-4"><Body key={file.id} file={file} /></div>
              <aside className="shrink-0 space-y-3 border-t p-4 text-[13px] md:w-64 md:border-t-0 md:border-l">
                <Detail label="Folder">{file.messageId ? <span className="flex h-8 items-center gap-2 text-muted-foreground"><FolderClosed className="size-4" />{folderOf(file)}</span> : <MoveMenu file={file}><Button variant="outline" size="sm" className="w-full justify-start font-normal"><FolderClosed />{folderOf(file)}</Button></MoveMenu>}</Detail>
                <Detail label="Contact"><ContactPicker value={file.contactId} placeholder="Link a contact" className="h-8" onChange={(contactId, c) => void patchFile(file.id, { contactId }, { contactId, contactName: c?.name ?? null })} /></Detail>
                {team && !file.messageId && <Detail label="Added by"><span className="flex h-6 items-center"><PersonName id={file.memberId ?? FIRST_ID} full /></span></Detail>}
                <p className="text-muted-foreground tabular-nums">{fileSize(file.size)}<br />Added {dateTime(file.createdAt).replace(/^(Today|Yesterday)/, w => w.toLowerCase())}</p>
                {mine(file.memberId) && <Button variant="ghost" size="sm" className="-ml-2 text-destructive hover:text-destructive" onClick={() => { onOpen(files[at + 1]?.id ?? files[at - 1]?.id ?? null); removeFile(file.id, `${file.name} deleted`) }}><Trash2 />Delete</Button>}
              </aside>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
const Detail = ({ label, children }: { label: string; children: ReactNode }) => <div className="space-y-1"><p className="text-xs text-muted-foreground">{label}</p>{children}</div>

/** Edits the name and keeps the ending, so a rename cannot break the file type by accident. */
export function RenameInput({ file, autoFocus, onDone }: { file: FileRow; autoFocus?: boolean; onDone?: () => void }) {
  const dot = file.name.lastIndexOf('.'), ending = dot > 0 ? file.name.slice(dot) : ''
  const base = ending ? file.name.slice(0, dot) : file.name
  const [draft, setDraft] = useState(base)
  const save = () => { const next = draft.trim(); if (next && next !== base) void patchFile(file.id, { name: next + ending }); else setDraft(base); onDone?.() }
  return (
    <span className="flex min-w-0 items-baseline">
      <input aria-label="File name" autoFocus={autoFocus} value={draft} onFocus={e => { if (autoFocus) e.currentTarget.select() }} onClick={e => e.stopPropagation()} onChange={e => setDraft(e.target.value)} onBlur={save}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.nativeEvent.stopImmediatePropagation(); setDraft(base); onDone?.() } }}
        className="field-sizing-content -ml-1.5 max-w-full min-w-12 truncate rounded-md px-1.5 py-0.5 font-medium outline-none hover:bg-muted focus:bg-background focus:ring-[3px] focus:ring-ring/50" />
      {ending && <span className="-ml-1 shrink-0 text-muted-foreground">{ending}</span>}
    </span>
  )
}

function Body({ file }: { file: FileRow }) {
  const [broken, setBroken] = useState(false)
  const Icon = iconOf(file)
  const kind = broken ? 'other' : kindOf(file)
  if (kind === 'image') return <img src={fileUrl(file)} alt={file.name} className="max-h-full max-w-full rounded-md object-contain" onError={() => setBroken(true)} />
  if (kind === 'pdf') return <iframe src={fileUrl(file)} title={file.name} className="size-full rounded-md border bg-background" />
  if (kind === 'audio') return <audio src={fileUrl(file)} controls className="w-full max-w-md" onError={() => setBroken(true)} />
  if (kind === 'video') return <video src={fileUrl(file)} controls className="max-h-full max-w-full rounded-md" onError={() => setBroken(true)} />
  return (
    <div className="space-y-3 text-center">
      <Icon className="mx-auto size-12 text-muted-foreground" strokeWidth={1.25} />
      <p className="text-muted-foreground">{broken ? 'This file could not be shown.' : 'No preview for this kind of file.'}</p>
      <Button variant="outline" asChild><a href={downloadUrl(file)} download={file.name}><Download />Download</a></Button>
    </div>
  )
}
