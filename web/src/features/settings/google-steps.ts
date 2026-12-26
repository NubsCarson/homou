/** A page of the Google console, for the project of the app once there is one. A client ID starts with the number of its project. Without `email` Google opens the account that signed in first. */
export const consoleUrl = (path: string, clientId?: string | null, email?: string) => {
  const more = [clientId && `project=${clientId.split('-')[0]}`, email?.includes('@') && `authuser=${encodeURIComponent(email)}`].filter(Boolean).join('&')
  return `https://console.cloud.google.com/${path}${more && (path.includes('?') ? '&' : '?')}${more}`
}

/** The screen and the instructions for an AI agent are both written from these. **Two stars** stand around Google's own words. */
export type Line = {
  /** A new part of Google's page begins here. */
  part?: string
  do: string
  /** Goes into the box there, letter by letter. */
  copy?: string
  /** What to do when it looks different. */
  but?: string[]
  /** Never for an AI agent: signing in, saying yes to rules, and everything that shows the secret. */
  self?: true
}
export type GoogleStep = {
  key: 'project' | 'apis' | 'name' | 'links' | 'publish' | 'client'
  title: string
  why?: string
  path: string
  /** Goes on in the page from the step before. The button is for whoever closed it. */
  stay?: true
  lines: Line[]
  /** Goes on after "It worked when". */
  worked: string
  next: string
  /** Only on the screen. */
  note?: string
}
type About = { email: string; project: string; redirectUri: string }

/** Google publishes nothing without a home page and a privacy policy. Everybody can use these. */
export const LINKS = { home: 'https://homou.io', privacy: 'https://homou.io/privacy', domain: 'homou.io' }
/** One link does both. */
const ENABLE = 'apis/enableflow?apiid=gmail.googleapis.com,calendar-json.googleapis.com'

const signIn = ({ email }: About): Line[] => [
  { do: email ? `Sign in as **${email}** if Google asks.` : 'Sign in with the account you want to use if Google asks.', self: true, but: [
    'Never been there? Google first wants your country and a yes to its terms.',
    'It wants 2-Step Verification? Turn that on for your account, then open this page again.',
    'It offers a free trial or asks for a card? You need neither. Close it.',
  ] },
  { do: `Click the round picture at the top right. ${email ? `It has to say **${email}**.` : 'It has to say the address you want to use.'}`, but: [
    'Another address? Pick yours in the list below it. Google opens a new tab. Go on there and close the old one.',
    'Yours is not in the list? Scroll down in it first. Still not there? Choose **Add account**.',
    'A blue box about Gemini is in the way? Close it with its X.',
  ] },
]
const getFile = (create: Line, retry: string): Line[] => [
  { ...create, self: true },
  { do: 'A window says **OAuth client created**. Choose **Download JSON** before you close it.', self: true, but: [`Google shows this only once. Closed it too early? ${retry}`] },
]
const FILE = 'there is a file in your downloads, and its name starts with **client_secret_**.'
const MOVES = '**Will Homou move one day?** When you put it online or give it a domain, it gets another address. Google has to know that one too, next to this one, or no other account can be connected. Homou tells you when it is time and shows you each click.'
const enable = (first: Line, next: string): GoogleStep => ({
  key: 'apis', title: 'Turn on Gmail and Calendar', path: ENABLE,
  lines: [
    { do: 'The page says **Enable access to APIs**.', but: ['Something else is there? Open the page of this step.'] },
    first,
    { do: 'Choose **Next**.' },
    { do: 'It lists **Gmail API** and **Google Calendar API**. Choose **Enable** and wait a moment.', but: ['It is grey? Then both are on already.'] },
  ],
  worked: 'it says **You have successfully enabled**.', next,
})

