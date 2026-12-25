import { useQuery } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { BUSINESS_TYPES, EXCHANGES, FEES, ID_TYPES, INDUSTRIES, pathOf, POSITIONS, REGIONS, showTaxId, SOLE_INDUSTRIES, STEPS, taxIdProblem } from '@shared/registration'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { ago } from '@/lib/format'
import { openLetter } from './irs-letter'
import { CardsField, CopyRows, Facts, Heading, More, Note, OpenTwilio, PhoneField, PickField, Reasons, SeveralField, TextField, TickField, Wrap } from './parts'
import { useAct, useWizard } from './use-registration'

const COUNTRIES = [{ value: 'US', label: 'United States' }, { value: 'CA', label: 'Canada' }]
const STATES = 'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,PR Puerto Rico,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'
const PROVINCES = 'AB Alberta,BC British Columbia,MB Manitoba,NB New Brunswick,NL Newfoundland and Labrador,NS Nova Scotia,NT Northwest Territories,NU Nunavut,ON Ontario,PE Prince Edward Island,QC Quebec,SK Saskatchewan,YT Yukon'
const places = (list: string) => list.split(',').map(p => ({ value: p.slice(0, 2), label: p.slice(3) }))

export function Start() {
  const { view, form, open } = useWizard(), stop = form.country === 'other' && form.hasTaxId === 'no' && open.hasTaxId
  return (
    <>
      <Heading title="Register your business to text US phones">US phone companies, called carriers, want to know who is texting and what about. Two questions first, because they decide what comes next.</Heading>
      <CardsField name="country" label="Where is your business registered?" choices={[...COUNTRIES, { value: 'other', label: 'Another country' }]} />
      <CardsField name="hasTaxId" label="Does your business have a tax ID?" help="In the US this is an EIN. An LLC always counts as Yes." choices={[{ value: 'yes', label: 'Yes', note: 'More texts a day, and as many numbers as you want' }, { value: 'no', label: 'No', note: 'For people who work on their own, with one number' }]} />
      {stop ? <Note tone="bad">{stop} A number of your own country can still text the people there.</Note> : form.country && form.hasTaxId && view.profile.stage === 'none' && (
        <Note>
          <p className="font-medium">Have this ready</p>
          <ul className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
            <li>{form.hasTaxId === 'no' ? 'Your mobile. You answer one text with YES' : form.country === 'US' ? 'Your letter from the IRS with your EIN on it' : 'The paper with your registration number on it'}</li>
            <li>Your photo ID, because Twilio wants to see it once</li>
            <li>A way to change your website, to add one line of code</li>
          </ul>
          <p className="text-[13px] text-muted-foreground">Then others take their time: {form.hasTaxId === 'no' ? '' : 'Twilio one to three days for your business, '}reviewers up to 5 business days for your texts. You can stop at any point and go on later.</p>
        </Note>
      )}
    </>
  )
}

/** The number is checked here and stays here. The CRM only remembers that a right one was typed in. */
function TaxId() {
  const { form, set, taxId, setTaxId, touch, shown } = useWizard(), id = useId(), problem = taxId ? taxIdProblem(form.idType, taxId) : null, [left, setLeft] = useState(false)
  return (
    <Wrap name="taxId" id={id} label="Registration number" problem={left || shown.taxId ? problem ?? undefined : undefined} help={form.taxIdSeen && !taxId ? 'You typed it in before. It was not saved, so you need it once more when you copy your details to Twilio.' : form.idType === 'EIN' ? 'Your EIN. Checked here and never saved. A new one can take 30 to 90 days until carriers find it.' : 'Checked here and never saved.'}>
      <Input id={id} autoComplete="off" inputMode={form.idType === 'EIN' ? 'numeric' : undefined} placeholder={form.taxIdSeen && !taxId ? 'Checked, not saved' : form.idType === 'EIN' ? '12-3456789' : ''} aria-invalid={!!shown.taxId || (left && !!problem)} value={taxId}
        // Tidied up only when they leave: done while typing, a Social Security number would turn into an EIN.
        onChange={e => { setTaxId(e.target.value); const fine = !taxIdProblem(form.idType, e.target.value); if (fine !== form.taxIdSeen) set({ taxIdSeen: fine }) }} onBlur={() => { setLeft(true); if (taxId && !problem) setTaxId(showTaxId(form.idType, taxId)); if (!form.taxIdSeen) touch('taxId') }} />
    </Wrap>
  )
}
function Letter() {
  const { set, setTaxId } = useWizard(), box = useRef<HTMLInputElement>(null), [says, setSays] = useState<{ text: string; bad?: boolean } | null>(null), [busy, setBusy] = useState(false)
  const read = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      if (file.size > 5 * 1024 * 1024) return setSays({ text: 'This file is over 5 MB. Type it in instead.', bad: true })
      const letter = await openLetter(file).catch(() => null)
      if (!letter?.legalName) return setSays({ text: 'There is no text in it that the CRM can read, so it is probably a scan. Type it in instead.', bad: true })
      setTaxId(showTaxId('EIN', letter.taxId))
      set({ legalName: letter.legalName, idType: 'EIN', taxIdSeen: true, ...(letter.city && { addressCountry: 'US', street: letter.street, suite: '', city: letter.city, state: letter.state, postal: letter.postal }) })
      setSays({ text: `Filled in name, number${letter.city ? ' and address' : ''}. The letter was not kept.` })
    } finally { setBusy(false); if (box.current) box.current.value = '' }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-dashed px-3.5 py-3">
      <div className="min-w-52 flex-1"><p className="font-medium">Have your letter from the IRS (CP 575)?</p><p role="status" className={`text-[13px] text-pretty ${says?.bad ? 'text-destructive' : 'text-muted-foreground'}`}>{says?.text ?? 'It fills in most of this. It is read on your computer and not kept. Lost it? Call the IRS at 800-829-4933 and ask for Letter 147C.'}</p></div>
      <input ref={box} type="file" accept="application/pdf" className="hidden" aria-hidden tabIndex={-1} onChange={e => void read(e.target.files?.[0])} />
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => box.current?.click()}>{busy ? <Spinner /> : <FileText />}Choose the PDF</Button>
    </div>
  )
}

