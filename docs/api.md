# The API

What the screens and the server agreed on. Contacts, opportunities, messages, calendars and settings are not in here, read `server/routes/crm.ts` for those. Everything below is under `/api` and only answers on this computer.

## Automations (`server/routes/workflows.ts`)
On screen they are automations. The code, the tables, `/api/workflows` and `/workflows` keep the word workflow. Types are in `shared/campaigns.ts`, `shared/workflows.ts` and `shared/views.ts`, what may be sent is in `shared/inputs.ts`. Fixed paths stand before `/:id`.

- An automation is a row in `workflows`, a person going through it a row in `workflow_runs`, and `workflow_people` has one row per person and automation: file columns, mailbox, label, when they start. Where they are is only in their run, read with `PERSON_STATUS` (`server/workflows/people.ts`).
- It emails a list (an "Email campaign") when `settings.sending` is set and it has an email step: `emailsAList`. Only people who were added by hand, from a list or by another automation wait for their turn. Whoever a trigger brings gets everything right away.
- The steps have versions, "Make changes live" is a new one. Settings and switched-off wordings count at once.
- Email step, in `config`: `subject` and `html` are wording A, `wordingId` its id ("a" when missing), `others` the wordings after it, `thread` is `reply` or `new`. A step without `thread` was made before there was a choice and is sent the old way. Read and write them with `wordingsOf` and `withWordings`.

| Route | Returns |
|---|---|
| `GET /workflows` | `WorkflowSummary[]`, last changed first |
| `POST /workflows` `{ name, description?, graph?, settings?: SettingsPatch, list?: true }` | `Workflow`, a draft. `list` starts with what fits a list of people: `DEFAULT_SENDING`, `LIST_EMAIL`, every connected mailbox, stop when they answer, once per person |
| `GET /workflows/email-stats?kind=campaigns\|all&from=&to=` or `&range=30d` | `EmailReport` without `steps`. Over every email campaign, or over every automation |
| `POST /workflows/write` `{ workflowId, stepId, prompt, model? }` | `{ wordings: Wording[] }` written by AI. Nothing is saved |
| `GET /workflows/contact/:contactId` | `PersonView[]`, one per automation, the ones they are still in first |
| `GET /workflows/source/:recordId` | `{ id, name } \| null`: the automation an opportunity or an appointment came from, by the same rule as the numbers |
| `GET /workflows/runs/:runId` | `WorkflowRunView & { logs: WorkflowLog[] }` |
| `POST /workflows/runs/:runId/stop` | `{ ok: true }` |
| `POST /workflows/runs/:runId/retry` | `WorkflowRunView`, from the failed step |
| `GET /workflows/:id` | `WorkflowSummary` |
| `PATCH /workflows/:id` `{ name?, description?, graph?, settings?: SettingsPatch, wordingsOff? }` | `Workflow`. `graph` is the draft. Settings are merged key by key and count at once. 400 when shares do not add up to 100 or do not name exactly the chosen mailboxes, and when `sending: null` while people are in it |
| `DELETE /workflows/:id` | `{ ok: true }` |
| `POST /workflows/:id/duplicate` | `Workflow`, without people and without a first or last day |
| `GET /workflows/:id/check?practice=` | `Check`: what stops it, what it still needs, what is worth reading, how long it takes |
| `GET /workflows/:id/changes` | `ChangeCheck`: what "Make changes live" means for the people in it |
| `POST /workflows/:id/publish` `{ practice?, people?: 'move' \| 'stay', finished?: boolean }` | `Workflow`. Turn on, carry on and make changes live are this one call. `people` is `stay` when left out. 422 with `data: Check` when something is missing |
| `POST /workflows/:id/pause` | `Workflow`. Everybody stays where they are |
| `POST /workflows/:id/unpublish` `{ stopRuns }` | `Workflow`, off. People who have not started stay on the list |
| `GET /workflows/:id/counts` | `Record<stepId, { done, waiting, failed, paths?: Record<branchId, number> }>` for the cards. People, each once |
| `GET /workflows/:id/stats?from=&to=` or `?range=30d` | `AutomationStats`. Days in the account timezone, both included. Leave them out for all time |
| `GET /workflows/:id/activity?type=&before=&limit=&personId=` | `Activity[]`, newest first |
| `GET /workflows/:id/people?show=&at=&search=&sort=&dir=&limit=&offset=&ids=` | `PeopleList`. `show`: a `PersonStatus`, `answered`, `interested` (all good labels), `only_interested` or another `Interest`, several with commas. `at`: a step id |
| `POST /workflows/:id/people` `PeopleInput` | `PeopleImport`. Works on, off and paused. With addresses nobody could check and without `unsure`, nobody is added and `ask` says how many |
| `POST /workflows/:id/people/update` `{ ids, action?: 'pause' \| 'resume' \| 'stop' \| 'skip', interest? }` | `{ changed }`. `skip`: past a step that failed |
| `POST /workflows/:id/people/remove` `{ ids }` | `{ removed }` |
| `POST /workflows/:id/mailboxes/:mailboxId/let-go` | `{ people }`: its people go on from the other mailboxes |
| `POST /workflows/:id/preview` `{ stepId, wordingId, personId? }` | `EmailPreview`, from the draft |
| `POST /workflows/:id/test-email` `{ stepId, wordingId, to, personId? }` | `{ ok, simulated }`. One real email to the owner's own address. Never counted |
| `POST /workflows/:id/test` `{ contactId, stepId? }` | `WorkflowRunView & { logs }`. Runs the draft now, or only that step: waits are skipped, nothing is sent or changed, AI steps do run |
| `GET /workflows/:id/runs?status=&stepId=` | `WorkflowRunView[]`, newest first, 200 max. `stepId`: people at that step, or who did it |

`ids` of people are rows of `workflow_people` everywhere. `GET /conversations?channel=campaign` is everyone who answered an email campaign, and each conversation carries `campaign: { id, name, personId, interest }`.

Live topics: `workflows` for automations, their people and the never-email list, `workflow-runs` for runs, `emails` for sent, opened, clicked and answered, `mailboxes` for mailbox changes.

**Addresses in the browser**
| Address | Screen |
|---|---|
| `/workflows`, `?tab=email-stats`, `?tab=mailboxes&box=<id>`, `?tab=never-email`, `?show=campaigns\|other` | the list and its tabs |
| `/workflows/new`, `?file=<fileId>`, `?contacts=1` | a new automation |
| `/workflows/:id`, `?tab=people\|stats\|settings`, `?step=`, `?w=<wordingId>`, `?person=`, `?run=`, `?show=`, `?at=` | one automation. `?tab=people&run=` and `?status=failed` from old links keep working |
| `/campaigns`, `/campaigns/:id`, `/automations/*` | go to `/workflows`, `tab=blocklist` to `never-email`, `tab=results` to `email-stats` |

