import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { db, notifications } from '../server/db/index.ts'
import { seed } from '../server/db/seed.ts'
import { eventsSettled, onEvent } from '../server/lib/bus.ts'
import { saysMinor } from '../server/lib/no-more.ts'
import { setSetting } from '../server/lib/settings.ts'
import { withoutQuote } from '../server/providers/mail-kind.ts'
import { consentFor } from '../server/services/consent.ts'
import { createContact, getContact } from '../server/services/contacts.ts'
import { receiveMessage, saysNoTexts, sendMessage } from '../server/services/messages.ts'
import { asksToStop } from '../server/workflows/answers.ts'
import { enrollAs } from '../server/workflows/engine.ts'
import { getRun } from '../server/workflows/runs.ts'
import { createWorkflow, publish } from '../server/workflows/store.ts'

let n = 0
const person = () => createContact({ name: 'Maya Chen', phone: `+1415777${String(1000 + ++n)}`, email: `maya${n}@example.com` })
const text = (from: string, body: string) => receiveMessage({ channel: 'sms', from, body, provider: 'twilio', providerId: `SM${++n}` })
const mail = (from: string, body: string) => receiveMessage({ channel: 'email', from, subject: 'Re: Hello', body, provider: 'gmail', providerId: `GM${++n}` })
const read = (say: (text: string) => boolean, list: string[], as: boolean) => { for (const s of list) expect([s, say(s)]).toEqual([s, as]) }

beforeAll(() => { seed(); setSetting('practice_mode', true) })

describe('no more, in their own words', () => {
  it('hears it in a text', () => {
    read(saysNoTexts, ['please stop', 'Stop please!', 'STOP STOP', 'Hey, stop', 'No longer interested, please stop', 'Can you please stop?', 'Stop!!! 😡', 'Wrong number, stop', 'Stop texting', 'Stop all messages', 'please stop with the messages', 'Stop sending me stuff', 'unsubscribe me', 'Please unsubscribe', 'Remove me', 'Please remove my number', 'Delete my number', 'Lose my number', 'Leave me alone', "I don't want these texts", 'I don’t want any more texts from you', 'I no longer wish to receive these messages', 'Do not text', 'No more messages', 'Can I opt out of these?', 'Bitte abmelden', 'Darme de baja'], true)
    read(saysNoTexts, ['please stop by tomorrow', 'Cancel my appointment', "Don't stop now, this is great", 'I cannot stop thinking about it', 'The bus stop', 'Remove my number from the order form and use this one', 'Please remove me from the Saturday slot', 'Did you stop the messages?', "I'll stop texting now, driving", "I don't want texts after 9 pm", 'Go to the light, stop, then turn left', 'Can you remove the old photo?', 'I have no more messages', 'Thanks for reaching out to Acme! Reply STOP to opt out.', 'Reply HELP for help or STOP to unsubscribe.', 'Text STOP to end. Msg rates apply'], false)
  })
  it('hears it in an email, and in a long one only as a whole sentence', () => {
    const long = (end: string) => `Hi there, thank you for reaching out about your services last week and for sending the note after it. We looked at it with the operations group and already have a partner under a contract of several years. We will not be changing that any time soon, and we want to keep our inbox clear. ${end}`
    read(asksToStop, ['Please stop these emails', 'Thanks, but please stop.', 'I would like to be removed from your mailing list', 'We no longer wish to receive these emails', 'No longer interested in receiving emails from you', "We don't want to hear from you again", 'How do I unsubscribe?', 'Please remove me from your mailing\nlist.', long('Please unsubscribe me from your list and do not email me again.'), long('Please remove us from your mailing list.')], true)
    read(asksToStop, [long('Can we stop by next month?'), long('Our customers unsubscribe from newsletters all the time, which tool do you use?'), 'We help people who no longer want to receive emails from shops. Interested?', "Sounds good!\n\nIf you no longer wish to receive these emails, click here.", "I don't want your emails to land in spam, which address do you use?", 'You can stop the search, we found it'], false)
  })
  it('turns texts off for good until they write START', async () => {
    const c = person()
    text(c.phone!, 'Please stop, wrong number')
    expect(getContact(c.id).dnd).toMatchObject({ sms: true })
    expect(consentFor(c.id, c.phone!)).toMatchObject({ state: 'stopped' })
    await expect(sendMessage({ contactId: c.id, channel: 'sms', body: 'Hi again' })).rejects.toMatchObject({ code: 'dnd' })
    text(c.phone!, 'START')
    expect(getContact(c.id).dnd.sms).toBeFalsy()
  })
})

