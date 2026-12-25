import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContactView, ConversationView, MessageView } from '../shared/types.ts'
import { Composer } from '../web/src/features/conversations/composer'
import { fillMessage } from '../web/src/features/conversations/data'
import { EMPTY, getDraft, patchDraft, setDraft } from '../web/src/features/conversations/drafts'
import { frameDocument, hasRemoteImages, replyDefaults, splitText, wentElsewhere } from '../web/src/features/conversations/email-html'

// There is no browser here, so the parts that need one as soon as they load are left out.
const { sent, buttons, toasts, suggested } = vi.hoisted(() => { (globalThis as any).window = globalThis; (globalThis as any).addEventListener ??= () => {}; return { sent: [] as any[], buttons: new Map<unknown, () => void>(), toasts: [] as any[], suggested: { use: (_: { body: string; subject?: string }) => {} } } })
vi.mock('dompurify', () => ({ default: () => ({ addHook: () => {}, sanitize: (html: string) => html }) }))
vi.mock('../web/src/features/ai/suggested-reply', () => ({ SuggestedReply: ({ onUse }: { onUse: typeof suggested.use }) => { suggested.use = onUse; return null } }))
vi.mock('../web/src/features/files/file-picker', () => ({ FilePicker: () => null }))
vi.mock('../web/src/features/conversations/scheduled', () => ({ ScheduledStrip: () => null }))
vi.mock('../web/src/features/conversations/email-editor', () => ({ useEmailEditor: () => null, FormatButtons: () => null, insertText: () => {} }))
vi.mock('../web/src/features/conversations/drafts', async load => { const real = await load<typeof import('../web/src/features/conversations/drafts')>(); return { ...real, useDraft: real.getDraft } })
vi.mock('../web/src/features/conversations/data', async load => ({ ...await load<object>(), useSend: () => (out: any) => { sent.push(out) } }))
vi.mock('../web/src/components/ui/button', () => ({ Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => { buttons.set(children, onClick!); return null } }))
vi.mock('../web/src/components/ui/dropdown-menu', async load => { const show = ({ children }: { children?: ReactNode }) => children ?? null; return { ...Object.fromEntries(Object.keys(await load<object>()).map(k => [k, show])), DropdownMenuItem: ({ children, onSelect }: { children?: ReactNode; onSelect?: () => void }) => { buttons.set([children].flat().at(-1), onSelect!); return null } } })
vi.mock('sonner', () => ({ toast: (text: string, options: { action?: object }) => { toasts.push([text, !!options.action]) } }))
afterEach(() => { vi.unstubAllGlobals() })

describe('sending from the composer', () => {
  it('sends a text to the number that is shown, also when it is the main one', () => {
    const contact = { id: 'c1', name: 'Two Phones', firstName: 'Two', phone: '+14155550101', additionalPhones: ['+14155550102'], email: null, additionalEmails: [], dnd: {}, custom: {}, tags: [] } as unknown as ContactView
    const last = { id: 'm1', channel: 'sms', direction: 'in', status: 'received', fromAddress: '+14155550102' } as MessageView
    const client = new QueryClient()
    client.setQueryData(['connections'], { phone: { connected: true, numbers: [] }, google: { connected: false } })
    client.setQueryData(['settings', 'account'], { practiceMode: false, emailSignature: '' })
    const send = (to?: string) => {
      setDraft('c1', { text: 'Hello', html: '', files: [], channel: 'sms', to })
      renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(Composer, { contact, conversation: { lastChannel: 'sms' } as ConversationView, messages: [last] }))))
      buttons.get('Send')!()
      return sent.at(-1).to
    }
    expect(send()).toBe('+14155550102')
    expect(send('+14155550101')).toBe('+14155550101')
    // The choice is kept when it is made before anything is typed.
    setDraft('c1', EMPTY); patchDraft('c1', { to: '+14155550101' }); patchDraft('c1', { text: 'Hello' })
    expect(getDraft('c1').to).toBe('+14155550101')
    // The server fills what you typed. A tag an AI repeated from their message must not look like one of those.
    vi.stubGlobal('requestAnimationFrame', () => 0)
    suggested.use({ body: 'About {{{custom_values.door_code}}' })
    expect(getDraft('c1').text).toBe('About { { {custom_values.door_code}}')
  })
  it('writes to the person again after one of their emails was forwarded to somebody else', () => {
    const contact = { id: 'c2', name: 'Mina', firstName: 'Mina', phone: null, additionalPhones: [], email: 'mina@else.test', additionalEmails: [], dnd: {}, custom: {}, tags: [], sample: true } as unknown as ContactView
    const mail = (id: string, more: object) => ({ id, contactId: 'c2', channel: 'email', status: 'sent', cc: null, body: '', html: null, files: [], ...more }) as unknown as MessageView
    const messages = [mail('m1', { direction: 'in', fromAddress: 'mina@else.test', toAddress: 'me@acme.test', subject: 'Plan' }), mail('m2', { direction: 'out', fromAddress: 'me@acme.test', toAddress: 'boss@acme.test', subject: 'Fwd: Plan' })]
    const client = new QueryClient()
    client.setQueryData(['connections'], { phone: { connected: false, numbers: [] }, google: { connected: false } })
    client.setQueryData(['settings', 'account'], { practiceMode: true, emailSignature: '' })
    setDraft('c2', { text: '', html: '<p>Hello</p>', files: [], channel: 'email' })
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(Composer, { contact, conversation: { lastChannel: 'email' } as ConversationView, messages }))))
    buttons.get('Send')!()
    expect(sent.at(-1)).toMatchObject({ to: 'mina@else.test', subject: 'Re: Plan', reply: { id: 'm1' } })
    // To somebody with two addresses, either of them is still theirs.
    expect([mail('m3', { direction: 'out', toAddress: 'Mina <MINA@else.test>' }), mail('m4', { direction: 'out', toAddress: 'x@y.test, mina@else.test' }), messages[0], messages[1]].map(m => wentElsewhere(m, contact))).toEqual([false, false, false, true])
  })
  it('fills the tags you typed, but never the ones in a subject that came from them', async () => {
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => Response.json({ texts: JSON.parse(String(init.body)).texts.map((t: string) => t.replaceAll('{{contact.tags}}', 'slow payer')), missing: [] }))
    const mine = { text: '{{contact.tags}}', html: '<p>{{contact.tags}}</p>', subject: 'Re: {{contact.tags}}' }
    expect(await fillMessage('c1', mine, 'Quote')).toEqual({ text: 'slow payer', html: '<p>slow payer</p>', subject: 'Re: slow payer' })
    expect(await fillMessage('c1', mine, null)).toMatchObject({ subject: 'Re: slow payer' })
    expect(await fillMessage('c1', { ...mine, subject: 'Re: Quote {{contact.tags}}, new date' }, 'Quote {{contact.tags}}')).toEqual({ text: 'slow payer', html: '<p>slow payer</p>', subject: 'Re: Quote {{contact.tags}}, new date' })
    expect(await fillMessage('c1', { text: '', html: '<p>Hi</p>', subject: mine.subject }, mine.subject)).toMatchObject({ subject: mine.subject })
  })
})