/** Twilio has it already, so there is nothing to type. */
function FromTwilio({ part }: { part: 'business' | 'address' | 'person' }) {
  const b = useWizard().view.twilioBusiness!, find = (list: { value: string; label: string }[], v: string) => list.find(x => x.value === v)?.label ?? v
  return (
    <>
      <Heading title={{ business: 'Business details', address: 'Address', person: 'Contact person' }[part]}>Twilio has verified this, so it can't be changed here.</Heading>
      <Facts rows={part === 'business' ? [['Legal business name', b.legalName], ['Business type', find(BUSINESS_TYPES, b.businessType)], ['Industry', find(INDUSTRIES, b.industry)], ['Website', b.website], ['Where you do business', b.regions.map(r => find(REGIONS, r)).join(', ')]] : part === 'address' ? [['Address', b.address]] : [['Name', b.person], ['Title', b.title], ['Email', b.personEmail], ['Phone', b.personPhone]]} />
      {part === 'business' && <><TextField name="tradeName" label="Name customers know you by" optional help="Leave empty if it's the same." /><Listed /></>}
    </>
  )
}
function Listed() {
  const { form } = useWizard()
  return (
    <More label="More options" open={form.listed}>
      <TickField name="listed" label="The company is on a stock exchange" help="Only for publicly traded companies. Carriers check them by email." />
      {form.listed && <><div className="grid gap-5 sm:grid-cols-2"><PickField name="exchange" label="Stock exchange" choices={EXCHANGES.map(value => ({ value, label: value === 'OTHER' ? 'Another one' : value }))} /><TextField name="ticker" label="Ticker symbol" max={12} /></div><TextField name="listedEmail" label="Contact at the company" type="email" help="Gets an email with a link to click. It has to be at the domain of the company." /></>}
    </More>
  )
}
export function Business() {
  const { form, view, set } = useWizard()
  if (pathOf(form) === 'sole') return (
    <>
      <Heading title="About you">Without a tax ID you register as yourself.</Heading>
      <TextField name="soleName" label="Business name or your full name" help="Usually your first and last name." max={200} />
      <PickField name="soleIndustry" label="Industry" optional choices={SOLE_INDUSTRIES} />
      <PhoneField name="mobile" label="Mobile number" help="You'll get a text here and must reply YES within 24 hours. Internet numbers like Google Voice don't work. One mobile works for 3 registrations, counting other providers." />
    </>
  )
  if (view.twilioBusiness) return <FromTwilio part="business" />
  return (
    <>
      <Heading title="Business details">Carriers compare this with what the tax office has, so every letter counts.</Heading>
      {form.idType === 'EIN' && <Letter />}
      <TextField name="legalName" label="Legal business name" help="Exactly as on your letter from the IRS (CP 575 or 147C), with LLC or Inc. Don't copy it from a W-9." max={200} />
      <TextField name="tradeName" label="Name customers know you by" optional help="Leave empty if it's the same." max={200} />
      <div className="grid gap-5 sm:grid-cols-2"><PickField name="businessType" label="Business type" choices={BUSINESS_TYPES} /><PickField name="industry" label="Industry" choices={INDUSTRIES} /></div>
      <div className="grid gap-5 sm:grid-cols-2"><PickField name="idType" label="Registration ID type" choices={ID_TYPES} onPick={idType => set({ idType, taxIdSeen: false })} /><TaxId /></div>
      <TextField name="email" label="Business email" type="email" help="Use an address at your own domain." />
      <SeveralField name="regions" label="Where you do business" choices={REGIONS} />
      <Listed />
    </>
  )
}

