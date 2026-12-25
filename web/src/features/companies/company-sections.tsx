import { Section, useCount } from '@/features/contacts/contact-sections'
import { FileList } from '@/features/files/file-list'
import { OpportunityList } from '@/features/opportunities/opportunity-list'
import { NoteList } from '@/features/tasks/note-list'
import { TaskList } from '@/features/tasks/task-list'

export function CompanySections({ companyId }: { companyId: string }) {
  const links = { companyId }
  return (
    <>
      <Section id="opportunities" title="Opportunities" count={useCount('opportunities', links)}><OpportunityList {...links} /></Section>
      <Section id="tasks" title="Tasks" count={useCount('tasks', links, { done: false })}><TaskList {...links} /></Section>
      <Section id="notes" title="Notes" count={useCount('notes', links)}><NoteList {...links} /></Section>
      <Section id="files" title="Files" count={useCount('files', links)}><FileList {...links} /></Section>
    </>
  )
}
