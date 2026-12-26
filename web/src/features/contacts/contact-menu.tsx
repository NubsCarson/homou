import { Ellipsis, Merge, Trash2, UserRoundCheck, Zap } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ContactView } from '@shared/types'
import { Button } from '@/components/ui/button'
import { usePeople } from '@/components/app/person'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { FollowersDialog, FollowersIcon, useMay } from '@/features/records/assign'
import { AddPeopleDialog } from '@/features/workflows/add-people'
import { deleteContacts, moveToLeads } from './data'
import { MergeDialog } from './merge'

/** What is done less often to one person. `children` are more choices, on top. */
export function ContactMenu({ contact: c, children, onGone, defaultOpen, trigger }: { contact: ContactView; children?: ReactNode; onGone?: () => void; defaultOpen?: boolean; trigger?: ReactNode }) {
  const [dialog, setDialog] = useState<'merge' | 'automation' | 'followers' | null>(null), may = useMay(), team = usePeople().team.length > 0
  return (
    <>
      <DropdownMenu defaultOpen={defaultOpen}>
        <DropdownMenuTrigger asChild>{trigger ?? <Button variant="ghost" size="icon-sm" aria-label="More actions" title="More"><Ellipsis /></Button>}</DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {c.type === 'cold' && <DropdownMenuItem onSelect={() => void moveToLeads([c.id], c.name)}><UserRoundCheck />Move to leads</DropdownMenuItem>}
          {children}
          {may('bulk') && <DropdownMenuItem onSelect={() => setDialog('automation')}><Zap />Add to automation</DropdownMenuItem>}
          {team && may('give') && <DropdownMenuItem onSelect={() => setDialog('followers')}><FollowersIcon />Followers</DropdownMenuItem>}
          {may('delete') && <><DropdownMenuItem onSelect={() => setDialog('merge')}><Merge />Merge with a duplicate</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void deleteContacts({ ids: [c.id], name: c.name }).then(ok => { if (ok) onGone?.() })}><Trash2 />Delete contact</DropdownMenuItem></>}
        </DropdownMenuContent>
      </DropdownMenu>
      {team && <FollowersDialog contact={c} open={dialog === 'followers'} onOpenChange={o => setDialog(o ? 'followers' : null)} />}
      <MergeDialog contact={c} open={dialog === 'merge'} onOpenChange={o => setDialog(o ? 'merge' : null)} onMerged={() => setDialog(null)} />
      <AddPeopleDialog contactIds={[c.id]} open={dialog === 'automation'} onOpenChange={o => setDialog(o ? 'automation' : null)} />
    </>
  )
}
/** The same in a list. Nothing but the button is there until it is clicked, so a long list stays light. */
export function RowMenu({ contact: c, children, className }: { contact: ContactView; children?: ReactNode; className?: string }) {
  const [used, setUsed] = useState(false)
  const button = <Button variant="ghost" size="icon-xs" tabIndex={-1} aria-label={`More for ${c.name}`} title="More" className={className} onClick={() => setUsed(true)}><Ellipsis /></Button>
  return used ? <ContactMenu contact={c} defaultOpen trigger={button}>{children}</ContactMenu> : button
}
