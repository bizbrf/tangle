import { describe, expect, it } from 'vitest'
import { statsWords } from '../../src/components/Graph/statsWords'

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

  it('keeps every tile label on one line', () => {
    for (const set of [[excel], [access], [access, access], [access, excel]]) {
      const w = statsWords(set)
      for (const label of [w.files, w.sheets, w.formulas]) expect(label.length).toBeLessThanOrEqual(12)
    }
  })

  it('covers both when a front end loads with its workbooks', () => {
    expect(statsWords([access, excel])).toMatchObject({ excel: true, files: 'Files', sheets: 'Sheets', formulas: 'Formulas', hidden: 'Hidden files' })
  })
})
