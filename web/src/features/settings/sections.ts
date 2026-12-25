import { BookOpen, Braces, Building2, CalendarDays, Database, FileText, KanbanSquare, MessageCircle, Palette, Phone, Plug, Sparkles, Tag, TextCursorInput, type LucideIcon } from 'lucide-react'

/** Every settings screen, in menu order. `words` are other names people search for. */
export const SETTINGS_SECTIONS: { key: string; group: string; label: string; description: string; icon: LucideIcon; words: string }[] = [
  { key: 'business', group: 'General', label: 'Your business', description: 'Used in messages, bookings and everything AI writes.', icon: Building2, words: 'name address timezone currency email signature about voice writing profile account' },
  { key: 'connections', group: 'General', label: 'Connections', description: 'All of it is optional. Contacts, companies, opportunities, tasks, your calendar, files and reports work without any of it.', icon: Plug, words: 'integrations accounts set up setup missing online offline hosting server' },
  { key: 'phone', group: 'General', label: 'Phone numbers', description: 'The numbers you text and call from. Get as many as you like.', icon: Phone, words: 'twilio sms text call voicemail greeting recording buy cancel call results outcomes dispositions area code toll-free registration a2p 10dlc' },
  { key: 'appearance', group: 'General', label: 'Appearance', description: 'How the CRM looks.', icon: Palette, words: 'theme dark light mode glass transparent see-through blur color picture background wallpaper' },
  { key: 'tags', group: 'Contacts', label: 'Tags', description: 'Labels for grouping people.', icon: Tag, words: 'labels' },
  { key: 'fields', group: 'Contacts', label: 'Fields', description: 'Extra details to keep on contacts, companies and opportunities.', icon: TextCursorInput, words: 'custom fields' },
  { key: 'values', group: 'Contacts', label: 'Custom values', description: 'Text you reuse in messages, changed in one place.', icon: Braces, words: 'variables merge' },
  { key: 'pipelines', group: 'Selling', label: 'Pipelines', description: 'The stages an opportunity moves through.', icon: KanbanSquare, words: 'stages deals opportunities' },
  { key: 'calendars', group: 'Selling', label: 'Calendars', description: 'What people can book, and when.', icon: CalendarDays, words: 'appointments availability hours booking link page schedule google calendars days off' },
  { key: 'widget', group: 'Messages and AI', label: 'Website chat', description: 'Let people write to you from your website, and agree to get texts.', icon: MessageCircle, words: 'widget chat bubble website form consent opt in sms texting privacy policy terms join a2p compliance' },
  { key: 'templates', group: 'Messages and AI', label: 'Templates', description: 'Texts and emails you send often.', icon: FileText, words: 'snippets texts emails' },
  { key: 'ai', group: 'Messages and AI', label: 'AI', description: 'Which model does what, what it may cost, and how it behaves.', icon: Sparkles, words: 'model models default claude chatgpt gemini grok spending limit cost budget pause suggested replies disclosure' },
  { key: 'knowledge', group: 'Messages and AI', label: 'Company knowledge', description: 'What every agent knows about your business.', icon: BookOpen, words: 'ai faq facts answers notes links files github code help center' },
  { key: 'data', group: 'System', label: 'Data', description: 'Practice mode, sample data and backups.', icon: Database, words: 'practice mode sample backup restore storage' },
]
