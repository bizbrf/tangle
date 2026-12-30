import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { buildGraph } from '../../src/lib/graph'
import { contentHash, isLockFile, isSupportedFile, parseFileFromBuffer, UnreadableFileError } from '../../src/lib/importFile'
import { Book, toXlsx } from '../fixtures/models/xlsx-writer'

const bytes = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
const fixture = (name: string) => bytes(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))

describe('importing files', () => {
  it('knows Excel lock files by their ~$ prefix, in any folder', () => {
    expect(isLockFile('~$Budget.xlsx')).toBe(true)
    expect(isLockFile('close/Nov/~$TB.xlsx')).toBe(true)
    expect(isLockFile('Budget ~$.xlsx')).toBe(false)
  })

  it('refuses bytes that are not a workbook instead of loading an empty one', () => {
    const junk = new Uint8Array(500).map((_, i) => (i * 7919 + 13) % 251)
    for (const name of ['Comps.xlsx', 'Comps.xlsm', 'Comps.xlsb', 'Old.xls', '~$Owner.xlsx']) {
      expect(() => parseFileFromBuffer(bytes(junk), name, 'id')).toThrow(UnreadableFileError)
    }
    expect(() => parseFileFromBuffer(bytes(junk), 'Comps.xlsx', 'id')).toThrow("Comps.xlsx isn't a valid Excel file")
  })

  it('reads .xls saved as HTML, as Excel does', () => {
    const html = new TextEncoder().encode('<html><body><table><tr><td>1</td><td>2</td></tr></table></body></html>')
    expect(parseFileFromBuffer(bytes(html), 'Report.xls', 'id').sheets.length).toBe(1)
    const text = '\uFEFF<html><body><table><tr><td>1</td></tr></table></body></html>'
    const utf16 = new Uint8Array(text.length * 2)
    for (let i = 0; i < text.length; i++) { utf16[i * 2] = text.charCodeAt(i) & 0xff; utf16[i * 2 + 1] = text.charCodeAt(i) >> 8 }
    expect(() => parseFileFromBuffer(bytes(utf16), 'Report16.xls', 'id')).not.toThrow()
  })

  it.each(['', '<v></v>', '<v/>'])('reads formulas saved without a result (%j)', (result) => {
    const book = new Book('Made by a script.xlsx')
    book.sheet('Data').set('A1', 1).set('A2', 2)
    const calc = book.sheet('Calc').set('A1', '=Data!A1*2').set('B1', '=SUM(Data!A1:A2)').set('C1', '=A1+B1')
    calc.result = result
    const file = parseFileFromBuffer(bytes(toXlsx(book).bytes), 'Made by a script.xlsx', 'id')
    const sheet = file.sheets[1]
    expect(sheet.references.map((r) => `${r.sourceCell} ${r.targetSheet}!${r.cells}`)).toEqual(['A1 Data!A1', 'B1 Data!A1:A2'])
    expect(sheet.workload).toMatchObject({ totalFormulas: 3, withinSheetRefs: 2 })
  })

  it('opens templates and add-ins, and links a workbook to one', () => {
    const kinds = {
      'Budget.xltx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml',
      'Budget.xltm': 'application/vnd.ms-excel.template.macroEnabled.main+xml',
      'Budget.xlam': 'application/vnd.ms-excel.addin.macroEnabled.main+xml',
    }
    for (const [name, mainType] of Object.entries(kinds)) {
      expect(isSupportedFile(name)).toBe(true)
      const source = new Book(name)
      source.mainType = mainType
      source.sheet('Rates').set('A1', 1).set('A2', '=A1*2')
      const file = parseFileFromBuffer(bytes(toXlsx(source).bytes), name, name)
      expect(file.sheets.map((s) => [s.sheetName, s.workload.totalFormulas])).toEqual([['Rates', 1]])
      const reader = new Book('Model.xlsx')
      reader.sheet('Calc').set('A1', `=[${name}]Rates!A1`)
      const model = parseFileFromBuffer(bytes(toXlsx(reader).bytes), 'Model.xlsx', 'm')
      expect(buildGraph([model, file]).edges.map((e) => [e.id, e.data!.edgeKind])).toEqual([[`${name}::Rates->Model.xlsx::Calc`, 'cross-file']])
    }
  })

  it.each(['Budget.xlt', 'Budget.xla'])('opens %s, from before Excel 2007, and links a workbook to it', (name) => {
    expect(isSupportedFile(name)).toBe(true)
    // An Excel 97-2003 workbook, template and add-in hold the same records
    const file = parseFileFromBuffer(fixture('xls/Constants.xls'), name, name)
    expect(file.sheets.map((s) => [s.sheetName, s.workload.totalFormulas])).toEqual([['Inputs', 0], ['Calc', 2]])
    const reader = new Book('Model.xlsx')
    reader.sheet('Calc').set('A1', `=[${name}]Inputs!A1`)
    const model = parseFileFromBuffer(bytes(toXlsx(reader).bytes), 'Model.xlsx', 'm')
    expect(buildGraph([model, file]).edges.filter((e) => e.data!.edgeKind === 'cross-file').map((e) => e.id)).toEqual([`${name}::Inputs->Model.xlsx::Calc`])
    expect(() => parseFileFromBuffer(bytes(new Uint8Array(200).fill(65)), name, 'id')).toThrow(UnreadableFileError)
  })

  it('fingerprints the bytes, so the same file matches and a changed one does not', () => {
    const data = fixture('cross-sheet.xlsx')
    const wb = parseFileFromBuffer(data, 'cross-sheet.xlsx', 'id')
    expect(wb.contentHash).toBe(contentHash(data))
    const changed = new Uint8Array(data.slice(0))
    changed[changed.length - 1] ^= 1
    expect(contentHash(bytes(changed))).not.toBe(wb.contentHash)
  })
})