export function Address() {
  const { form, view } = useWizard(), sole = pathOf(form) === 'sole'
  if (view.twilioBusiness && !sole) return <FromTwilio part="address" />
  const us = form.addressCountry === 'US', ca = form.addressCountry === 'CA'
  return (
    <>
      <Heading title="Address">{sole ? 'Your business address, or your own.' : 'The address on file with the IRS, or with the tax office of your country.'}</Heading>
      {us || ca || !form.addressCountry || sole ? <PickField name="addressCountry" label="Country" choices={sole ? COUNTRIES : [...COUNTRIES, { value: 'XX', label: 'Another country' }]} /> : <TextField name="addressCountry" label="Country" help="Two letters, like GB" max={2} />}
      <div className="grid gap-5 sm:grid-cols-[1fr_9rem]"><TextField name="street" label="Street" help={sole ? undefined : 'No P.O. box.'} /><TextField name="suite" label="Suite" optional /></div>
      <div className="grid gap-5 sm:grid-cols-[1fr_1fr_8rem]"><TextField name="city" label="City" />{us || ca ? <PickField name="state" label={us ? 'State' : 'Province'} choices={places(us ? STATES : PROVINCES)} /> : <TextField name="state" label="State or province" />}<TextField name="postal" label={us ? 'ZIP code' : 'Postal code'} /></div>
    </>
  )
}

export function Person() {
  const { form, view } = useWizard(), sole = pathOf(form) === 'sole'
  if (view.twilioBusiness && !sole) return <FromTwilio part="person" />
  return (
    <>
      <Heading title="Contact person">{sole ? 'That is you.' : 'An owner or employee. Twilio may check this person\'s ID.'}</Heading>
      <div className="grid gap-5 sm:grid-cols-2"><TextField name="firstName" label="First name" help="As on the ID." /><TextField name="lastName" label="Last name" /></div>
      <TextField name="personEmail" label="Email" type="email" help="Twilio writes here about your registration. One address works for 10 of them at most." />
      <PhoneField name="personPhone" label="Phone" help="A number where Twilio can reach you." />
      <div className="grid gap-5 sm:grid-cols-2"><PickField name="position" label="Job position" choices={POSITIONS} /><TextField name="title" label="Business title" help="For example Owner." /></div>
    </>
  )
}

/** The one step that happens on Twilio's site. While it is open, the CRM looks every 5 minutes. */
export function Verify() {
  const { view, form, go } = useWizard(), { profile } = view, sole = pathOf(form) === 'sole', look = useAct('/look'), { mutate } = look, waiting = profile.stage !== 'approved'
  useQuery({ queryKey: ['registration-look'], queryFn: () => { mutate(); return Date.now() }, refetchInterval: 5 * 60_000, enabled: waiting && !!view.account, staleTime: 60_000 })
  if (!waiting) return (
    <>
      <Heading title="Verified by Twilio" />
      <Note tone="good">Twilio knows your business.</Note>
      <p className="text-pretty text-muted-foreground">{view.way.says}</p>
    </>
  )
  // Half of it copied to Twilio would be turned down there.
  const before = STEPS.filter(s => s.part === 1 && s.key !== 'verify' && !view.done.includes(s.key))
  if (before.length && profile.stage === 'none') return (
    <>
      <Heading title="Verify with Twilio">Twilio wants to see your ID once, for free. That happens on its own site.</Heading>
      <Note tone="warn"><p>Fill in {before.length === 1 ? 'one step' : `${before.length} steps`} first. Twilio gets exactly what stands there, and everything will be ready to copy here.</p><Button type="button" size="sm" variant="outline" onClick={() => go(before[0].key)}>Go to {before[0].label.toLowerCase()}</Button></Note>
    </>
  )
  return (
    <>
      <Heading title="Verify with Twilio">Twilio wants to see your ID once, for free. That happens on its own site.</Heading>
      {profile.stage === 'waiting' ? <Note><p className="font-medium">{profile.says}</p><p>{profile.next}</p></Note>
        : profile.stage === 'failed' ? <><Note tone="bad"><p className="font-medium">{profile.says}</p><p>{profile.next}</p></Note><Reasons reasons={profile.reasons} onGo={go} /></>
          : <ol className="list-decimal space-y-1.5 pl-5 text-pretty marker:text-muted-foreground"><li>Open Twilio. {view.copy.profile.how}</li><li>Copy each line below into the field with the same name.</li><li>Take a picture of your ID and of yourself, when it asks.</li><li>Click "Finish" at the end and come back here. The CRM sees it by itself.</li></ol>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><OpenTwilio href={view.copy.profile.url} variant={profile.stage === 'waiting' ? 'outline' : 'default'} /><Button type="button" variant="ghost" disabled={look.isPending || !view.account} onClick={() => mutate()}>{look.isPending && <Spinner />}Check now</Button>{view.lastLookAt && <span className="text-[13px] text-muted-foreground">Checked {ago(view.lastLookAt)}</span>}</div>
      {!view.account && <Note tone="warn">Connect your Twilio account first, so the CRM can see how it goes.</Note>}
      {profile.stage !== 'waiting' && <CopyRows list={view.copy.profile} />}
      {profile.stage !== 'waiting' && <p className="text-[13px] text-pretty text-muted-foreground">{sole ? 'Twilio usually approves this right away.' : 'Then Twilio takes one to three days.'} You can go on with the next part meanwhile.</p>}
    </>
  )
}
export const checkedOn = new Date(`${FEES.checked}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
