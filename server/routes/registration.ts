import { Hono } from 'hono'
import { z } from 'zod'
import { EMPTY_FORM, type RegistrationForm } from '../../shared/registration.ts'
import { body } from '../lib/http.ts'
import { takeApart } from '../providers/web.ts'
import { addToRegistration, askAgain, carrierNote, checkApplication, draft, emailAgain, firstLook, lookNow, newCampaign, registrationView, rehearseAgain, releaseNumbers, resendBusiness, resendCampaign, saveForm, sendRegistration, startOver, textAgain, tryNumber } from '../services/registration.ts'
import { noteConsentFor } from '../services/consent.ts'

/** Registering for texts to US phones. The tax ID is not a field here, and anything with that name is dropped. */
export const registrationRoutes = new Hono()
const text = z.string().max(5_000), shapes = { string: text, boolean: z.boolean(), object: z.array(text).max(20) }
const form = z.object(Object.fromEntries(Object.entries(EMPTY_FORM).map(([key, value]) => [key, shapes[typeof value as keyof typeof shapes]]))).extend({
  country: z.enum(['', 'US', 'CA', 'other']), hasTaxId: z.enum(['', 'yes', 'no']), volume: z.enum(['low', 'high']), setup: z.enum(['chat', 'manual']), about: z.enum(['offers', 'info', 'both']),
}).partial()
const price = z.object({ price: z.number().int() })

registrationRoutes.get('/', c => { firstLook(); return c.json(registrationView()) })
registrationRoutes.get('/carriers', async c => c.json(await carrierNote(c.req.query('from') ?? '', c.req.query('to') ?? '')))
registrationRoutes.patch('/', async c => c.json(saveForm(await body(c, form) as Partial<RegistrationForm>)))
registrationRoutes.post('/look', async c => c.json(await lookNow()))
registrationRoutes.post('/check', async c => c.json(await checkApplication()))
registrationRoutes.post('/rehearse', async c => c.json(await rehearseAgain()))
registrationRoutes.post('/draft', async c => c.json(await draft((await body(c, z.object({ fields: z.array(z.enum(['service', 'description', 'samples', 'flow', 'confirmation'])).min(1) }))).fields)))

// ---- Only from the owner's click. The ones with a price cost money and refuse any other than the one on the button ----
registrationRoutes.post('/send', async c => { const b = await body(c, price.extend({ move: z.boolean().optional() })); return c.json(await sendRegistration(b.price, b.move)) })
registrationRoutes.post('/ask-again', async c => c.json(await askAgain((await body(c, z.object({ price: z.number().int().nullable() }))).price)))
registrationRoutes.post('/business/again', async c => c.json(await resendBusiness()))
registrationRoutes.post('/business/text', async c => c.json(await textAgain()))
registrationRoutes.post('/business/email', async c => c.json(await emailAgain((await body(c, price)).price)))
registrationRoutes.post('/campaign/again', async c => c.json(await resendCampaign()))
registrationRoutes.post('/campaign/new', async c => c.json(await newCampaign((await body(c, price)).price)))
registrationRoutes.post('/start-over', async c => c.json(await startOver()))

registrationRoutes.post('/numbers/release', async c => c.json(await releaseNumbers()))
registrationRoutes.post('/numbers/:sid', async c => c.json(await addToRegistration(c.req.param('sid'), await body(c, z.object({ swap: z.boolean(), move: z.boolean() }).partial()))))
registrationRoutes.post('/numbers/:sid/test', async c => c.json(await tryNumber(c.req.param('sid'), (await body(c, z.object({ phone: z.string().max(40) }))).phone)))

/** For a list of people who agreed somewhere else, such as on paper. */
registrationRoutes.post('/consent', async c => { const b = await body(c, z.object({ ids: z.array(z.string()).min(1).max(50_000), how: z.string().trim().min(10, 'Write down where and when they agreed').max(500), marketing: z.boolean() })); return c.json(noteConsentFor(b.ids, b.how, b.marketing)) })