describe('what stands below a reply', () => {
  const footer = 'Hi Anna, a quick question.\nReply STOP to opt out.'
  it.each([
    ['Gmail', 'On Mon, Dec 21, 2026 at 9:00 AM Sam <sam@example.com> wrote:'],
    ['Gmail in German', 'Am Mo., 21. Dez. 2026 um 10:00 Uhr schrieb Sam <sam@example.com>:'],
    ['Gmail in French', 'Le lun. 21 déc. 2026 à 10:00, Sam <sam@example.com> a écrit :'],
    ['Gmail in Spanish', 'El lun, 21 dic 2026 a las 10:00, Sam (<sam@example.com>) escribió:'],
    ['Gmail in Italian', 'Il giorno lun 21 dic 2026 alle ore 10:00 Sam <sam@example.com> ha scritto:'],
    ['Gmail in Dutch', 'Op ma 21 dec 2026 om 10:00 schreef Sam <sam@example.com>:'],
    ['Outlook', 'From: Sam <sam@example.com>\nSent: Monday, December 21, 2026 9:00 AM'],
    ['Outlook in German', 'Von: Sam <sam@example.com>\nGesendet: Montag, 21. Dezember 2026 10:00'],
  ])('is not taken for their own words: %s', (_, line) => {
    expect(withoutQuote(`Yes, gladly!\n\n${line}\n\n${footer}`)).toBe('Yes, gladly!')
    expect(asksToStop(`Yes, gladly!\n${line}\n${footer}`)).toBe(false)
    expect(asksToStop(`Please stop.\n${line}\n${footer}`)).toBe(true)
  })
  it('leaves a sentence alone that only looks like one', () => {
    for (const s of ['Guten Tag\nAm Montag schrieb ich Ihnen:\nBitte rufen Sie an', 'Hola\nEl cliente escribió:\nmañana no']) expect(withoutQuote(s)).toBe(s)
  })
})

describe('somebody who may be a minor', () => {
  it('is nobody who sends a newsletter with a story in it', () => {
    const c = person()
    receiveMessage({ channel: 'email', from: c.email!, subject: 'Our stories', body: '"I am 15 years old and I love this camp."', provider: 'gmail', providerId: `GM${++n}`, bulk: true })
    expect(getContact(c.id).dnd).toEqual({})
  })
  it('is told apart from a parent, an age of something else and a number', () => {
    read(saysMinor, ['I am 15 years old', "I'm 14 y/o please stop", 'Sorry, I am a minor', 'I’m 12', 'I am only 16, ask my mom', "I'm in middle school", 'I am under 18', 'I am just a kid', "This is my 15-year-old son's cell", 'Stop texting my 14-year-old daughter', 'This phone belongs to a 13 year old', 'You are texting a child'], true)
    read(saysMinor, ['I have a 10-year-old car to trade in.', 'Looking for lessons for my 16 y/o daughter.', 'My 12-year-old son loves soccer, can we book a family tour?', 'I am 25 years old and interested in a quote.', "I'm 10 minutes away", "I'm 8 or 9 minutes away", 'I am 12 weeks pregnant', "I'm a kid at heart", 'That is a minor problem', 'I am a minor league coach', 'We are calling a child care center', 'My kid is in high school', 'I am 18', 'We have 15 years in business'], false)
  })
  it.each(['sms', 'email'] as const)('gets nothing more after saying so by %s, and you hear about it', async channel => {
    const { id } = createWorkflow({ name: 'Check in', graph: { triggers: [{ id: 't', type: 'manual', config: {} }], steps: [{ id: 'w', type: 'wait', config: { mode: 'duration', duration: { amount: 60, unit: 'minutes' } } }] } }), live = publish(id)
    const c = person(), other = person(), start = (contactId: string) => { const made = enrollAs(live, { contactId }, { type: 'manual' }); return 'run' in made ? made.run!.id : '' }
    const [theirs, others] = [start(c.id), start(other.id)], heard: (string | null | undefined)[] = []
    onEvent(e => { if (e.type === 'message.received') heard.push(e.contactId) })
    if (channel === 'sms') text(c.phone!, "This is my 15-year-old son's cell"); else mail(c.email!, 'I am 15 years old, who is this?')
    await eventsSettled()
    expect(getContact(c.id).dnd.all).toBe(true)
    expect(getRun(theirs)).toMatchObject({ status: 'removed', outcome: 'stopped', reason: 'They may be a minor' })
    expect(['active', 'waiting']).toContain(getRun(others)!.status)
    expect(heard).not.toContain(c.id)
    for (const by of ['sms', 'email'] as const) await expect(sendMessage({ contactId: c.id, channel: by, body: 'Hi', subject: 'Hi' })).rejects.toMatchObject({ code: 'dnd' })
    expect(db.select().from(notifications).where(eq(notifications.title, 'Maya Chen may be a minor')).all().at(-1)?.body).toContain('Automations have stopped')
    db.delete(notifications).run()
  })
})
