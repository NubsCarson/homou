# Decisions and why

One line each. Add yours when you decide something that the next person would ask about.

## What it is
| Decision | Why | Alternative |
|---|---|---|
| For one person, on their own computer. No login, no team | $0, private, and nothing to run on a server | Many people would need accounts, rights and hosting |
| GoHighLevel and Instantly are the guide for what it can do, not for how it looks | They do a lot and are hard to use | |
| It is called Homou, from the Greek word for "together". The program says so wherever it names itself, and "the CRM" stays the word for what one works in | Leads, tools and AI come together in it | |
| The logo, three that become one, is drawn in one file. `npm run logo` makes all the rest with the browser inside Electron | It can be exchanged in a minute, and no picture of an old one stays behind | |
| What data or a connection depends on kept its old name: `crm.db`, the schema and bucket at Supabase, the page at Cloudflare, `crm-voice` at Twilio, the `X-CRM-ID` in emails, `CRM_` in settings of the terminal | Nobody sees these, and a new name would lose what is there already | |
| The app's folder is renamed once, from "Open CRM" to "Homou" (`desktop/home.ts`) | All of it is there or none of it, and there are never two copies that send | Copying it, which needs the room twice and leaves a second one behind |
| Open source under MIT, with nothing personal in it. `npm run check:private` keeps it that way | Anybody can take it and use it as their own | |
| A new copy starts with a short setup. A folder that already has data never sees it | An empty dashboard helps nobody, and nobody wants to be asked twice | |
| The setup is one film over the real Home. Every answer goes to its place in the app, which waits there in the dark, and in the end only the lights go on | There is nothing to cut to and nothing to wait for, and one knows the app already | `/setup`, the same questions on a plain page. It is what one gets if the film cannot run |
| It moves only position, size and light, and all its waiting is on the clock of the animations | The graphics chip does it by itself, so it stays smooth on a busy computer, and one key hurries everything at once | Timers, which go on while the picture stands still |
| Practice mode on until a real account is connected | Everything can be tried safely | Settings, Data |
| Changes by hand to a stage or an appointment wait a few seconds before automations hear of them | Undo then really undoes it | |

