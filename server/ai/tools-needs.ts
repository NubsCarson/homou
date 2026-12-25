import { z } from 'zod'
import { needsForAi } from '../services/needs.ts'
import { add } from './registry.ts'

add({
  name: 'check_setup', label: 'See what is connected', group: 'Set up', risk: 'read', ownerOnly: true,
  description: 'What works, and what still has to be connected: why, what it costs and the link to do it. Also where the data is kept and what happens while the computer is off. Look here when something like a booking link, text or email is not possible.',
  input: z.object({}), title: () => 'See what is connected', run: () => needsForAi(),
})
