# Setting it up

You can use the CRM right away. Everything below is optional, in any order. The screens in the CRM walk you through the same steps, so this page is for reading ahead and for when something does not work.

- [What needs what](#what-needs-what)
- [Start it](#start-it)
- [Claude](#claude)
- [Supabase](#supabase)
- [Google, with one or many inboxes](#google-with-one-or-many-inboxes)
- [Cloudflare](#cloudflare)
- [Booking links](#booking-links)
- [Website chat](#website-chat)
- [Automations and cold email](#automations-and-cold-email)
- [Twilio](#twilio)
- [Phone numbers](#phone-numbers)
- [Who gets texts](#who-gets-texts)
- [GitHub](#github)
- [Find leads](#find-leads)
- [Test it](#test-it)
- [Practice mode](#practice-mode)
- [Backups](#backups)
- [If something looks wrong](#if-something-looks-wrong)

## What needs what

| | Works |
|---|---|
| Contacts, companies, opportunities, tasks, your calendar, files, reports, templates, import, export, backups | right here, with nothing connected |
| Automations and planned messages | right here as [practice](#practice-mode). For real once what they send with is connected, and while this computer is on |
| Email, Google Calendar, Meet links, invitations | with [Google](#google-with-one-or-many-inboxes) |
| Texts, calls in the CRM, voicemail | with [Twilio](#twilio) and a phone number. Texts to US phones also need a registration, which takes a few days |
| Booking links, website chat, unsubscribe links, who opened or clicked | with [Cloudflare](#cloudflare). It puts one small page online, and the CRM stays on your computer |
| Suggested replies, Ask AI, agents, everything AI writes | with an [AI](#claude) |
| The same data on several computers of yours | with [Supabase](#supabase) |
| Teammates on their own computers, and everything going on while this one is off | needs the whole CRM online, which is not there yet |

Whatever is missing says so when you use it, with why, the price and a button that leads there. **Settings > Connections** shows what each one adds and what you have already.

## Start it

**The app:** open Homou like any other program. Closing the window leaves it running, and its icon at the top of the screen (Mac) or next to the clock brings it back. **Quit** there stops it. Some Linux desktops show no such icon: open Homou again and the window is back, and Quit is in its menu under **File** (press Alt). **Settings > Data > This app** makes it open with your computer, and looks for new versions.

**From the folder, on a Mac:** double-click **Start Homou** in the folder. A window opens, then the CRM opens in your browser.
**From the folder, on Windows and Linux:** open a terminal in it, on Windows the Command Prompt, run `npm start`, then open http://localhost:4747.

Leave that window open while you use the CRM. Closing it stops the CRM. The address only works on this computer.

**From the folder to the app:** close the CRM in the folder and open the app. On the first screen of the setup, click **Take your data along** and choose the folder. Everything is copied, also your connections, and the folder stays as it is. Use only one of the two from then on, or people get things twice.

The first time, it asks who you are and what you want to keep track of, and offers to fill itself with made-up people. You can skip all of it. What is left is listed on **Home**, under **Get set up**. Hidden that list? **Settings > Data > Show it on Home**.

For alerts about new messages and reminders, click the bell at the top left, then **Turn on**.

## Claude

Writes replies, runs your agents, answers questions about your data. Go to **Settings > Connections > Claude**.

- **Your Claude sign-in:** click **Use my Claude sign-in**. It shares the limits of the plan you already pay for. No such button? Install [Claude Code](https://code.claude.com), type `claude` in a terminal, sign in, then click **Check again**.
- **An API key:** paid by use, better when agents work all day.

Then say what your business does under **Settings > Your business**, and add what AI should know under **Company knowledge**: notes, links, files. Every agent can also have knowledge of its own.

Agents ask before they text or email anyone, until you change that.

## Other AI models

Claude is not required. Any one of these does the same, and you can connect as many as you like. They are all under **Settings > Connections**, and each card leads you to the page where the key is made.

| AI | From | Good to know |
|---|---|---|
| **ChatGPT** | OpenAI | Works with the ChatGPT plan you already pay for, or with a key that is paid by use |
| **Gemini** | Google | Set up billing for the key first. Without it Google may read what is sent and learn from it |
| **Grok** | xAI | Paid by use, apart from SuperGrok |
| **OpenRouter** | OpenRouter | One sign-in or key for hundreds of models from every company |
| **Mistral** | Mistral AI | Models from Europe |
| **DeepSeek** | DeepSeek | Very cheap. What you send is kept in China |
| **Groq** | Groq | Open models, very fast. The free plan is too small for agents |
| **Perplexity** | Perplexity | Models from several companies in one account |
| **Ollama** | Your own computer | Free, and nothing you ask leaves it. Needs a strong computer |

**Which one does what:** choose the default, and one for quick jobs, under **Settings > AI**. Any chat, agent or AI step can use another one. A model that cannot see pictures or cannot work with your CRM says so before you choose it. Your limit per month counts all of them together.

**When one does not answer**, because the credit is used up or the company has a problem, the CRM says so and offers another one you have connected. It never changes by itself, because agents write to people.

## Supabase

Keeps all your data in a database of your own, and the same on every computer you use. The CRM works from a copy on the computer, so it stays fast and works offline. Every change goes to Supabase within seconds.

Go to **Settings > Connections > Supabase**.

1. **Open Supabase** and choose **Generate new token**. Give it the five permissions the CRM lists. No account yet? Make a free one first.
2. Paste the token and click **Show my projects**. It is used to set things up and never saved.
3. Pick a project, or make a new one from there.
4. Click **Create tables**. They go into a part of their own called `crm`. Nothing else in the project is read or changed.

**On a second computer:** start a new copy of the CRM, connect it to the same project and choose **Use it here**. Everything comes over. Your sign-ins do not, because they never leave the computer they were made on, so connect Claude, Google and Twilio there again if you want to work from it.

**One computer does the work.** Only one of them sends, checks for mail and runs automations, or people would get everything twice. The others can look and edit, and what you send there goes out from the one that works. To switch, click **Run it on this computer**.

**What it costs:** the free plan holds 500 MB, about a hundred thousand emails. Supabase pauses a free project that is not used for a week. The CRM tells you, and nothing is lost on the computer.

Changed the same thing on two computers at once? The later change stays, and the other one is kept for 30 days.

**After an update** of the CRM, your Supabase follows by itself. Update your other computers too: an older one stops syncing and sending and says so, and what you changed on it goes up once it is updated.

## Google, with one or many inboxes

Email and calendar, free. Google wants everyone who connects a program like this to make a small app of their own there. You do it once, in about 10 minutes, and every inbox signs in with it.

Go to **Settings > Connections > Google**. Each step there has a button that opens the right page.

1. **Turn on Gmail and Calendar.** Sign in with the account that should own the app. Google wants 2-Step Verification switched on for it first. Make a project when Google asks, with any name.
2. **Name it.** Choose **Get started**, type any name without "Google" in it, and pick your own email address where it asks for one. Under Audience pick **External**, so that every account can use it, and finish with **Create**.
3. **Publish it.** Choose **Publish app** and confirm. Otherwise everyone is signed out after 7 days. What Google says there about verification does not matter for an app of your own.
4. **Make the sign-in.** Pick **Web application**, add the address the CRM shows you, choose **Create**, then **Download JSON**. Google shows the secret only this once.
5. **Bring it here.** Drop that file into the CRM.
6. **Connect your account.** Google says the app is not verified. That is your own app: choose **Advanced**, then go on. Tick every box and choose **Allow**.

Repeat step 6 for every inbox, also in other Google Workspaces. For many at once, paste them all under **Automations > Mailboxes > Paste a list**. Only your own Gmail? Choose the shorter way at the top.

**A Workspace says no?** Its admin has to allow your app once, for all its inboxes: in Google Admin under **Manage app access**, choose **Configure new app**, paste your client ID and pick **Trusted**. The CRM shows the link and the ID when it happens.

An app that Google has not checked itself takes 100 accounts in total. Need more? Make a second app.

It brings in the last 90 days of email with people who are already in your CRM. Email from anyone else stays out, unless you turn that on.

## Cloudflare

Puts your booking links, website chat and email open tracking online. Customers cannot reach your computer, so these, and unsubscribe links, need a small place on the internet. It runs in your own Cloudflare account, on the free plan, and the CRM sets it up.

1. Go to **Settings > Connections > Cloudflare** and click **Open Cloudflare**. Everything on that page is filled in. No account yet? Make one there first and confirm your email address.
2. Choose **Continue to summary**, then **Create token**, and copy it.
3. Paste it into the CRM and click **Connect**. It takes about a minute. A new address needs a few minutes more until it works everywhere.

What runs there cannot reach into your CRM. It knows your booking times and random codes for links. What people book or write there waits until the CRM collects it.

**Right times while the computer is off:** click **Allow** on the same card, and your booking page looks at Google Calendar by itself.

## Booking links

Needs Cloudflare. Google is optional, but without it only appointments in the CRM count as busy.

1. Go to **Settings > Calendars** and open a calendar, or add one.
2. Set how long, when, how much time in between and how far ahead.
3. Switch on its booking page and copy the link.

In a message, the `{}` menu puts the link in for you, with the person's name and email already filled in. People can move or cancel by themselves. New bookings show up in the CRM and in Google Calendar.

Once Twilio is connected, a page that asks for a phone number also has two empty boxes to agree to texts. Nobody has to tick one. Reminders by text only go to people who did.

## Website chat

A button on your website where people write to you. Their messages land in **Conversations** like any other. Needs Cloudflare.

1. Go to **Settings > Website chat** and switch it on.
2. Copy the one line of code and paste it into your website, just before `</body>`. It works with any website builder, and with Google Tag Manager. No website? You also get a page of your own with the same form. Send people its link.
3. Pick the color, the greeting and what it asks.
4. Click **Check my website**. It looks for what phone companies want to see before you may text, and says what to add.

The privacy policy and the terms are written for you from your business details. If your website has its own, enter their addresses instead.

## Automations and cold email

An automation does a list of steps for a person: texts, emails, waits, questions, tasks, AI. Go to **Automations > New automation**. Describe it in a sentence, start from a ready-made one, or choose what starts it:

- **Something happens**, such as a new contact or a booking. It runs right away for that one person.
- **A list of people**, from a file or your contacts. Emails go out a little each day, from one or many inboxes. This is how you do cold email.

You can also add people by hand to any automation, at any time.

**Cold email, step by step**

1. Connect the inboxes under **Automations > Mailboxes**. Use domains you bought for this, never the one your business runs on.
2. Look at the check next to each one: SPF, DKIM and DMARC. Without them most emails land in spam.
3. Make an automation for a list of people: write the emails, add the people, set the days and hours.
4. Choose **Try it in practice** first. A day takes a minute and nothing leaves the computer.
5. **Turn on**.

Each inbox starts slowly and sends a little more every day, up to its limit. Whoever answers, bounces or unsubscribes gets no more. A later email answers in the same thread or starts a new one, you choose. Answers land in **Conversations** with a label, such as "Interested".

Changed the steps while it is on? People get them after **Make changes live**. **Pause** holds everyone where they are, and **Carry on** goes on from there. **Stats** shows how every email, text and call did.

The computer has to be awake and the CRM open during your sending hours.

## Twilio

Texts, calls and voicemail. Paid. $1.15 a month for the number, about 1 cent a text, 1 to 2 cents a minute, 5 cents a minute to write out voicemails, and $19.50 once plus $1.50 a month for most businesses to be allowed to text US numbers. 200 texts and 200 minutes come to about $9 a month.

1. Go to **Settings > Connections > Twilio** and click **Create a Twilio account**.
2. In Twilio, upgrade from the trial. It asks who you are, for your address, a card and a first amount to load. A trial account does not work here.
3. Copy **Account SID** and **Auth Token** from Twilio's first page, paste both into the CRM and click **Connect**.
4. **Settings > Phone numbers** opens. Use a number you have at Twilio, or search for a new one and click **Buy**. Nothing is bought before that click, and you can get as many as you like.

People can call and text you right away. **You can call US and Canadian phones once Twilio has verified who you are.** That is free, happens on Twilio's own site and takes one to three days. **Texts to US numbers need registration first**, or phone companies block them. Click **Start registration** on the same page: the CRM asks for everything, checks it the way a reviewer does, sends it to Twilio and follows it until it is approved. The check of your ID happens on Twilio's own site. If Twilio does not take registrations from the CRM on your account, you send yours there too, with every line ready to copy. Buying a number needs no approval, only texting the US does. Plan one to three days for Twilio to verify your business, then up to a week for the review.

Calls ring in the browser while the CRM is open. When nobody answers, or it is closed, callers get voicemail.

## Phone numbers

**Settings > Phone numbers** has every number and what it may do.

- **Get another one:** click **Get a number** and search by area code, city or a word. The button says what it costs.
- **Default:** people who do not know any of your numbers yet hear from this one. Everyone else hears from the number they know. You can pick another one next to the message box, in a step of an automation or for an agent.
- **For each number:** a name, whether it rings or goes straight to voicemail, and its own greeting.
- **No longer needed?** **Stop using it here** keeps it at Twilio, which still charges for it. **Give it back** ends that, and you may not get the same number again.

## Who gets texts

Phone companies want a yes from everybody who gets automated texts. So automations and AI agents only text people who

- ticked a box in your website chat or on a booking page,
- texted you START, or texted you themselves within the last day,
- or agreed another way that you wrote down, on their page under **Texts** or for a whole list.

Everybody else is left out, and the CRM says why. What you write yourself always goes out, except to people who asked for no texts. Whoever replies STOP, or "please stop texting me", gets no more.

An export of your contacts says who agreed to which texts, when and where, and who is not to be contacted. An import reads it back. A yes in a file only counts for a number nobody was asked about yet, so it never takes the place of a no.

What people agreed to is kept with them, word for word, with the time and the page. Once your registration is approved, everybody who ticks a box gets one text that confirms it. Whoever ticked one while you were still waiting gets it right before your first automatic text to them.

## GitHub

Lets agents check answers against the code of what you sell. Go to **Settings > Company knowledge**, or the **Knowledge** of one agent, and add **Code from GitHub**. Use the GitHub tool you are signed in to, or paste a token that can only read. A public repository needs neither: paste its address. Files that hold secrets are left out, and anything that looks like a key is blanked out.

## Find leads

**Find leads** holds the platforms you find people on, such as Apollo or A-Leads, each on a tab. Pick one from the list or type its address, then sign in on its own page.

Most of them forbid being shown inside a web page, so in a normal browser they open in a window next to the CRM. In the app they fill the page, and you stay signed in.

**A Mac app for the CRM in this folder:** open Terminal in the folder of the CRM and run `npm run app`. After a minute there is a **Homou** app in that folder. Drag it to your Dock. It starts the CRM by itself, and stops it when you quit. Closing the window only puts it away, so what is planned still goes out. The first time, your Mac may ask if Homou may use the folder it is in. Allow it.

**Exports:** when you export a list as a CSV file, the app catches it and offers to add the people to an automation or to your contacts. In a browser, drop the file on the page, or turn on **Watch my Downloads folder**. It only opens new CSV files, and only keeps the ones with people in them.

After an update of the CRM, run `npm run app` again.

## Test it

Every card under **Settings > Connections** has a **Test it** button. It does what the connection is for, shows each step, and says how to fix what does not work. Afterwards it takes away what it made.

| | What it tries | Cost |
|---|---|---|
| Claude | One short question | Far less than a cent, or part of your plan |
| Supabase | Writes a record and a file, reads them and deletes them | Free |
| Google | Sends yourself an email and adds an event, then removes both | Free |
| Twilio | Your numbers, what answers your calls, your balance and your registration. Nothing rings | Free |
| Cloudflare | Opens your page, counts an open, books a time and cancels it | Free |
| GitHub | Reads one file | Free |

The Twilio card can also text or call your own phone. That costs a cent or two, and the button says so.

## Practice mode

It starts switched on. Texts and emails are saved and marked "Practice, not sent".

- Once Google or Twilio is connected, what you send there **goes out for real**, even with practice mode on. That includes automations you have already turned on.
- To turn it off, go to **Settings > Data**. Anything not connected then cannot send at all.
- Sample people never get real messages.

## Backups

The CRM saves a copy every day it runs and keeps the last 14. To make one now: **Settings > Data > Back up now**.

Before an update changes the database, a copy goes to `data/backups/updates`. The last three are kept there, also of what was in Supabase.

Those copies stay on this computer and leave out uploaded files. **Settings > Data** shows where the `data` folder is. For a full copy, close the CRM and copy the whole folder to another drive, including the hidden file `.key`. Without that file, the sign-ins cannot be read and everything has to be connected again. Whoever has the folder can read all of it.

**Go back to a backup:** click **Go back** next to it under **Settings > Data**. How things are now is saved first, so you can change your mind. The CRM starts anew, which takes a few seconds.

What you added after that backup is gone. Automations, agents and planned messages from back then stay on hold, because much of it has gone out since, first emails to a list too. Home and the menu say what is waiting, and one click turns them on again. **Undo**, or going back to the backup of how things were before, lifts the hold by itself.

**When the CRM does not start any more:**
1. Close the CRM.
2. In the `data` folder, move every file whose name starts with `crm.db` somewhere else.
3. Copy the backup you want from `data/backups` into `data` and rename it to `crm.db`.
4. Start the CRM. If you change your mind, put the old files back.

## If something looks wrong

- **"The CRM has stopped", or the page does not open:** start it again.
- **The app says the CRM is already running:** it also runs from a folder. Click **Close it and go on**, and it asks whether to take that data along. No such button? Close that one yourself, then click **Try again**.
- **The Mac app does not update itself:** it has to be in your Applications folder.
- **A screen looks odd:** reload it.
- **It says the port is already in use:** the CRM is probably open already, at http://localhost:4747. If nothing is there, restart the computer.
- **It says the data was last used with a newer version:** an older CRM opened it. Update this one, or start the newer one. Nothing was changed.
- **It says it could not update your data:** everything is as it was. Start it again, and make room on the disk if it asks for that. The version you had before still works with your data.
- **It asks for a newer Node:** get it from https://nodejs.org, then start again.
- **AI does something you do not want:** Settings > Connections > Claude > **Pause all AI**.
- **A connection stops working:** its card under Settings > Connections says why and what to click. **Test it** finds out more.
- **Texts do not arrive:** look at the number under Settings > Phone numbers. It is probably not registered yet.
- **Somebody got no reminder by text:** look at **Texts** on their page. They probably did not agree to texts.
- **Emails of an automation do not go out:** open it. The top says what it is waiting for.
- **Start over:** close the CRM and move the `data` folder somewhere else. The next start is a new one.
