import { Resolver } from 'node:dns/promises'

const resolver = new Resolver({ timeout: 4_000, tries: 2 })
const none = (err: unknown) => ['ENOTFOUND', 'ENODATA'].includes((err as { code?: string }).code ?? '')
/** Whether anything takes email at this domain. Null when nobody could say, as without a connection. */
export async function lookUp(domain: string): Promise<boolean | null> {
  try {
    // A single "." is how a domain says that it wants no email at all.
    return (await resolver.resolveMx(domain)).some(mx => mx.exchange && mx.exchange !== '.')
  } catch (err) { if (!none(err)) return null }
  // Without a mail server on record, mail goes to the address of the domain itself.
  try { return (await resolver.resolve4(domain)).length > 0 } catch (err) { return none(err) ? false : null }
}
