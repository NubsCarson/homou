import { where, timing } from '../server/host/vercel.ts'
import { useFakeSupabase } from '../server/sync/supabase.ts'

/** The owner's computer in the tests with the stand-ins: `node --import ./tests/vercel-home.ts server/index.ts` with FAKE_VERCEL, FAKE_SITE and FAKE_SUPABASE. */
useFakeSupabase(process.env.FAKE_SUPABASE!, { lookMs: 50 })
where.api = process.env.FAKE_VERCEL!
where.site = () => process.env.FAKE_SITE!
Object.assign(timing, { look: 100, start: 60_000 })