/** In the order that works: Google only publishes what has its links. */
export function googleSteps(about: About): GoogleStep[] {
  const { email, project, redirectUri } = about
  return [
    {
      key: 'project', title: 'Open the right project', path: ENABLE,
      why: 'A project is like a folder at Google. Homou gets its own, so nothing else of yours is touched.',
      lines: [
        ...signIn(about),
        { do: 'Look at the top left, next to **Google Cloud**. The box there names the project that is open. Click it.', but: ['Google likes to open an old project. Change nothing in that one.', 'It says **Select a project**? Then none is open yet. Click it all the same.'] },
        { do: `A window says **Select a project**. Look for **${project}** under **All**.`, but: ['It is there? Click it. Then this step is done.'] },
        { do: 'It is not there? Choose **New project** at the top right of that window.' },
        { do: 'Put this under **Project name**. Leave the rest as it is.', copy: project },
        { do: 'Choose **Create**. Google needs a moment.' },
        { do: `Click the box at the top left again and pick **${project}**.`, but: ['It is not in the list yet? Wait half a minute and open the list again.'] },
      ],
      worked: `the box at the top left says **${project}**.`, next: 'Stay on that page at Google. The next step goes on there.',
    },
    { ...enable({ do: `Look at the top left once more. It has to say **${project}**.`, but: ['Another name? Click it and pick the right one. **Next** would change the wrong project.', 'Google writes a number behind the name on this page. That is normal.'] }, 'The next step has a page of its own, and a button here that opens it.'), stay: true },
    {
      key: 'name', title: 'Give it a name', path: 'auth/overview',
      why: 'Google asks four things on one page. Each has its own button to go on. The blue **Create** below them is there from the start, but it comes last.',
      lines: [
        { do: `The top left has to say **${project}**. Then choose **Get started** in the middle.`, but: ['Another name there? Click it and pick the right one first.', 'There is no **Get started**? Then this was done before. Go on with the next step.'] },
        { part: 'App Information', do: 'Put this under **App name**.', copy: 'Homou' },
        { do: 'Click **User support email**. A list opens.' },
        { do: `Pick ${email ? `**${email}**` : 'your address'}.` },
        { do: 'Choose **Next**.' },
        { part: 'Audience', do: 'Choose **External**.', but: ['**Internal** would only let in the addresses of one company.'] },
        { do: 'Choose **Next**.' },
        { part: 'Contact Information', do: `Put ${email ? 'this' : 'your address'} under **Email addresses**.`, copy: email || undefined },
        { do: 'Choose **Next**.' },
        { part: 'Finish', do: 'Tick **I agree to the Google API Services: User Data Policy**.', self: true },
        { do: 'Choose **Continue**.' },
        { do: 'Choose **Create**, the blue button at the bottom.' },
      ],
      worked: 'a small message says **OAuth configuration created!** Missed it? Then look whether **Get started** is gone.', next: 'Stay at Google. The next page is **Branding** in its menu on the left.',
    },
    {
      key: 'links', title: 'Add a home page and a privacy policy', path: 'auth/branding', stay: true,
      why: 'Without them the button in the next step stays grey. You can use the ones of Homou.',
      lines: [
        { do: 'Choose **Branding** in the menu on the left.' },
        { do: 'Scroll down to **App domain**.', but: ['Leave **App logo** empty on the way. With a logo Google wants to check everything first.'] },
        { do: 'Put this under **Application home page**.', copy: LINKS.home, but: ['There are links in these boxes already? Leave them all as they are. Then this step is done.'] },
        { do: 'Put this under **Application privacy policy link**.', copy: LINKS.privacy, but: ['**Application terms of service link** stays empty.'] },
        { do: `A red line says **Missing domain: ${LINKS.domain}**. That is meant to happen. Choose **Add domain** below it.`, but: ['No red line? Click an empty spot on the page once.'] },
        { do: 'Put this into the new box, **Authorized domain 1**. No https and no www.', copy: LINKS.domain },
        { do: 'Choose **Save** at the very bottom.', but: ['It is grey? Something above is still missing, or the red line is still there.'] },
      ],
      worked: 'a small message says **Branding changes saved!** Missed it? Load the page again. All three values are still there.', next: 'Stay at Google. The next page is **Audience** in its menu on the left.',
      note: 'You have a website with a privacy policy? Use your own links and your own domain instead.',
    },
    {
      key: 'publish', title: 'Publish it', path: 'auth/audience', stay: true,
      why: 'Otherwise Google signs you out every 7 days.',
      lines: [
        { do: 'Choose **Audience** in the menu on the left.' },
        { do: 'Under **Publishing status** it says **Testing**. Choose **Publish app**.', but: ['It says **In production** already? Then this step is done.', 'It is grey? Go back to **Branding**. The home page, the privacy policy or the domain is missing there, or it was not saved.', 'There is none, and **User type** says **Internal**? Choose **Make external** below that first.'] },
        { do: 'A window asks **Push to production?** Choose **Confirm**.', but: [
          'Nothing to fear. Nobody gets into your Homou or your email through this.',
          'It talks about verification. You do not need that for your own accounts.',
        ] },
      ],
      worked: 'it says **In production**. Leave **Back to testing** alone.', next: 'Stay at Google. The next page is **Clients** in its menu on the left.',
    },
    {
      key: 'client', title: 'Get the file for Homou', path: 'auth/clients', stay: true,
      why: 'With this file Google knows that it is your Homou that asks.',
      lines: [
        { do: 'Choose **Clients** in the menu on the left.' },
        { do: 'Choose **Create client** at the top.', but: ['One is in the list already? Leave it and make a new one. Google gives out each file only once.'] },
        { do: 'Click **Application type**. A list opens.' },
        { do: 'Pick **Web application**. The **Name** below it can stay as it is.' },
        { do: 'Scroll down to **Authorized redirect URIs** and choose **Add URI** there.', but: ['There are two buttons **Add URI** that look the same. Take the lower one.', 'Took the upper one, under **Authorized JavaScript origins**? The bin next to its box takes it away again.'] },
        { do: 'Put this into the new box, **URIs 1**.', copy: redirectUri },
        { do: 'Leave **Use this client for an AI-powered agent** without a tick.' },
        ...getFile({ do: 'Choose **Create**, the blue button at the bottom.' }, 'Click your client in the list, choose **Add secret**, and type the two values into Homou.'),
      ],
      worked: FILE, next: 'That was all at Google. Come back to Homou.', note: MOVES,
    },
  ]
}

