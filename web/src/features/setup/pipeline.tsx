import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SetupView } from '@shared/views'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { api, showError } from '@/lib/api'
import { SETUP } from '@/lib/queries'

/** How many made-up cards each column of the example holds. */
const CARDS = [3, 2, 2, 1, 2, 1, 1]

/** Saves the choice right away. Only the last of several quick ones counts. */
export function usePickPipeline() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (key: string) => api.post<SetupView>('/setup/pipeline', { key }), scope: { id: 'setup-pipeline' },
    onMutate: key => { qc.setQueryData(SETUP.queryKey, old => old && { ...old, pipeline: key }) },
    onError: err => { showError(err); void qc.invalidateQueries(SETUP) },
  }).mutate
}
export function PipelineChoice({ setup }: { setup: SetupView }) {
  const mutate = usePickPipeline()
  const { stages } = setup.pipelines.find(p => p.key === setup.pipeline) ?? setup.pipelines[0]
  return (
    <div className="space-y-4">
      <RadioGroup value={setup.pipeline} onValueChange={key => mutate(key)} aria-label="Pipeline" className="grid gap-2 sm:grid-cols-2">
        {setup.pipelines.map(p => (
          <label key={p.key} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/40 has-data-[state=checked]:border-brand has-data-[state=checked]:bg-brand-soft/50">
            <RadioGroupItem value={p.key} className="mt-0.5" />
            <span className="min-w-0"><span className="block font-medium">{p.name}</span><span className="block text-[13px] text-pretty text-muted-foreground">{p.description}</span></span>
          </label>
        ))}
      </RadioGroup>
      <div aria-hidden className="grid h-48 auto-cols-[minmax(4.5rem,1fr)] grid-flow-col gap-2 overflow-x-auto rounded-lg border bg-muted/40 p-3">
        {stages.map((s, i) => (
          <div key={s.name} className="min-w-0 space-y-1.5">
            <div className="h-1 rounded-full" style={{ background: s.color }} />
            <p className="h-8 text-xs leading-4 font-medium text-pretty">{s.name}</p>
            {Array.from({ length: CARDS[i] }, (_, n) => <div key={n} className="space-y-1.5 rounded-md border bg-card p-2"><div className="h-1.5 w-4/5 rounded-full bg-muted-foreground/25" /><div className="h-1.5 w-1/2 rounded-full bg-muted-foreground/15" /></div>)}
          </div>
        ))}
      </div>
    </div>
  )
}
