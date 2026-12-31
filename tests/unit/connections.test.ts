import { describe, expect, it } from 'vitest'
import { connectSheets } from '../../src/lib/graph'
import { parseWorkbookFromBuffer } from '../../src/lib/parser'
import { Book } from '../fixtures/models/xlsx-writer'
import { bytesOf } from '../fixtures/power-query/books'

const parse = (book: Book) => {
  const bytes = bytesOf(book)
  return parseWorkbookFromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, book.file, book.file)
}

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const rel = (type: string, target: string) =>
  `<Relationships><Relationship Id="rId1" Type="${REL}/${type}" Target="${target}"/></Relationships>`

const ACE = (path: string) => `Provider=Microsoft.ACE.OLEDB.12.0;User ID=Admin;Data Source=${path};Mode=Share Deny Write;Extended Properties="";Jet OLEDB:Engine Type=6`
const db = (connection: string, command: string, type?: number) =>
  `<dbPr connection="${xml(connection)}" command="${xml(command)}"${type ? ` commandType="${type}"` : ''}/>`

/** A sheet with one table that the connection fills. */
function filledBy(inner: string, name = 'Sales data') {
  const book = new Book('Report.xlsx')
  book.sheet('Data').table({ topLeft: 'B2', name: 'Data', columns: ['A'], rows: [[1]] })
  book.parts['xl/connections.xml'] = `<connections><connection id="7" name="${name}" type="5">${inner}</connection></connections>`
  book.parts['xl/tables/_rels/table1.xml.rels'] = rel('queryTable', '../queryTables/queryTable1.xml')
  book.parts['xl/queryTables/queryTable1.xml'] = '<queryTable name="ExternalData_1" connectionId="7"/>'
  return book
}
const reads = (inner: string) => parse(filledBy(inner)).sheets[0].references.map((r) => `${r.targetWorkbook}|${r.targetSheet || r.namedRangeName || ''}`)

describe('data connections', () => {
  it('links a table to the Access table that fills it', () => {
    const book = parse(filledBy(db(ACE('C:\\Data\\Orders.accdb'), 'Order Lines', 3)))
    expect(book.sheets[0].references).toMatchObject([{ targetWorkbook: 'Orders.accdb', targetSheet: 'Order Lines', sourceCell: 'Connection “Sales data” at B2' }])
    expect(book.linkTargets).toEqual([{ file: 'Orders.accdb', path: 'C:\\Data\\Orders.accdb' }])
    const { edges } = connectSheets([book])
    expect(edges.map((e) => e.target)).toEqual(['Report.xlsx::Data'])
  })

  it('reads the tables out of SQL, over OLE DB and ODBC', () => {
    expect(reads(db(ACE('C:\\Orders.mdb'), 'SELECT * FROM Orders AS o INNER JOIN [Order Lines] AS l ON o.ID = l.OrderID', 2))).toEqual(['Orders.mdb|Orders', 'Orders.mdb|Order Lines'])
    // As MS Query writes it, with line breaks and its own quotes
    const query = 'SELECT Customers.Name_x000d__x000a_FROM `C:\\Data\\Shop`.Customers Customers, `C:\\Data\\Shop`.`Open orders` `Open orders`_x000d__x000a_WHERE Customers.ID = 1'
    expect(reads(db('DSN=MS Access Database;DBQ=C:\\Data\\Shop.accdb;DefaultDir=C:\\Data;DriverId=25;', query))).toEqual(['Shop.accdb|Customers', 'Shop.accdb|Open orders'])
  })

  it('reads sheets and names of another workbook', () => {
    expect(reads(db(ACE('C:\\Plan.xlsx'), "'Q1 plan$'", 3))).toEqual(['Plan.xlsx|Q1 plan'])
    expect(reads(db(ACE('C:\\Plan.xlsx'), 'Rates', 3))).toEqual(['Plan.xlsx|Rates'])
    expect(reads(db('DSN=Excel Files;DBQ=C:\\Plan.xlsx;', 'SELECT * FROM `C:\\Plan.xlsx`.`Jan$` `Jan$`, `Feb$A1:C9`'))).toEqual(['Plan.xlsx|Jan', 'Plan.xlsx|Feb'])
  })

  it('keeps a table with the file its SQL names, not the one the connection opens', () => {
    const over = (sql: string) => reads(db('DSN=MS Access Database;DBQ=C:\\Data\\Main.accdb;', sql))
    expect(over('SELECT * FROM `C:\\Data\\Other`.Rates Rates, `C:\\Data\\main`.Lines Lines')).toEqual(['Other.accdb|Rates', 'Main.accdb|Lines'])
    expect(reads(db('DBQ=C:\\Shop.v2.accdb;', 'SELECT * FROM `C:\\Shop.v2`.Orders Orders'))).toEqual(['Shop.v2.accdb|Orders'])
    expect(over('SELECT * FROM Lines, [Text;DATABASE=C:\\Data].[rates#csv]')).toEqual(['Main.accdb|Lines'])
  })

  it('keeps a sheet and a name spelled alike apart', () => {
    const read = parse(filledBy(db(ACE('C:\\Plan.xlsx'), 'SELECT * FROM [Jan$], [Jan]'))).sheets[0].references
    expect(read.map((r) => [r.targetSheet, r.namedRangeName])).toEqual([['Jan', undefined], ['', 'Jan']])
  })

  it('links to the file when the command names no table, and to an imported text file', () => {
    expect(reads(db(ACE('C:\\Orders.accdb'), 'EXEC', 2))).toEqual(['Orders.accdb|'])
    expect(reads('<textPr sourceFile="C:\\in\\bank feed.csv" delimited="1"><textFields/></textPr>')).toEqual(['bank feed.csv|'])
  })

  it('leaves out servers, and connections that say nothing', () => {
    expect(reads(db('Provider=SQLOLEDB.1;Data Source=FINSQL01;Initial Catalog=GL', '"GL"."dbo"."Lines"', 3))).toEqual([])
    expect(reads(db('DSN=RDS;', 'SELECT * FROM lds.regions r'))).toEqual([])
    expect(reads('<dbPr connection="" command=""/>')).toEqual([])
    expect(reads('<webPr url="https://example.com/x.xml"/>')).toEqual([])
  })

  it('goes on after a connection without details', () => {
    const book = filledBy(db(ACE('C:\\Orders.accdb'), 'Orders', 3))
    book.parts['xl/connections.xml'] = (book.parts['xl/connections.xml'] as string).replace('<connections>', '<connections><connection id="1" name="ThisWorkbookDataModel" type="100"/>')
    expect(parse(book).sheets[0].references.map((r) => r.targetSheet)).toEqual(['Orders'])
  })

  it('links a PivotTable made straight from a database', () => {
    const book = filledBy(db(ACE('C:\\Orders.accdb'), 'Orders', 3))
    book.sheet('Pivot').row('A1', ['By region']).links.push({ type: 'pivotTable', path: 'xl/pivotTables/pivotTable1.xml' })
    Object.assign(book.parts, {
      'xl/pivotTables/pivotTable1.xml': '<pivotTableDefinition name="ByRegion" cacheId="1"><location ref="A3:B6"/></pivotTableDefinition>',
      'xl/pivotTables/_rels/pivotTable1.xml.rels': rel('pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml'),
      'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition><cacheSource type="external" connectionId="7"/></pivotCacheDefinition>',
    })
    expect(parse(book).sheets[1].references).toMatchObject([{ targetWorkbook: 'Orders.accdb', targetSheet: 'Orders', sourceCell: 'PivotTable “ByRegion” at A3' }])
  })
})
