import Papa from 'papaparse'
import type { CompanyQuery } from './companies.ts'
import * as companies from './companies.ts'
import * as bulk from './contact-bulk.ts'
import * as people from './contacts.ts'
import type { ContactInput, ContactQuery } from './contacts.ts'
import { AppError } from '../lib/errors.ts'

const EMAIL_STATUSES = new Set(['valid', 'catch_all', 'unknown', 'invalid'])
const CONTACT_TYPES = new Set(['lead', 'customer', 'cold', 'other'])

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, '')

const CONTACT_FIELDS: Record<string, keyof ContactInput | 'tags'> = {
  name: 'name', fullname: 'name', contactname: 'name',
  firstname: 'firstName', first: 'firstName', givenname: 'firstName',
  lastname: 'lastName', last: 'lastName', familyname: 'lastName', surname: 'lastName',
  email: 'email', emailaddress: 'email', workemail: 'email',
  phone: 'phone', phonenumber: 'phone', mobile: 'phone', telephone: 'phone',
  company: 'companyName', companyname: 'companyName', organization: 'companyName', organisation: 'companyName',
  jobtitle: 'jobTitle', title: 'jobTitle', role: 'jobTitle',
  type: 'type', emailstatus: 'emailStatus', source: 'source', website: 'website', url: 'website',
  address: 'address1', address1: 'address1', city: 'city', state: 'state',
  postalcode: 'postalCode', zip: 'postalCode', zipcode: 'postalCode', country: 'country',
  timezone: 'timezone', dateofbirth: 'dateOfBirth', tags: 'tags',
}

const COMPANY_FIELDS: Record<string, keyof companies.CompanyInput> = {
  name: 'name', company: 'name', companyname: 'name', organization: 'name', organisation: 'name',
  website: 'website', url: 'website', domain: 'domain',
  email: 'email', phone: 'phone', phonenumber: 'phone',
  industry: 'industry', description: 'description',
  address: 'address1', address1: 'address1', city: 'city', state: 'state',
  postalcode: 'postalCode', zip: 'postalCode', zipcode: 'postalCode', country: 'country',
}

function parseRows(csv: string): Record<string, string>[] {
  const clean = csv.replace(/^\uFEFF/, '').trim()
  if (!clean) throw new AppError('The CSV file is empty')
  const parsed = Papa.parse<Record<string, string>>(clean, { header: true, skipEmptyLines: 'greedy' })
  if (!parsed.data.length) throw new AppError('The CSV file has no rows')
  return parsed.data
}

export async function importContactsCsv(csv: string, opts: { tags?: string[]; updateExisting?: boolean; source?: string } = {}) {
  const rawRows = parseRows(csv)
  const rows: ContactInput[] = rawRows.map(raw => {
    const out: ContactInput = {}
    const custom: Record<string, unknown> = {}
    for (const [header, val] of Object.entries(raw)) {
      const value = typeof val === 'string' ? val.trim() : ''
      if (!value) continue
      const mapped = CONTACT_FIELDS[normHeader(header)]
      if (!mapped) { custom[header.trim()] = value; continue }
      if (mapped === 'tags') {
        out.tags = value.split(/[;,]/).map(t => t.trim()).filter(Boolean)
      } else if (mapped === 'type') {
        const lower = value.toLowerCase()
        if (CONTACT_TYPES.has(lower)) out.type = lower as ContactInput['type']
      } else if (mapped === 'emailStatus') {
        const lower = value.toLowerCase()
        if (EMAIL_STATUSES.has(lower)) out.emailStatus = lower as ContactInput['emailStatus']
      } else {
        (out as Record<string, unknown>)[mapped] = value
      }
    }
    if (Object.keys(custom).length) out.custom = custom
    return out
  })
  return bulk.importMany({ rows, tags: opts.tags, updateExisting: opts.updateExisting, source: opts.source })
}

export type CompanyCsvImportResult = {
  added: string[]
  updated: string[]
  skipped: number
  problems: { row: number; name: string; reason: string }[]
}

export function importCompaniesCsv(csv: string, opts: { updateExisting?: boolean } = {}): CompanyCsvImportResult {
  const rawRows = parseRows(csv)
  const result: CompanyCsvImportResult = { added: [], updated: [], skipped: 0, problems: [] }
  rawRows.forEach((raw, idx) => {
    const input: companies.CompanyInput = {}
    const custom: Record<string, unknown> = {}
    for (const [header, val] of Object.entries(raw)) {
      const value = typeof val === 'string' ? val.trim() : ''
      if (!value) continue
      const mapped = COMPANY_FIELDS[normHeader(header)]
      if (!mapped) { custom[header.trim()] = value; continue }
      (input as Record<string, unknown>)[mapped] = value
    }
    if (Object.keys(custom).length) input.custom = custom
    const label = input.name || input.website || input.domain || `Row ${idx + 1}`
    if (!input.name) {
      result.problems.push({ row: idx + 1, name: label, reason: 'Company needs a name' })
      return
    }
    try {
      const existing = companies.findExistingCompanies({ name: input.name, website: input.website ?? undefined, domain: input.domain ?? undefined }).find(c => !c.deleted)
      if (existing) {
        if (opts.updateExisting) {
          companies.updateCompany(existing.id, input)
          result.updated.push(existing.id)
        } else {
          result.skipped++
        }
      } else {
        const created = companies.createCompany(input)
        result.added.push(created.id)
      }
    } catch (err) {
      result.problems.push({ row: idx + 1, name: label, reason: err instanceof Error ? err.message : String(err) })
    }
  })
  return result
}

export function exportContactsCsv(q: ContactQuery = {}): string {
  const { rows } = people.listContacts({ ...q, limit: q.limit ?? 100_000 })
  return Papa.unparse(rows.map(c => ({
    id: c.id,
    first_name: c.firstName,
    last_name: c.lastName,
    email: c.email ?? '',
    phone: c.phone ?? '',
    company: c.companyName ?? '',
    job_title: c.jobTitle ?? '',
    type: c.type,
    email_status: c.emailStatus ?? '',
    source: c.source ?? '',
    website: c.website ?? '',
    city: c.city ?? '',
    state: c.state ?? '',
    country: c.country ?? '',
    tags: c.tags.map(t => t.name).join(', '),
  })))
}

export function exportCompaniesCsv(q: Pick<CompanyQuery, 'search' | 'projectId' | 'segmentId'> = {}): string {
  const rows = companies.listCompanies({ search: q.search, projectId: q.projectId, segmentId: q.segmentId })
  return Papa.unparse(rows.map(c => ({
    id: c.id,
    name: c.name,
    website: c.website ?? '',
    domain: c.domain ?? '',
    email: c.email ?? '',
    phone: c.phone ?? '',
    industry: c.industry ?? '',
    city: c.city ?? '',
    state: c.state ?? '',
    country: c.country ?? '',
    contacts: c.contactCount,
    open_value_cents: c.openValueCents,
  })))
}
