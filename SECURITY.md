# Security

## Report a problem
Please do not open a public issue. On GitHub, go to **Security > Report a vulnerability**. Say what you did, what happened and which version you have. Leave out real customer data and keys.

Only the newest version gets fixes. You get an answer as soon as someone can look. This is a volunteer project, so there is no promised time and no reward.

## How it is protected
- The CRM listens on `127.0.0.1` only, so other computers cannot reach it. There is no login, because whoever uses your computer account can read the data folder anyway.
- Other websites open in your browser cannot use it: requests from another site are refused.
- Passwords, keys and tokens are stored encrypted (AES-256-GCM). The key is the file `.key` in the data folder. Whoever has the whole folder can read everything, so treat a copy of it like a password.
- Pictures in emails stay hidden until you ask for them, so nobody sees that you opened one.
- Emails, web pages and files from outside are treated as data. Their HTML is cleaned and shown in a frame that cannot run scripts, and they are marked as outside text before AI reads them.
- AI agents ask before they send, change or delete, until you allow more. That is checked in code, not asked for in the prompt.
- The lead platforms open in the app like in a browser of their own: no way into the CRM, no camera, microphone or location, and a program they send is checked by your system before it starts. A few Linux systems do not let an app seal its pages off. There the app opens them without that seal.
- The app takes new versions only from the releases of the repository it was built in. A Mac also checks that they carry the same signature. The Windows and Linux apps are not signed: there it is only checked that the file is the one GitHub lists.
- What goes online through Cloudflare, if you connect it, runs in your own account there and only holds what it needs: your booking times, random codes for links, and what people booked or wrote until the CRM has collected it. If you let the booking page look at Google Calendar, a sign-in for the calendar alone is kept there as a secret.

- **Run online,** on your own account at Cloudflare or Vercel, everybody signs in with a password and six digits from their phone. A password alone opens nothing, also not on the first day. Until the computer that made it has opened it, and whenever its keys are missing or wrong, it is locked and shows nothing. Your hosting token stays encrypted on your computer and never goes online.

## Not protected against
- Someone who can use your computer account, or malware running on it.
- Other programs on this computer. The CRM only turns away websites. A program that may not read your files, such as one from an app store or in a container, can still ask the CRM for them while it runs.
- Another person who is signed in to the same computer at the same time with an account of their own. While your CRM runs, its address opens for them too. Quit it before you hand the computer over.
- Everything an email may talk AI into. An agent that answers people by itself only sees and changes the one person it is about. But when you ask AI to update something from an email, look at what it changed: the email was written by somebody else.
- Whoever can open the account at Cloudflare or Vercel your CRM runs on. The key to the saved sign-ins has to be there too, or the CRM could not send. Protect that account with a second step.
- Anyone you give the data folder or your Supabase, Google, Twilio, Cloudflare or Claude keys to.

## Do not
Put the folder on a server by hand or open its port to a network. On a computer the CRM asks nobody who they are. To have it online, use Settings > Connections > Run it online, which locks it first.
