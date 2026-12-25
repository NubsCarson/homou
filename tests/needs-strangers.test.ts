import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addSampleData, removeSampleData } from '../server/db/sample.ts'
import { seed } from '../server/db/seed.ts'
import { useFakeTwilio } from '../server/providers/twilio-api.ts'
import { connect, pickNumber } from '../server/providers/twilio-setup.ts'
import { checkMany, messageMany } from '../server/services/contact-bulk.ts'
import { createContact } from '../server/services/contacts.ts'
import { sendMessage } from '../server/services/messages.ts'
import { todayView } from '../server/services/reports.ts'
import { lookUp, NEEDS } from '../shared/needs.ts'
import { SID, startFakeTwilio, TOKEN } from './fake-twilio.ts'

let fake: Awaited<ReturnType<typeof startFakeTwilio>>
beforeAll(async () => { seed(); fake = await startFakeTwilio(); useFakeTwilio(fake.url) })
afterAll(() => fake.close())

describe('somebody who only wants a contact list', () => {
  it('hears nothing about practice on Home before something was written', async () => {
    const c = createContact({ firstName: 'Ida', email: 'ida@example.com' })
    expect(todayView().practiced).toBe(false)
    addSampleData()
    expect(todayView().practiced).toBe(true)
    removeSampleData()
    expect(todayView().practiced).toBe(false)
    await sendMessage({ contactId: c.id, channel: 'email', subject: 'Hi', body: 'Hello' })
    expect(todayView().practiced).toBe(true)
  })
})

describe('somebody who wants to text leads', () => {
  it('reads the whole price and the wait for US phones before connecting anything', () => {
    expect(lookUp('texts')).toMatchObject({ costs: `${NEEDS.phone.costs}. For US phones also ${NEEDS.us_texts.costs}`, takes: expect.stringMatching(/few days/), why: expect.stringMatching(/register your business/) })
    // Calls have none of that.
    expect(lookUp('calls')).toMatchObject({ costs: NEEDS.phone.costs, takes: NEEDS.phone.takes })
  })
  it('hears in practice who would be left out for real, and is never told that nobody got it as if it had worked', async () => {
    const leads = [1, 2].map(n => createContact({ firstName: `Lead ${n}`, phone: `+1415555017${n}` })), text = { ids: leads.map(l => l.id), channel: 'sms' as const, body: 'Hi' }
    expect(checkMany(text)).toMatchObject({ ready: text.ids, notAgreed: 0, unasked: 2 })
    expect(checkMany({ ...text, channel: 'email' }).unasked).toBe(0)
    await connect(SID, TOKEN)
    await pickNumber(fake.addNumber('+14155550160').sid, false)
    expect(checkMany(text)).toMatchObject({ ready: [], notAgreed: 2, unasked: 0 })
    await expect(messageMany(text)).rejects.toThrow('None of them can get this text')
  })
})
