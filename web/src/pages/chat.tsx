import { History, PanelRight, SquarePen } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Page } from '@/components/app/page'
import { useShell } from '@/components/app/shell'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useAiConnected } from '@/features/ai/data'
import { Conversation } from '@/features/chat/conversation'
import { chatPath, openThread, useLive, useThread, useThreads } from '@/features/chat/store'
import { ThreadList } from '@/features/chat/thread-list'
import { useSheet } from '@/features/records/sheets'
import { useWide } from '@/hooks/use-wide'
import { useAccount, useMe } from '@/lib/queries'

const RECORD = /^\/(?:(contacts|companies)\/([\w-]+)|opportunities\?(?:deal|open)=([\w-]+))$/

export default function ChatPage() {
  const { id = null } = useParams(), { open: openRecord } = useSheet()
  const navigate = useNavigate(), { openBeside } = useShell()
  const { data: threads } = useThreads(), connected = useAiConnected()
  const box = useRef<HTMLDivElement>(null), wide = useWide(box, 860), [past, setPast] = useState(false)
  // The panel shows the chat you last had open here. An address that leads nowhere is not one.
  const here = !!useThread(id).data?.length, asking = !!useLive(id)
  useEffect(() => { if (id && (here || asking)) openThread(id) }, [id, here, asking])
  const open = useCallback((next: string | null) => { setPast(false); if (!next) openThread(null); void navigate(chatPath(next)) }, [navigate])
  // People, companies and opportunities open over the chat. For any other screen the chat moves to the side.
  const onNavigate = useCallback((href: string) => {
    const [, list, id, deal] = RECORD.exec(href) ?? []
    if (deal) openRecord('deal', deal); else if (id) openRecord(list === 'contacts' ? 'contact' : 'company', id); else openBeside(href)
    return true
  }, [openRecord, openBeside])
  const title = threads?.find(t => t.id === id)?.title ?? (id ? 'Chat' : 'New chat')
  return (
    <Page title={title} flush columns actions={(
      <>
        {!wide && <Button variant="ghost" size="icon-sm" aria-label="Past chats" title="Past chats" onClick={() => setPast(true)}><History /></Button>}
        <Button variant="ghost" size="sm" className="hidden text-muted-foreground lg:inline-flex" title="Keep this chat open next to the screen you were on" onClick={() => openBeside()}><PanelRight />Open beside my work</Button>
        <Button variant="outline" size="sm" disabled={!id} onClick={() => open(null)}><SquarePen />New<span className="-ml-0.5 hidden sm:inline">chat</span></Button>
      </>
    )}>
      <div ref={box} className="flex h-full min-h-0">
        {wide && <ThreadList current={id} onOpen={open} className="glass-pane w-64 shrink-0 border-r" />}
        <main className="glass-work flex min-w-0 flex-1 flex-col overflow-clip"><Conversation threadId={id} onThread={open} onNavigate={onNavigate} page start={<Greeting connected={connected} />} /></main>
      </div>
      <Sheet open={past && !wide} onOpenChange={setPast}>
        <SheetContent side="left" className="w-80 max-w-[85vw] gap-0" aria-describedby={undefined} onOpenAutoFocus={e => e.preventDefault()}><SheetTitle className="top-row flex h-(--top-h) shrink-0 items-center border-b pr-4 pl-[max(1rem,var(--room-left))] text-[15px]">Past chats</SheetTitle><ThreadList current={id} onOpen={open} className="flex-1" /></SheetContent>
      </Sheet>
    </Page>
  )
}
function Greeting({ connected }: { connected?: boolean }) {
  const me = useMe(), owner = useAccount().data?.ownerName, first = (me?.alone === false ? me.name : owner)?.split(' ')[0], hour = new Date().getHours()
  return (
    <div className="space-y-1.5 pb-2 text-center">
      <h2 className="text-2xl font-semibold tracking-tight text-balance">{hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}{first ? `, ${first}` : ''}</h2>
      {connected !== false && <p className="text-pretty text-muted-foreground">Ask about anything, or hand over some work. Nothing is sent or deleted without your yes.</p>}
    </div>
  )
}
