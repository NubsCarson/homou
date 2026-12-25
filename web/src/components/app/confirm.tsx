import { createContext, use, useState, type ReactNode } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

type Ask = { title: string; description?: ReactNode; /** Something to look at or change before saying yes. */ body?: ReactNode; action?: string; /** What the way back is called, when "Cancel" could mean two things. */ keep?: string; destructive?: boolean }
const ConfirmContext = createContext<(ask: Ask) => Promise<boolean>>(async () => false)
/** const confirm = useConfirm(); if (await confirm({ title: 'Delete Maya?', action: 'Delete', destructive: true })) ... */
export const useConfirm = () => use(ConfirmContext)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(Ask & { resolve: (ok: boolean) => void }) | null>(null)
  const [open, setOpen] = useState(false)
  const close = (ok: boolean) => { state?.resolve(ok); setOpen(false) }
  return (
    <ConfirmContext value={ask => new Promise(resolve => { setState({ ...ask, resolve }); setOpen(true) })}>
      {children}
      <AlertDialog open={open} onOpenChange={o => { if (!o) close(false) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{state?.title}</AlertDialogTitle>
            <AlertDialogDescription className={state?.body && !state.description ? 'sr-only' : undefined}>{state?.description ?? (state?.body ? state.title : 'This cannot be undone.')}</AlertDialogDescription>
          </AlertDialogHeader>
          {state?.body}
          <AlertDialogFooter>
            <AlertDialogCancel>{state?.keep ?? 'Cancel'}</AlertDialogCancel>
            <AlertDialogAction variant={state?.destructive ? 'destructive' : 'default'} onClick={() => close(true)}>{state?.action ?? 'Continue'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmContext>
  )
}
