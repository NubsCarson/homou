import { beforeEach, describe, expect, it, vi } from 'vitest'
import { valueText } from '../web/src/features/contacts/data.ts'
import { toCents } from '../web/src/features/opportunities/inputs.tsx'
import { money, own, readMoney, readNumber } from '../web/src/lib/format.ts'

vi.hoisted(() => { vi.stubGlobal('window', { addEventListener() {} }) })

describe('amounts', () => {
  beforeEach(() => { own.currency = 'USD' })
  it('reads an amount the way it is written on either side of the Atlantic', () => {
    expect(['1200', '$1,200', '1.200,50 €', '1200,50', '1.200', '1.250.000', '12.5', '2.5k', ' 0 '].map(readMoney)).toEqual([1200, 1200, 1200.5, 1200.5, 1200, 1_250_000, 12.5, 2500, 0])
    expect(['', 'soon', '3 to 5'].map(readMoney)).toEqual([null, null, null])
    // A number that is no amount can have three decimals.
    expect(readNumber('1.250')).toBe(1.25)
  })
  it('keeps what an opportunity was worth when the text is not an amount', () => {
    expect([toCents('4.800,50', 100), toCents('soon', 48_000), toCents('', 48_000), toCents('-5', 100)]).toEqual([480_050, 48_000, 0, 0])
  })
  it('shows everything in the currency of the account', () => {
    own.currency = 'EUR'
    expect([money(120_050), valueText('money', 500)]).toEqual(['€1,200.50', '€500'])
  })
})
