import { downloadsWatch, listExports, listSites } from '../services/leads.ts'
import { lines } from './registry.ts'
import { describe } from './screen.ts'
import { inline, when } from './voice.ts'

const some = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`
/** The platforms by name and the files that came out of them. What a platform shows on its own pages is never looked at. */
describe('/leads', (_, query) => {
  const sites = listSites(), site = sites.find(s => s.id === query.get('site')) ?? (sites.length === 1 ? sites[0] : undefined), files = listExports(8), latest = files.find(f => f.id === query.get('exports')) ?? files[0]
  const became = (f: (typeof files)[number]) => (f.automations.length ? `added to ${f.automations.map(w => `"${inline(w.name, 80)}" (workflowId ${w.id}): ${some(w.count)}`).join(', ')}` : f.added ? `${some(f.added)} added to contacts` : 'not used yet')
  return {
    label: site ? `Find leads, ${site.name}` : 'Find leads', ideas: latest && !latest.automations.length ? ['Which automation fits these people best?', 'Write emails for the people in my latest export', 'What should I check before I add them?'] : ['Who should I be looking for?', 'What makes a good lead list?', 'Which email campaign needs more people?'],
    text: [
      `Find leads: the owner's lead platforms, each on a tab, and the lists that were exported from them.${site ? ` Open: ${inline(site.name, 60)}.` : ''} You cannot see what a platform shows, so ask the owner when it matters. Only the owner can search there, export, and add an export to an automation or to contacts, with the buttons on this screen.`,
      `Platforms:\n${lines(sites.map(s => inline(s.name, 60)), 'None added yet.')}`,
      latest && `The latest export: "${inline(latest.name, 120)}" (fileId ${latest.id}), ${some(latest.rows)}, came in ${when(latest.createdAt)}. ${latest.here} of them are in the CRM now, ${latest.blocked} may not get emails. It was ${became(latest)}.\nIts columns: ${latest.columns.slice(0, 60).map(c => inline(c, 60)).join(', ')}`,
      files.length > 1 && `Other exports:\n${lines(files.filter(f => f !== latest).map(f => `"${inline(f.name, 120)}", ${some(f.rows)}, ${when(f.createdAt)}, ${became(f)}`), '')}`,
      downloadsWatch().on && 'New CSV files in the Downloads folder come in by themselves.',
    ].filter(Boolean).join('\n\n'),
  }
})
