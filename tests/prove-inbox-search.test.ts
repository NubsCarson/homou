import { describe, expect, it } from 'vitest'
import { runAs } from '../server/lib/bus.ts'
import { createCompany } from '../server/services/companies.ts'
import { createContact } from '../server/services/contacts.ts'
import { listConversations } from '../server/services/conversations.ts'
import { receiveMessage } from '../server/services/messages.ts'

let n = 0
/** Somebody who wrote this, a minute after the one before. */
const wrote = (who: Parameters<typeof createContact>[0], body: string, subject?: string) => runAs({ actor: 'sync', depth: 99 }, () => {
  const c = createContact(who)
  receiveMessage({ channel: subject ? 'email' : 'sms', from: (subject ? c.email : c.phone)!, to: 'me', body, subject, provider: 'test', providerId: String(++n), createdAt: 1_760_000_000_000 + n * 60_000 })
  return c
})
const found = (search: string, more: Parameters<typeof listConversations>[0] = {}) => listConversations({ view: 'all', search, ...more }).map(c => c.contact.name)

describe('searching conversations', () => {
  const company = createCompany({ name: 'Blue Door Bakery' })
  wrote({ firstName: 'Zoë', lastName: 'Marsh', phone: '+14155550111', additionalPhones: ['+14155550222'], email: 'zoe@client.test', companyId: company.id }, 'Do you have time on Friday?')
  wrote({ firstName: 'Ivan', lastName: 'Petrov', phone: '+14155550333', email: 'ivan@client.test' }, 'The oven is 100% broken', 'About the OVEN')
  wrote({ firstName: 'Kim', lastName: 'Doe', phone: '+14155550444', email: 'kim@client.test' }, 'Thanks')

  it('finds people by any part of who they are, in any order, with or without accents', () => {
    for (const text of ['zoe', 'MARSH zoë', 'blue bakery', 'zoe@client', 'bakery marsh']) expect([text, found(text)]).toEqual([text, ['Zoë Marsh']])
    expect(found('zoe petrov')).toEqual([])
  })
  it('finds them by a number the way it is written, also their second one', () => {
    for (const text of ['(415) 555-0111', '415.555.0222', '+1 415 555 0111']) expect([text, found(text)]).toEqual([text, ['Zoë Marsh']])
    expect(found('555')).toHaveLength(3)
  })
  it('finds what was said, and takes signs as they are', () => {
    expect(found('time on friday')).toEqual(['Zoë Marsh'])
    expect(found('about the oven')).toEqual(['Ivan Petrov'])
    expect(found('100%')).toEqual(['Ivan Petrov'])
    expect(found('%')).toEqual(['Ivan Petrov'])
    expect(found("' or 1=1 --")).toEqual([])
  })
  it('gives the newest first, no more than asked for, and stays inside the tab and the filter', () => {
    expect(found('client.test')).toEqual(['Kim Doe', 'Ivan Petrov', 'Zoë Marsh'])
    expect(found('client.test', { limit: 2 })).toEqual(['Kim Doe', 'Ivan Petrov'])
    expect(found('client.test', { channel: 'email' })).toEqual(['Ivan Petrov'])
    expect(found('client.test', { view: 'closed' })).toEqual([])
    expect(listConversations({ view: 'all', limit: 1 })).toHaveLength(1)
  })
})
