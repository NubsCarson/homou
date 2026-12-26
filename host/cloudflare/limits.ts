/** Over one of the daily limits of the free plan. Everything that needs the database fails then, until midnight UTC. Cloudflare's pages do not say how it words that. */
export const isUsedUp = (err: unknown) => { const said = String((err as Error)?.message ?? err); return said.includes(USED_UP) || /exceeded.*\b(limit|free|allowed)\b|free (tier|plan)/i.test(said) }
/** The CRM itself has said it like this by the time it gets to the outside. */
export const USED_UP = 'Your CRM has used up what Cloudflare gives away for free in a day. It goes on by itself at midnight UTC. On the plan for $5 a month this does not happen.'
