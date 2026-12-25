import { afterAll, vi } from 'vitest'
import type { Driver } from '../server/ai/models.ts'
import type { FakeCompany } from './fake-models.ts'

/**
 * Only with CRM_TEST_MODEL=gemini (or any other company): what stands in for Claude in a test then speaks through that company, over the
 * wire and back, tool by tool. Every AI test has to come out the same.
 *   CRM_TEST_MODEL=gemini npx vitest run tests/ai.test.ts tests/chat.test.ts
 */
const company = process.env.CRM_TEST_MODEL as FakeCompany
let stop = () => {}
vi.mock('../server/ai/client.ts', async original => {
  const client = await original<typeof import('../server/ai/client.ts')>()
  const [{ FakeModels, specFor }, { viaCompany }] = await Promise.all([import('./fake-models.ts'), import('../server/ai/providers/drive.ts')]), fakes = await new FakeModels().start()
  stop = () => fakes.stop()
  return { ...client, useFakeModel: (brain: Driver | null) => client.useFakeModel(brain && fakes.through((c, base) => viaCompany(specFor(c), async () => ({ base, headers: {} })), company, brain)) }
})
afterAll(() => stop())
