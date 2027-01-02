import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { structuredRanges } from '../../src/lib/cellGraph'
import { compareVersions } from '../../src/lib/changes'
import { connectSheets } from '../../src/lib/graph'
import { parseWorkbookFromBuffer } from '../../src/lib/parser'
import { readConnections } from '../../src/lib/connections'
import { queryReads, type CellTables } from '../../src/lib/powerQuery'
import { findProblems } from '../../src/lib/problems'
import { WorkbookParts } from '../../src/lib/workbookParts'
import { Book } from '../fixtures/models/xlsx-writer'
import { REPORT_CODE, addQueries, budgetBook, bytesOf, ledgerBook, reportBook } from '../fixtures/power-query/books'

const parse = (book: Book) => {
  const bytes = bytesOf(book)
  return parseWorkbookFromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, book.file, book.file)
}
const files = (code: string, name = 'Q', cells?: CellTables) => queryReads(code, cells)(name)!.files.map((f) => [f.file, f.kind, f.sheet, f.item].filter(Boolean).join('|'))
const query = (expression: string) => `section Section1; shared Q = ${expression};`

describe('what M code reads', () => {
  it('follows steps, parameters and other queries', () => {
    const reads = queryReads(REPORT_CODE)
    expect(reads('GL Lines')).toEqual({ local: [], files: [{ file: 'Ledger.xlsx', path: 'C:\\Finance\\Ledger.xlsx', kind: 'sheet', item: 'Lines' }] })
    expect(reads('Summary')!.local).toEqual(['Regions'])
    expect(files(REPORT_CODE, 'Summary')).toEqual(['Budget 2026.xlsx|table|Plan', 'Rates.accdb|sheet|tblRates', 'notes.csv|file', 'Ledger.xlsx|sheet|Lines'])
    expect(reads('Nothing')).toBeNull()
  })

  it('reads past a step with metadata', () => {
    expect(files(query('let P = "C:\\b.xlsx" meta [Type="Text"], S = Excel.Workbook(File.Contents(P)), T = S{[Item="Jan",Kind="Sheet"]}[Data] in T'))).toEqual(['b.xlsx|sheet|Jan'])
    expect(files('section Section1; shared Book = let P = "b.xlsx" meta [A=1], S = Excel.Workbook(File.Contents(P)) in S; shared Q = Book{[Item="Jan",Kind="Sheet"]}[Data];')).toEqual(['b.xlsx|sheet|Jan'])
  })

  it('keeps the steps of a let expression to itself', () => {
    expect(files(query(`let Source = Excel.Workbook(File.Contents("Outer.xlsx")), Inner = let Source = Excel.Workbook(File.Contents("Inner.xlsx")) in Source{[Item="In",Kind="Sheet"]}[Data],
      Out = Source{[Item="Out",Kind="Sheet"]}[Data] in Table.Combine({Inner, Out})`))).toEqual(['Inner.xlsx|sheet|In', 'Outer.xlsx|sheet|Out'])
    expect(files(query('Table.Combine({let A = File.Contents("a.csv") in A, let A = File.Contents("b.csv") in A})'))).toEqual(['a.csv|file', 'b.csv|file'])
  })

  it('leaves out a step that nothing uses', () => {
    expect(files(query('let Old = File.Contents("Old.xlsx"), Actual = File.Contents("Actual.xlsx") in Actual'))).toEqual(['Actual.xlsx|file'])
  })

  it('takes a quoted name for a name, also when it is a word or sign of the language', () => {
    for (const name of ['in', 'let', 'meta', 'shared', ';', ',']) {
      const code = `section Section1; shared #"${name}" = File.Contents("A.csv"); shared Q = let #"${name} 2" = #"${name}" in #"${name} 2"; shared R = 1;`
      expect(files(code), name).toEqual(['A.csv|file'])
    }
    expect(files(query('let #"let" = File.Contents("A.csv"), B = #"let" in B'))).toEqual(['A.csv|file'])
  })

  it('reads what a path is made from, also when one sheet of the file is picked', () => {
    const pick = '{[Item="Jan",Kind="Sheet"]}[Data]';
    expect(files(query(`let F = Text.FromBinary(File.Contents("folder.txt")), S = Excel.Workbook(File.Contents(F & "\\\\Book.xlsx")) in S${pick}`)).sort()).toEqual(['Book.xlsx|sheet|Jan', 'folder.txt|file'])
    const cell = query(`let F = Excel.CurrentWorkbook(){[Name="Folder"]}[Content]{0}[Column1], S = Excel.Workbook(File.Contents(F & "\\\\Book.xlsx")) in S${pick}`)
    expect(queryReads(cell)('Q')?.local).toEqual(['Folder'])
    const option = query(`Excel.Workbook(File.Contents("Book.xlsx"), Excel.CurrentWorkbook(){[Name="Promote"]}[Content]{0}[Column1], true)${pick}`)
    expect(queryReads(option)('Q')).toMatchObject({ local: ['Promote'], files: [{ file: 'Book.xlsx', item: 'Jan' }] })
    const header = query(`Excel.Workbook(Web.Contents("https://example.com/Book.xlsx", [Headers = [Token = Text.FromBinary(File.Contents("token.txt"))]]))${pick}`)
    expect(files(header)).toEqual(['Book.xlsx|sheet|Jan', 'token.txt|file'])
    expect(files(query(`let S = Excel.Workbook(File.Contents(S${pick} & "\\\\Book.xlsx")) in S${pick}`))).toEqual(['Book.xlsx|sheet|Jan'])
  })

  it('picks from a workbook in brackets', () => {
    expect(queryReads(query('(Excel.CurrentWorkbook()){[Name="Input"]}[Content]'))('Q')?.local).toEqual(['Input'])
    expect(queryReads(query('(let S = Excel.CurrentWorkbook() in S){[Name="Input"]}[Content]'))('Q')?.local).toEqual(['Input'])
    expect(files(query('let S = Excel.Workbook(File.Contents("A.xlsx")) in if true then (S){[Item="Jan",Kind="Sheet"]}[Data] else null'))).toEqual(['A.xlsx|sheet|Jan'])
    // The brackets of a call: what it gives back isn't the workbook
    expect(files(query('let S = Excel.Workbook(File.Contents("A.xlsx")) in Table.Sort(S){[Item="Jan"]}[Data]'))).toEqual(['A.xlsx|file'])
  })

  it('ends a let or a function where the if or try around it goes on', () => {
    const source = 'let S = File.Contents("A.csv") in'
    expect(files(query(`${source} if false then let S = 0 in S else S`))).toEqual(['A.csv|file'])
    expect(files(query(`${source} if let S = true in S then 1 else S`))).toEqual(['A.csv|file'])
    expect(files(query(`${source} try let S = 0 in S otherwise S`))).toEqual(['A.csv|file'])
    // Its own if and try stay inside
    expect(files(query(`${source} let S = 0 in if true then S else try S otherwise S`))).toEqual([])
  })

  it('reads the ends of a list written without spaces', () => {
    for (const list of ['{1..N}', '{N..9}', '{1.5..N}']) {
      expect(files(query(`let N = Number.From(File.Contents("count.txt")) in Table.FromList(${list})`))).toEqual(['count.txt|file'])
    }
  })

  it('takes a function’s parameter for itself, not for a step of the same name', () => {
    const steps = 'Source = File.Contents("A.csv"), Other = File.Contents("B.csv")';
    expect(files(query(`let ${steps} in Table.AddColumn(#table({"V"}, {{1}}), "Copy", (Source) => Source[V], type any)`))).toEqual([])
    expect(files(query(`let ${steps} in List.Transform({1}, (Source as number, optional #"b" as nullable text) as any => {Source, Other})`))).toEqual(['B.csv|file'])
    // Only inside the function
    expect(files(query(`let ${steps} in {(Source) => 1, Source, (Other)}`))).toEqual(['A.csv|file', 'B.csv|file'])
  })

  it('takes a column of several words for a column', () => {
    const steps = 'Amount = File.Contents("A.csv"), B = File.Contents("B.csv")';
    expect(files(query(`let ${steps} in Table.SelectRows(#table({"Sales Amount"}, {{1}}), each [Sales Amount] > 0 and _[[Amount], [Net Amount]] <> B)`))).toEqual(['B.csv|file'])
    // The fields of a record know each other
    expect(files(query(`let ${steps} in [Amount = 1, Net Amount = Amount, Total Sales = B]`))).toEqual(['B.csv|file'])
  })

  it('reads escapes in texts and names', () => {
    expect(files(query('let #"a#(0020)b" = File.Contents("Budget#(0020)2026#(#).csv") in #"a b"'))).toEqual(['Budget 2026#.csv|file'])
  })

  it('tells a comparison from a field of a record', () => {
    const steps = 'A = File.Contents("A.csv"), B = File.Contents("B.csv")';
    expect(files(query(`let ${steps} in {A = null, B = null}`))).toEqual(['A.csv|file', 'B.csv|file'])
    expect(files(query(`let ${steps} in [X = 1, A = 2, Y = {1, B = null}]`))).toEqual(['B.csv|file'])
  })

  it('keeps a read of the whole file beside a read of one sheet', () => {
    const code = `section Section1; shared All = Table.Combine(Excel.Workbook(File.Contents("B.xlsx"))[Data]);
      shared Jan = Excel.Workbook(File.Contents("B.xlsx")){[Item="Jan",Kind="Sheet"]}[Data]; shared Q = Table.Combine({All, Jan});`
    expect(files(code)).toEqual(['B.xlsx|file', 'B.xlsx|sheet|Jan'])
  })

  it('reads a whole file where no sheet is named', () => {
    expect(files(query('Table.Combine(Excel.Workbook(File.Contents("C:\\a\\Pack.xlsx"))[Data])'))).toEqual(['Pack.xlsx|file'])
    expect(files(query('let S = Excel.Workbook(File.Contents("Pack.xlsx")), F = Table.SelectRows(S, each [Kind] = "Sheet") in F'))).toEqual(['Pack.xlsx|file'])
  })

  it('names a sheet of an old .xls, a sheet’s own name and an unmarked item', () => {
    expect(files(query('Excel.Workbook(File.Contents("Old.xls")){[Item="My Data$",Kind="Sheet"]}[Data]'))).toEqual(['Old.xls|sheet|My Data'])
    expect(files(query('Excel.Workbook(File.Contents("B.xlsx")){[Item="Jan!Rates",Kind="DefinedName"]}[Data]'))).toEqual(['B.xlsx|name|Jan|Rates'])
    expect(files(query('Excel.Workbook(File.Contents("B.xlsx")){[Name="Jan"]}[Data]'))).toEqual(['B.xlsx|any|Jan'])
  })

  it('knows a file whose folder comes from a cell, never one whose name does', () => {
    const folder = 'Excel.CurrentWorkbook(){[Name="Path"]}[Content]{0}[Column1]'
    expect(files(query(`let P = ${folder} in Excel.Workbook(File.Contents(P & "Pack.xlsx"))`))).toEqual(['Pack.xlsx|file'])
    expect(files(query(`let P = ${folder} in Excel.Workbook(File.Contents("C:\\" & P & "\\2026\\Pack.xlsx"))`))).toEqual(['Pack.xlsx|file'])
    expect(files(query(`let P = ${folder} in Excel.Workbook(File.Contents("C:\\Sales " & P & ".xlsx"))`))).toEqual([])
    expect(files(query(`let P = ${folder} in Excel.Workbook(File.Contents(P))`))).toEqual([])
    expect(queryReads(query(`let P = ${folder} in Excel.Workbook(File.Contents(P))`))('Q')!.local).toEqual(['Path'])
  })

  describe('with the cells of the workbook', () => {
    const cells: CellTables = (name) => ({
      Path: { columns: ['Column1'], rows: [['C:\\Packs\\Jan.xlsx']] },
      Settings: { columns: ['Setting', 'The value'], rows: [['Folder', 'C:\\Packs\\'], ['File', 'Feb.xlsx'], ['Empty', null], ['Year', '2026']] },
    })[name] ?? null
    const read = (expression: string) => queryReads(query(expression), cells)('Q')!
    const opened = (path: string) => read(`let T = Excel.CurrentWorkbook(){[Name="Settings"]}[Content], P = ${path} in Excel.Workbook(File.Contents(P))`).files.map((f) => f.path)

    it('follows a path read from a cell', () => {
      expect(read('Excel.Workbook(File.Contents(Excel.CurrentWorkbook(){[Name="Path"]}[Content]{0}[Column1]))'))
        .toEqual({ local: ['Path'], files: [{ file: 'Jan.xlsx', path: 'C:\\Packs\\Jan.xlsx', kind: 'file', item: '' }] })
      // As Excel's own "Drill down" writes it
      expect(files(query('let Source = Excel.CurrentWorkbook(){[Name="Path"]}[Content], #"Changed Type" = Table.TransformColumnTypes(Source,{{"Column1", type text}}), Column1 = #"Changed Type"{0}[Column1], B = Excel.Workbook(File.Contents(Column1), null, true) in B{[Item="Jan",Kind="Sheet"]}[Data]'), 'Q', cells))
        .toEqual(['Jan.xlsx|sheet|Jan'])
    })

    it('finds a setting by its place or its name', () => {
      const feb = ['C:\\Packs\\Feb.xlsx']
      expect(opened('T{0}[The value] & T{1}[The value]')).toEqual(feb)
      expect(opened('T[The value]{0} & Text.From(T[The value]{1})')).toEqual(feb)
      expect(opened('T{[Setting="Folder"]}[The value] & T{[Setting="File"]}[The value]')).toEqual(feb)
      expect(opened('Text.From(T{0}[The value] & T{1}[The value])')).toEqual(feb)
      expect(opened('"C:\\Packs\\" & T{[The value="Feb.xlsx"]}[Setting] & ".csv"')).toEqual(['C:\\Packs\\File.csv'])
      expect(opened('let Row = T{0} in Row[The value] & "Plan " & T{[Setting="Year"]}[The value] & ".xlsx"')).toEqual(['C:\\Packs\\Plan 2026.xlsx'])
    })

    it('leaves out a text that its column’s type rewrites', () => {
      const pack = (types: string, cell: string) => queryReads(query(`let T = Table.TransformColumnTypes(Excel.CurrentWorkbook(){[Name="Codes"]}[Content], ${types}) in File.Contents("C:\\Pack " & Text.From(T{0}[${cell}]) & ".csv")`),
        () => ({ columns: ['Code', 'Year'], rows: [['001', '2026']] }))('Q')!.files.map((f) => f.file)
      expect(pack('{{"Code", type text}, {"Year", Int64.Type}}', 'Code')).toEqual(['Pack 001.csv'])
      expect(pack('{{"Code", type text}, {"Year", Int64.Type}}', 'Year')).toEqual(['Pack 2026.csv'])
      expect(pack('{"Year", type number}', 'Year')).toEqual(['Pack 2026.csv'])
      expect(pack('{"Year", type number}', 'Code')).toEqual(['Pack 001.csv'])
      // 001 becomes 1, and a date is written in another way
      expect(pack('{{"Code", Int64.Type}}', 'Code')).toEqual([])
      expect(pack('{{"Year", type date}}', 'Year')).toEqual([])
      expect(pack('List.Transform({1}, each _)', 'Code')).toEqual([])
    })

    it('links the cell a file’s name comes from, also when it is picked from a folder', () => {
      const code = 'let Fn = Excel.CurrentWorkbook(){[Name="Path"]}[Content]{0}[Column1], S = Folder.Files("C:\\Packs"), B = Excel.Workbook(S{[Name=Fn]}[Content])'
      const path: CellTables = () => ({ columns: ['Column1'], rows: [['Jan.xlsx']] })
      expect(queryReads(query(`${code} in B{[Item="Data",Kind="Sheet"]}[Data]`), path)('Q')).toMatchObject({ local: ['Path'], files: [{ file: 'Jan.xlsx', item: 'Data' }] })
      expect(queryReads(query(`${code} in B`), path)('Q')).toMatchObject({ local: ['Path'], files: [{ file: 'Jan.xlsx', kind: 'file' }] })
    })

    describe('looked up by a function of the workbook’s own', () => {
      const parameters: CellTables = (name) => name === 'Parameters'
        ? { columns: ['Parameter', 'Value', 'Use'], rows: [['Folder', 'C:\\Packs\\', 'Yes'], ['File', 'Jan.xlsx', 'No'], ['File', 'Feb.xlsx', 'Yes']] }
        : null
      const asked = (body: string, expression: string) => queryReads(`section Section1; shared fnGetParameter = ${body}; shared Q = Excel.Workbook(File.Contents(${expression}));`, parameters)('Q')!
      const paths = (body: string, expression = 'fnGetParameter("Folder") & "Pack.xlsx"') => asked(body, expression).files.map((f) => f.path)
      const usual = `(ParameterName as text) =>
        let
          ParamSource = Excel.CurrentWorkbook(){[Name="Parameters"]}[Content],
          ParamRow = Table.SelectRows(ParamSource, each ([Parameter] = ParameterName)),
          Value = if Table.IsEmpty(ParamRow)=true then null else Record.Field(ParamRow{0},"Value")
        in
          Value`

      it('finds the parameter it is asked for', () => {
        expect(asked(usual, 'fnGetParameter("Folder") & "Pack.xlsx"')).toEqual({ local: ['Parameters'], files: [{ file: 'Pack.xlsx', path: 'C:\\Packs\\Pack.xlsx', kind: 'file', item: '' }] })
        // Each call has its own argument, also one that is a step of the query
        expect(paths(usual, 'let Name = "File" in fnGetParameter("Folder") & fnGetParameter(Name)')).toEqual(['C:\\Packs\\Jan.xlsx'])
      })

      it('reads the other ways to write it', () => {
        const table = 'Excel.CurrentWorkbook(){[Name="Parameters"]}[Content]'
        for (const body of [
          `(p) => ${table}{[Parameter=p]}[Value]`,
          `(p) => Table.SelectRows(${table}, each [Parameter] = p){0}[Value]`,
          `(p) => Table.SelectRows(${table}, each p = _[Parameter])[Value]{0}`,
          `(p) => Table.SelectRows(${table}, (row) => row[Parameter] = p and (row[Use] = "Yes")){0}[Value]`,
          `(p) => let Rows = Table.SelectRows(${table}, each [Parameter] = p) in if not Table.IsEmpty(Rows) then Rows{0}[Value] else null`,
          `(p) => try ${table}{[Parameter=p]}[Value] otherwise ""`,
          `(p) => let inner = (q) => ${table}{[Parameter=q]}[Value] in inner(p)`,
        ]) expect(paths(body), body).toEqual(['C:\\Packs\\Pack.xlsx'])
      })

      it('knows no folder where it can’t tell, and never a name', () => {
        const table = 'Excel.CurrentWorkbook(){[Name="Parameters"]}[Content]'
        const unknown = [
          `(p) => Table.SelectRows(${table}, each [Parameter] <> p){0}[Value]`,
          `(p) => Table.SelectRows(${table}, each [Parameter] = p or [Use] = "Yes"){0}[Value]`,
          `(p) => Table.SelectRows(${table}, each Text.Lower([Parameter]) = p){0}[Value]`,
          `(p) => Table.SelectRows(${table}, each [Gone] = p){0}[Value]`,
          `(p) => if DateTime.LocalNow() = p then "A.xlsx" else "B.xlsx"`,
        ]
        for (const body of unknown) expect(paths(body, 'fnGetParameter("File")'), body).toEqual([])
        expect(paths(usual, 'fnGetParameter("Gone")')).toEqual([])
        expect(paths(usual, 'fnGetParameter()')).toEqual([])
      })

      it('reads the whole of the side an if takes, and no more', () => {
        expect(paths('() => if true then "A.xlsx" else "B" & ".xlsx"', 'fnGetParameter()')).toEqual(['A.xlsx'])
        expect(paths('() => if "a" = "b" then "A.xlsx" else "B" & ".xlsx"', 'fnGetParameter()')).toEqual(['B.xlsx'])
        expect(paths('() => try "A" & ".xlsx" otherwise "B" & ".xlsx"', 'fnGetParameter()')).toEqual(['A.xlsx'])
        // What is tried can have failed
        expect(paths('(p) => try p & "A.xlsx" otherwise "B.xlsx"', 'fnGetParameter(Gone)')).toEqual([])
      })

      it('takes the row of a condition before a name outside it', () => {
        const rows = (condition: string) => `(p) => let Found = Table.SelectRows(Excel.CurrentWorkbook(){[Name="Parameters"]}[Content], ${condition}) in if Table.IsEmpty(Found) then "None.xlsx" else Found{0}[Value]`
        expect(paths(rows('(p) => p[Parameter] = p'), 'fnGetParameter("File")')).toEqual([])
        expect(paths(rows('(r) => r[Parameter] = r[Value]').replace('let ', 'let r = [Value = "Folder"], '), 'fnGetParameter("File")')).toEqual([])
      })

      it('links what each of two calls is given', () => {
        const code = `section Section1;
          shared fnOpen = (p) => Excel.Workbook(File.Contents(p));
          shared Q = Table.Combine({${['A', 'B'].map((name) => `fnOpen(Excel.CurrentWorkbook(){[Name="${name}"]}[Content]{0}[Path]){[Item="Jan",Kind="Sheet"]}[Data]`).join(', ')}});`
        const read = queryReads(code, (name) => ({ columns: ['Path'], rows: [[`C:\\${name}.xlsx`]] }))('Q')!
        expect(read.local.sort()).toEqual(['A', 'B'])
        expect(read.files.map((f) => `${f.file} ${f.item}`)).toEqual(['A.xlsx Jan', 'B.xlsx Jan'])
      })

      it('knows no value for the row of an each', () => {
        const code = 'let _ = "Wrong.xlsx", fn = (p) => Excel.Workbook(File.Contents(p)) in List.Transform({"Actual.xlsx"}, each fn(_))'
        expect(queryReads(query(code), parameters)('Q')!.files).toEqual([])
      })

      it('picks no row where a number and a text read the same', () => {
        const code = (key: string) => query(`File.Contents(Table.SelectRows(Excel.CurrentWorkbook(){[Name="T"]}[Content], each [Key] = "${key}"){0}[File])`)
        const rows: CellTables = () => ({ columns: ['Key', 'File'], rows: [['2026', 'Wrong.xlsx'], ['2026', 'Actual.xlsx'], ['Plan', 'Plan.xlsx'], ['Plan', 'Old.xlsx']] })
        expect(queryReads(code('2026'), rows)('Q')!.files).toEqual([])
        expect(queryReads(code('Plan'), rows)('Q')!.files.map((f) => f.file)).toEqual(['Plan.xlsx'])
      })

      it('does not take a table for empty when its last rows are left out', () => {
        const code = query('let S = Table.SelectRows(Excel.CurrentWorkbook(){[Name="T"]}[Content], each [Key] = "File") in File.Contents(if Table.IsEmpty(S) then "Fallback.xlsx" else S{0}[Value])')
        const files = (rows: string[][], more: boolean) => queryReads(code, () => ({ columns: ['Key', 'Value'], rows, more }))('Q')!.files.map((f) => f.file)
        expect(files([['Other', 'x']], true)).toEqual([])
        expect(files([['Other', 'x']], false)).toEqual(['Fallback.xlsx'])
        expect(files([['File', 'Actual.xlsx']], true)).toEqual(['Actual.xlsx'])
      })

      it('does not filter on a column whose texts a change of type made unknown', () => {
        const rows: CellTables = () => ({ columns: ['Key', 'Value'], rows: [['001', 'Actual.xlsx'], ['1', 'Wrong.xlsx']] })
        const table = 'Table.TransformColumnTypes(Table.TransformColumnTypes(Excel.CurrentWorkbook(){[Name="T"]}[Content], {{"Key", type number}}), {{"Key", type text}})'
        for (const pick of [`Table.SelectRows(${table}, each [Key] = "1"){0}[Value]`, `${table}{[Key="1"]}[Value]`]) {
          expect(queryReads(query(`File.Contents(${pick})`), rows)('Q')!.files).toEqual([])
        }
      })

      it('does not take a cell that can hold a number for an equal text', () => {
        const rows: CellTables = () => ({ columns: ['Year', 'Mode'], rows: [['2026', 'Live']] })
        const T = 'Excel.CurrentWorkbook(){[Name="T"]}[Content]'
        const files = (condition: string) => queryReads(query(`File.Contents(if ${condition} then "A.xlsx" else "B.xlsx")`), rows)('Q')!.files.map((f) => f.file)
        expect(files(`${T}{0}[Year] = "2026"`)).toEqual([])
        expect(files(`Table.IsEmpty(Table.SelectRows(${T}, each [Year] = "2026"))`)).toEqual([])
        for (const pick of [`Table.SelectRows(${T}, each [Year] = "2026"){0}[Mode]`, `${T}{[Year="2026"]}[Mode]`]) {
          expect(queryReads(query(`File.Contents(try ${pick} otherwise "B.xlsx")`), rows)('Q')!.files).toEqual([])
        }
        expect(files(`${T}{0}[Year] = "2025"`)).toEqual(['B.xlsx'])
        expect(files(`${T}{0}[Mode] = "Live"`)).toEqual(['A.xlsx'])
        expect(files('"1" = "1"')).toEqual(['A.xlsx'])
      })

      it('stops at queries that try each other', () => {
        const code = 'section Section1; shared A = try B otherwise "Fallback.xlsx"; shared B = A; shared Q = File.Contents(A);'
        expect(queryReads(code)('Q')!.files).toEqual([])
      })

      it('stops at a function that calls itself', () => {
        expect(paths('(p) => fnGetParameter(p)')).toEqual(['Pack.xlsx'])
        expect(paths('(p) => fnGetParameter(p & p) & fnGetParameter(p)')).toEqual([])
      })
    })

    it('takes no row when two have the key', () => {
      const code = query('File.Contents(Excel.CurrentWorkbook(){[Name="T"]}[Content]{[Year="2026"]}[File])')
      expect(queryReads(code, () => ({ columns: ['Year', 'File'], rows: [['2026', 'Jan.xlsx'], ['2026', 'Feb.xlsx']] }))('Q')!.files).toEqual([])
    })

    it('links the cell that names a folder on the way', () => {
      const code = 'let D = Excel.CurrentWorkbook(){[Name="Path"]}[Content]{0}[Column1] in Excel.Workbook(SharePoint.Contents("https://x.example"){[Name=D]}[Content]{[Name="Jan.xlsx"]}[Content]){[Item="Data",Kind="Sheet"]}[Data]'
      expect(read(code)).toMatchObject({ local: ['Path'], files: [{ file: 'Jan.xlsx', item: 'Data' }] })
    })

    it('names no file where the cell isn’t there or is empty', () => {
      for (const path of ['T{9}[The value]', 'T{0}[Gone]', 'T[Gone]{0}', 'T{[Setting="Gone"]}[The value]', 'T{[Gone="Folder"]}[The value]', 'T{[Setting=Other, The value="x"]}[The value]', 'T{2}[The value]', 'T', 'T{0}', 'T[The value]', 'Excel.CurrentWorkbook(){[Name="Gone"]}[Content]{0}[Column1]']) {
        expect(opened(path), path).toEqual([])
      }
      // The folder can still be unknown
      expect(opened('T{2}[The value] & "Pack.xlsx"')).toEqual(['Pack.xlsx'])
    })

    it('stops at cells looked up by themselves', () => {
      expect(read('let A = A{[X=A]}[B] & A{0}[C] in File.Contents(A)').files).toEqual([])
      expect(read('let A = Excel.CurrentWorkbook(){[Name=A]}[Content]{[X=A, Y=A]}[B] in File.Contents(A & A)').files).toEqual([])
    })
  })

  it('follows one file picked from a folder', () => {
    expect(files(query('let Source = Folder.Files("C:\\Packs"), F = Source{[#"Folder Path"="C:\\Packs\\",Name="Jan.xlsx"]}[Content], B = Excel.Workbook(F, null, true) in B{[Item="TB",Kind="Sheet"]}[Data]'))).toEqual(['Jan.xlsx|sheet|TB'])
    expect(queryReads(query('let Source = Folder.Files("C:\\Packs") in Csv.Document(Source{[#"Folder Path"="C:\\Packs\\",Name="Jan.csv"]}[Content],[Delimiter=","])'))('Q')!.files)
      .toEqual([{ file: 'Jan.csv', path: 'C:\\Packs\\Jan.csv', kind: 'file', item: '' }])
    // Folder by folder on SharePoint, the folder in it named by a cell
    const site = 'SharePoint.Contents(Excel.CurrentWorkbook(){[Name="Site"]}[Content]{0}[Column1], [ApiVersion = 15])'
    for (const code of [`Excel.Workbook(${site}{[Name="Shared Documents"]}[Content]{[Name="Jan.xlsx"]}[Content])`, `let S = ${site}, D = S{[Name="Shared Documents"]}[Content], F = D{[Name="Jan.xlsx"]}[Content] in Excel.Workbook(F)`]) {
      expect(queryReads(query(code))('Q'), code).toEqual({ local: ['Site'], files: [{ file: 'Jan.xlsx', path: 'Jan.xlsx', kind: 'file', item: '' }] })
    }
    // A row of something else
    expect(files(query('let T = Table.FromRows({}) in T{[Name="Jan.xlsx"]}[Content]'))).toEqual([])
  })

  it('names a folder whose files are combined', () => {
    const read = (code: string) => queryReads(query(code))('Q')!.files
    const packs = { file: 'C:\\Finance\\Packs\\', path: 'C:\\Finance\\Packs', kind: 'file', item: '' }
    expect(read('let Source = Folder.Files("C:\\Finance\\Packs\\"), T = Table.SelectRows(Source, each [Extension] = ".xlsx") in T')).toEqual([{ ...packs }])
    expect(read('SharePoint.Files("https://contoso.sharepoint.com/sites/Group%20Finance/", [ApiVersion = 15])'))
      .toEqual([{ file: 'https://contoso.sharepoint.com/sites/Group Finance/', path: 'https://contoso.sharepoint.com/sites/Group Finance', kind: 'file', item: '' }])
    expect(files(query('Folder.Files(Excel.CurrentWorkbook(){[Name="Root"]}[Content]{0}[Column1] & "\\Packs")'))).toEqual(['Packs\\|file'])
    // What Excel writes when it combines files: a sample file beside the function that opens each
    const code = `section Section1; shared #"Sample File" = let Source = Folder.Files("C:\\Packs"), N = Source{0}[Content] in N;
      shared #"Transform File" = (Parameter1) => let Source = Excel.Workbook(Parameter1, null, true), S = Source{[Item="TB",Kind="Sheet"]}[Data] in S;
      shared Q = let Source = Folder.Files("C:\\Packs"), A = Table.AddColumn(Source, "Transform File", each #"Transform File"([Content])), E = Table.ExpandTableColumn(A, "Transform File", Table.ColumnNames(#"Transform File"(#"Sample File"))) in E;`
    expect(files(code)).toEqual(['C:\\Packs\\|file'])
    // Folder by folder, as SharePoint is browsed, in steps or at once
    const site = 'SharePoint.Contents("https://contoso.sharepoint.com/sites/Finance/", [ApiVersion = 15])'
    for (const code of [`let S = ${site}, D = S{[Name="Shared Documents"]}[Content], P = D{[Name="Packs"]}[Content], T = Table.Combine(P[Content]) in T`, `${site}{[Name="Shared Documents"]}[Content]{[Name="Packs"]}[Content]`]) {
      expect(files(query(code)), code).toEqual(['https://contoso.sharepoint.com/sites/Finance/Shared Documents/Packs/|file'])
    }
    expect(queryReads(query('let S = Folder.Contents(Excel.CurrentWorkbook(){[Name="Root"]}[Content]{0}[Column1]), P = S{[Name="Packs"]}[Content] in P'))('Q'))
      .toEqual({ local: ['Root'], files: [{ file: 'Packs\\', path: 'Packs', kind: 'file', item: '' }] })
    expect(files(query('let S = Folder.Contents("C:\\Data"), P = S{0}[Content] in P'))).toEqual(['C:\\Data\\|file'])
    expect(files(query('List.Transform(Folder.Files("C:\\Packs")[Content], each Csv.Document(_))'))).toEqual(['C:\\Packs\\|file'])
    expect(files(query('Folder.Contents("C:\\Data"){[Name="Packs"]}[Content][Name]'))).toEqual(['C:\\Data\\Packs\\|file'])
    // Not where one file of it is picked, whatever its kind, or where its name isn't known
    expect(files(query('Folder.Files("C:\\Packs"){[Name="Sales.parquet"]}[Content]'))).toEqual(['Sales.parquet|file'])
    expect(files(query('Folder.Files(Region & "Packs")'))).toEqual([])
    expect(files(query('Pdf.Tables(Folder.Contents("C:\\Reports"){[Name="Annual.pdf"]}[Content])'))).toEqual(['Annual.pdf|file'])
    expect(files(query('Folder.Contents("C:\\Reports"){[Name="Notes.docx"]}[Content]'))).toEqual(['C:\\Reports\\|file'])
    expect(files(query('Folder.Files("C:\\Packs"){[Name="Jan.csv"]}[Content]'))).toEqual(['Jan.csv|file'])
    expect(files(query('Folder.Files(Excel.CurrentWorkbook(){[Name="Root"]}[Content]{0}[Column1])'))).toEqual([])
  })

  it('leaves out web pages, comments, texts and columns named like a query', () => {
    expect(files(query('Web.Page(Web.Contents("https://example.com/rates"))'))).toEqual([])
    expect(files(query('Json.Document(Web.Contents("https://example.com/rates.json?day=1"))'))).toEqual(['rates.json|file'])
    expect(files(query('/* File.Contents("a.xlsx") */ "File.Contents(""b.xlsx"")"'))).toEqual([])
    const code = 'section Section1; shared Sales = File.Contents("s.csv"); shared Q = Table.AddColumn(T, "x", each [Sales] * 2, [Sales = 1]);'
    expect(files(code)).toEqual([])
  })

  it('stops at names that lead back to themselves and at code cut short', () => {
    expect(files(query('let A = B, B = A in Excel.Workbook(File.Contents(A)){[Item=A]}[Data]'))).toEqual([])
    expect(files('section Section1; shared A = Q & "x"; shared Q = File.Contents(A & Q);')).toEqual([])
    expect(queryReads('section Section1; shared Q = let S = Excel.Workbook(File.Contents("a.xlsx"){[')('Q')).not.toBeNull()
    expect(files('section Section1; shared A = A & A; shared Q = File.Contents(A & "\\a.csv");')).toEqual(['a.csv|file'])
  })
})