## How it is built
| Decision | Why | Alternative |
|---|---|---|
| One Node process with SQLite | One thing to start, one file to back up. Survived 20 forced kills in testing | |
| Supabase is the home of the data when it is connected, with a full working copy on the computer | It opens at once, works offline and still has everything in your own database | Talk to Supabase for every click: slower, and nothing works without internet |
| Only what changed is sent, in the background. Keys and sign-ins stay on the computer | A lost connection costs nothing, and a leaked database gives nobody your accounts | |
| With several computers on one Supabase, only one sends, checks for mail and runs automations | Otherwise people would get everything twice | Click "Run it on this computer" on another one |
| Another computer takes over by itself after 5 minutes of silence, but only when it is connected to the same accounts | Things would fail where a sign-in is missing | One click moves it at any time |
| Changed in two places: the later change wins, as a whole record. The other version is kept for 30 days in `sync_conflicts` | Mixing two versions can make a third that nobody wrote | Merge field by field |
| Database changes reach everybody by themselves: this computer at the start, a connected Supabase right after | Nobody should have to run SQL or know there was a change | |
| An update of the database happens in one go after a copy was made, and by one process only. What fails changes nothing, and the CRM says so instead of starting | Half an update is worse than none. The last three copies are in `data/backups/updates` | |
| It waits a few seconds for a CRM that still has the database open, and then says to close it | An older one that is still running would go on writing in the old way | Update anyway: records that never get converted |
| Supabase is converted from a copy of what is in it, by the same migrations, and only the difference goes back | It comes out right whatever this computer had or had not heard of, and nothing is converted twice | Send up what the migration changed here: doubles, and later edits overwritten |
| The computer that does the work brings that update. An older one finishes and hands over first | There is only ever one of them, so nothing goes out twice and nothing gets lost in between | |
| From an older one that was silent since this computer was connected, the work only moves with a click | It never heard that there is another one, so it would go on sending by itself | Take over after three minutes of silence |
| Both sides have to be at the same version before a record moves. An older computer stops and asks to be updated | It would write in a form the others no longer understand | Let older versions go on next to newer ones |
| Supabase renews the CRM's functions with a second key that each computer makes up when it is connected. Supabase keeps only its checksum | Renewing them takes more rights than the project's own key has. That key alone cannot do it, and the public ones cannot even ask | A new token for every update |
| After going back to a backup nothing automatic goes out until you say so. It is `went_back` in the settings, so every computer that shares the data knows | Most of what was waiting back then has gone out since. Mail that comes in a second time stops follow-ups but starts nothing | Send it all again, or drop it all |
| `duty.mine()` is whether this computer does the work, `duty.here()` whether anything automatic may go out from it. A background job that sends nothing says `quiet` | On hold, mail and calls still have to come in | |
| Quick changes to a record by the same hand are one line in the timeline for five minutes, and a change taken back leaves none | Filling in a form would fill the timeline | A line for each field |
| An imported file can say no to texts, but a yes only counts for a number nobody knows anything about yet | Nobody may get texts because an old list said so | |
| A double click on whatever adds something makes one. It goes by the words on the button (`one-click.ts`) | New buttons need nothing for it | Guard every button by hand |
| Going back to a backup starts the CRM anew by itself | So much of the data is in use while it runs that swapping it underneath would mix two versions | Swap the file by hand, as in `SETUP.md` |
| No install script is needed by any package, and all of them are refused | `npm install` runs nobody else's code and needs no compiler | |
| An import, a tag or a delete for thousands of people goes in parts of a few hundred | Everything else in the CRM goes on meanwhile. Stopped halfway, the first parts are done, and importing the same file again adds nobody with an email or phone twice | All at once: the whole CRM stood still for half a minute |
| `npm start` installs and builds what is missing by itself | One command, on every system | |
| The download is made with electron-builder | One tool makes the dmg, the exe and the AppImage, and updates all three from GitHub Releases | Electron Forge: its updates leave out Linux |
| The app runs the same server as `npm start`, as it is, in a process of its own | Nothing to bundle, nothing that works in one and not in the other. A window that crashes takes nothing along | Bundle it into one file: folders the server looks into would have to be moved |
| Everybody uses port 4747, the app too | Google only comes back to the one address that was entered there. And two CRMs on one computer cannot send at the same time | |
| The app never touches the data of a CRM in a folder. It copies it when you say so | Going back is then only opening the old one | Use the same folder: an app update could change data the old version still needs |
| Claude Code is not in the app. It uses the one on the computer | It is Anthropic's program, 340 MB, and whoever has a sign-in has it already | |
| An app without Apple's signature does not update itself on a Mac | macOS refuses to replace it | It says there is a new version and opens the download page |
| The window has no title bar. The system still draws its own buttons, and tells the page how much room they take | Close, minimize and zoom look and behave as everywhere else on that computer, and full screen, zoom and a menu folded away need no code | Buttons of our own: never quite right on any system |
| On a Mac the buttons have a row of their own in the menu, on Windows and Linux the top bars make room next to Ask AI | Nothing is under them or right next to them | Name and logo beside the buttons |
| In the app dialogs and side sheets stop below the row with the buttons when they would lie under them | Two crosses in one corner, one for the sheet and one for the window, is asking for the wrong click | Move every close button |
| GitHub makes a draft, never a release | Every app out there takes a published version by itself. That stays a click by a person | |
| The conversation you leave stays on screen until the next one has everything, for 0.7 seconds at most | An empty page and grey blocks for a twentieth of a second look like flicker | |
| Checks for new mail and texts every few seconds | Being told at once needs a public address | |
| A new task is an empty row in the table itself. Its words fill in the other cells while you type, and a cell changed by hand stays as it is | Every column is in view, and what was understood can be put right before it is saved | A form, or one line with labels under it |
| Leaving a new row saves it when it has words in it | Nothing typed gets lost by a click somewhere else. Esc is the way to drop it | Throw it away |
| Choosing several from a list is one dropdown, `MultiSelect`. It stays open while you tick, has a search box from nine entries on, and names what is chosen. Ticks stay for rows of a table, a single yes or no, consent and checklists | A wall of boxes looks like work, and it grows with the list | A tick box for each entry |
| The tasks table is the contacts table (`RecordTable`) with headings as rows of the same height | It draws only what is on screen, so a thousand tasks scroll like ten | A second table |