**What the pieces ask of each other**
| From | Name |
|---|---|
| `server/workflows/people.ts` | `PERSON_STATUS`, `addPeople`, `listPeople`, `personsOf`, `updatePeople`, `removePeople`, `listActivity` |
| `server/workflows/store.ts` | `listSummaries`, `summaryOf`, `createWorkflow`, `saveWorkflow`, `publish(id, { practice, people, finished })`, `pauseWorkflow`, `unpublish`, `counts` |
| `server/workflows/check.ts` | `checkWorkflow(id, practice)`, `changesOf(id)` |
| `server/workflows/engine.ts`, `answers.ts`, `boxes.ts`, `email.ts` | `endRun(run, outcome, reason)`, `labelPeople(workflowId, ids, interest)`, `letGo(workflowId, mailboxId)`, `previewStep`, `testStep` |
| `server/services/email-report.ts` | `statsByWorkflow(id?)`, `statsByVariant(id)` by "<step id>/<wording id>", `reportOne(workflow, range)`, `reportAll(range, kind)`, `cameFrom(recordId)`, `EMAIL_LISTS` |
| `server/services/automation-stats.ts` | `automationStats(workflowId, range)` |
| `server/services/never-email.ts` | `listBlocked`, `block`, `unblock`, `blockedAs`, `neverEmail`, `namesFor` |
| `server/ai/email-write.ts` | `writeEmail({ workflowId, stepId, prompt, model? })` |
| `web/src/features/workflows` | `AddPeopleDialog({ open, onOpenChange, workflowId?, contactIds?, fileId? })`, `InterestBadge`, `InterestMenu`, `PersonState({ person })`, `labelAnswer({ workflowId, personId }, interest)` |
| `web/src/features/stats` | `StatsTab({ workflow })`, `AllEmailStats`, `StepNumbers({ workflowId, stepId })` |
| `web/src/features/mailboxes` | `MailboxesTab`, `NeverEmail` |
| `web/src/lib/queries.ts` | `useMailboxes`, `useCameFrom(recordId)` |

## Never email (`server/routes/blocklist.ts`)
| Route | Returns |
|---|---|
| `GET /blocklist`, `POST /blocklist` `{ values: string[] }`, `DELETE /blocklist/:id` | `Blocked[]`: addresses and whole domains that nothing automatic writes to |

`blockedAs(address)` says whether an address is on the list. `neverEmail(contactId, address)` is what `sendMessage` asks for everything the owner did not write or approve (409 `never_email`), copies included: whoever wrote or booked in the last 24 hours may get an answer, but never after they unsubscribed. An agent asks first. Automations pass everyone on the list over, also those, and "Message many" leaves them out (`blocked` in its check).

## AI (`server/routes/ai.ts`)
| Route | Returns |
|---|---|
| `GET /ai/status` | `AiStatus` |
| `POST /ai/connect` `{ mode: 'signin' }` or `{ mode: 'key', key }` | `AiStatus`. Makes one tiny test call first and only saves on success |
| `POST /ai/disconnect` | `AiStatus` |
| `PATCH /ai/settings` `{ paused?, monthlyCapUsd?, disclosure? }` | `AiStatus` |
| `GET /ai/tools` | `ToolInfo[]` |
| `GET /ai/agents`, `POST /ai/agents`, `GET/PATCH/DELETE /ai/agents/:id` | `AgentView[]`, `AgentView`. `look` is the face, a `color` and a `face` by number: given once per agent, and changed with `PATCH { look }`. `working` is true while a run is going, `latest` is the last one that ended |
| `POST /ai/agents/:id/missed` `{ look }` | the people in `missed`, who came while no AI was connected or it did not answer (sign-in ended, plan limit, no credit, no internet): the agent looks at them after all, one after the other, or lets them go |
| `GET /ai/agents/:id/report?days=` | `AgentReport` for the last 7 to 90 days |
| `POST /ai/runs/:id/done` `{ done }` | `{ ok: true }`. Takes what an agent passed on to the owner off the list, or puts it back |
| `GET /ai/agents/templates` | `AgentTemplate[]`. The support agent keeps track in a pipeline only when there is one with "support" in its name |
| `POST /ai/agents/draft` `{ prompt }` | `AgentTemplate` written by AI from a sentence |
| `POST /ai/agents/:id/run` `{ contactId?, task?, test? }` | `AiRunView` straight away with status `running`; progress arrives as the `ai-runs` topic |
| `GET /ai/runs?agentId=&contactId=&kind=&limit=` | `AiRunView[]` newest first |
| `GET /ai/runs/:id` | `AiRunView` |
| `POST /ai/runs/:id/stop` | `{ ok: true }` |
| `GET /ai/approvals?status=pending` | `ApprovalView[]` |
| `GET /ai/approvals/count` | `{ count }` pending |
| `GET /ai/approvals/:id` | `ApprovalView` |
| `PATCH /ai/approvals/:id` `{ args }` | `ApprovalView`. Edit before approving; checked against the tool's schema |
| `POST /ai/approvals/:id/approve` `{ always?: boolean }`, `POST /ai/approvals/:id/deny` | `ApprovalView`. `always` sets that agent's tool to auto (never allowed for destructive tools) |
| `GET /ai/threads` | `{ id, title, updatedAt }[]` past Ask AI chats |
| `GET /ai/threads/:id` | `AiRunView[]` oldest first, one per question |
| `POST /ai/chat` `{ threadId, message, context?: { path, contactId?, opportunityId? } }` | Server-sent events: `text` `{ delta }`, `step` `AiStep`, `done` `AiRunView`, `error` `{ error, code, data? }`, where `data.until` is when a plan limit is over |
| `POST /ai/reply` `{ contactId, channel, instruction? }` | `{ runId, body, subject?, actions: SuggestedAction[] }` |
| `POST /ai/rewrite` `{ text, how }` | `{ text }`. `how` is `shorter`, `friendlier`, `professional`, `fix` or free text |
| `POST /ai/action` `{ tool, args, contactId? }` | `{ result }`. Runs one suggested action the user clicked |
| `GET /ai/brief/:contactId`, `POST /ai/brief/:contactId` | `{ text, updatedAt, stale } \| null`; POST writes a fresh one |
| `POST /ai/updates/:contactId` | `{ actions: SuggestedAction[] }` CRM updates suggested from the latest conversation |
| `POST /ai/morning` | `{ text }` wording for the Home brief, built from `GET /reports/today` |
| `POST /ai/workflow-draft` `{ prompt, graph?, list?, model? }` | `WorkflowDraft`: `{ name, graph, list, settings?, notes }`. Valid against `findProblems` except things only the user can choose. `graph` given means edit it, `list` that it is for a list of people. In the answer `list` says whether it is, and `settings` what the steps need, such as counting opens |

Any AI route answers 409 with `code: 'not_connected'`, `data: 'claude'` when no AI is connected (the word is from when there was only one), 429 `code: 'ai_limit'` when a plan limit or cap is reached, 423 `code: 'ai_paused'` when AI is paused.

