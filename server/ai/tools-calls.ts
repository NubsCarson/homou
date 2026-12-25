import { z } from 'zod'
import { AppError } from '../lib/errors.ts'
import { recentCalls } from '../providers/twilio-calls.ts'
import { listResults, setResult } from '../services/call-results.ts'
import { getContact } from '../services/contacts.ts'
import { add, contactId, dueMs, time } from './registry.ts'
import { when } from './voice.ts'

const offered = () => listResults().filter(r => !r.gone && !r.off)
function asked(name: string) {
  const row = offered().find(r => r.id === name || r.name.toLowerCase() === name.trim().toLowerCase())
  if (!row) throw new AppError(`There is no call result "${name}". There are: ${offered().map(r => r.name).join(', ')}`)
  return row
}
const lastCall = (contactId: string) => { const [call] = recentCalls({ contactId }); if (!call) throw new AppError(`There is no call with ${getContact(contactId).name} yet`); return call }

add({
  name: 'set_call_result', label: 'Set how a call went', group: 'Notes and tasks', risk: 'write',
  description: 'Sets the result of the last call with a contact, such as Answered, No answer, Call back, Meeting booked, Not interested, Wrong number or Do not call, or one of the owner\'s own. It also finishes or moves their call task. "callAgainAt" goes with Call back.',
  input: z.object({ contactId, result: z.string().min(1).max(60), callAgainAt: time.optional() }),
  title: a => `Set the last call with ${getContact(a.contactId).name} to "${asked(a.result).name}"${a.callAgainAt ? `, call again ${when(dueMs(a.callAgainAt))}` : ''}`,
  run: a => { const call = lastCall(a.contactId), done = setResult(call.id, asked(a.result).id, { at: a.callAgainAt ? dueMs(a.callAgainAt) : undefined }); return `Saved.${done.tasks.map(t => ` "${t.title}" is ${t.completedAt ? 'done' : `due ${when(t.dueAt)}`}.`).join('')}` },
})
