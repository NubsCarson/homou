import { describe, expect, it } from 'vitest'
import { brokenTags, tagsIn, toPlain, write } from '../server/services/email-text.ts'

const maya = { ctx: { contact: { first_name: 'Maya', last_name: 'Chen', name: 'Maya Chen', company_name: 'Chen & Sons', email: 'maya@example.com', budget: 1200 }, company: { website: 'https://chen.example.com', industry: 'Law' }, user: { name: 'Sam Reed', first_name: 'Sam' }, custom_values: { offer: 'a free look' } }, vars: { email_body: 'Saw your post.\n\nLoved it.', 'Team Size': '12', city: '' } }
const nobody = { ctx: { contact: {}, company: {}, user: {}, custom_values: {} }, vars: {} }
const say = (html: string, r: Parameters<typeof write>[1] = maya, seed = 's') => write({ subject: '', html }, r, seed)

describe('campaign text', () => {
  it('fills our own names, the ones Instantly uses and the columns of an import', () => {
    expect(say('{{contact.first_name}} {{firstName}} {{first_name}} {{First Name}} {{lastName}} at {{website}}').html).toBe('Maya Maya Maya Maya Chen at https://chen.example.com')
    expect(say('{{lead.email_body}}').html).toBe('Saw your post.<br><br>Loved it.')
    expect(say('{{emailBody}}|{{teamSize}}|{{Team Size}}|{{lead.team_size}}').html).toBe('Saw your post.<br><br>Loved it.|12|12|12')
    expect(say('{{industry}} {{offer}} {{sendingAccountFirstName}} {{budget}}').html).toBe('Law a free look Sam 1200')
  })
  it('uses the fallback for a blank, and says which tags had none', () => {
    const w = say('Hi {{firstName | there}}, {{companyName | your team}} {{city}} {{jobTitle | }}{{phone}}', nobody)
    expect(w.html).toBe('Hi there, your team  ')
    expect(w.missing).toEqual(['city', 'phone'])
    expect(say('{{jobTitle | {{companyName}}}}').html).toBe('Chen &amp; Sons')
    expect(write({ subject: 'For {{company}}', html: 'x' }, nobody, 's').missing).toEqual(['company'])
  })
  it('rotates words with tags inside them, the same way every time for one person', () => {
    const t = '{{RANDOM | Hi {{firstName | there}} | Hey {{firstName}} | Hello}}, {{RANDOM | quick question | one thing}}'
    const all = new Map<string, number>()
    for (let i = 0; i < 3000; i++) { const x = say(t, maya, `p${i}`).html; expect(say(t, maya, `p${i}`).html).toBe(x); all.set(x, (all.get(x) ?? 0) + 1) }
    expect([...all.keys()].sort()).toEqual(['Hello, one thing', 'Hello, quick question', 'Hey Maya, one thing', 'Hey Maya, quick question', 'Hi Maya, one thing', 'Hi Maya, quick question'])
    for (const n of all.values()) expect(n).toBeGreaterThan(400)
    expect(say('{{random|a|a}}').html).toBe('a')
    expect(say('{{RANDOM | {{RANDOM | x | x}} | x }}').html).toBe('x')
    // Only the words that were picked can be missing something.
    expect(say('{{RANDOM | fine | fine}} {{RANDOM | {{city}} | {{city}}}}').missing).toEqual(['city'])
  })
  it('never takes a value for a tag or for markup', () => {
    const eve = { ctx: { contact: { first_name: '{{user.name}}', company_name: '<img src=x onerror=1>' }, user: { name: 'Sam' } }, vars: { note: '{{RANDOM | a | b}}', body: '<p>One</p><p>Two <script>x</script></p>' } }
    const w = write({ subject: '{{firstName}} {{companyName}}', html: '{{firstName}} {{companyName}} {{note}}' }, eve, 's')
    expect(w.html).toBe('{ {user.name}} &lt;img src=x onerror=1&gt; { {RANDOM | a | b}}')
    expect(w.subject).toBe('{ {user.name}} <img src=x onerror=1>')
    expect(w.html).not.toMatch(/\{\{|<img/)
    expect(say('{{body}}', eve).html).toBe('One<br>Two')
    expect(write({ subject: 'Hi {{note}}', html: 'x' }, { ctx: {}, vars: { note: 'a\r\nBcc: x@example.com' } }, 's').subject).toBe('Hi a Bcc: x@example.com')
  })
  it('names what is written wrong and leaves other text alone', () => {
    expect(brokenTags('Hi {{firstName, how are you')).toHaveLength(1)
    expect(brokenTags('Hi {{first/name}} a | b }} {{ok}}')).toEqual(['{{first/name}}'])
    expect(brokenTags('{{RANDOM | a {{b}} | c}} | {{x | y}}')).toEqual([])
    expect(say('a | b } { c }} d').html).toBe('a | b } { c }} d')
    expect(tagsIn('{{RANDOM | {{a}} | {{b | {{c}}}}}} {{d | x}}').sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(say('{{&nbsp;firstName&nbsp;| there}} {{<strong>lastName</strong>}}').html).toBe('Maya Chen')
    const start = performance.now(); say('{{'.repeat(20_000)); say('{{a|'.repeat(5_000) + '}}'.repeat(5_000)); expect(performance.now() - start).toBeLessThan(1500)
  })
  it('writes a readable plain copy', () => {
    expect(toPlain('<p>Hi Maya,</p><p></p><p>See <a href="https://example.com/a?b=1&amp;c=2">the page</a> or <a href="https://example.com">example.com</a>.<br>Bye</p><ul><li><p>one</p></li><li><p>two</p></li></ul><p>&lt;3</p>'))
      .toBe('Hi Maya,\n\nSee the page (https://example.com/a?b=1&c=2) or https://example.com.\nBye\n\n- one\n- two\n\n<3')
  })
})
