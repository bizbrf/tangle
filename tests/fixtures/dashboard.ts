// A workbook whose Dashboard has no formulas, only what Excel puts on top of the cells:
// charts, PivotTables and a linked text box; and whose Entry sheet reads others only
// through its dropdown lists and conditional formats. The XML has the shape Excel saves.
import { Book, toXlsx } from './models/xlsx-writer'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (...items: [id: string, type: string, target: string, external?: boolean][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${type.includes(':') ? type : `${REL}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`)
    .join('')}</Relationships>`

const anchor = (col: number, row: number, inner: string) =>
  `<xdr:twoCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
  `<xdr:to><xdr:col>${col + 6}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row + 14}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>${inner}<xdr:clientData/></xdr:twoCellAnchor>`
const frame = (id: string) =>
  `<xdr:graphicFrame macro=""><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame>`

const typedTitle = (text: string) => `<c:title><c:tx><c:rich><a:p><a:r><a:t>${text}</a:t></a:r></a:p></c:rich></c:tx></c:title>`
const series = (name: string, categories: string, values: string) =>
  `<c:ser><c:tx><c:strRef><c:f>${name}</c:f><c:strCache><c:pt idx="0"><c:v>x</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
  `<c:cat><c:strRef><c:f>${categories}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${values}</c:f></c:numRef></c:val></c:ser>`
const chart = (title: string, body: string) =>
  `<c:chartSpace><c:chart>${title}<c:plotArea><c:barChart>${body}</c:barChart><c:catAx>${typedTitle('Axis title')}</c:catAx></c:plotArea></c:chart></c:chartSpace>`

const pivot = (name: string, ref: string) => `<pivotTableDefinition name="${name}" cacheId="1"><location ref="${ref}" firstHeaderRow="1"/></pivotTableDefinition>`
const cache = (source: string) => `<pivotCacheDefinition r:id="rId1"><cacheSource type="worksheet">${source}</cacheSource></pivotCacheDefinition>`

export function dashboardBook(): Book {
  const book = new Book('Sales.xlsx')
  const data = book.sheet('Sales Data')
  data.table({ topLeft: 'A1', name: 'Sales', columns: ['Month', 'Revenue', 'Cost'], rows: [['Jan', 10, 6], ['Feb', 12, 7], ['Mar', 15, 9]] })
  book.sheet('Targets').column('A1', ['Target', 11, 12, 13])
  const dashboard = book.sheet('Dashboard')
  const entry = book.sheet('Entry').row('A1', ['Month', 'Amount', 'Kind', 'Size'])
  entry.rules = '<conditionalFormatting sqref="B2:B9"><cfRule type="expression" dxfId="0" priority="1"><formula>$B2&gt;CostRange</formula></cfRule></conditionalFormatting>' +
    '<conditionalFormatting sqref="C2:C9"><cfRule type="expression" dxfId="0" priority="2"><formula>$C2&gt;$B2</formula></cfRule></conditionalFormatting>' +
    '<conditionalFormatting sqref="E2:E9"><cfRule type="colorScale" priority="4"><colorScale><cfvo type="num" val="0"/><cfvo type="formula" val="CostRange"/><color rgb="FFFFFFFF"/><color rgb="FF63BE7B"/></colorScale></cfRule></conditionalFormatting>' +
    '<conditionalFormatting sqref="F3:G6 F10"><cfRule type="expression" dxfId="0" priority="5"><formula>F3&gt;Targets!$A2+Targets!B$1</formula></cfRule><cfRule type="expression" dxfId="0" priority="6"><formula>SUM(Targets!D1:D$5)&gt;0</formula></cfRule></conditionalFormatting>' +
    '<dataValidations count="4"><dataValidation type="list" sqref="C2:C9"><formula1>"Targets!A1,Other"</formula1></dataValidation><dataValidation sqref="E1"/>' +
    ['A2:A9', 'A12 A14', 'A20'].map((cells) => `<dataValidation type="list" allowBlank="1" sqref="${cells}"><formula1>'Sales Data'!$A$2:$A$4</formula1></dataValidation>`).join('') + '</dataValidations>'
  entry.extension = '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" priority="3"><xm:f>$D2&gt;Targets!$A$2</xm:f></x14:cfRule><xm:sqref>D2:D9</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext>' +
    '<ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}"><x14:dataValidations count="1"><x14:dataValidation type="whole"><x14:formula1><xm:f>Targets!$A$2</xm:f></x14:formula1><x14:formula2><xm:f>Targets!$A$4</xm:f></x14:formula2><xm:sqref>B2:B9</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>'
  book.name('CostRange', "'Sales Data'!$C$2:$C$4")
  // Two sheets' own names of one spelling; the PivotTable means the one on Sales Data
  book.name('Source', "'Sales Data'!$A$1:$B$4", { scope: 'Sales Data' })
  book.name('Source', 'Targets!$A$1', { scope: 'Dashboard' })
  book.name('_xlchart.v1.0', 'Targets!$A$2:$A$4', { hidden: true })

  dashboard.links.push(
    { type: 'drawing', path: 'xl/drawings/drawing1.xml' },
    { type: 'pivotTable', path: 'xl/pivotTables/pivotTable1.xml' },
    { type: 'pivotTable', path: 'xl/pivotTables/pivotTable2.xml' },
    { type: 'pivotTable', path: 'xl/pivotTables/pivotTable3.xml' },
  )
  Object.assign(book.parts, {
    'xl/drawings/drawing1.xml': `<xdr:wsDr>${anchor(5, 1, frame('rId1'))}${anchor(5, 20, frame('rId2'))}` +
      anchor(13, 1, '<mc:AlternateContent><mc:Choice Requires="cx1"><xdr:graphicFrame macro=""><a:graphic><a:graphicData><cx:chart r:id="rId3"/></a:graphicData></a:graphic></xdr:graphicFrame></mc:Choice><mc:Fallback><xdr:sp macro="" textlink=""/></mc:Fallback></mc:AlternateContent>') +
      `${anchor(0, 0, `<xdr:sp macro="" textlink="'Sales Data'!$B$4"><xdr:txBody/></xdr:sp>`)}${anchor(0, 5, '<xdr:pic><a:blip r:embed="rId9"/></xdr:pic>')}</xdr:wsDr>`,
    'xl/drawings/_rels/drawing1.xml.rels': rels(
      ['rId1', 'chart', '../charts/chart1.xml'], ['rId2', 'chart', '../charts/chart2.xml'],
      ['rId3', 'http://schemas.microsoft.com/office/2014/relationships/chartEx', '../charts/chartEx1.xml'],
    ),
    'xl/charts/chart1.xml': chart(typedTitle('Revenue &amp; cost'),
      series("'Sales Data'!$B$1", "'Sales Data'!$A$2:$A$4", "'Sales Data'!$B$2:$B$4") + series("'Sales Data'!$C$1", "'Sales Data'!$A$2:$A$4", '[0]!CostRange')),
    'xl/charts/chart2.xml': chart('', series('Targets!$A$1', "'Sales Data'!$A$2:$A$4", 'Targets!$A$2:$A$4')),
    'xl/charts/chartEx1.xml': '<cx:chartSpace><cx:chartData><cx:data id="0"><cx:numDim type="val"><cx:f>_xlchart.v1.0</cx:f></cx:numDim></cx:data></cx:chartData>' +
      '<cx:chart><cx:title><cx:tx><cx:txData><cx:v>Bridge</cx:v></cx:txData></cx:tx></cx:title><cx:plotArea/></cx:chart></cx:chartSpace>',
    'xl/pivotTables/pivotTable1.xml': pivot('ByMonth', 'A20:B24'),
    'xl/pivotTables/_rels/pivotTable1.xml.rels': rels(['rId1', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml']),
    'xl/pivotCache/pivotCacheDefinition1.xml': cache('<worksheetSource name="Sales"/>'),
    'xl/pivotTables/pivotTable3.xml': pivot('ByName', 'A50:B54'),
    'xl/pivotTables/_rels/pivotTable3.xml.rels': rels(['rId1', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition3.xml']),
    'xl/pivotCache/pivotCacheDefinition3.xml': cache('<worksheetSource name="Source" sheet="Sales Data"/>'),
    'xl/pivotTables/pivotTable2.xml': pivot('Ledger', 'A30:C40'),
    'xl/pivotTables/_rels/pivotTable2.xml.rels': rels(['rId1', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition2.xml']),
    'xl/pivotCache/pivotCacheDefinition2.xml': cache('<worksheetSource ref="A1:F900" sheet="GL Lines" r:id="rId2"/>'),
    'xl/pivotCache/_rels/pivotCacheDefinition2.xml.rels': rels(['rId2', 'externalLinkPath', 'file:///C:\\Finance\\Ledger%202026.xlsx', true]),
  })
  return book
}

export const dashboardBytes = (): Buffer => toXlsx(dashboardBook()).bytes
