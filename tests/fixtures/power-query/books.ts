// A report filled by Power Query, and the workbooks its queries read.
import * as XLSX from 'xlsx'
import { Book, toXlsx } from '../models/xlsx-writer'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rel = (type: string, target: string) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/${type}" Target="${target}"/></Relationships>`
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** The part Excel keeps M code in: a version, a zip's length, the zip, and what Tangle doesn't read. */
export function mashupPart(code: string): string {
  const zip = XLSX.CFB.utils.cfb_new()
  XLSX.CFB.utils.cfb_add(zip, '/Formulas/Section1.m', new TextEncoder().encode(code) as never)
  const bytes = Buffer.from(XLSX.CFB.write(zip, { fileType: 'zip', type: 'buffer' }) as Uint8Array)
  const length = Buffer.alloc(8)
  length.writeUInt32LE(bytes.length, 4)
  return `<?xml version="1.0" encoding="utf-8"?><DataMashup xmlns="http://schemas.microsoft.com/DataMashup">${Buffer.concat([length, bytes, Buffer.alloc(12)]).toString('base64')}</DataMashup>`
}

/** Gives a book its queries. Connection n loads the nth; `tables` says which query fills which table part. */
export function addQueries(book: Book, code: string, queries: string[], tables: Record<string, string>) {
  book.parts['customXml/item1.xml'] = mashupPart(code)
  book.parts['xl/connections.xml'] = `<connections>${queries.map((name, i) =>
    `<connection id="${i + 1}" name="Query - ${escape(name)}" type="5"><dbPr connection="${escape(`Provider=Microsoft.Mashup.OleDb.1;Data Source=$Workbook$;Location=${/\W/.test(name) ? `"${name}"` : name};Extended Properties=""`)}" command="SELECT * FROM [${escape(name)}]"/></connection>`).join('')}</connections>`
  for (const [table, query] of Object.entries(tables)) {
    book.parts[`xl/tables/_rels/${table}.xml.rels`] = rel('queryTable', `../queryTables/${table}.xml`)
    book.parts[`xl/queryTables/${table}.xml`] = `<queryTable name="ExternalData_1" connectionId="${queries.indexOf(query) + 1}"/>`
  }
}

export const REPORT_CODE = `section Section1;

shared Folder = "C:\\Finance\\" meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true];

[ Description = "Posted lines; one row each" ]
shared #"GL Lines" = let
    // Source = Excel.Workbook(File.Contents("C:\\Old\\Ignored.xlsx")),
    Source = Excel.Workbook(File.Contents(Folder & "Ledger.xlsx"), null, true),
    #"GL Lines_Sheet" = Source{[Item="Lines",Kind="Sheet"]}[Data],
    #"Promoted Headers" = Table.PromoteHeaders(#"GL Lines_Sheet", [PromoteAllScalars=true]),
    #"Changed Type" = Table.TransformColumnTypes(#"Promoted Headers",{{"Region", type text}, {"Amount", type number}})
in
    #"Changed Type";

shared Regions = let
    Source = Excel.CurrentWorkbook(){[Name="Regions"]}[Content]
in
    Source;

shared Summary = let
    Source = Table.NestedJoin(#"GL Lines", {"Region"}, Regions, {"Region"}, "Regions", JoinKind.LeftOuter),
    Plan = Excel.Workbook(Web.Contents("https://example.sharepoint.com/sites/fin/Shared%20Documents/Budget%202026.xlsx?web=1"), null, true){[Item="Plan",Kind="Table"]}[Data],
    Rates = Access.Database(File.Contents(Folder & "Rates.accdb"), [CreateNavigationProperties=true]){[Schema="",Item="tblRates"]}[Data],
    Notes = Csv.Document(File.Contents(Folder & "notes.csv"),[Delimiter=",", Columns=2]),
    Result = Table.Combine({Source, Plan, Rates, Notes})
in
    Result;
`

export function reportBook(): Book {
  const book = new Book('Report.xlsx')
  book.sheet('Lines').table({ topLeft: 'A1', name: 'GL_Lines', columns: ['Region', 'Amount'], rows: [['North', 10], ['South', 12]] })
  book.sheet('Summary').table({ topLeft: 'B3', name: 'Summary', columns: ['Region', 'Total'], rows: [['North', 10], ['South', 12]] })
  book.sheet('Settings').table({ topLeft: 'A1', name: 'Regions', columns: ['Region', 'Head'], rows: [['North', 'Ann'], ['South', 'Bo']] })
  const pivot = book.sheet('Pivot').row('A1', ['By region'])
  pivot.links.push({ type: 'pivotTable', path: 'xl/pivotTables/pivotTable1.xml' })
  Object.assign(book.parts, {
    'xl/pivotTables/pivotTable1.xml': '<pivotTableDefinition name="ByRegion" cacheId="1"><location ref="A3:B6"/></pivotTableDefinition>',
    'xl/pivotTables/_rels/pivotTable1.xml.rels': rel('pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml'),
    'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition><cacheSource type="external" connectionId="1"/></pivotCacheDefinition>',
  })
  addQueries(book, REPORT_CODE, ['GL Lines', 'Summary'], { table1: 'GL Lines', table2: 'Summary' })
  return book
}

export function ledgerBook(): Book {
  const book = new Book('Ledger.xlsx')
  book.sheet('Lines').row('A1', ['Region', 'Amount']).row('A2', ['North', 10])
  book.sheet('Archive').row('A1', ['Region', 'Amount'])
  return book
}

export function budgetBook(): Book {
  const book = new Book('Budget 2026.xlsx')
  book.sheet('Plan 2026').table({ topLeft: 'A1', name: 'Plan', columns: ['Region', 'Amount'], rows: [['North', 11]] })
  return book
}

export const bytesOf = (book: Book): Buffer => toXlsx(book).bytes