## Sending
| Decision | Why | Alternative |
|---|---|---|
| Twilio for the phone | Texts, calls and voicemail without a public web address | See `SERVICES.md` |
| Calling a list means one person, one call at a time. The next one starts by itself after you said how the last one went | You are there when somebody picks up | |
| The open call tasks are the list of people to call, and there is no other one | It survives a reload and the next day by itself, and an automation fills it with the step it already had | A list stored apart, which would have to be kept in step with the tasks |
| "Left a voicemail" is not a result. It counts as No answer | You have to try again either way | Add it as a result of your own |
| Calls from a list and texts to many wait from 9 in the evening until 8 in the morning in the time of the other person. An area code in two time zones has to be fine in both | Nobody wants to be woken by a list | One person can still be called or texted at any time |
| A yes to texts is not shown as a yes to calls. Calling from Contacts leaves out who never gave one, and you can switch that off | It is the only yes the CRM keeps | |
| Nobody is dialed by itself after the list has ended, after the computer slept, or once you paused it | Whoever comes up in the morning must not be called while nobody is there | |
| No calls and no texts belong to the number: a list leaves out everybody who shares it. By hand you can still call or text them | The person who said no picks up that phone | |
| "Reply STOP to opt out." is added for whoever no real text has told how to stop yet | A short text by hand, or one that was only practiced, told them nothing | Only for the first text ever |
| "Please stop texting me" turns texts off like STOP does | Nobody who said so may get the next one, and US rules count any clear way of saying it. Phone companies only know the single words | Leaving it to the owner to notice: the next text can be hours away |
| When T-Mobile takes no more texts for the day, the refused ones and the rest go out the next day | They were never delivered, so nobody gets one twice. How many it takes depends on the registration, so no number is promised | |
| Texts and calls go out from the number a person knows, and never quietly from another one | Somebody who gets a text from a strange number does not answer it | Pick a number next to the message box, in the step or for the agent |
| Buying a number asks Twilio once, for the price on the button. When the answer gets lost, the CRM looks on the account before it does anything else | Nobody should pay twice | |
| Numbers with a greeting of their own share about 3 KB at Twilio | That is what its functions can remember. The numbers themselves have no limit | One greeting for all numbers |
| Registering for US texts happens in the CRM. It tries out for free whether Twilio takes it from here, and otherwise has every line ready to copy | Twilio writes its registration for software companies that register others, and does not say whether a business may do it for itself | Always fill it in on Twilio's site |
| The tax ID stays in the browser tab. The CRM never stores, sends or shows it again | Twilio has it already, so nobody else needs it | |
| Whatever costs money when registering is asked once. When the answer gets lost the CRM looks at Twilio first, and asks before it pays again | Paying twice cannot be undone | |
| Texts US carriers would stop are stopped here | Twilio charges for them too, and nobody would get them | |
| Automations text only people who agreed. For a list from elsewhere you write down where they did | Carriers want that promise before they let any text through | Write to them by hand, or by email |
| Every mailbox signs in through a Google app you make yourself, one app for any number of inboxes and workspaces | Google only lets an app's owner decide who may use it. No company sits in between | A shared, verified app needs a yearly paid security review |
| Automations write to a list from many mailboxes in turn, each with its own daily limit that grows slowly | One mailbox that suddenly sends a lot ends up in spam | |
| A slow start grows by the days a mailbox really sent to a list, not by the calendar | After a break it goes on where it was instead of jumping to the full number. One welcome email a day is no practice for a list | |
| At most 2 people at the same company get an email from an automation on one day, over all automations | Several at once looks like a mass mailing, to them and to their mail server | Another number, or none, under Mailboxes, Protection, or for one automation in its settings |
| When too many emails come back, the automation pauses. A mailbox only pauses as well when other automations still use it | One bad list is one thing to fix, not two | |
| When Google says a mailbox sent too much, it rests for two hours and tries again | Google keeps a sender out for up to a day and does not say how long | Try again now, in the mailbox |
| The inbox check only looks into your own mailboxes | It is free and honest. Seeds at other companies would need a paid service | |
| Your main account only brings in email with people who are in the CRM. Mailboxes for cold email bring in everyone | An everyday inbox is full of things that are nobody's business here. Whoever writes to a sales mailbox is somebody you want to see | A switch per mailbox |
| Someone new gets the type "other", and automations for new contacts leave them alone | A stranger who writes to you is no new lead, and should not get your welcome text | Filter an automation on the type or the source |
| What no person wrote is left out by what the email itself says, and listed for a week | Asking AI about every email costs money and time. A list you can check is better than a promise | "This is a person" in the list |
| Warm-up mail is recognised by its code. The first one is held back for a day at most | Every tool marks its mail for filters. One code from two strangers is no coincidence | "Skip emails that contain", per mailbox |
| No warm-up network that mails between mailboxes | Google does not allow apps like this one to do that with its mailboxes. It also needs a pool of other people's inboxes, and tricks a filter instead of earning a reply. A slow start, low limits, checked domain settings and stopping at bounces do more | Keep a warm-up service you already pay for running next to it |
| Someone from a list never gets an email with a blank in it. They wait until it is filled in | "Hi ," costs more than one email less | Give the tag a fallback |
| In practice a day takes a minute and the sending hours are ignored | Weeks of emails can be watched in a few minutes | |
| Answers are labelled by simple rules first, then read by AI when one is connected | Works without AI, and better with it. A label you set yourself always stays | |
| Opens leave out what looks like a machine, and are called an estimate | A number that is too high feels good and leads to wrong decisions | Turn tracking off per automation, plain text emails arrive best |
| Email numbers for a period count what happened in it | An answer that came in today belongs to today, also when the email went out last week. The days always add up to the total | Count by when the email was sent |
| An opportunity, meeting or win counts for the last automation that reached the person, for 90 days after it first did. Email campaigns are only compared with each other, and so are all the others | One deal is never counted twice, and a reminder never takes a win from the outreach | Another number of days in `email-report.ts` |