## AI models (`server/routes/models.ts`)
`shared/models.ts` has the companies, the words about them, and how a model is named: the company, a slash and its own name for it, or one of `smart` (the default), `fast` (quick jobs) and `best`. That is what a chat, an agent and an AI step hold. Topic `ai`.
| Route | Returns |
|---|---|
| `GET /ai/models` | `ModelsView`: every company, the models of the connected ones, what the three words stand for now, and what you picked |
| `PATCH /ai/models` `{ smart?, fast? }` | `ModelsView`. `null` goes back to choosing by itself |
| `POST /ai/companies/:company/connect` `{ mode: 'key', key }`, `{ mode: 'signin' }` or `{ mode: 'local', address? }` | `ModelsView`. One tiny question first, saved only when that works (400 `connect_failed`) |
| `POST /ai/companies/:company/signin` | `{ url }` of a page of the company, which comes back to `/auth/callback`. Only where `signin` is `browser` |
| `POST /ai/companies/:company/refresh` | `ModelsView`, with its own list of models read again |
| `DELETE /ai/companies/:company` | `ModelsView` |

An error that comes from a model carries `ModelErrorData`: the company and the model. The screen offers another one that is connected. Nothing switches by itself. `model_gone`: the company does not offer it any more. `model_closed`: this account may not use it, or it cannot do what is needed there.

## Phone (`server/routes/phone.ts`)
Types in `shared/views.ts`. As many numbers as wanted, one of them the default. `sid` is Twilio's id of a number.
| Route | Returns |
|---|---|
| `GET /phone/status` | `PhoneStatus`, with a `PhoneLine` per number: what it can do, price, whether its texts get through (`texting.state`: `setting_up` until a text from it arrived, and only then `registered`, in the words of `NUMBER_SAYS`), what uses it, its own greeting, and whether it is still at Twilio |
| `POST /phone/connect` `{ accountSid, authToken }` | `PhoneStatus`. With the same account again it only takes a new key, and the numbers stay |
| `GET /phone/countries` | `PhoneCountry[]`: where numbers can be bought, and which kinds |
| `GET /phone/available?country=&kind=&areaCode=&place=&contains=` | `PhoneOffer[]` with today's price from Twilio. Only numbers that need no address |
| `GET /phone/owned` | `PhoneOwned[]`: on the account and not used here |
| `POST /phone/buy` `{ phoneNumber, monthly }` | `PhoneStatus`. Only ever called from an explicit click that shows number and price. 409 `search_again` when it was not offered at that price in the last half hour. Twilio is asked once, and a lost answer is looked up on the account |
| `POST /phone/use` `{ sid, takeOver? }` | `PhoneStatus`. Use a number already on the account. 409 `number_in_use` with `data.usedBy` when it works for another tool and `takeOver` is not set |
| `PATCH /phone/lines/:sid` `{ label?, greeting?, toVoicemail?, isDefault? }` | `PhoneStatus` |
| `GET /phone/lines/:sid/uses` | `PhoneUses`: what giving it back would touch |
| `POST /phone/lines/:sid/leave` | `PhoneStatus`. Back to its old settings, still on the account. 502 `cannot_restore` when that fails |
| `POST /phone/lines/:sid/give-back` `{ number }` | `PhoneStatus`. Cancels it at Twilio. Only ever called from an explicit click |
| `POST /phone/lines/:sid/repair` | `PhoneStatus`. Its calls come here again, after somebody changed that at Twilio |
| `POST /phone/disconnect` `{ force? }` | `PhoneStatus`. Restores the original settings of every number. 502 `cannot_restore` when that fails; `force` forgets them anyway |
| `PATCH /phone/settings` `{ record?, voicemailGreeting? , ringSeconds? }` | `PhoneStatus`. For all numbers |
| `GET /phone/token` | `{ token, identity }` for the browser phone |
| `POST /phone/sync` | `{ ok: true }` check for new texts and calls now |
| `GET /phone/recordings/:callId` | redirect to the audio saved on this computer, 404 until it is ready |
| `GET /phone/from?contactId=&for=` | `{ number, problem }`: the number somebody is texted from when nobody picks another one. `for=call` for calls |
| `POST /phone/dial` `{ phone, contactId?, from?, taskId?, again?, tab? }` | `{ phone, contactId, name, connected, practice, from }`. Checks a call before it is made: emergency numbers, do not disturb, sample people, your own number. `connected` false means there is no line yet, `practice` that nothing rings. With `taskId` it is a call from the list and the rules of the list count too: not at night there, not a wrong number, nobody a second time today unless `again`. With `tab` it takes the line, and 409 `busy` when another window is on a call |
| `POST /phone/line` `{ tab, on }` | `{ ok: true }`. Which window is on a call. Said every few seconds while it goes on, and forgotten after 90 seconds of silence |
| `GET /phone/blocked` | `{ why }`: why Twilio blocks calls to US and Canadian phones, or `null`. Asked when a call ended at once, because the browser is not told |
| `GET /phone/caller?phone=` | `{ contactId, name, companyName }` or `null` |
| `GET /phone/calls?contactId=&since=` | `RecentCall[]`, newest first, 30 max without `since` |
| `POST /phone/calls` `{ phone, contactId?, direction, sid?, line?, answered?, outcome?, notes? }` | `Call`. With `sid` a call running in the browser, without it one made on another phone. `line` is your number |
| `PATCH /phone/calls/:id` `{ outcome?, taskId?, at?, notes?, onContact? }` | `Resulted`: the call, and what became of its tasks. `outcome` is the id of a result, `null` takes it back with everything it did. `at` is when to call again. `before` in the answer is what to send for Undo. `onContact` also keeps the notes on the contact |
| `GET /phone/results` | `CallResult[]`: what can be said about a call, in the order of the owner. `off` is hidden, `gone` removed and only there for old calls |
| `POST /phone/results` `{ name, then }` | `CallResult`. `then`: `done`, `next_day` or `ask` |
| `PATCH /phone/results` `{ results }` | `{ results, usedBy }`. The whole list: order, names, hidden ones. An own one that is missing is removed, and `usedBy` names the automations that still use what was removed or hidden just now |
| `GET /phone/list?tab=` | `CallRow[]`: everybody with an open call task, and for each whether and from when on they can be called. `tab` is the window that asks, so its own call does not count as one in another window |
| `POST /phone/list/check` `{ ids, agreed? }` | `CallCheck`: whom calling these contacts would reach, who waits because it is night there, and who is left out and why |
| `POST /phone/list` `{ ids }` | `{ taskIds, added }`. Puts them on the list of calls, each of them once |

**How a call went.** `shared/calls.ts` has the seven results, `server/services/call-results.ts` the own ones (setting `call_results`) and what each does. A result is kept by id, so a new name changes nothing else. `setResult()` acts on the open call tasks of that person, remembers what it did, and an Undo puts back exactly that. Older words ("Left a voicemail") are read as the closest result by `resultId()`.

**The list of calls** is nothing but the open tasks of type `call`. `server/services/call-list.ts` says who can be called, and `mayCall()` checks it again for every single call. `server/lib/their-time.ts` knows what time it is for somebody: their own time zone, or the ones their area code lies in. `web/src/features/phone/session.ts` holds one sitting, for one window.

