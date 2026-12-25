import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript, so that it also runs by itself
import { problemsIn } from '../scripts/check-private.mjs'

const found = (text: string, people: string[] = []) => (problemsIn(text, people) as { what: string; line: number }[]).map(p => p.what)
// Put together here, because this file is checked as well.
const random = 'Zq8Rt3Lm9Vb2Kx7Pd5Hs4Gj6Fw', digits = '83920571', hex = '9f3a7c21e8b0d4569f3a7c21e8b0d456'

describe('what must never be committed', () => {
  it.each([
    ['sk-ant' + `-api03-${random}`, /key/], ['GOC' + `SPX-${random}`, /key/], ['ghp' + `_${random}${random}`, /key/], ['A' + `C${hex}`, /key/], ['sbp' + `_${hex}9f3a7c21`, /key/], ['postgres' + `://app:${random}@db.host-9.net/x`, /key/],
    [`${digits}77-${random.toLowerCase()}.apps.google` + 'usercontent.com', /Google/], [`https://console.cloud.google.com/x?project=${digits}77`, /Google/],
    ['write to jane.doe' + '@somebusiness.com', /email/], ['longername' + '@gmail.com', /email/], ['+1 415 ' + '867 5309', /phone/], ['(212) ' + '867-5309', /phone/], ['open /Users' + '/jane/Projects/x', /folder/], ['C:' + '\\Users\\jane\\x', /folder/],
  ])('finds %s', (text, what) => { expect(found(`first line\n${text} and more`)).toEqual([expect.stringMatching(what)]) })
  it('says where, and knows who is running it', () => {
    expect(problemsIn('one\ntwo by Jane Doe\nthree', ['Jane Doe'])).toEqual([{ what: 'your own name or address', value: 'Jane Doe', line: 2 }])
    expect(found('janedoes work', ['janedoe'])).toEqual([])
  })
  it.each(['ann@example.com', 'bob@mail.example.org', 'a@b.test', 'robin@gmail.com', '+14155550123', '(415) 555-0123', '+44 20 7946 0958', 'sk-ant-api03-your-key-goes-here-please', '998877665544-workapp0000.apps.googleusercontent.com', '/Users/you/Documents/', 'npm i zod@4.6.7', '2026-12-24 10:00', '#64748B', 'icon@2x.png', 'width=device-width 1234567890123'])('leaves %s alone', text => { expect(found(text)).toEqual([]) })
})