describe('a workbook filled by Power Query', () => {
  const report = parse(reportBook())
  const refs = (sheet: string) => report.sheets.find((s) => s.sheetName === sheet)!.references
    .map((r) => [r.sourceCell, r.targetWorkbook, r.targetSheet, r.cells.join()])

  it('links the sheet a query fills to what the query reads', () => {
    expect(refs('Lines')).toEqual([['Power Query “GL Lines” at A1', 'Ledger.xlsx', 'Lines', 'A:XFD']])
    expect(refs('Summary')).toEqual([
      ['Power Query “Summary” at B3', null, 'Settings', 'A1:B3'],
      ['Power Query “Summary” at B3', 'Budget 2026.xlsx', '', 'Plan'],
      ['Power Query “Summary” at B3', 'Rates.accdb', 'tblRates', ''],
      ['Power Query “Summary” at B3', 'notes.csv', '', ''],
      ['Power Query “Summary” at B3', 'Ledger.xlsx', 'Lines', 'A:XFD'],
    ])
  })

  it('links a PivotTable filled straight from a query', () => {
    expect(refs('Pivot')).toEqual([['PivotTable “ByRegion” at A3', 'Ledger.xlsx', 'Lines', 'A:XFD']])
  })

  it('joins the loaded files on the graph and names the ones that aren’t', () => {
    const books = [report, parse(ledgerBook()), parse(budgetBook())]
    const { edges } = connectSheets(books)
    const into = (sheet: string) => edges.filter((e) => e.target === `Report.xlsx::${sheet}`).map((e) => e.source).sort()
    expect(into('Lines')).toEqual(['Ledger.xlsx::Lines'])
    expect(into('Summary')).toEqual(['Budget 2026.xlsx::Plan 2026', 'Ledger.xlsx::Lines', 'Report.xlsx::Settings', '[file]Rates.accdb', '[file]notes.csv'])
    const missing = findProblems(books, { circular: [], unchecked: [] } as never).filter((p) => p.kind === 'missing-file')
    expect(JSON.stringify(missing)).toContain('C:\\\\Finance\\\\Rates.accdb')
  })

  it('draws a whole file that is loaded as the file, not as a sheet without a name', () => {
    const book = new Book('Pack report.xlsx')
    book.sheet('All').table({ topLeft: 'A1', name: 'All', columns: ['A'], rows: [[1]] })
    addQueries(book, query('Table.Combine(Excel.Workbook(File.Contents("C:\\Ledger.xlsx"))[Data])'), ['Q'], { table1: 'Q' })
    const { edges, nodes } = connectSheets([parse(book), parse(ledgerBook())])
    expect(edges.map((e) => e.source)).toEqual(['[file]Ledger.xlsx'])
    expect(nodes.map((n) => n.id)).not.toContain('Ledger.xlsx::')
  })

  it('keeps folders of the same name in two places apart', () => {
    const book = new Book('Group.xlsx')
    book.sheet('All').table({ topLeft: 'A1', name: 'All', columns: ['A'], rows: [[1]] })
    addQueries(book, query('Table.Combine({Folder.Files("C:\\North\\Data"), Folder.Files("C:\\South\\Data")})'), ['Q'], { table1: 'Q' })
    expect(connectSheets([parse(book)]).nodes.flatMap(({ data }) => (data.folder ? [`${data.label} ${data.folder}`] : []))).toEqual(['Data C:\\North\\Data', 'Data C:\\South\\Data'])
  })

  it('takes a folder with a workbook’s name in brackets for no workbook', () => {
    const book = new Book('Group.xlsx')
    book.sheet('All').table({ topLeft: 'A1', name: 'All', columns: ['A'], rows: [[1]] })
    addQueries(book, query('Folder.Files("C:\\[Ledger]\\Data")'), ['Q'], { table1: 'Q' })
    expect(connectSheets([parse(book), parse(ledgerBook())]).edges.filter((e) => e.target === 'Group.xlsx::All').map((e) => e.source)).toEqual(['[file]C:\\[Ledger]\\Data\\'])
  })

  it('draws a folder on its own, and as no file that is missing', () => {
    const book = new Book('Group.xlsx')
    book.sheet('All').table({ topLeft: 'A1', name: 'All', columns: ['A'], rows: [[1]] })
    addQueries(book, query('Table.Combine({Folder.Files("C:\\Finance\\Packs"), File.Contents("a.csv"), File.Contents("b.csv"), File.Contents("c.csv")})'), ['Q'], { table1: 'Q' })
    const { nodes, edges } = connectSheets([parse(book)])
    const folder = nodes.find((n) => n.data.folder !== undefined)!
    expect(folder.data).toMatchObject({ label: 'Packs', folder: 'C:\\Finance\\Packs', isExternal: true })
    expect(folder.data.shelf).toBeUndefined()
    expect(nodes.filter((n) => n.data.shelf).map((n) => n.data.label)).toEqual(['a.csv', 'b.csv', 'c.csv'])
    expect(edges.map((e) => e.source)).toContain(folder.id)
    expect(findProblems([parse(book)], { circular: [], unchecked: [] } as never).map((p) => p.detail).join()).not.toContain('Packs')
  })

  it('finds a sheet’s own name on that sheet', () => {
    const rates = new Book('Rates.xlsx')
    rates.sheet('Jan').row('A1', [1])
    rates.sheet('Feb').row('A1', [2])
    rates.name('Rate', 'Jan!$A$1', { scope: 'Jan' })
    rates.name('Rate', 'Feb!$A$1')
    const from = (item: string) => {
      const book = new Book('Pack.xlsx')
      book.sheet('All').table({ topLeft: 'A1', name: 'All', columns: ['A'], rows: [[1]] })
      addQueries(book, query(`Excel.Workbook(File.Contents("C:\\Rates.xlsx")){[Item="${item}",Kind="DefinedName"]}[Data]`), ['Q'], { table1: 'Q' })
      return connectSheets([parse(book), parse(rates)]).edges.map((e) => e.source)
    }
    expect(from('Jan!Rate')).toEqual(['Rates.xlsx::Jan'])
    expect(from('Rate')).toEqual(['Rates.xlsx::Feb'])
  })

  it('looks up a sheet, a table or a name when the code doesn’t say which it is', () => {
    const from = (item: string) => {
      const book = new Book('Pack.xlsx')
      book.sheet('All').table({ topLeft: 'A1', name: 'All', columns: ['A'], rows: [[1]] })
      addQueries(book, query(`Excel.Workbook(File.Contents("C:\\Budget 2026.xlsx")){[Name="${item}"]}[Data]`), ['Q'], { table1: 'Q' })
      return connectSheets([parse(book), parse(budgetBook())]).edges.map((e) => e.source)
    }
    expect(from('Plan')).toEqual(['Budget 2026.xlsx::Plan 2026'])
    expect(from('Plan 2026')).toEqual(['Budget 2026.xlsx::Plan 2026'])
    expect(from('Gone')).toEqual(['[file]Budget 2026.xlsx'])
  })

  it('reads the workbook’s name, not one of the sheet it fills', () => {
    const book = new Book('Pack.xlsx')
    book.sheet('Result').table({ topLeft: 'A1', name: 'Out', columns: ['A'], rows: [[1]] })
    book.sheet('Global').row('A1', [1])
    book.sheet('Local').row('A1', [2])
    book.name('Rate', 'Local!$A$1', { scope: 'Result' })
    book.name('Rate', 'Global!$A$1')
    addQueries(book, query('Excel.CurrentWorkbook(){[Name="Rate"]}[Content]'), ['Q'], { table1: 'Q' })
    expect(connectSheets([parse(book)]).edges.map((e) => e.source)).toEqual(['Pack.xlsx::Global'])
  })

  it('follows a path in a cell of the workbook to the loaded file', () => {
    const from = (path: string, prepare: (settings: ReturnType<Book['sheet']>, book: Book) => void) => {
      const book = new Book('Pack.xlsx')
      book.sheet('Result').table({ topLeft: 'A1', name: 'Out', columns: ['A'], rows: [[1]] })
      prepare(book.sheet('Settings'), book)
      addQueries(book, query(`let T = Excel.CurrentWorkbook(){[Name="Where"]}[Content] in Excel.Workbook(File.Contents(${path})){[Item="Lines",Kind="Sheet"]}[Data]`), ['Q'], { table1: 'Q' })
      return connectSheets([parse(book), parse(ledgerBook())]).edges.map((e) => e.source).sort()
    }
    const both = ['Ledger.xlsx::Lines', 'Pack.xlsx::Settings']
    expect(from('T{0}[Column1]', (sheet, book) => { sheet.row('B2', ['C:\\Finance\\Ledger.xlsx']); book.name('Where', 'Settings!$B$2') })).toEqual(both)
    expect(from('T{0}[Column1]', (sheet, book) => { sheet.row('B2', ['C:\\Finance\\Ledger.xlsx']); book.name('Where', 'settings!$B$2') })).toContain('Ledger.xlsx::Lines')
    expect(from('T{1}[Value]', (sheet) => sheet.table({ topLeft: 'B3', name: 'Where', columns: ['Name', 'Value'], rows: [['Year', 2026], ['File', 'C:\\Finance\\Ledger.xlsx']] }))).toEqual(both)
    // A cell that isn't filled in, and a whole column
    expect(from('T{0}[Column1]', (sheet, book) => { sheet.row('B2', ['Nothing here']); book.name('Where', 'Settings!$C$2') })).toEqual(['Pack.xlsx::Settings'])
    expect(from('T{1}[Column1]', (sheet, book) => { sheet.row('B2', ['C:\\Finance\\Ledger.xlsx']); book.name('Where', 'Settings!$B:$B') })).toEqual(both)
  })

  it('counts the rows of a table that hides its headers', () => {
    const book = new Book('Pack.xlsx')
    book.sheet('Result').table({ topLeft: 'A1', name: 'Out', columns: ['A'], rows: [[1]] })
    // Without headers the first row is data, here one that reads like the headers
    book.sheet('Settings').table({ topLeft: 'A1', name: 'Where', columns: ['Setting', 'File'], rows: [['x', 'C:\\Other.xlsx']] }).row('A1', ['Setting', 'C:\\Ledger.xlsx'])
    addQueries(book, query('Excel.Workbook(File.Contents(Excel.CurrentWorkbook(){[Name="Where"]}[Content]{0}[File]))'), ['Q'], { table1: 'Q' })
    const wb = XLSX.read(bytesOf(book), { bookFiles: true }) as XLSX.WorkBook & { files: Record<string, { content: Uint8Array }> }
    const entry = Object.keys(wb.files).find((path) => path.endsWith('table2.xml'))!
    const xml = new TextDecoder().decode(wb.files[entry].content)
    const zip = XLSX.CFB.read(bytesOf(book), { type: 'buffer' })
    XLSX.CFB.utils.cfb_add(zip, `/${entry}`, new TextEncoder().encode(xml.replace('<table ', '<table headerRowCount="0" ')) as never)
    const bytes = new Uint8Array(XLSX.CFB.write(zip, { fileType: 'zip', type: 'array' }) as never)
    const parsed = parseWorkbookFromBuffer(bytes.buffer as ArrayBuffer, 'Pack.xlsx', 'x')
    expect(parsed.tables.find((t) => t.name === 'Where')!.headerless).toBe(true)
    expect(structuredRanges(parsed.tables.find((t) => t.name === 'Where')!, '[File]', 'D1')).toEqual(['B1:B2'])
    expect(parsed.sheets[0].references.map((r) => r.targetWorkbook).filter(Boolean)).toEqual(['Ledger.xlsx'])
  })

  it('says in Changes when a query reads another place', () => {
    const later = reportBook()
    addQueries(later, REPORT_CODE.replace('Item="Lines"', 'Item="Archive"'), ['GL Lines', 'Summary'], { table1: 'GL Lines', table2: 'Summary' })
    expect(compareVersions(report, parse(later)).filter((c) => c.sheet === 'Lines').map((c) => c.detail)).toEqual([
      'Now reads Archive in Ledger.xlsx (Power Query “GL Lines” at A1)',
      'No longer reads Lines in Ledger.xlsx (Power Query “GL Lines” at A1)',
    ])
  })

  it('opens a workbook whose queries are damaged', () => {
    const book = reportBook()
    book.parts['customXml/item1.xml'] = '<DataMashup>AAAA!</DataMashup>'
    expect(parse(book).sheets).toHaveLength(4)
  })
})

it('finds the query in a file saved by Excel', () => {
  const book = XLSX.read(readFileSync(new URL('../fixtures/power-query/Query1.xlsx', import.meta.url)), { bookFiles: true })
  // Its query is an empty text, so it reads nothing
  expect(readConnections(new WorkbookParts(book)).get('1')).toEqual({ label: 'Power Query “Query1”', reads: { local: [], files: [] } })
})