**In automations** a result is the event `call.result` `{ callId, direction, result }`, sent once the few seconds for Undo are over (`tellResults()`, which also sends what a closed CRM still owes). The trigger `call_ended` with `status: 'picked'` and `results: id[]` starts with it, once per call. The step `wait_call` waits for the next result of that person after it and goes on by `branches` on `call.result`, or by the last one after `timeout`. A `create_task` step of type `call` makes no second open call for the same person.

**Texts and emails to many people**
| Route | Returns |
|---|---|
| `POST /contacts/message/check` | Who gets it, who is left out and why, how many were never told how to stop, so theirs says it (`needStop`), for whom it is night (`night`), and an example |
| `POST /contacts/message` `{ ..., id? }` | `{ id, messageIds, skipped }`. All of them are written at once or none. With the same `id` again nothing is sent twice |
| `GET /contacts/message/going` | `ManyView[]`: what is still going out, how far it is and when it will be done |
| `POST /contacts/message/going/:id` `{ do: 'pause' \| 'go' \| 'stop' }` | `{ stopped }` |

`server/services/many.ts` sends them, one a second. They wait for the morning where it is night, for the internet or your account when nothing gets through (`stuck`, and `why` says it), and for the next day when T-Mobile takes no more (error 30023). When the CRM was closed for more than three days they are paused instead of going out late.

**Which number.** `numberFor()` in `server/services/phone-numbers.ts` decides for everything that texts or calls. `fromNumbers` holds one number, or several that take turns, where one person always gets the same one. It is on `POST /messages`, `POST /contacts/message`, the "Send text" step (`config.fromNumbers`, input `phone_numbers`) and an agent's `scope`. Left out, it is the number they last wrote to or called, or that you picked for them since, and the default for someone new. A number that is gone or cannot text stops the send with the reason. Nothing goes out from another one instead. `GET /connections` lists the numbers for pickers under `phone.numbers`.

## Registering for texts to US phones (`server/routes/registration.ts`)
Everything is under `/phone/registration` and answers with a `RegistrationView` (`shared/registration.ts`), except where it says otherwise. The tax ID is not part of any request: it is checked in the browser tab and never leaves it.

`texts` is written from what stands in the form now. `registered` is what the owner said yes to and what went out. When the business is corrected at Twilio before the campaign is out, the words for the chat form get the new name by themselves, and texts of the owner's own wait for them. `nextStep(view)` is where the wizard opens.

| Route | What it does |
|---|---|
| `GET /` | How it stands. The first time, it also looks at Twilio in the background |
| `PATCH /` `Partial<RegistrationForm>` | Saves fields. 409 when it was sent already and can't be changed |
| `POST /look` | Asks Twilio now, and goes on with whatever was waiting for the answer |
| `POST /check` | Runs all checks and, once Twilio has verified the business, the free rehearsal |
| `POST /rehearse` | The rehearsal again |
| `POST /draft` `{ fields }` | `Partial<RegistrationForm>` written by AI. Nothing is saved |
| `POST /send` `{ price, move? }` | **Costs money.** 409 `price_changed` when `price` (cents) is not the one on the button, `check_again`, `guided`, `lost`, `profile`, and `move` when a number is still in the messaging service of a registration the owner started over from (`leftBehind`). With `move: true` it goes over right before the campaign goes out |
| `POST /ask-again` `{ price }` | After an answer got lost: looks first. **Costs money** only when nothing is there and `price` is not null |
| `POST /business/again`, `/campaign/again` | Sends it again after a rejection, free. 409 `edit_there` when Twilio only allows it on its own site |
| `POST /campaign/new` `{ price }`, `/business/email` `{ price }` | **Costs money.** Replaces a campaign that was turned down (409 `over` when the business has to be registered again too, `kind` when Twilio called it the wrong kind and it still is), and repeats the email check for companies on a stock exchange (409 `unsure` when Twilio did not answer) |
| `POST /business/text` | Sends the text that wants a YES once more, also after Twilio turned the business down for not answering |
| `POST /start-over` | Forgets a registration that was turned down, to register another way |
| `POST /numbers/release` | Takes the numbers in `leftBehind` out of the old messaging service, for whoever sends the new campaign on Twilio's site |
| `POST /numbers/:sid` `{ swap?, move? }` | Adds a number. 409 `only_one` and `elsewhere` ask before they take something away |
| `POST /numbers/:sid/test` `{ phone }` | `{ ok, text }`. One text to the owner's phone, about 1 cent |
| `GET /carriers?from=&to=` | `{ why, link }` when carriers would stop a text between these two, else `null` |
| `POST /consent` `{ ids, how, marketing }` | `{ noted, had, stopped, declined, noPhone }`. Writes down where a list of people agreed |

`sendMessage` refuses a text US carriers would stop with 409 `not_registered` and `data.link`. Automations skip the step with that reason.

## Google (`server/routes/google.ts`)
One Google app per CRM, made by the owner, lets in every account. Types in `shared/views.ts`.

| Route | Returns |
|---|---|
| `GET /google/status` | `GoogleStatus` with the app and what counts for every account |
| `POST /google/app` `{ pasted }` or `{ clientId, clientSecret }`, `personal?` | `GoogleAppView`. `pasted` is the file Google offers to download. Asks Google whether it knows the app before saving it. The secret is stored encrypted and never sent back |
| `GET /google/open?tag=&account=&email=&calendar=true` | redirect to Google's sign-in page. Opened in a window of its own. `tag` is any new name, `account` signs that one in again, `email` is picked at Google already, `calendar` asks for the calendar too. The desktop app has to hand it to the real browser, because Google refuses windows inside an app |
| `GET /google/open/:tag` | `SignInView`: how that sign-in goes. Topic `google`. It stays `waiting` when Google shows an error on its own page |
| `GET /google/callback` | a small page that closes itself, or a redirect for the sign-in of the booking page |
| `PATCH /google/settings` `{ signatureFromCrm?, inviteGuests? }` | `GoogleStatus` |
| `POST /google/sync` | `{ ok: true }` after checking every account |

## Reports (`server/routes/reports.ts`)
| Route | Returns |
|---|---|
| `GET /reports/today?timezone=` | `TodayView` for Home. `practiced`: something was written in practice, so Home says that practice mode is on. `timezone` is the one of the computer it is shown on, without it the account's |
| `GET /reports/overview?from=&to=&pipelineId=` | `OverviewReport`. `from` and `to` are days ("2026-03-01"), both included, in the account timezone. `pipelineId` narrows only the deal numbers |

## First run (`server/routes/setup.ts`)
| Route | Returns |
|---|---|
| `GET /setup` | `SetupView`. `pending` only in a brand new copy, until setup is finished or skipped, or someone was added |
| `POST /setup/pipeline` `{ key }` | `SetupView`. Turns the pipeline a new copy came with into another of `pipelines` |
| `POST /setup/finish` | `SetupView` |

`GET /` carries `data-opening="first"` on its `<html>` while setup is pending, so the page is black with the light of the opening before anything is loaded (`web/index.html`, and the same in `desktop/start.html`). `web/src/features/opening/list.ts` is the list of its scenes. `data-film` in the app marks what it hands over to: the logo, the name of the business, the greeting and Home itself. How far somebody came is the saved choice `opening`.

