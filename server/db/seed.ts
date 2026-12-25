import { createCalendar, listCalendars } from '../services/calendars.ts'
import { createField } from '../services/fields.ts'
import { saveSmartList, saveTemplate } from '../services/lists.ts'
import { createPipeline } from '../services/opportunities.ts'
import { guessCurrency, startFirstRun, STARTERS, starterStages } from '../services/setup.ts'
import { getSetting, setAccount, setSetting } from '../lib/settings.ts'
import { db, tags } from './index.ts'

/** Once, for a new data folder: enough that every screen works. The setup screen asks for the rest. */
export function seed() {
  if (getSetting('seeded')) return
  setAccount({ currency: guessCurrency() })
  createPipeline({ name: STARTERS[0].name, stages: starterStages(STARTERS[0].stages) })

  createField({ object: 'contact', name: 'Industry', key: 'industry', type: 'select', options: ['Agencies and marketing', 'Accounting', 'Online shops', 'Real estate', 'Property management', 'Insurance', 'Health', 'Engineering', 'Law', 'Architecture and design', 'Consulting', 'IT services', 'Software', 'Other'] })
  createField({ object: 'contact', name: 'LinkedIn', key: 'linkedin_url', type: 'url' })
  createField({ object: 'company', name: 'Team size', key: 'team_size', type: 'select', options: ['1-10', '11-25', '26-50', '51-200', '200+'] })

  db.insert(tags).values([
    { name: 'cold lead', color: '#155EEF' }, { name: 'warm lead', color: '#15B79E' }, { name: 'customer', color: '#039855' }, { name: 'needs help', color: '#DC6803' }, { name: 'referral', color: '#64748B' },
  ]).run()

  createCalendar({
    name: 'Intro call', slug: 'intro-call', color: '#3F51B5', durationMin: 30, intervalMin: 30, bufferAfterMin: 5, minNoticeMin: 720,
    titleTemplate: 'Intro call with {{contact.name}}', notesTemplate: 'Phone: {{contact.phone}}\nEmail: {{contact.email}}', description: 'A short call to see if we are a good fit',
  })
  createCalendar({ name: 'Demo', slug: 'demo', color: '#8E24AA', durationMin: 45, intervalMin: 45, bufferBeforeMin: 5, bufferAfterMin: 5, minNoticeMin: 720, titleTemplate: 'Demo with {{contact.name}}', notesTemplate: 'Phone: {{contact.phone}}\nEmail: {{contact.email}}' })

  saveSmartList({ name: 'New this week', filters: { match: 'all', conditions: [{ field: 'contact.created_at', op: 'in_last_days', value: 7 }] } })
  saveSmartList({ name: 'Gone quiet', filters: { match: 'all', conditions: [{ field: 'contact.last_activity_at', op: 'not_in_last_days', value: 14 }, { field: 'contact.open_opportunities', op: 'gte', value: 1 }] } })
  saveSmartList({ name: 'Customers', filters: { match: 'all', conditions: [{ field: 'contact.type', op: 'includes_any', value: ['customer'] }] } })

  saveTemplate({ name: 'Quick check-in', channel: 'sms', body: 'Hi {{contact.first_name | there}}, it\'s {{user.first_name}} from {{location.name}}. Any questions I can help with?' })
  saveTemplate({ name: 'Missed your call', channel: 'sms', body: 'Hi {{contact.first_name | there}}, sorry I missed your call. What can I help with?' })
  saveTemplate({ name: 'After the meeting', channel: 'email', subject: 'Next steps', body: '<p>Hi {{contact.first_name | there}},</p><p>Thanks for your time today. Here is what we agreed and what happens next:</p><ul><li></li></ul><p>Reply here with any questions.</p>' })

  setSetting('practice_mode', true)
  setSetting('primary_calendar', listCalendars()[0].id)
  startFirstRun()
  setSetting('seeded', Date.now())
}