## Automations
| Decision | Why | Alternative |
|---|---|---|
| Campaigns and workflows are one thing, called automations | One place to look, and a text, a call or a question can stand between two emails | Two engines behind one screen: a path could never go from one to the other |
| Code, tables and addresses keep the word workflow | Saved links, notifications and approvals point there, and renaming tables with data brings risk and nothing on screen | |
| No trigger is normal. People can be added by hand to any automation, on or off | It is how a list is written to, and often the quickest way for one person | |
| A step that lacks something only you can connect or fill in waits, for 3 days at most, and a list as long as it takes. The CRM says once what is missing | Failing left a Retry for every single person. A text with nothing behind "Pick a time" helps nobody | With practice mode on it is played instead |
| Only people somebody added wait for their turn. Whoever a trigger brings gets everything right away | A new lead must not stand in line behind 5,000 cold ones | |
| Steps have versions, settings count at once | Nobody gets half a change, but "Stop when they answer" has to help the people who are in it now | |
| New steps reach people in the middle only when asked: "Make changes live" | Carrying on with what they started with is the safe default | |
| Set shares are exact. When one mailbox is full, its people wait | The split is what was asked for. "Share them over the others" is one click | Take turns, which passes over a full one |
| A reply that has no email before it is skipped, never sent as a new one | "Just following up" to someone who heard nothing is worse than one email less. The check says so before turning on | Start a new email |
| An email of a trigger goes out with a blank, one to a list does not | A welcome that never arrives is worse than "Hi ," | Give the tag a fallback |
| Texts, calls and tasks count per step from the update on, and Stats says since when | Guessing the step of older ones would give wrong numbers that look exact | |