## Backups and saved choices (`server/routes/crm.ts`)
| Route | Returns |
|---|---|
| `GET /backups`, `POST /backups` | `{ name, size, createdAt }[]`, newest first, and `{ name }` of a new one |
| `POST /backups/:name/restore` | `{ startsAgain }`. Saves how it is now, answers, and starts the CRM anew with that backup. On Windows it only stops, and `startsAgain` is false, except in the desktop app. `since` in `GET /health` tells the new start from the old one. `app` in there is `homou-crm`, and was `open-crm`: apps and start files look for the end of it |
| `GET /hold` | `HoldView` or null: automations are on hold since going back to a backup, and what is waiting |
| `DELETE /hold` | turns them on again |
| `GET /prefs`, `PUT /prefs/:key` `{ value }` | every per-screen choice at once, by key |

## Tasks (`server/routes/crm.ts`)
| Route | Returns |
|---|---|
| `GET /tasks?contactId=&companyId=&opportunityId=&done=` | `TaskView[]`, by due date, finished ones by when they were done. `companyName` is the task's own company, or else the contact's |
| `POST /tasks`, `PATCH /tasks/:id` | `TaskView` |
| `POST /tasks/many` `{ changes: [{ id, ...fields }] }` | `TaskView[]`. Each task with its own values, so Undo can put every one back. All of them or none. One that is gone is left out |
| `POST /tasks/delete` `{ ids }`, `DELETE /tasks/:id` | `{ ok: true }` |

## Mailboxes (`server/routes/mailboxes.ts`)
Types in `shared/campaigns.ts`. A mailbox is a connected Google account, from any Workspace or plain Gmail. `main` is the one everyday email to someone new goes out from. Any of them can share its calendar.

| Route | Returns |
|---|---|
| `GET /mailboxes` | `MailboxView[]`, main first |
| `PATCH /mailboxes/:id` `{ name?, signature?, paused?, dailyLimit?, rampUp?, rampStart?, rampStep?, gapMin?, gapExtra?, tags?, replyTo?, skipWords?, knownOnly?, importDays?: 0 \| 30, main?: true, syncMail?, newContactsFromMail?, syncCalendar? }` | `MailboxView`. `paused: false` also ends a rest and forgives what came back before. 409 `sign_in` when Google was never asked for its calendar |
| `PATCH /mailboxes` `{ ids, patch }` | `MailboxView[]`, all of them. The same change for many. `patch` takes `addTags` and `removeTags` instead of `tags` |
| `GET /mailboxes/today` | `{ text }`: what holds emails to lists back today, in a sentence or two |
| `GET /mailboxes/protection`, `PATCH /mailboxes/protection` `{ bounceLimit?, bounceAfter?, perCompany?, firstPlain?, defaults? }` | `Protection`. Counts for every automation and mailbox. `defaults` is what a new list of people starts with, with `windows` for the sending hours |
| `POST /mailboxes/:id/inbox-check` `{ workflowId, stepId, wordingId }` | `MailboxView`. Sends that email for real to the owner's other mailboxes. Where each landed comes into `inboxCheck` by itself. 429 after 3 on a day. Counted nowhere |
| `POST /mailboxes/:id/check` | `MailboxView` after looking up SPF, DKIM, DMARC and MX |
| `DELETE /mailboxes/:id?deleteMail=true` | `{ ok: true }`. Signs out at Google. Its numbers stay |
| `GET /mailboxes/:id/mail` | `{ count }` of emails here that came from it, which `deleteMail` takes out |
| `GET /mailboxes/wanted`, `PUT /mailboxes/wanted` `{ emails }` | `string[]` addresses that still have to be connected |
| `GET /mailboxes/from?contactId=&threadId=` | `{ id }`: which mailbox an email to someone starts from |

How much may go out is decided in `server/services/protection.ts` and nowhere else. Whatever sends to many people asks `canSendNow(mailbox, now, own)` before each email (`why` in plain words, `until` when it ends by itself), and `limitToday`, `gapFor`, `freeAt`, `companyFull`, `tooManyBack` and `plainText` for the parts. `own` is what an automation has set for itself in `settings.sending`. `boxesOf(settings.email, mailboxes)` in `shared/campaigns.ts` says which mailboxes were picked, by hand and by tag, and `listSenders(workflow)` in `server/workflows/boxes.ts` what each of them may do right now. `checkBounces` and `restMailbox` in `mailboxes.ts` pause one by itself and tell the owner once.

## Email in both directions (`server/providers/google-mail.ts`, `server/services/strangers.ts`, routes in `server/routes/crm.ts`)
What a mailbox brings in is `mailRules(id)`: the main account only people who are in the CRM (`newContactsFromMail` turns that off), a mailbox for cold email everyone (`knownOnly` limits it). On screen and in `PATCH` both names are the same switch. An answer to something the CRM or you wrote belongs to the person it was written to, whatever address it comes from.

Someone who is not here yet becomes a contact of the type `other` with the source `Email`, `Text message` or `Call`. Automations and agents for new contacts skip them unless a filter names `contact.type` or `contact.source` (`meantFor`). `server/providers/mail-kind.ts` decides from the email alone whether a person wrote it, what they are called, and whether a warm-up tool sent it.

| Route | Returns |
|---|---|
| `GET /conversations?mailbox=&number=` | Only conversations with email of that mailbox, or texts and calls on that number |
| `GET /conversations/:id` | also `stranger`: got in touch by themselves, and nobody has said yet who it is |
| `POST /conversations/:id/keep` `{ as: 'lead' \| 'other' }` | `{ ok }`. The bar for new people goes |
| `POST /conversations/:id/not-a-contact`, `DELETE` takes it back | `{ ok }`. Out of sight at once, removed after 10 seconds. Their address or number stays out until it is added by hand |
| `GET /conversations/left-out` | `{ today, list: LeftOut[] }`: the last week of what no person seems to have written |
| `POST /conversations/left-out/person` `{ id }` | `{ conversationId }`. Brings in everything from that address that was left out, and whatever comes next, under the name on the list unless it clearly is a company's |
| `GET /messages?contactId=` | also what others here wrote in the same email threads, with `writer`. `listMessages` without `threads` leaves those out, which is what AI and automations read |

`messages.error` on an email that is not failed says what became of it in Gmail: deleted, or marked as spam.

## Public page (`server/routes/cloud.ts`, worker in `cloud/`)
One small Cloudflare Worker on the owner's free account serves booking pages, the open pixel, counted links and unsubscribe links. The CRM puts it there, pushes what it needs and collects what happened.

| Route | Returns |
|---|---|
| `GET /cloud/status` | `CloudStatus` |
| `POST /cloud/connect` `{ token, accountId? }` | `CloudStatus`. Checks the token, puts the page online, saves the token encrypted. 409 `which_account` with `data: { id, name }[]` when the token works for several accounts |
| `POST /cloud/disconnect` `{ remove?: boolean }` | `CloudStatus`. `remove` takes the page down too |
| `POST /cloud/sync` | `CloudStatus` |
| `POST /cloud/calendar` | `{ url }` Google sign-in with calendar access only, for live times on booking pages |

