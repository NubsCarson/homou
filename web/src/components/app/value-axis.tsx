import { useYAxisTicks, YAxis, type YAxisProps } from 'recharts'

/**
 * The numbers beside a chart, with as much room as the longest one needs. Recharts can work that out itself, but not always when you come
 * back to a chart: then "$15K" lost its front and read "5K".
 */
export function ValueAxis({ tickFormatter = String, ...props }: YAxisProps) {
  const longest = Math.max(1, ...(useYAxisTicks(props.yAxisId) ?? []).map((t, i) => tickFormatter(t.value, i).length))
  return <YAxis width={Math.ceil(longest * 7.7) + 11} tickLine={false} axisLine={false} tickMargin={4} tickCount={4} tickFormatter={tickFormatter} {...props} />
}
