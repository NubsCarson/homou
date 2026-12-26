import { useQuery } from '@tanstack/react-query'
import { BACKUPS, STORED, STORED_TWICE } from '@shared/needs'
import { DataPlace } from '@/features/settings/data-place'
import { NEED_STATES } from '@/lib/queries'
import { cn } from '@/lib/utils'

/** Where everything is kept, in the same words everywhere. */
export function Stored({ className }: { className?: string }) {
  const { data: states } = useQuery(NEED_STATES)
  return <p className={cn('text-[13px] text-pretty text-muted-foreground', className)}>{states?.online === 'on' ? <DataPlace /> : `${states?.supabase === 'on' ? STORED_TWICE : STORED} ${BACKUPS}`}</p>
}
