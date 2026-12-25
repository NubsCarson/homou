export type Hit = { n: number; kind: 'open' | 'click'; token: string; at: number; /** Which link, counted from 0. */ link?: number; /** The program that asked. */ ua: string; /** The name of its network. */ net: string; /** It said itself that it was only looking ahead. */ pre?: boolean }

const SECOND = 1000
/** Nobody reads an email this soon after it was sent. */
const TOO_SOON = 5 * SECOND
/** Everything that belongs to one burst. A burst is only judged once it is surely over, see SETTLED. */
const BURST = 10 * SECOND, CROWD = 5, SWEEP = 5 * SECOND, SAME_VISIT = 60 * SECOND
export const SETTLED = 30 * SECOND

/** Mail services that fetch pictures through their own machines, but only when a person opens the email. */
const READS_FOR_PEOPLE = /GoogleImageProxy|YahooMailProxy/i
const SCANNER = /barracuda|proofpoint|mimecast|ironport|message ?labs|symantec|trend ?micro|sophos|fortinet|fireeye|trellix|forcepoint|cloudmark|\bvade|hornetsecurity|avanan|check ?point software|abnormal security|trustwave|retarus/i
/** Rented computers. Security tools run there, readers do not. Apple's private relay (Akamai, Cloudflare, Fastly) is left out, because people browse through it. */
const RENTED = /amazon|\baws\b|digitalocean|linode|akamai connected cloud|hetzner|\bovh|vultr|choopa|contabo|scaleway|leaseweb|oracle cloud|alibaba|tencent/i
const PREVIEW = /facebookexternalhit|slackbot|slack-imgproxy|whatsapp|telegrambot|discordbot|twitterbot|linkedinbot|skypeuripreview|bingpreview|existence discovery|google-?pagerenderer|applebot/i
const PROGRAM = /(?<!cu)bot\b|crawl|spider|scan|monitor|headless|phantomjs|python|curl|wget|go-http|java\/|okhttp|axios|node-fetch|undici|libwww|httpclient|ruby/i

/** What gives this one away on its own. */
function giveaway(hit: Hit, sentAt: number): string | null {
  const { ua, net, kind } = hit, microsoft = /microsoft/i.test(net), after = hit.at - sentAt
  if (SCANNER.test(`${net} ${ua}`)) return 'Checked by a mail scanner'
  if (hit.pre || PREVIEW.test(ua)) return 'Loaded for a preview'
  if (sentAt && after < TOO_SOON) return 'Too soon after sending to be a person'
  if (READS_FOR_PEOPLE.test(ua)) return null
  // Apple fetches every picture ahead of time, opened or not, and says nothing but this.
  if (ua.trim() === 'Mozilla/5.0') return kind === 'open' ? 'Loaded ahead of time by Apple Mail' : 'Checked by a program'
  if (!ua.trim() || PROGRAM.test(ua)) return 'Checked by a program'
  if (RENTED.test(net)) return 'Checked by a mail scanner'
  // Safe Links follows every link from Microsoft's own network, and then sends the reader on from theirs. Outlook on the web also shows pictures from there, so an open only counts as a check right after delivery.
  if (microsoft && (kind === 'click' || (sentAt && after < 120 * SECOND))) return 'Checked by Microsoft'
  if (kind === 'click' && /google(?! fiber)/i.test(net)) return 'Checked by Google'
  return null
}

/**
 * Tells people from machines, for everything that came in at once. For each number: why it was a machine, or null when a person did it.
 * When in doubt about a scanner it says machine, so that the numbers are rather a little low than made up.
 */
export function judge(hits: Hit[], email: (token: string) => { sentAt: number; links: number } | undefined): Map<number, string | null> {
  const verdict = new Map<number, string | null>(), sorted = hits.toSorted((a, b) => a.at - b.at)
  const source = (h: Hit) => `${h.net}\n${h.ua}`
  for (const h of sorted) verdict.set(h.n, giveaway(h, email(h.token)?.sentAt ?? 0))

  // Every link of one email at once.
  for (const clicks of Map.groupBy(sorted.filter(h => h.kind === 'click'), h => h.token).values()) {
    const links = email(clicks[0].token)?.links ?? 0
    if (links < 2) continue
    for (const first of clicks) {
      const together = clicks.filter(h => h.at >= first.at && h.at - first.at <= SWEEP)
      if (new Set(together.map(h => h.link)).size >= links) for (const h of together) verdict.set(h.n, verdict.get(h.n) ?? 'Every link was opened at once')
    }
  }
  // One program in one network, going through a pile of emails.
  for (const same of Map.groupBy(sorted.filter(h => !READS_FOR_PEOPLE.test(h.ua)), source).values()) {
    const emails = new Map<string, number>()
    for (let from = 0, to = 0, told = 0; to < same.length; to++) {
      emails.set(same[to].token, (emails.get(same[to].token) ?? 0) + 1)
      for (; same[to].at - same[from].at > BURST; from++) if (emails.get(same[from].token) === 1) emails.delete(same[from].token); else emails.set(same[from].token, emails.get(same[from].token)! - 1)
      if (emails.size >= CROWD) for (told = Math.max(told, from); told <= to; told++) verdict.set(same[told].n, verdict.get(same[told].n) ?? 'Many emails were opened at once')
    }
  }
  // Whatever else the same visitor did with that email around then was the machine too.
  for (const visit of Map.groupBy(sorted.filter(h => !READS_FOR_PEOPLE.test(h.ua)), h => `${h.token}\n${source(h)}`).values()) {
    const caught = visit.filter(h => verdict.get(h.n))
    for (const h of visit) if (!verdict.get(h.n) && caught.some(c => Math.abs(c.at - h.at) <= SAME_VISIT)) verdict.set(h.n, verdict.get(caught[0].n)!)
  }
  return verdict
}