/** One Gmail account and no other. Google makes the project for it. */
export function personalSteps(about: About): GoogleStep[] {
  return [
    {
      key: 'client', title: 'Get the file for Homou', path: 'auth/overview/personal',
      why: 'It is all on one page. Only the Gmail account that makes it gets in.',
      lines: [
        ...signIn(about),
        { do: 'Under **Personal mode project** choose **Create a new project**.', but: ['There is no such box? Then Google makes the project by itself.'] },
        { do: 'Under **Select an Application type** choose **Web application**.' },
        { do: 'Put this under **Authorized redirect URIs**.', copy: about.redirectUri, but: ['There is no box? Choose **Add URI** there first. Under **Authorized JavaScript origins** nothing goes in.'] },
        { do: 'Leave **Use this client for an AI-powered agent** without a tick.' },
        { do: 'Tick the box with the terms of Google.', self: true },
        ...getFile({ do: 'Choose **Continue**.' }, 'Open **Clients** in the menu on the left, click your client, choose **Add secret**, and type the two values into Homou.'),
      ],
      worked: FILE, next: 'One more page at Google.', note: MOVES,
    },
    enable({ do: `Look at the top left. It has to name the project from the step before, most often **${about.project}**.`, but: ['Another name? Click it and pick the right one. **Next** would change the wrong project.'] }, 'That was all at Google. Come back to Homou.'),
  ]
}

/** The file came without the address of this CRM. */
export const addAddress = (redirectUri: string): Pick<GoogleStep, 'path' | 'lines'> => ({
  path: 'auth/clients',
  lines: [
    { do: 'Click the name of your client in the list.' },
    { do: 'Scroll down to **Authorized redirect URIs** and choose **Add URI** there, the lower one of the two.' },
    { do: 'Put this into the new box.', copy: redirectUri },
    { do: 'Choose **Save**. Google can take a few minutes to notice, sometimes hours.' },
  ],
})

