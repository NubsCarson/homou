import { useQueryClient } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/app/confirm'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { api, showError } from '@/lib/api'
import { useAccount, useMe } from '@/lib/queries'

const SAMPLE_TOPICS = ['settings', 'dashboard', 'contacts', 'companies', 'opportunities', 'conversations', 'messages', 'workflows', 'tasks', 'tags', 'notifications', 'reports'] as const

export function useClearSampleData() {
  const confirm = useConfirm(), qc = useQueryClient(), [busy, setBusy] = useState(false)
  const clear = async () => {
    if (busy) return
    const yes = await confirm({
      title: 'Clear sample data?',
      description: 'The sample contacts, companies, conversations, opportunities, tasks, appointments and sample automations are removed. Everything you added yourself stays.',
      action: 'Clear sample data',
      destructive: true,
    })
    if (!yes) return
    setBusy(true)
    try {
      await api.del('/account/sample')
      await Promise.all(SAMPLE_TOPICS.map(t => qc.invalidateQueries({ queryKey: [t] })))
      toast.success('Sample data cleared')
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }
  return { clear, busy }
}

export function ClearSampleButton({ size = 'sm', variant = 'outline', label = 'Clear sample data' }: { size?: 'xs' | 'sm'; variant?: 'outline' | 'ghost'; label?: string }) {
  const { clear, busy } = useClearSampleData()
  return <Button type="button" variant={variant} size={size} disabled={busy} onClick={() => void clear()}>{busy && <Spinner />}{label}</Button>
}

export function SampleDataBanner() {
  const { data: account } = useAccount(), me = useMe()
  if (!account?.sampleLoaded || (me && !me.alone && me.role !== 'owner')) return null
  return (
    <div role="status" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/40 px-3 py-2 text-[13px] text-muted-foreground">
      <p className="flex min-w-48 flex-1 items-center gap-2 text-pretty"><FlaskConical className="size-3.5 shrink-0" />You are looking at sample data. Everything you add yourself stays when you clear it.</p>
      <ClearSampleButton size="xs" />
    </div>
  )
}
