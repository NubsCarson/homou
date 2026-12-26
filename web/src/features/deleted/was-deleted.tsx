import { Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { EmptyState } from '@/components/app/page'
import { Button } from '@/components/ui/button'
import { useTeam } from '@/lib/queries'
import { bringBack } from './data'

/** Whether a record that was not found is one that can still come back. */
export const wasDeleted = (error: unknown) => !!(error as { data?: { deleted?: boolean } } | null)?.data?.deleted
/** In place of a record that an old link leads to. It is on screen as soon as it is back. */
export const WasDeleted = ({ id, what, className, children }: { id: string; what: 'contact' | 'company' | 'opportunity'; className?: string; children?: ReactNode }) => (
  <EmptyState icon={Trash2} title={useTeam().length ? `This ${what} was deleted` : `You deleted this ${what}`} description={`${what === 'contact' ? 'They' : 'It'} can come back, with everything there was.`} className={className}><Button onClick={() => void bringBack([id])}>Bring back</Button>{children}</EmptyState>
)