`server/providers/cloud.ts` exports `cloudUrl(): string | null`, `cloudReady(): boolean`, `queuePush(): void` (something the page shows has changed).
It also exports `onPush(key, () => document)`: the page reads it with `getDoc(env, key)`, and `onPulled(kind, item => ...)`: gets what the page noted with `event(env, kind, data)`. Services that register while loading import both from `cloud-hooks.ts`.

`server/services/email-dress.ts`: `dress(message)` adds pixel, counted links, unsubscribe headers and the way out to what leaves, never to what is stored. An email you write to one person leaves as you wrote it, one to many people always gets the way out. `optOut(settings, token)` is that last line by itself, for previews. `undress(text, html?)` takes our pixel and links out of what comes in.

## Website chat and consent (`server/routes/widget.ts`, page in `cloud/widget.ts`, `cloud/widget-page.ts`, `cloud/legal.ts`)
Types in `shared/widget.ts`. The public page serves `/w.js` (the chat for any website), `/join` (the same form on a page of its own), `/privacy` and `/terms`. Nothing is there before the chat is turned on for the first time, or a booking page asks for texts. The two legal pages stay when both are turned off.

| Route | Returns |
|---|---|
| `GET /widget` | `WidgetView`: settings, the code to paste, addresses, the two sentences, what is missing, the last check. `onBooking`: whether booking pages ask too, or what is missing for that. `registered`: the sentences that were registered for texting, once those of today are others, with what to save to have them `back` |
| `PATCH /widget` `Partial<WidgetSettings>` | `WidgetView`. 400 when a text would spoil the sentences for carriers |
| `GET /widget/preview?show=closed\|open\|done\|join\|privacy\|terms&phone=true` | the page itself as html, for a sandboxed frame. Nothing in it is sent |
| `POST /widget/check` `{ url? }` | `SiteCheck`: is the chat on the website, the business name, a privacy policy that says what carriers look for, terms, other forms that ask for a phone number. Each with a fix |
| `GET /widget/consent/:contactId` | `Consent \| null` with every record behind it |
| `POST /widget/consent/:contactId` `{ how, marketing }` | `Consent`. The owner writes down a yes given another way |

A message from the chat goes through `receiveMessage({ website: true, provider: 'widget' })`, so automations, agents and notifications treat it like any other. Its channel is only how the person can be answered: text when they agreed to it, else email.

`server/services/consent.ts`: every time somebody was asked is an `activities` row of type `text_consent`, never changed, by phone number. START and STOP are read from the texts themselves. `heldBack(contactId, phone?, { offer?, really? })` says why nothing automatic may text somebody, or null. A text is a reminder or an answer, or it is an `offer`: the first needs the box for information, the second the one for marketing, and writing to us only asks for an answer. `offer` is on the message (`messages.offer`), on `POST /contacts/message` and its check, in the "Send text" step (`config.about`: `info` or `offer`, left out it is `info`), and on the tools `send_sms` and `message_people`. `sells(text)` in `shared/widget.ts` knows words that only stand in offers, so an agent that does not say it is one still asks first, and the step, "Message many" and the check before turning on point it out. `sendMessage` checks all of it for everything the owner did not write or approve (409 `no_consent`), automations skip the step with the reason, agents ask first, and "Message many" leaves these people out. People who were never asked are held back as well once real texts go out (`onAgreed` and `noteConsentFor` are for the registration, which promises that). `contact.text_consent` (`all`, `info`, `marketing`, `none`) is for filters.

`textNumberOf(contactId)` says which of several numbers a text goes to: the one they last texted from, one with a yes, or the main one. `noteAsked(...)` writes down what somebody ticked on one of our forms, in the chat and on booking pages alike.

**Booking pages** have the same two boxes when `BookingDoc.consent` is set (`bookingConsent()` in `server/services/widget.ts`: a phone is connected, and the business has a name and a way to be reached) and a question is saved to `contact.phone`. The booking brings `agreed` with it, sealed like in the chat, and becomes a record with `how: 'booking'`. A number that is somebody else's here stays with them. The owner gets a line in the bell, and the appointment says whose it is.

For the registration for business texting: `optInFacts()` in `server/services/widget.ts` (legal name, addresses, sentences, and how people agree in the words the registration wants, null while there is no place to agree) and `checkSite(url)` in `server/services/site-check.ts`.

## Booking (`server/routes/crm.ts`, calendars part)
| Route | Returns |
|---|---|
| `PATCH /calendars/:id` also takes `booking` (merged), `googleCalendarId`, `conflictIds`, `slug` | `Calendar` |
| `GET /calendars/google` | `GoogleCalendarView[]` of all accounts that share their calendar |
| `PATCH /calendars/google/:id` `{ on }` | `GoogleCalendar` |
| `GET /calendars/google/access` | `{ connected, all, ask? }`. `all` is false until Google was allowed to list the other calendars. `ask` is the account to sign in again for that |
| `GET /calendars/:id/link?contactId=` | `{ url: string \| null, reason?: string }`. With a contact the form is filled in already |
| `GET /calendars/:id/preview?show=pick\|form\|done` | the page itself as html, for a sandboxed frame. Nothing in it is sent |
| `GET /appointments/:id/link` | `{ url: string \| null }` where that person moves or cancels it |
| `GET/PATCH /calendars/:id/reminders` `{ on?, channel?, before? }` | `BookingReminders`. Behind it is an ordinary automation |
| `GET /appointments/:id/news?startAt=&cancelled=true` | `AppointmentNews`, the message that would tell the person, or null when there is none to send. `practice`: it would only be saved here |
| `POST /appointments/:id/tell` | sends that message. `{ ok, simulated }`, where `simulated` is a practice message that never left |

Merge tag: `{{booking.<slug>}}` is that calendar's link, ready to paste into any message.

## Dashboards (`server/routes/dashboards.ts`)
Types in `shared/metrics.ts`.

| Route | Returns |
|---|---|
| `GET /dashboards` | `Dashboard[]` in order |
| `POST /dashboards` `{ name, description?, widgets?, range? }`, `GET/PATCH/DELETE /dashboards/:id`, `POST /dashboards/:id/duplicate`, `POST /dashboards/order` `{ ids }` | `Dashboard` |
| `GET /dashboards/:id/data?range=` | `{ [widgetId]: WidgetData }` |
| `POST /dashboards/run` `{ query, type, range }` | `WidgetData` |
| `GET /dashboards/catalog` | everything a query may use, with labels |

Fields and numbers for automations, all in `server/services/metric-sources.ts`:
- `emails`: `email.workflow_id`, `email.kind` (to a list, from a trigger, by hand, a deleted automation), `email.counts_opens`, `email.counts_clicks`. `open_rate` and `click_rate` are out of the people who got an email that counts it.
- `automation_people`: everyone in an automation, with `person.started_at`, `person.first_replied_at`, `person.interest_at` and `person.list`.
- `automation_results`: opportunities, meetings and wins with the automation they count for, `result.channel` (email, text or call) and `result.list`.
- The ready-made numbers `automation_people.started`, `.answered` and `.interested` are the tiles of the Stats tab.