describe('scheduled messages', () => {
  it('says so when sending now fails, and never brings a practice message back as a real one', async () => {
    const { ScheduledStrip } = await vi.importActual<typeof import('../web/src/features/conversations/scheduled')>('../web/src/features/conversations/scheduled')
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('fetch', async () => Response.json({ status: 'failed', error: 'Connect Google in Settings first' }))
    const press = async (label: string, provider: string, connected: boolean) => {
      const client = new QueryClient()
      client.setQueryData(['connections'], { phone: { connected }, google: { connected: false } })
      client.setQueryData(['messages', 'scheduled', 'c1'], [{ id: 'm1', contactId: 'c1', contactName: 'Maya', channel: 'sms', status: 'scheduled', source: 'me', body: 'Hi', files: [], provider, scheduledAt: Date.now() + 3_600_000, createdAt: Date.now() }])
      renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(ScheduledStrip, { contactId: 'c1' }))))
      buttons.get(label)!()
      await vi.waitFor(() => expect(toasts).toHaveLength(1))
      return toasts.pop()
    }
    expect(await press('Send now', 'twilio', false)).toEqual(['Not sent. Connect Google in Settings first', false])
    expect(await press('Do not send', 'practice', false)).toEqual(['Scheduled text cancelled', true])
    expect(await press('Do not send', 'twilio', true)).toEqual(['Scheduled text cancelled', true])
    expect(await press('Do not send', 'practice', true)).toEqual(['Scheduled text cancelled', false])
  })
})

describe('showing an email', () => {
  it('finds the quoted part, and is not slowed down by blank lines', () => {
    for (const quote of ['\r\n\r\nOn Mon, Dec 1, 2026 at 9:00 AM Robin <t@x.test> wrote:\r\n> hi\r\n> there', '\n\n \u00a0On Mon, Dec 1 Robin\n<t@x.test> wrote:\n\nhi', '\n\n-----Original Message-----\nFrom: x', '\n\n> a\n> b']) expect(splitText(`Yes${quote}`).own).toBe('Yes')
    const start = performance.now()
    expect(splitText(`Hi${'\n'.repeat(100_000)}Bye`).own).toBeNull()
    expect(performance.now() - start).toBeLessThan(500)
  })
  it('is not slowed down by an email made to be slow to show', () => {
    const start = performance.now(), size = 100_000
    expect(hasRemoteImages(`<p title=" src=${' '.repeat(size)}x">url(${' '.repeat(size)}x</p>`)).toBe(false)
    expect(replyDefaults({ direction: 'in', fromAddress: 'a@x.test', toAddress: 'me@x.test', cc: `"${'<'.repeat(size)}"@x.test`, subject: 'Hi' } as MessageView, 'reply', {} as ContactView, 'me@x.test').to).toBe('a@x.test')
    expect(performance.now() - start).toBeLessThan(500)
    for (const html of ['<img alt="a<b" src="https://x.test/a.png">', '<td background=" //x.test/a">', '<p style="background:url( \'https://x.test\' )">']) expect(hasRemoteImages(html)).toBe(true)
    for (const html of ['<img src="data:image/png;base64,x">', '<p>see http://x.test src</p>', '<p>x</p>']) expect(hasRemoteImages(html)).toBe(false)
  })
  it('gives sizes that follow the screen a fixed one, and leaves the words alone', () => {
    const show = (html: string) => frameDocument(html, { images: false, dark: false, color: '#000', link: '#00f' })
    const page = show('<head><style><!-- .a > p { min-height: 100vh; width: 50vw } --></style></head><body><div style="height:calc(50.5dvh - 1px)">Use 100vh here</div></body>')
    expect(show('<p style="min-height:100vmax;max-height:90svb;width:50vmin;margin:1vw">x</p>')).toContain('min-height:100px;max-height:90px;width:50px;margin:1vw')
    expect(page).toContain('.a > p { min-height: 100px; width: 50vw }')
    expect(page).toContain('<div style="height:calc(50.5px - 1px)">Use 100vh here</div>')
    expect(show('<p>x</p>')).toContain(':root,:root>body{height:auto!important;min-height:0!important}')
  })
})
