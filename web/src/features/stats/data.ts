import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { Activity, AutomationStats, EmailReport } from '@shared/campaigns'
import { ALL_TIME, type TeammateStats } from '@shared/metrics'
import { api, qs } from '@/lib/api'

// "reports" is told about every change, and texts, calls, tasks and opportunities all move these numbers.
/** `teammates`: only there with a team, when somebody in it is somebody's. */
export type Stats = AutomationStats & { teammates?: TeammateStats[] }
/** `range` as the server takes it. `today` is only there so that a new day asks again. */
export const useStats = (id: string, range: string, today: string, enabled = true) => useQuery({ queryKey: ['reports', 'automation', id, range, today], queryFn: () => api.get<Stats>(`/workflows/${id}/stats${qs({ range })}`), enabled, placeholderData: (old, query) => (query?.queryKey[2] === id ? old : undefined) })
/** One email over all time. Only asked again when something happened to an email, not with every letter that is typed. */
export const useStepStats = (id: string, stepId: string) => useQuery({ queryKey: ['emails', 'steps', id], queryFn: () => api.get<AutomationStats>(`/workflows/${id}/stats${qs({ range: ALL_TIME })}`).then(s => s.email?.steps ?? []), select: steps => steps.find(s => s.stepId === stepId) })
export type Kind = 'campaigns' | 'all'
export const useEmailStats = (kind: Kind, range: string, today: string, enabled = true) => useQuery({ queryKey: ['reports', 'emails', kind, range, today], queryFn: () => api.get<EmailReport>(`/workflows/email-stats${qs({ kind, range })}`), enabled, placeholderData: keepPreviousData })
export type ActivityQuery = { type?: string; before?: number; limit?: number; personId?: string }
export const getActivity = (id: string, q: ActivityQuery) => api.get<Activity[]>(`/workflows/${id}/activity${qs(q)}`)
