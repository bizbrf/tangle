import { describe, expect, it } from 'vitest'
import { displayFormula } from '../../src/lib/parser'

const links = new Map([['1', 'Prior.xlsx'], ['6', 'BS Recon - Accruals Oct 2026 v2.xlsx'], ['2', "Bob's Model.xlsx"]])

describe('formulas shown with file names', () => {
  it('names the linked file instead of its link number', () => {
    expect(displayFormula('=[1]Sheet1!A1*2', links)).toBe('=[Prior.xlsx]Sheet1!A1*2')
    expect(displayFormula('=SUM([1]Data!B2:B9)+[1]!Rate', links)).toBe('=SUM([Prior.xlsx]Data!B2:B9)+[Prior.xlsx]!Rate')
  })

  it('names it after a comma too, but not a column called 2', () => {
    expect(displayFormula("=MIN(C6,[1]Financing!C15,'[2]Tax Rates'!B1,[1]!Rate)", links))
      .toBe("=MIN(C6,[Prior.xlsx]Financing!C15,'[Bob''s Model.xlsx]Tax Rates'!B1,[Prior.xlsx]!Rate)")
    expect(displayFormula('=SUM(Sales[[#Headers],[2]],[1]Data!A1)', links)).toBe('=SUM(Sales[[#Headers],[2]],[Prior.xlsx]Data!A1)')
  })

  it('keeps quotes, and adds them where the file name needs them', () => {
    expect(displayFormula("='Balance Sheet'!B8-'[6]Accrued Expenses Detail'!C14", links))
      .toBe("='Balance Sheet'!B8-'[BS Recon - Accruals Oct 2026 v2.xlsx]Accrued Expenses Detail'!C14")
    expect(displayFormula('=[6]Detail!C14', links)).toBe("='[BS Recon - Accruals Oct 2026 v2.xlsx]Detail'!C14")
    expect(displayFormula('=[2]Inputs!A1', links)).toBe("='[Bob''s Model.xlsx]Inputs'!A1")
  })

  it('leaves text, structured references and unknown links alone', () => {
    expect(displayFormula('="[1]Sheet1!A1"&Sales[[#This Row],[1]]', links)).toBe('="[1]Sheet1!A1"&Sales[[#This Row],[1]]')
    expect(displayFormula('=[9]Sheet1!A1', links)).toBe('=[9]Sheet1!A1')
    expect(displayFormula('=Table1[1]', links)).toBe('=Table1[1]')
    // Inside a table, [1] alone is a column
    expect(displayFormula('=[1]+Other!A1', links)).toBe('=[1]+Other!A1')
    expect(displayFormula('=SUM([1]:[12])', links)).toBe('=SUM([1]:[12])')
  })
})