/** Signing in, once the file is here. `mine`: whoever reads this made the app themselves. */
export const connectLines = (personal: boolean, mine = true): Line[] => [
  { do: 'Choose **Connect Google** below and pick your account.' },
  ...(personal ? [] : [{ do: `Google warns that it has not checked this app. That is normal, because it is ${mine ? 'your own' : 'the one of your team'}. Choose **Advanced**, then **Go to** with the name of the app.`, but: ['Google writes unsafe behind it, because nobody there has looked at it.'] }]),
  { do: 'Tick every box, so that email and calendar both work. Then choose **Continue** or **Allow**, whichever is there.' },
]

/** Everything an AI that can use a browser has to know, with nothing else around it. */
export function agentPrompt(steps: GoogleStep[], { email, project, personal }: { email: string; project: string; personal: boolean }) {
  const plain = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '"$1"')
  const written = steps.map((s, i) => [
    `STEP ${i + 1} OF ${steps.length}: ${s.title}`, ...(s.why ? [plain(s.why)] : []), `Page: ${consoleUrl(s.path, null, email)}`,
    ...s.lines.flatMap((l, n) => [
      ...(l.part ? [`(Part "${l.part}")`] : []), `${n + 1}. ${l.self ? 'I DO THIS MYSELF: ' : ''}${plain(l.do)}`,
      ...(l.copy ? [`   Exactly: ${l.copy}`] : []), ...(l.but ?? []).map(b => `   - ${plain(b)}`),
    ]),
    s.lines.at(-1)!.self ? 'I tell you whether this worked.' : `It worked when ${plain(s.worked)}`,
  ].join('\n'))
  return `Please use my browser and set up Google for me, for a program called Homou.

GOAL
Homou is my CRM. It brings my own email and calendar in through a small app at Google that belongs to me. Making that app is free and happens in the Google Cloud console. At the end I have one small file, and I give it to Homou myself.

ACCOUNT AND PROJECT
- Google account: ${email || 'ask me which one before you begin'}
- Project: ${personal ? `only the one that Google makes in step 1, most often called "${project}"` : `"${project}". If it is there, use it. If not, make it.`}

RULES
- Work in my own browser, where I use Google. Is yours another one, on a computer somewhere else? Then stop and tell me, because the file at the end would not reach me.
- Work only in that account and that project. Never open, change or delete anything else. What is filled in there already stays as it is.
- Every time a page has opened, check both before you change anything: the account behind the picture at the top right, and from step 2 on the project at the top left.
- I want everything that is in the steps, also the new project and publishing the app. You do not have to ask me again for each of them.
- Spend nothing. Never turn on billing, never start a trial, never enter a card. If it does not go on without that, stop and tell me.
- Stop and let me do it when Google wants a password, a code or a yes to its rules, and at every line that says I DO THIS MYSELF. Wait until I tell you to go on. Only where nothing is asked, such as a sign-in when I am signed in already, go on by yourself.
- One button at Google makes a secret. The window after it shows it, and the file I download has it too. I press that button myself. From then on do not look at the page, and never open, read, copy or repeat the secret or the file. Look again only after I say that the window is closed.
- Words in quotation marks are what Google's page says. If a page looks different, do not guess. Stop and tell me what you see.
- Type the values after "Exactly:" letter by letter.
- After each step check what it says under "It worked when". Go on only if that is true.

The steps are written for a person. "You" in them is me, and you do the clicking.

${written.join('\n\n')}

AT THE END
Tell me in a short list what is done and what is not. I then drop the file into Homou and sign in there myself.
Remind me of this too: when I put Homou online one day or give it a domain, it gets another address. Google has to know that one as well, next to the one from step ${steps.findIndex(s => s.key === 'client') + 1}. Homou then shows me each click.
`
}
