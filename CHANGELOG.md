# What changed

## Unreleased

- **Native MCP server (`homou mcp` & `POST /api/mcp`):** zero-dependency JSON-RPC 2.0 MCP support over stdio and Streamable HTTP with 15 domain tools (including `homou_projects_segments`), `homou_request` full-API access, automatic live-server probing for instant UI refresh, live schema/account resources, and `homou connect` client config output — all governed by the same rights, visibility, locks, and approval gates.
- **Projects and target segments:** organize pipelines, companies, contacts, and opportunities by project and target segment (`active`, `testing`, `paused`, `ignored`) with a sidebar project switcher, a dedicated `/segments` screen, and full REST + MCP support.
- **Personal API tokens, team sync UI, and approval staging:** create and revoke `hm_live_` tokens and copy ready-to-paste MCP snippets under Settings > API & MCP; configure Cloudflare worker sync (default `https://sync.homou.io`, automatic background push/pull, optional end-to-end encryption) and manage active contact locks under Settings > Team sync.
- **Contact locks and permanent SHA-256 never-email entries:** short-lived locks under `/api/locks` keep two people or tools from messaging the same contact at once, and permanent (`sticky`) never-email entries can store SHA-256 digests without keeping personal addresses in plain text.
- **Faster pipeline counts, paged deals, and domain lookup:** `POST /api/opportunities/counts` counts in SQL, `POST /api/opportunities/query` accepts `limit` and `offset`, and `GET /api/companies/existing` matches companies by normalized domain using an index.
- **Server CSV, live event stream, inbound hooks, and out-of-office fallback:** import and export contacts and companies as CSV from the server, follow `{ topic, ts }` updates on `GET /api/events/stream`, receive webhooks at `POST /api/hooks/:id`, and parse out-of-office return dates even when no AI key is connected.

## 1.0.1

- Connecting a Google account from the app works again when your CRM runs online. It used to end with "Sign in to go on" in the browser.

## 1.0.0

The first version for everybody.

- Contacts, companies, opportunities, tasks, a calendar, files and reports, right on your computer.
- One inbox for texts, emails, calls and voicemail, with your own Google and Twilio accounts.
- Automations with texts, emails, calls, waits and questions, for one person or a list. Cold email from many inboxes with slow starts, limits and stopping at bounces.
- Booking links and a website chat on a small page in your own Cloudflare account.
- AI agents and Ask AI, with Claude, ChatGPT, Gemini, Grok and others, or a model on your own computer. They ask before they send.
- Your data in your own Supabase and on several computers, if you want that.
- An app for Mac, Windows and Linux that keeps itself up to date.
- Deleted contacts, companies and opportunities can be brought back for 30 days, with everything that belonged to them: by Undo, or under Settings, Data. Whoever writes, calls or books in that time comes back by themselves.
- The dialer is a call log now: play each recording, open its transcript, search in names, numbers and what was said, and filter by number, person and missed calls. The conversation shows the same on the call.
- Every phone number has a page of its own, with its name, whose it is, who rings, recording, transcripts, the voicemail greeting and its texts.
- Recording is a choice for each number, with a sentence that tells the other side. Numbers that were recorded before still are. Transcripts say who said what, 2.4 cents a minute at Twilio, off until you switch them on.
- An incoming call leaves the conversation unread, answered or not.
- A call can be handed over to a teammate or another number while it goes on, after asking them first or right away. If nobody takes it, it comes back.
- A voicemail greeting in your own voice, for all numbers, for one number or for the numbers of one person.
- Calls can ring your own phone too, also while the CRM is closed. Off until you switch it on, because Twilio charges for the second call.
- **Where an appointment happens** is a choice for each one: Google Meet, a phone call, a location or nowhere. Google makes the link by itself, and takes it off again when the place changes.
- **Teams:** as many people as you like. Each has their own contacts, number, mailbox, calendar and rights, and sees all of it or only what is theirs. Leads are shared out in turn, calls ring for several, and somebody who is away or leaves hands everything over with one click.
- **Run it online:** with one button the whole CRM moves to your own account at Cloudflare or Vercel, runs with your computer off, and comes back the same way. Your team signs in there from anywhere.
- **Connecting Google** is written down click by click, also for somebody who has never been there. Or one button copies the instructions for an AI agent that does it in your browser. When your CRM gets another address, it says that Google has to know it and shows how.
- **Your own email and calendar** stand under Settings, My profile, for everybody. Right after connecting one question says whose emails come in: only people in your contacts, or everybody who writes to you.