describe('files with a password', () => {
  const needsPassword = (data: ArrayBuffer, name: string) => {
    try { parseFileFromBuffer(data, name, 'id') } catch (err) { return err as Error }
    throw new Error(`${name} was read`)
  }
  const compound = (...entries: [string, Uint8Array][]) => {
    const cfb = XLSX.CFB.utils.cfb_new()
    for (const [name, content] of entries) XLSX.CFB.utils.cfb_add(cfb, name, content)
    return bytes(new Uint8Array(XLSX.CFB.write(cfb, { type: 'buffer' }) as Buffer))
  }

  it('says an .xlsx needs its password, not that it is damaged', () => {
    const err = needsPassword(compound(['/EncryptionInfo', new Uint8Array(64)], ['/EncryptedPackage', new Uint8Array(5000)]), 'Payroll.xlsx')
    expect(err).toBeInstanceOf(UnreadableFileError)
    expect(err.message).toBe('Payroll.xlsx needs a password to open. Save a copy without one in Excel and add that.')
    // Any other compound file under this name is still not a workbook
    expect(needsPassword(compound(['/WordDocument', new Uint8Array(5000)]), 'Letter.xlsx').message).toContain("isn't a valid Excel file")
  })

  it('says so for an .xls too', () => {
    const bof = [0x09, 0x08, 16, 0, 0, 6, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    const filePass = [0x2f, 0, 6, 0, 0, 0, 0x11, 0x22, 0x33, 0x44] // XOR obfuscation
    const stream = new Uint8Array(5000)
    stream.set([...bof, ...filePass])
    expect(needsPassword(compound(['/Workbook', stream]), 'Old.xls').message).toContain('Old.xls needs a password to open')
  })

  it('says so for a database, and names Access', () => {
    const data = new Uint8Array(fixture('access/claims-system/Claims_BE.accdb'))
    data[0x3e] ^= 0x31 // an encoding key: this database is encrypted
    data.set([12, 0, 4, 0, 3, 0], 0x299) // and this is how
    const err = needsPassword(bytes(data), 'Claims.accdb')
    expect(err).toBeInstanceOf(UnreadableFileError)
    expect(err.message).toBe('Claims.accdb needs a password to open. Save a copy without one in Access and add that.')
  })
})