`range` is a name from the date menu (`30d`, `month`, `last_quarter`, `all`) or two days as `2026-01-01..2026-03-31`. `GET /reports/overview?range=` takes the same names. A widget that cannot be worked out comes back with `error`, in words for the owner. `POST /dashboards` with the `id` of a deleted one brings it back.

## Knowledge (`server/routes/knowledge.ts`)
| Route | Returns |
|---|---|
| `GET /knowledge?agentId=` | `KnowledgeView[]`. With an agent: its own and the company's |
| `POST /knowledge` `{ kind, title?, body?, config?, agentIds? }` | `Knowledge`. Links, files and repositories are read in the background, `status` says how far |
| `PATCH/DELETE /knowledge/:id`, `POST /knowledge/:id/sync` | `Knowledge`. Removing one empties its `agentIds`. It is gone for good a day later, and until then a `PATCH` with `agentIds` brings it back |
| `GET /knowledge/search?q=&agentId=&company=1` | `KnowledgeHit[]`: the pieces a question finds, for everything, one agent or the company. Up to four from notes, pages and files, then up to two from code |
| `GET /knowledge/:id/pages?search=` | `{ path, title, size }[]` |
| `GET /knowledge/:id/page?path=` | `{ path, title, text }` |
| `GET /knowledge/github` | `{ connected, login, macAvailable }` |
| `POST /knowledge/github/connect` `{ mode: 'mac' }` or `{ mode: 'token', token }`, `POST /knowledge/github/disconnect` | same |
| `GET /knowledge/github/repos?search=` | `{ name, private, description, updatedAt }[]` |
| `GET /knowledge/github/folders?repo=` | `string[]` folders at the top of the repository |

A public repository needs no connection: `repo` is `owner/name` or any address on github.com. Of a link with the pages below it, only the newest version and the main language of a page are read. A Google Docs, Sheets or Slides link is read as text when everyone with the link may see it. `error` on a source that is `ready` is a note for the owner, not a failure.

`server/services/knowledge.ts` exports `companyKnowledge()`, `agentKnowledge(agentId)` (text for the prompt), `knowledgeFor(question)` (the same for a prompt without tools) and `searchKnowledge(query, { agentId?, companyOnly?, only?: 'text' | 'code', limit? })`.

## Find leads (`server/routes/leads.ts`)
Types are in `shared/leads.ts`.

| Route | Returns |
|---|---|
| `GET /leads/sites`, `PUT /leads/sites` `{ sites: { id, name, url }[] }` | `LeadSite[]`, with whole addresses |
| `GET /leads/sites/check?url=` | `{ embeddable, reason? }`: whether the site lets itself be shown inside another page |
| `GET /leads/frame/:id` | An empty page around a site that allows it, with rules of its own, so the CRM's own rules stay strict |
| `POST /leads/files?name=&site=` raw body | `FileRow`, kept in the folder "Lead exports". 422 `code: 'not_people'` when there are no people in it. The same file twice gives the first one back |
| `GET /leads/files` | `LeadExport[]`, newest first: rows, columns, who is already here, who may not be emailed, and which `automations` they were added to |
| `PATCH /leads/files/:id` `{ seen }`, `DELETE /leads/files/:id` | `{ ok: true }` |
| `GET /leads/downloads`, `POST /leads/downloads` `{ on }` | `{ on, folder, problem }`. Watches the Downloads folder for new CSV files |
| `GET /leads/app` | `{ mac, built, unread, awake }`. The Mac app asks this for its badge, and to know if this Mac may sleep |
| `POST /leads/app/open` | `{ ok: true }`. Opens the `Homou.app` in this folder, or the `CRM.app` from before it had that name |

A file is handed on by address: `/workflows/new?file=<id>` and `/contacts?import=<id>`. `emailStatusOf(row)` reads what its columns say about an address, whatever the platform calls them.

## The desktop app (`desktop/`)
There are two. The one people download has everything inside: `npm run app:build` makes it, `docs/RELEASE.md` says how it gets out, and `inside.ts` holds what only it does: updates, the icon that stays, opening with the computer, taking data along. `serve.ts` runs the usual server in a process of the app with `CRM_APP=1`. `CRM_APP_DIR` says where it keeps everything.

`npm run app` makes `Homou.app` for the CRM in this folder, `npm run app:dev` runs it without that. It is only a window: `server.ts` starts the usual server with the computer's own node, `sites.ts` holds the lead platforms, each a browser view with its own storage, and `main.ts` holds the window and checks everything a page asks for. The page talks to it through `window.crmApp` (`AppCommand` and `AppNews` in `shared/leads.ts`). A platform lies on top of the page, so nothing of the CRM can cover it: `web/src/features/leads/platform-view.tsx` puts a picture in its place while a menu or dialog is open. `CRM_PORT`, `CRM_DATA_DIR` and `CRM_WEB_PORT` (screens from `npm run dev`) work here too.

## Ask AI additions (`server/routes/ai.ts`)
| Route | Returns |
|---|---|
| `POST /ai/chat` also takes `model?` (a `ModelChoice`), `fileIds?: string[]`, `replaces?` (the last question, which this one takes the place of) | as before, plus the event `open` `{ path }` when AI takes the owner to a screen |
| `GET /ai/threads?search=` | `{ id, title, pinned, updatedAt }[]` |
| `PATCH /ai/threads/:id` `{ title?, pinned? }`, `DELETE /ai/threads/:id` | `{ ok: true }` |
| `POST /ai/threads/:id/restore` | `{ ok: true }`. Undo for a delete, for 10 minutes |
| `GET /ai/screen?path=` | `{ label, ideas }` |

What is on screen is described on the server from the address alone, in `server/ai/screen.ts`. A feature adds its own screens with `describe(pattern, fn)`. `fn` gets the parts of the address and the query, and returns `{ label, text, ideas? }`, a string, or null: `describe('/workflows/:id', ({ id }, query) => ({ label: w.name, text, ideas: ['Which email gets the most answers?'] }))`. Call it from `tools-<feature>.ts`. `GET /ai/screen?path=` returns `{ label, ideas }` for the chip and the suggestions.

## Supabase (`server/routes/sync.ts`, mounted at `/supabase`)
Types in `shared/sync.ts`. The CRM keeps working on its own SQLite file. `server/sync/` keeps a Supabase project in step with it, in both directions.

