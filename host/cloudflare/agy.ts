import type { ClaudeSignIn } from '../../shared/models.ts'
import { AppError } from '../../server/lib/errors.ts'
import { ClaudeProblem as Problem, type Driver } from '../../server/ai/models.ts'
import type { Spec } from '../../server/ai/providers/talk.ts'

const NOT_ONLINE = 'Your Antigravity sign-in only works while the CRM runs on your own computer. Online it takes an API key.'

export function useFakeAgy(_next: unknown): void {}
export async function findAgy(): Promise<string | null> { return null }
export async function agySignedIn(): Promise<ClaudeSignIn | null> { return null }
export function parseAgyModels(_stdout: string): never[] { return [] }
export async function listAgyModels(): Promise<never[]> { throw new AppError(NOT_ONLINE, { code: 'connect_failed' }) }
export const viaAgy = (_spec: Spec): Driver => async () => { throw new Problem('signin', NOT_ONLINE) }
