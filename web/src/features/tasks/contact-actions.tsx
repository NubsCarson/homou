import { Mail, MessageSquare, Phone } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { Conversation } from '@shared/types'
import { Button } from '@/components/ui/button'
import { focusComposer } from '@/features/conversations/composer'
import { patchDraft } from '@/features/conversations/drafts'
import { usePhone } from '@/features/phone/phone-provider'
import { api, showError } from '@/lib/api'

type Person = { contactId: string | null; name: string | null; phone: string | null; email: string | null }
/** Opens the conversation with this person, ready to write a text or an email. */
export function useWriteTo() {
  const navigate = useNavigate()
  return (contactId: string, channel: 'sms' | 'email') => api.get<Conversation>(`/contacts/${contactId}/conversation`).then(c => { patchDraft(contactId, { channel }); void navigate(`/conversations/${c.id}`); focusComposer(contactId) }, showError)
}
export function ContactActions({ person: { contactId, name, phone, email } }: { person: Person }) {
  const { call } = usePhone()
  const write = useWriteTo()
  if (!contactId) return null
  return (
    <>
      <Button variant="outline" size="sm" disabled={!phone} title={phone ? undefined : 'No phone number'} onClick={() => write(contactId, 'sms')}><MessageSquare />Text</Button>
      <Button variant="outline" size="sm" disabled={!email} title={email ? undefined : 'No email address'} onClick={() => write(contactId, 'email')}><Mail />Email</Button>
      <Button variant="outline" size="sm" disabled={!phone} title={phone ? undefined : 'No phone number'} onClick={() => phone && call({ phone, contactId, name })}><Phone />Call</Button>
    </>
  )
}
