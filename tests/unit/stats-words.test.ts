import { describe, expect, it } from 'vitest'
import { countLabel, statsWords } from '../../src/components/Graph/statsWords'

const excel = { format: undefined }
const access = { format: 'access' as const }

describe('Statistics words for what is loaded', () => {
  it('speaks Excel for workbooks', () => {
    expect(statsWords([excel, excel])).toMatchObject({ excel: true, files: 'Workbooks', sheets: 'Sheets', formulas: 'Formulas' })
  })

  it('speaks Access for databases, and has no busiest sheet or named ranges to show', () => {
    expect(statsWords([access])).toMatchObject({ excel: false, files: 'Database', sheets: 'Objects', formulas: 'Queries', hidden: 'Hidden databases' })
    expect(statsWords([access, access]).files).toBe('Databases')
  })

  it('counts one workbook in the singular', () => {
    expect(statsWords([excel]).files).toBe('Workbook')
  })

  it('counts one of anything in the singular', () => {
    expect(['Sheets', 'Objects', 'Formulas', 'Queries'].map((w) => countLabel(1, w))).toEqual(['Sheet', 'Object', 'Formula', 'Query'])
    expect(countLabel(0, 'Queries')).toBe('Queries')
  })

  it('keeps every tile label on one line', () => {
    for (const set of [[excel], [access], [access, access], [access, excel]]) {
      const w = statsWords(set)
      for (const label of [w.files, w.sheets, w.formulas]) expect(label.length).toBeLessThanOrEqual(12)
    }
  })

  it('covers both when a front end loads with its workbooks', () => {
    expect(statsWords([access, excel])).toMatchObject({ excel: true, files: 'Files', sheets: 'Sheets', formulas: 'Formulas', hidden: 'Hidden files' })
  })

  it('names loops by what loops: sheets in workbooks, objects in databases', () => {
    expect(statsWords([excel])).toMatchObject({ loops: 'Sheets that read each other', loop: 'sheet loop', cells: true })
    expect(statsWords([access])).toMatchObject({ loops: 'Objects that read each other', loop: 'object loop', cells: false })
    expect(statsWords([access, excel])).toMatchObject({ loops: 'Sheets that read each other', loop: 'sheet loop', cells: true })
  })

  it('has nouns for the subtitle', () => {
    expect(statsWords([excel])).toMatchObject({ file: 'workbook', sheet: 'sheet' })
    expect(statsWords([access])).toMatchObject({ file: 'database', sheet: 'object' })
    expect(statsWords([access, excel])).toMatchObject({ file: 'file', sheet: 'sheet' })
  })
})