## Public page
| Decision | Why | Alternative |
|---|---|---|
| Booking links, open tracking and unsubscribe run on a small page in your own Cloudflare account | Customers cannot reach your computer, and it is free. The page still works while the CRM is closed | A tunnel to the computer: down whenever the lid is closed |
| Something that needs a connection still has its button. A click says what it needs, why and what it costs, and leads there and back | A button that is missing or grey makes people search for what they did wrong | |
| A {{tag}} that waits for something of yours, such as your business name or a booking link, stays in the message box and is filled when it goes out. Until then Send asks for it | A message with a hole in it reaches a real person, and the CRM knew | Leave it blank and mention it |
| Home mentions practice mode only once something was written in practice | Somebody who only keeps a list of contacts has no use for it | Say it from the first day |
| A text to many says already in practice who would be left out for real | Finding out after paying for a number and a registration is too late | |
| Whoever comes to an agent while no AI is connected is kept for two weeks. Once there is one, the agent offers to look at them | An old lead that suddenly gets a text needs a yes first | Catch up by itself |
| Connections are listed by what a person wants them for, with the tool next to it, one open at a time. What few people need is folded away until it is connected | A list of brand names says nothing to somebody new, and it gets longer with every AI model | |
| The page never reaches into the CRM. It gets what it shows, and the CRM collects what happened | Nothing on the internet can get at your data | |
| Your website chat, a page with the same form, a privacy policy and terms run there too | Phone companies want to see where people agree to texts before they let a business send any | |
| Nothing automatic texts somebody who did not agree to it. What you write by hand always goes out | Phone companies block businesses that text people who never asked for it | Write down on the contact how they agreed |
| Booking pages only ask about texts once a phone is connected | Before that nobody could get one. After that every place that asks for a phone number has to have the boxes | |
| What people agreed to is kept word for word, with the time, the page and where it came from | It is the proof carriers ask for when somebody complains | |
| Booking pages can look at Google Calendar by themselves, with a sign-in that only allows the calendar | Right times while the computer is off | Without it the page goes by what the CRM told it last |
| Appointments can be booked a year ahead at most | Google Calendar is read 400 days ahead, and later than that nobody knows what is taken | Read further ahead: every repeating event is stored once per day it happens |

## Finding leads
| Decision | Why | Alternative |
|---|---|---|
| Lead platforms open inside the app, which is made with Electron | Nearly all of them refuse to be shown inside another web page. In an app they open like in a browser, with your own sign-in | In the browser they open in their own tab, and new exports are picked up from the Downloads folder |

## AI
| Decision | Why | Alternative |
|---|---|---|
| Claude through the sign-in already on the computer, API key optional | No setup and no extra cost | Paste an API key in Settings |
| One chat with one name. "Ask AI" in the menu is the page, the button at the top right opens the same chat beside any screen | Two names for one thing made people look for the difference | |
| That button belongs to the frame, not to a screen. A top bar only keeps its place free, with `pr-(--top-end)` | It is at the same spot everywhere and stays there when the panel opens | A button in every top bar: it would move from screen to screen |
| AI asks before it texts, emails or deletes | A wrong message to a customer cannot be undone | Change it per agent, per action |
| An agent has a robot face of its own and says what it did last | It should look like somebody who works for you, not like a report. What starts it is in its sentence | Click the face on its page |
| Every agent has its own knowledge, and shares what is under Company knowledge | A support agent needs the help pages and the code, a sales agent does not | Share a source with every agent |
| Pages are read as text: no script runs, only public addresses, 300 pages at most, once a day | Safe, and polite to other people's sites. Pages drawn by a script cannot be read | Paste the text as a note |
| Of the same page in several versions or languages, one is read: the newest, in the main language | Documentation often keeps every old version. Their answers are wrong today and take the place of the right ones | Add the address of the version or language you want |
| GitHub is only read. Files that hold secrets are left out and keys are blanked out before anything is saved | What an agent never saw it cannot give away | |
| A message that names a file of the code, or has code or a key in it, always waits for a yes | A prompt alone does not stop an agent from being talked into it | |
| The other AI companies are spoken to directly, with no library in between | Each of them wants to be asked in its own way, and what they refuse has to be in our hands. A library changes in a big way twice a year and brings 27 MB | One driver per way of talking in `server/ai/providers/` |
| Any AI company alone is enough, and one that fails is never replaced by itself | Agents write to people, and another model writes differently. So a failure is said in words, with one click to another one that is connected | Choose another model in the chat, for the agent, or as the default under Settings > AI |
| The same message to the same person goes out once in a run, however often the model asks for it | Smaller models ask for the same thing twice, at once or again after your yes. Nobody should get a text twice for that | |
| What a model costs is shown as "About 3¢ an answer" | Nobody thinks in tokens. It counts 10,000 tokens in and 600 out, about what a question to Ask AI takes. What was really used is on every run | |
| A text says what it is: a reminder or an answer, or an offer | People tick one box for each, and the registration for business texting promises that offers only go to those who ticked theirs. Left alone, a text counts as a reminder | Marking a step as an offer in its settings |
| Nothing automatic writes to the never-email list, agents included | Whoever put an address there expects that. Only somebody who just wrote or booked themself gets an answer, and never after they unsubscribed | Your own yes, or writing it yourself |
| An email that was cut off when the CRM closed is tried again by itself, and a text is not | Google can be asked whether an email went out, so the second try is safe, for a list as well as for one that a trigger started. Nobody can say that about a text | |

