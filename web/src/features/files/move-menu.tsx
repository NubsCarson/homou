import { Check, FolderClosed, FolderPlus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { FileRow } from '@shared/types'
import { byName } from '@shared/words'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { usePref } from '@/lib/queries'
import { folderOf, FROM_MESSAGES, GENERAL, patchFile, useFiles } from './files'

/** Folder names. Kept on their own as well as on the files, so an empty folder does not vanish. */
export function useFolders() {
  const { rows } = useFiles()
  const [saved, setSaved] = usePref<string[]>('file_folders', [])
  const used = (rows ?? []).filter(f => !f.messageId).map(folderOf)
  const names = [GENERAL, ...[...new Set([...saved, ...used])].filter(n => n !== GENERAL).sort(byName)]
  /** Returns the name to use, or null when it is taken by something built in. */
  const add = (name: string) => {
    const clean = name.trim().slice(0, 80)
    if (!clean || clean.toLowerCase() === FROM_MESSAGES.toLowerCase()) return null
    const existing = names.find(n => n.toLowerCase() === clean.toLowerCase())
    if (!existing) setSaved([...saved, clean])
    return existing ?? clean
  }
  return { names, saved, setSaved, add }
}

export function MoveMenu({ file, children, open, onOpenChange }: { file: FileRow; children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(false)
  const [search, setSearch] = useState('')
  const { names, add } = useFolders()
  const setOpen = (o: boolean) => { setOwn(o); onOpenChange?.(o); if (!o) setSearch('') }
  const move = (name: string | null) => { if (name && name !== folderOf(file)) void patchFile(file.id, { folder: name }); setOpen(false) }
  const typed = search.trim()
  return (
    <Popover open={open ?? own} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-60 p-0" align="start" onClick={e => e.stopPropagation()}>
        <Command>
          <CommandInput placeholder="Find or name a folder" value={search} onValueChange={setSearch} />
          <CommandList><CommandGroup>
            {names.map(n => <CommandItem key={n} value={n} onSelect={() => move(n)}><FolderClosed /><span className="truncate">{n}</span>{n === folderOf(file) && <Check className="ml-auto" />}</CommandItem>)}
            {typed && !names.some(n => n.toLowerCase() === typed.toLowerCase()) && <CommandItem value={`new ${typed}`} onSelect={() => move(add(typed))}><FolderPlus />New folder "{typed}"</CommandItem>}
          </CommandGroup></CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
