// Prints a link for the first person to choose a new password with. For a server on the internet, or for a lost password. It works once, for 24 hours.
// `npm run sign-in-link`, in the folder of the CRM and with the same settings the CRM runs with.
import { pageFor } from '../server/lib/address.ts'
import { linkForFirst } from '../server/services/logins.ts'

console.log(linkForFirst(pageFor('')))
