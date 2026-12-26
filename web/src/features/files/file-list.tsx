import { Download, Ellipsis, Eye, Paperclip, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { FileRow } from '@shared/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { narrowest, type Links } from '@/features/tasks/tasks'
import { dayLabel, fileSize } from '@/lib/format'
import { useMine } from '@/features/records/assign'
import { DropZone, FileThumb, UploadButton, UploadProgress } from './file-parts'
import { FilePreview } from './file-preview'
import { downloadUrl, removeFile, useFiles } from './files'

/** Files of one contact, company or opportunity, including anything sent or received in messages. */
export function FileList(links: Links) {
  const { rows, isPending } = useFiles(narrowest(links))
  const [openId, setOpenId] = useState<string | null>(null), mine = useMine()
  const row = (f: FileRow) => (
    <li key={f.id} className="group/file flex items-center gap-1 rounded-md hover:bg-muted">
      <button type="button" onClick={() => setOpenId(f.id)} className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <FileThumb file={f} className="size-9" />
        <span className="min-w-0"><span className="block truncate">{f.name}</span><span className="block truncate text-xs text-muted-foreground tabular-nums">{fileSize(f.size)} · {dayLabel(f.createdAt)}{f.messageId && ' · from a message'}</span></span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`More for ${f.name}`} className="text-muted-foreground md:opacity-0 pointer-coarse:opacity-100 md:group-hover/file:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100"><Ellipsis /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpenId(f.id)}><Eye />Open</DropdownMenuItem>
          <DropdownMenuItem asChild><a href={downloadUrl(f)} download={f.name}><Download />Download</a></DropdownMenuItem>
          {mine(f.memberId) && <DropdownMenuItem variant="destructive" onSelect={() => removeFile(f.id, `${f.name} deleted`)}><Trash2 />Delete</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  )
  return (
    <DropZone target={links} className="min-h-24">
      <UploadProgress target={links} />
      {isPending ? <div className="space-y-2"><Skeleton className="h-11" /><Skeleton className="h-11" /></div> : rows?.length ? <ul className="-mx-2">{rows.map(row)}</ul> : <p className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground"><Paperclip className="size-4" />No files yet. Drop one here.</p>}
      <UploadButton target={links} variant="ghost" size="sm" className="mt-1 -ml-2 text-muted-foreground">Upload files</UploadButton>
      <FilePreview files={rows ?? []} openId={openId} onOpen={setOpenId} />
    </DropZone>
  )
}
