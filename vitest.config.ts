import path from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@': path.join(import.meta.dirname, 'web/src'), '@shared': path.join(import.meta.dirname, 'shared') } },
  // Whole pieces of the app run in here. On a busy computer that takes longer than the usual five seconds.
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts', ...(process.env.CRM_TEST_MODEL ? ['tests/through-model.ts'] : [])], pool: 'forks', testTimeout: 60_000 },
})