| Route | Returns |
|---|---|
| `GET /supabase/status` | `SupabaseStatus` |
| `POST /supabase/projects` `{ token }` | `ProjectList`. The token is used and never saved |
| `POST /supabase/projects/new` `{ token, name, organization, region }` | `Project`. Only from a click next to what it costs |
| `POST /supabase/look` `{ token, ref }` | `ProjectLook`. Changes nothing |
| `GET /supabase/sql` | the SQL that sets a project up, as text |
| `POST /supabase/connect` `{ token, ref, keep?, confirm? }` | `SupabaseStatus`. 409 `has_crm` with `data: FoundCrm` when there is one already and `keep` is not set. `keep: 'mine'` needs `confirm: 'replace'` |
| `POST /supabase/token` `{ token }` | `SupabaseStatus`. The same project again, for a new key or lost tables. A newer version needs none, unless the project was connected before the CRM could renew its functions by itself |
| `GET /supabase/compare`, `POST /supabase/choose` `{ keep, confirm? }` | when the two sides no longer belong together |
| `POST /supabase/sync` | `SupabaseStatus` after a round |
| `POST /supabase/work` `{ here? }` | `SupabaseStatus`. Moves the sending and the automations to this computer. `here: false` takes the wish back |
| `POST /supabase/disconnect` | `SupabaseStatus`. The data stays on both sides |

What to know when you change something:
- **Tables.** `server/sync/tables.ts` works everything out from `server/db/schema.ts`. A migration needs nothing else: Supabase gets it by itself at the next start. Say there if a table or column has to stay on this computer. How to change the database is in `CONTRIBUTING.md`.
- **Settings.** A setting that only means something on one computer (how far something was read) goes on the list `LOCAL_SETTINGS`. Anything saved with `setSecret` never leaves.
- **Who does the work.** `duty.mine()` in `server/lib/duty.ts` says whether this computer does it, `duty.here()` whether anything automatic may go out from here: not while automations are on hold. `every()` asks the second and `emit()` the first. A job that sends nothing by itself takes `{ quiet: true }` and goes on during the hold, one about the computer itself `{ everywhere: true }`. What has to be picked up after a restart goes through `onDuty(fn)`, because it also runs when another computer hands over.
- **Versions.** `DATA` in `server/db/update.ts` is the number of the newest migration. Supabase keeps the same number for what is in it (`crm._meta.data`), every call says which one the CRM has, and `crm._gate` lets nothing through when they differ. `ready()` in `engine.ts` brings both sides together: `convert.ts` reads Supabase into a database of the old version, runs the migrations on a copy and lays the difference aside in `crm._staged`, and `crm.sync_upgrade` puts it in. From its first call on there is only forward, and any computer with the new version can finish it.
- **`server/sync/setup.sql`** is what runs in the project. Raise `VERSION` in `server/sync/supabase.ts` with every change in it. Connected projects get it by themselves through `crm.sync_renew`.
- **A hosted copy** can use the same steps: `bringUpToDate` lets one process update while the others wait, and refuses while an older one has the database open, and in Supabase only the holder of the work does.

## Connections and their tests (`server/routes/connections.ts`)
`TOPICS` in `shared/connections.ts` is the list of everything the CRM can be connected to, by what a person wants it for, with the name, what it gives and what it costs. The page, the first-time setup, the checklist on Home, the search and `shared/needs.ts` all read it. Types are there too. `server/services/connection-tests.ts` knows how each connection is doing and what "Test it" does.

| Route | Returns |
|---|---|
| `GET /connections` | what is connected, for every screen that needs to know |
| `GET /connections/cards` | `ConnectionCard[]`, in the order of `TOPICS`. Topic `connection-cards`. From what is known already, nobody is asked |
| `GET /connections/needs` | `NeedStates`: `on`, `soon` or `off` for everything in `shared/needs.ts`. Topic `needs`, which only changes when one of them does |
| `POST /connections/:key/test` `{ kind?, account?, phone? }` | the cards, at once. How it goes shows up in `test`, step by step. `kind`: `check` is free. `text` and `call` go to the owner's own phone and cost money, so only a button with the price on it may ask for them |

A test makes real requests with the saved keys, belongs to nobody, counts nowhere and takes back what it made. A step from another part of the CRM goes in with `moreChecks.set('phone', () => [{ title, run }])`.

## What something needs (`shared/needs.ts`)
The only words for what a part of the CRM needs, why, what it costs, how long it takes and what works without it. `NEEDS` are the things to connect or fill in, `USES` what people want to do with them.

- Server: `throw needs('booking_links')` from `server/lib/errors.ts`. The code is `not_connected` for a connection and `not_set_up` for a setting, and `data` is the name of the use or the need. `notConnected('phone')` is the same. `needs('email', { why, link })` when this case is known better: then `data` is `{ need, link }`.
- A need that is `soon` is only waiting for somebody else, unless it has a `next`: Twilio without a phone number is half set up, and every button says and leads to what is left.
- `showError` opens the window by itself for such an error, and for `not_registered`. Another message than the usual one is shown in it as the reason.
- Before the click: `const need = useNeed('booking_links')`, then `onClick={need.or(() => copy())}`. `<NeedsLine name>` is the quiet line, with `full` when it has to say what needs it, `<NeedNote name>` the one with a button. Both are gone once it works.
- A `{{tag}}` that comes out blank can wait for something of yours: `needOfTag(path)` says what, or null when it is about the person. `useWaiting(text)` is what a text waits for right now and `<WaitingNotes names>` says it. The message box keeps such a tag, fills it when the message goes out, and asks instead of sending while something is missing. `/messages/fill` takes `{{appointment...}}` from the next appointment of that person.
- `useGo()(name)` leads to the card and back. Meanwhile the screen that was left stays as it is, out of sight (`features/needs/screens.tsx`), so nothing typed is lost. It goes back by itself when the need is met. Whoever came for texts then hears that US phones still wait for the registration. A screen comes back with its queries as they were, so one that depends on what was just set up without its topic hearing of it takes `staleTime: 0`.
- There is no overview of its own: Settings > Connections is it. What works without anything stands on top of that page, what needs the whole CRM online at its end, and where everything is kept on the Supabase card and under Settings > Data (`<Stored>`).
- `SLEEP` says what happens while the computer is off. `useSleepNote()` gives each sentence once.
- Ask AI reads the same words with `check_setup`, and hears them after a tool that failed because something is missing (`missingForAi`). Agents get neither, because what they know can end up in front of a customer.
- `<ByItself by="texts">` names what is on already and writes to real people once that is connected. An automation in practice is not in it.
- Automations: a `Problem` of `checkWorkflow` has the name of its `need`, and `link` when that is put right in another place, so the screen offers the button (`<WayTo>` in `features/workflows/needs.tsx`). Links of yours that would be blank are found before it is turned on, also when nobody is in it. Later on a step that lacks something waits: `untilSetUp` in `server/workflows/steps.ts` writes down in `state.waits` what for, `isSetUp` is asked every minute, and `state.label` is what the People tab says.

## Who tells whom
- `sendMessage({ channel: 'email', mailboxId, origin, practice })` sends from a mailbox and remembers what the email belongs to.
- `server/services/email-log.ts` is the only writer of `email_sends` and `email_events`. `noteEvent` is called for every open, click, reply, bounce and unsubscribe and emits `email.opened`, `email.clicked`, `email.replied`, `email.bounced`, `email.unsubscribed` with `data: { sendId, first, automatic, workflowId, runId, stepId, variantId, url }`.
- Every email number anywhere (automations, dashboards, AI) comes from `email_sends` with `sent_at > 0 and practice = 0`, or `practice = 1` for an automation in practice.
