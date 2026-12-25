import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import type { KnowledgeView } from '@shared/ai'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { addSource } from './data'

type Props = { open: boolean; onOpenChange: (open: boolean) => void; agentIds: string[] | null; onAdded: (k: KnowledgeView) => void }
export function AddLink({ open, onOpenChange, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add a link</DialogTitle><DialogDescription>Your help center, a pricing page, a public document. It is read now and again every day.</DialogDescription></DialogHeader>
        <Form {...rest} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
function Form({ agentIds, onAdded, onDone }: Omit<Props, 'open' | 'onOpenChange'> & { onDone: () => void }) {
  const [url, setUrl] = useState(''), [pages, setPages] = useState(true)
  const add = useMutation({ onError: () => {}, mutationFn: () => addSource({ kind: 'link', config: { url: url.trim(), pages }, agentIds }), onSuccess: k => { onAdded(k); onDone() } })
  const below = url.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (url.trim() && !add.isPending) add.mutate() }}>
      <div className="space-y-1.5">
        <label htmlFor="source-url" className="text-[13px] font-medium">Web address</label>
        <Input id="source-url" autoFocus inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://help.example.com" value={url} aria-invalid={add.isError} onChange={e => { setUrl(e.target.value); add.reset() }} />
        {add.isError && <p role="alert" className="text-[13px] text-destructive">{add.error.message}</p>}
      </div>
      <label className="flex items-start gap-3"><Switch className="mt-0.5" checked={pages} onCheckedChange={setPages} /><span className="min-w-0"><span className="block font-medium">Read the pages below it too</span><span className="block text-[13px] text-pretty [overflow-wrap:anywhere] text-muted-foreground">{pages ? `Everything under ${below || 'this address'}/, up to 300 pages. Of pages that are there in several versions or languages, only the newest and the main one.` : 'Only this one page.'}</span></span></label>
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button><Button type="submit" disabled={!url.trim() || add.isPending}>{add.isPending && <Spinner />}Add link</Button></div>
    </form>
  )
}