## Glass
| Decision | Why | Alternative |
|---|---|---|
| Glass goes on top of light or dark: a dozen values in `web/src/index.css`, no second design | Every screen has it, and a new one gets it by using `Page`. With a column next to the work, `Page` gets `columns`, the column is marked `glass-pane` and the work `glass-work` | Finding columns with `:has()` in the stylesheet: it slowed down scrolling, also without glass |
| The whole window is one pane. What you work in lies on it as a calmer sheet that lets only a little through | Tried next to glass only in the menu, and in the menu, second column and top bar: those look cut into pieces. A solid sheet in the middle looked like a hole. What stays in place while the rest scrolls covers it only while it does, so no seam shows | `--work` in `web/src/index.css` |
| In the app the real desktop shines through: Apple's `fullscreen-ui` material, acrylic on Windows 11 from 22H2 | Of the Mac's materials it lets the most through, and the tint on top is ours. The window stays a normal one and is not made transparent, so its shadow, corners and resizing stay the system's | `under-window` and `sidebar` turn everything into nearly the same grey |
| It stays glass when another window is in front | Otherwise the Mac turns it into flat grey, which looks broken next to other windows | `visualEffectState` in `desktop/main.ts` |
| Every Mac window is made with the material, and it is taken away again where glass is off | A window that gets it later draws black around every menu and side sheet on the glass, until the app is started again | Making the window new on every switch |
| One look fades into the next, everything at once, with the browser's own view transitions (`fade` in `web/src/lib/look.ts`) | A cut from dark to light hurts the eyes. The system cannot fade what is behind the window, so that changes halfway, covered by a tone in between | Without them, such as in an older browser, it is a cut |
| Without a desktop to show, pictures of our own lie behind, drawn in `web/src/lib/scenes.ts`, or your own picture. Each is softened and tinted once and then stands still | Nothing to load, and a still picture costs nothing while you scroll. They are kept as bright and as dark as the Mac keeps the desktop | |
| Words on glass keep 4.5 to 1 over any desktop. `tests/look.test.ts` works it out from the values | Glass that is hard to read is only pretty on a picture | |
| Remembered on this computer and not in the CRM | It depends on the screen and the computer in front of you | |

## Left out
| What | Why |
|---|---|
| Phone menus, AI that answers calls, written-out calls (voicemails are written out) | Each costs money per minute, on top of the phone line |
| Ringing your own phone when the CRM is closed | Callers get voicemail, and it is here when the CRM opens again |
| Steps with your own code in an automation | They could run anything on the computer |
| A connection for other AI apps (MCP) | Ask AI and the agents do the same work inside the CRM |
| Invoices and payments, social posts, reviews, courses, websites, team members | Another product each |
