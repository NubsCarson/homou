# Things to know about the outside services

What we found out while building, in short. It explains code that looks odd. Prices and rules were checked in December 2026 and do change, so look them up before you rely on one.

## Claude
- **Two ways in.** An API key, or the Claude Code sign-in already on the computer, through the Agent SDK. The sign-in is meant for one person using their own plan on their own computer. Never collect, store or pass on somebody's Claude sign-in, and never run other people's requests through it. See [legal and compliance](https://code.claude.com/docs/en/legal-and-compliance).
- **A customer's text can open files.** With every tool switched off, Claude Code still read a file because a message contained `@/path/to/file`, and a line starting with `/` ran as a command. `verbatimPrompts: true` and `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` stop both. A test repeats this, so an update cannot quietly bring it back.
- **Refused with a 400:** `temperature`, `top_p` and `top_k`, starting the reply for the model, forcing a tool on Opus and Sonnet, and changing anything earlier in a chat that holds thinking blocks. So the date and live data go into the newest question, not into the system prompt.
- The app has to work without any of it. Every AI feature has a plain version or says what to connect.

## Other AI companies
Read on 2026-12-24. One driver for each way of talking, in `server/ai/providers/`: Responses (OpenAI, xAI), Interactions (Gemini), Chat Completions (OpenRouter, Mistral, DeepSeek, Groq, Perplexity) and Ollama's own. `tests/fake-models.ts` stands in for all of them and is as strict as their pages. `CRM_TEST_MODEL=gemini npx vitest run tests/ai.test.ts` runs a test for Claude through another company, and it has to come out the same.
- **What a model thought has to go back unchanged** while it uses tools, and everybody puts it somewhere else. DeepSeek and Gemini refuse the next question without it, the others just get worse and say nothing.
- **Nothing is stored over there.** OpenAI, xAI and Gemini keep every question for weeks unless `store: false` is sent. OpenRouter picks providers that learn from what they get unless `data_collection: 'deny'` is sent.
- **Gemini without billing learns from what is sent**, and Google says not to send personal details. No field says which kind a key is, so connecting also asks Gemini 4 Neon, which only answers a paid key.
- **They refuse fields they do not know.** What each one takes is decided in `schema.ts` and in the driver. A new model that refuses the finer points is asked once more without them, and remembered as simple until the CRM starts again.
- **OpenAI turns optional fields of a tool into required ones** unless `strict: false` is sent.
- **Ollama forgets the start of a long question without a word** when `num_ctx` is too small, and its address that looks like OpenAI's cannot set it. Its list can also hold cloud models, which are left out, because with those what you ask leaves the computer.
- **"No credit" looks different everywhere:** 429 at OpenAI, 402 at most, 401 at Perplexity, and at xAI only the words say it. A 402 from OpenRouter with a `Retry-After` is something else: the money is set aside for questions that are still running. All of it is in `problems.ts`.
- **A 403 can be about one model only**, because an account may switch models on and off. That says nothing about the key, so the company does not count as broken.
- **Thinking can end up in the answer.** Groq writes it there between `<think>` tags unless `reasoning_format: 'parsed'` is sent, which its GPT-OSS models refuse. Some models in Ollama do it too. `withoutThinking` in `talk.ts` takes it out everywhere, because an answer may become a message to somebody.
- **A broken use of a tool** arrives as it is at most of them. Groq, Gemini and Ollama say no instead, sometimes only after the answer began. Nothing has run by then, so it is asked for again.
- **Some do not say how many tokens were used.** Then it is counted from the letters, because nothing used would mean that the limit per month never stops it. The same goes for a price that is missing in a list.
- **A ChatGPT plan** can be used by open source tools that run on people's own computers ([OpenAI's page](https://developers.openai.com/siwc/token-sharing-open-source)). A copy that is hosted for others has to ask OpenAI first. OpenAI's own sign-in kit may not be used by a business, so `server/ai/signin.ts` is written from the documentation. A Gemini or SuperGrok plan cannot be used like this.
- **Prices** in `server/ai/catalog.ts` are from the companies' own pages, with the day. OpenRouter, xAI and Perplexity say theirs in the list. A model nobody knows the price of counts as much as the dearest one there, so the limit per month stops too early rather than never.

## Google
- **Which accounts can sign in depends on the type of app** made in the Google Cloud console:

| Type | Who can sign in | The catch |
|---|---|---|
| Personal | Only the account that made it | Can never be opened up to others |
| External, in testing | Up to 100 people you list | Everyone is signed out after 7 days |
| External, published, not verified | 100 people, ever | Shows an "unverified app" warning first |
| Internal | Everyone in one Workspace | Only that Workspace |

- **The Google Cloud console only opens with 2-Step Verification**, for Gmail addresses since May 2025 and for most Workspaces since October 2026 ([their page](https://docs.cloud.google.com/docs/authentication/mfa-requirement)).
- The link that turns on both services at once is `apis/enableflow?apiid=one,two`, the way [Google's own guides](https://docs.cloud.google.com/build/docs/build-push-docker-image) write it. The page for a personal app is `auth/overview/personal` ([how it works](https://support.google.com/cloud/answer/15544987)).
- A Workspace admin can block all of these, or allow one app by its client ID.
- The redirect address must match to the letter. `http://localhost` is allowed without https.
- People can untick permissions, so the answer is checked for what was really granted.
- Signing in ends when the password changes, when access is taken back, or after 6 months without use.
- Changes are asked for (`history.list`, `syncToken`) instead of pushed, because push needs a public address and a billing account. A 404 or 410 means the list is too old: read everything again.
- `calendar.events` alone does not allow asking when somebody is busy. That is `calendar.freebusy`.
- **Projects made since May 2026 get less** ([Gmail's quota page](https://developers.google.com/workspace/gmail/api/reference/quota)): 6,000 units a minute for each mailbox. Reading a whole email costs 60, so 100 of them use it all up. Sending costs 100, a look at what is new 3. That is why `turnToRead` in `google-mail.ts` reads 70 a minute at most. 1,000 older emails take about 15 minutes.
- Gmail sends 500 emails a day from a personal account and 2,000 from Workspace ([limits](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace)). A Workspace on trial also gets 500, and keeps that until it has paid $100 in total. For cold email, stay far below that.
- A send that timed out is looked up in Sent before it is tried again.
- `messages.rfcMessageId` of an email that failed means it may have left all the same. A clear no from Google takes it away again, so only then is an email written anew or handed to another mailbox.
- An email that waited for Google asks again before it goes out by itself: an answer since, the never-email list, a pause, the hours, and whether the automation is over for them.
- After waking up nothing goes on until every mailbox was read, or 10 minutes have passed.

## Twilio
- **No public address needed.** Incoming texts can be listed even when no webhook is set. Calls connect from the browser outwards. What happens while the CRM is closed (ringing, voicemail) is a small script in the owner's own Twilio account.
- **A trial account does not work.** It blocks recording, calling a browser and texts in your own words.
- **A new account cannot call US and Canadian phones until Twilio has approved its primary compliance profile** (the ID check in Trust Hub, free, [up to 48 hours](https://www.twilio.com/docs/trust-hub/profiles), sometimes a few days). A call from the browser then simply ends. Only Twilio's own log says why: [13225](https://www.twilio.com/docs/api/errors/13225), or [21216](https://www.twilio.com/docs/api/errors/21216) for a call made by API. Texts to anybody else fail with [21608](https://www.twilio.com/docs/api/errors/21608). Incoming calls and texts work. `whyBlocked` in `twilio-calls.ts` asks for the profile when a call ended at once.
- Buying a number and registering for US texts are the requests that spend money. They only ever follow a click that shows the price.
- Before a number is changed, its settings are saved, so disconnecting can put them back. The setup is saved after every step and carries on where it stopped.
- Every call has two halves. A missed call that went to voicemail says "completed" on the first one. The truth is on the second.
- `localhost` and `127.0.0.1` are different sites to a browser, each with its own microphone permission.
- **US numbers cannot text before registration (A2P 10DLC).** Without it carriers block the text, error 30034. It costs $19.50 once and $1.50 a month for a business with a tax ID that sends mixed texts, $2 a month without a tax ID, and takes days. The CRM registers it under Settings, Phone numbers (`server/services/registration.ts`). Someone with a company tax number (EIN) may not register as a sole proprietor.
- **The order counts when registering.** What describes the business (the trust product, and without a tax ID the small profile) is handed in before a business is registered with it, also before a practice one. A refusal can come minutes later, as a business with the status `FAILED`.
- A campaign may only go out when the business is `APPROVED` and its identity is verified. Otherwise its $15 review ends with code 30991.
- A business can be sent again three times, and only while it is `FAILED`. When a campaign is turned down because of the business (30894, 30903, 30915, 30972), a new campaign alone does not help.
- Twilio's site has no fields for the links to the privacy policy and the terms, so they are also written into how people agree.
- 911 and 1-900 numbers are refused on purpose.
- T-Mobile takes only so many texts a day from one registered business. What is over that fails with 30023, and the count starts again at midnight Pacific time. How many it is depends on the registration.

## Supabase
- The token is made on [their page](https://supabase.com/dashboard/account/tokens), and what each request needs is in [their list](https://supabase.com/docs/guides/platform/personal-access-tokens#permission-scopes). The names on the screen are the ones from there. Seeing the projects is "Projects (account-wide)", which is not "Project settings".
- Running SQL through the Management API is marked as beta there and can change.
- New secret keys (`sb_secret_`) go on `apikey` only. The old `service_role` key ends in early 2027, so a project that only has that one needs a new key by then.
- A free project is paused after a week with too little going on, and can be brought back for a year. Files over 50 MB are refused there.

## Cloudflare
- The preset link fills in the token by [their template rules](https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/). A name it does not know is dropped without a word.
- The public page is one Worker with one D1 database, on the free plan. Both carry a tag, and nothing without it is ever touched.
- A new `workers.dev` address takes a few minutes until it works everywhere.
- The Worker's logs stay off. They would keep the addresses of people who open an email.
- It never reaches into the CRM. The CRM pushes what the page shows and collects what happened there.

## Email opens
- An open is a tiny picture being loaded. Gmail loads it from its own servers, Apple Mail loads it for everyone, and some mail filters click every link. What looks like a machine is not counted, so opens are an estimate. Replies and bounces are exact.
- The copy in the CRM has no picture and no counted links in it, so your own look there never counts. A look at the sent copy in Gmail does.

## SQLite
- Drizzle transactions with better-sqlite3 cannot be `async`. Talk to other services before or after, never inside one.
- Never copy `crm.db` without its `-wal` file while the CRM runs. `backupNow()` does it right.
- Timers longer than about 24 days fire at once in Node. Everything planned lives in a table that is checked every few seconds.
- When the computer sleeps nothing runs, and all of it is late at once on waking. Sends have a "too late" limit, so nobody gets a text at 3 in the morning.

## A local app is still on the internet
A website open in the same browser can send requests to `127.0.0.1`. The checks at the top of `server/app.ts` stop that: the `Host` header (against DNS tricks), `Origin`, `Sec-Fetch-Site` and a header of our own. Only the way back from Google is let through, and it checks its own one-time code.
