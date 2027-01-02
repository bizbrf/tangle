import { describe, expect, it } from 'vitest'
import { compareVersions } from '../../src/lib/changes'
import { parseCells, traceCells } from '../../src/lib/cellLinks'
import { groupFormulas } from '../../src/lib/formulaGroups'
import { buildGraph } from '../../src/lib/graph'
import { linksToCsv } from '../../src/lib/linksCsv'
import { MAX_ISSUE_CELLS, parseWorkbookFromBuffer } from '../../src/lib/parser'
import { findProblems, problemPlace, problemRows } from '../../src/lib/problems'
import { Book, toXlsx } from '../fixtures/models/xlsx-writer'
import { dashboardBook } from '../fixtures/dashboard'

const parse = (book: Book) => {
  const { bytes } = toXlsx(book)
  return parseWorkbookFromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, book.file, 'id')
}
const book = parse(dashboardBook())
const dashboard = book.sheets.find((s) => s.sheetName === 'Dashboard')!
const reads = (label: string) => dashboard.references.filter((r) => r.sourceCell === label).map((r) => [r.targetWorkbook, r.targetSheet, r.cells.join(' ')])

describe('charts, PivotTables and linked text boxes', () => {
  it('links a chart to what its series read, also through a name', () => {
    expect(reads('Chart “Revenue & cost” at F2')).toEqual([
      [null, 'Sales Data', '$B$1 $A$2:$A$4 $B$2:$B$4 $C$1'],
      [null, 'Sales Data', '$C$2:$C$4'],
    ])
    expect(dashboard.references.find((r) => r.namedRangeName)?.namedRangeName).toBe('CostRange')
  })

  it('names a chart without a title by its place, never by an axis title', () => {
    expect(reads('Chart at F21').map(([, sheet]) => sheet)).toEqual(['Targets', 'Sales Data'])
  })

  it('follows the hidden names of a newer chart without listing them', () => {
    expect(reads('Chart “Bridge” at N2')).toEqual([[null, 'Targets', '$A$2:$A$4']])
    expect(book.namedRanges.map((n) => n.name)).toEqual(['CostRange', 'Source', 'Source'])
    expect(dashboard.references.some((r) => r.namedRangeName?.startsWith('_xlchart'))).toBe(false)
  })

  it('links a PivotTable to its table or to a range in another file', () => {
    // The table's headers are its fields
    expect(reads('PivotTable “ByMonth” at A20')).toEqual([[null, 'Sales Data', 'A1:C4']])
    expect(reads('PivotTable “Ledger” at A30')).toEqual([['Ledger 2026.xlsx', 'GL Lines', 'A1:F900']])
  })

  it('reads a name of another sheet’s own from that sheet', () => {
    expect(reads('PivotTable “ByName” at A50')).toEqual([[null, 'Sales Data', '$A$1:$B$4']])
  })

  it('reads a table or name of another file with its headers', () => {
    const report = dashboardBook()
    report.parts['xl/pivotCache/pivotCacheDefinition2.xml'] = '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource name="Lines" r:id="rId2"/></cacheSource></pivotCacheDefinition>'
    const readsFrom = (ledger: Book) => {
      ledger.sheet('GL').table({ topLeft: 'A1', name: ledger.names.length ? 'Other' : 'Lines', columns: ['Account'], rows: [['1000'], ['2000']] })
      const { edges } = buildGraph([parse(report), parse(ledger)])
      return edges.find((e) => e.id === 'Ledger 2026.xlsx::GL->Sales.xlsx::Dashboard')?.data?.references.map((r) => r.targetCells)
    }
    expect(readsFrom(new Book('Ledger 2026.xlsx'))).toEqual([['A1:A3']])
    expect(readsFrom(new Book('Ledger 2026.xlsx').name('Lines', 'GL!$A$1:$A$3'))).toEqual([['$A$1:$A$3']])
  })

  it('leaves out a place that isn’t on the grid', () => {
    const odd = dashboardBook()
    odd.parts['xl/drawings/drawing1.xml'] = odd.parts['xl/drawings/drawing1.xml'].replace(/<xdr:col>5</g, `<xdr:col>${'9'.repeat(400)}<`)
    const labels = parse(odd).sheets.flatMap((s) => s.references.map((r) => r.sourceCell))
    expect(labels).toContain('Chart “Revenue & cost”')
  })

  it('links a text box to its cell, and passes over pictures and plain shapes', () => {
    expect(reads('Text box at A1')).toEqual([[null, 'Sales Data', '$B$4']])
    expect(new Set(dashboard.references.map((r) => r.sourceCell)).size).toBe(7)
  })

  it('links a sheet to what its dropdown lists, validation and conditional formats read', () => {
    const entry = book.sheets.find((s) => s.sheetName === 'Entry')!
    expect(entry.references.map((r) => [r.sourceCell, r.targetSheet, r.cells.join(' ')])).toEqual([
      ['Conditional format at B2:B9', 'Sales Data', '$C$2:$C$4'],
      // A color scale that ends at a name
      ['Conditional format at E2:E9', 'Sales Data', '$C$2:$C$4'],
      // The relative parts move over the areas
      ['Conditional format at F3:G6, F10', 'Targets', '$A2:$A5 B$1:C$1 $A9 B$1 D1:E$5 D$5:D8'],
      // The same list in four places
      ['Dropdown list at A2:A9, A12, A14 and 1 more', 'Sales Data', '$A$2:$A$4'],
      // From the extension, where Excel keeps the ones that read another sheet
      ['Conditional format at D2:D9', 'Targets', '$A$2'],
      ['Data validation at B2:B9', 'Targets', '$A$2 $A$4'],
    ])
  })

  it('counts no formulas and finds no circular references in them', () => {
    expect(dashboard.workload.totalFormulas).toBe(0)
    expect(book.cellCheck?.circular).toEqual([])
  })

  it('says who reads: in a link, a cell lookup, the CSV and Problems', () => {
    const { nodes, edges } = buildGraph([book])
    const link = edges.find((e) => e.id === 'Sales.xlsx::Sales Data->Sales.xlsx::Dashboard')!
    expect(groupFormulas(link.data!.references).map((g) => [g.formula, g.cells])).toContainEqual(['', ['Chart “Revenue & cost” at F2']])
    const trace = traceCells('Sales.xlsx::Sales Data', parseCells('B4')!, edges)
    expect(trace.readBy.flatMap((l) => l.formulas.flatMap((f) => f.cells))).toEqual(expect.arrayContaining(['Chart “Revenue & cost” at F2', 'Text box at A1']))
    expect(linksToCsv(nodes, edges, (k) => k)).toContain('PivotTable “Ledger” at A30')
    expect(findProblems([book], { circular: [], unchecked: [] }).find((p) => p.kind === 'missing-file')?.detail).toContain('Ledger 2026.xlsx')
  })

  it('lists a broken chart and a dropdown list that INDIRECT fills under Problems', () => {
    const odd = dashboardBook()
    odd.parts['xl/charts/chart1.xml'] = odd.parts['xl/charts/chart1.xml'].replace("'Sales Data'!$B$2:$B$4", '#REF!')
    const entry = odd.sheets.find((s) => s.name === 'Entry')!
    entry.rules = '<dataValidations><dataValidation type="list" sqref="C2:C9"><formula1>INDIRECT($A2)</formula1></dataValidation></dataValidations>'
    const file = parse(odd)
    const problems = findProblems([file], { circular: [], unchecked: [] }).filter((p) => p.kind === 'broken' || p.kind === 'indirect')
    expect(problems.map((p) => [p.sheet, p.cell, p.formula])).toEqual([
      ['Dashboard', 'Chart “Revenue & cost” at F2', '#REF!'],
      ['Entry', 'Dropdown list at C2:C9', 'INDIRECT($A2)'],
    ])
    expect(problemRows(problems).map((row) => row.count)).toEqual([1, 1])
    expect(problemPlace(problems[0])).toBe('Sales.xlsx › Dashboard (Chart “Revenue & cost” at F2)')
    expect(file.sheets.map((s) => [s.workload.brokenRefs, s.workload.indirectRefs])).toEqual([[0, 0], [0, 0], [1, 0], [0, 1]])
  })

  it('counts each thing that is wrong once, and nothing that only looks so', () => {
    const odd = dashboardBook()
    const entry = odd.sheets.find((s) => s.name === 'Entry')!
    entry.extension = ''
    entry.rules = '<conditionalFormatting sqref="B2:B9"><cfRule type="expression"><formula>B2&gt;#REF!</formula></cfRule><cfRule type="expression"><formula>#REF!+#REF!&gt;0</formula></cfRule></conditionalFormatting>' +
      '<dataValidations><dataValidation type="list" sqref="C2"><formula1>"INDIRECT(A1),#REF!,Other"</formula1></dataValidation>' +
      '<dataValidation type="whole" sqref="D2"><formula1>INDIRECT(A2)</formula1><formula2>INDIRECT("Lists!B2")</formula2></dataValidation>' +
      '<dataValidation type="list" sqref="E2"><formula1>INDIRECT("#REF!A1")</formula1></dataValidation></dataValidations>'
    const sheet = parse(odd).sheets.find((s) => s.sheetName === 'Entry')!
    expect(sheet.issues).toEqual([
      { kind: 'broken', cell: 'Conditional format at B2:B9', formula: 'B2>#REF!' },
      { kind: 'broken', cell: 'Conditional format at B2:B9', formula: '#REF!+#REF!>0' },
      { kind: 'indirect', cell: 'Data validation at D2', formula: 'INDIRECT(A2)' },
      { kind: 'broken', cell: 'Dropdown list at E2', formula: 'INDIRECT("#REF!A1")' },
    ])
    expect([sheet.workload.brokenRefs, sheet.workload.indirectRefs]).toEqual([4, 1])
  })

  it('counts what is past the listing limit, and finds a newer chart whose hidden name is broken', () => {
    const odd = dashboardBook()
    const entry = odd.sheets.find((s) => s.name === 'Entry')!
    entry.rules = `<conditionalFormatting sqref="B2">${Array.from({ length: MAX_ISSUE_CELLS + 2 }, (_, i) => `<cfRule type="expression"><formula>#REF!&gt;${i}</formula></cfRule>`).join('')}</conditionalFormatting>`
    for (const name of odd.names) if (name.name.startsWith('_xlchart')) name.ref = '#REF!'
    const file = parse(odd)
    const sheet = file.sheets.find((s) => s.sheetName === 'Entry')!
    expect([sheet.issues?.length, sheet.unlistedIssues?.broken, sheet.workload.brokenRefs]).toEqual([MAX_ISSUE_CELLS, 2, MAX_ISSUE_CELLS + 2])
    expect(file.sheets.find((s) => s.sheetName === 'Dashboard')!.issues?.[0]).toEqual({ kind: 'broken', cell: 'Chart “Bridge” at N2', formula: '#REF!' })
  })

  it('names the chart that brought a new link when a version changes', () => {
    const old = dashboardBook()
    old.parts['xl/charts/chart2.xml'] = ''
    old.parts['xl/charts/chartEx1.xml'] = ''
    expect(compareVersions(parse(old), book).map((c) => c.detail)).toEqual(['Now reads Targets (Chart at F21, Chart “Bridge” at N2)'])
  })

  describe('sparklines, form controls and linked pictures', () => {
    const at = (col: number, row: number, xdr = 'xdr:') => `<${xdr}from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></${xdr}from>`
    const spark = (f: string, cell: string) => `<x14:sparkline>${f ? `<xm:f>${f}</xm:f>` : ''}<xm:sqref>${cell}</xm:sqref></x14:sparkline>`
    const group = (sparks: string, dates = '') => `<x14:sparklineGroup displayEmptyCellsAs="gap"><x14:colorSeries theme="4"/>${dates && `<xm:f>${dates}</xm:f>`}<x14:sparklines>${sparks}</x14:sparklines></x14:sparklineGroup>`
    const control = (id: number, name: string, attributes = '') => `<mc:AlternateContent><mc:Choice Requires="x14"><control shapeId="${id}" r:id="rIdX${id}" name="${name}"><controlPr defaultSize="0"${attributes}><anchor moveWithCells="1">${at(id, 3, '')}</anchor></controlPr></control></mc:Choice></mc:AlternateContent>`
    const withExtras = (groups: string, controls = '', props: [id: number, type: string, xml: string][] = []) => {
      const b = new Book('Pack.xlsx')
      b.sheet('My Data').row('A1', ['x'])
      b.sheet('Lists').row('A1', ['y'])
      const s = b.sheet('Panel')
      s.rules = controls && `<mc:AlternateContent><mc:Choice Requires="x14"><controls>${controls}</controls></mc:Choice></mc:AlternateContent>`
      s.extension = `<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}"><x14:sparklineGroups>${groups}</x14:sparklineGroups></ext></extLst>`
      b.name('Region', 'Lists!$A$2:$A$5')
      for (const [id, type, xml] of props) {
        s.links.push({ type, path: `xl/extra/${type}${id}.xml` })
        b.parts[`xl/extra/${type}${id}.xml`] = xml
      }
      return parse(b)
    }
    const panel = (file: ReturnType<typeof parse>) => file.sheets.find((s) => s.sheetName === 'Panel')!
    const list = (file: ReturnType<typeof parse>) => panel(file).references.map((r) => [r.sourceCell, r.targetSheet, r.cells.join(' ')])

    it('links a sheet to the cells its sparklines draw, a run of them as one block', () => {
      const file = withExtras(
        group(spark("'My Data'!B2:M2", 'C2') + spark("'My Data'!B3:M3", 'C3') + spark("'My Data'!B4:M4", 'C4') + spark("'My Data'!B9:M9", 'C9'), 'Lists!B1:M1') +
        group(spark("'My Data'!B2:B9", 'E20') + spark("'My Data'!C2:C9", 'F20')) +
        group(spark('Region', 'H1')) + group(spark('Panel!A1:A5', 'H2')) + group(spark('', 'H3')),
      )
      expect(list(file)).toEqual([
        ['Sparklines at C2:C4, C9', 'Lists', 'B1:M1'],
        ['Sparklines at C2:C4, C9', 'My Data', 'B2:M4 B9:M9'],
        ['Sparklines at E20:F20', 'My Data', 'B2:C9'],
        ['Sparkline at H1', 'Lists', '$A$2:$A$5'],
      ])
      expect(panel(file).workload.totalFormulas).toBe(0)
    })

    it('takes a run of sparklines made one by one, in any order, as one', () => {
      const made = [5, 3, 4].map((row) => group(spark(`'My Data'!B${row}:M${row}`, `C${row}`))).join('')
      expect(list(withExtras(made + group(spark("'My Data'!B9:M9", 'C9'))))).toEqual([
        ['Sparklines at C3:C5', 'My Data', 'B3:M5'],
        ['Sparkline at C9', 'My Data', 'B9:M9'],
      ])
    })

    it.each([
      ['past the last column', ['XFE1', 'XFE2', 'XFE3']],
      ['above the first row', ['A0', 'B0', 'C0']],
    ])('keeps names that look like neighbouring cells %s', (_, names) => {
      const named = new Book('Names.xlsx')
      for (const [i, sheet] of ['One', 'Two', 'Three'].entries()) {
        named.sheet(sheet).row('A1', ['x'])
        named.name(names[i], `${sheet}!$A$1`)
      }
      named.sheet('Panel').extension = `<extLst><ext><x14:sparklineGroups>${group(names.map((name, i) => spark(name, `C${i + 1}`)).join(''))}</x14:sparklineGroups></ext></extLst>`
      expect(list(parse(named)).map(([, sheet]) => sheet).sort()).toEqual(['One', 'Three', 'Two'])
    })

    it('lists sparklines whose cells were deleted under Problems once', () => {
      const file = withExtras(group(spark('#REF!', 'C2') + spark('#REF!', 'C3')))
      expect(panel(file).issues).toEqual([{ kind: 'broken', cell: 'Sparklines at C2:C3', formula: '#REF!' }])
    })

    it('links a sheet to the ranges its data was consolidated from', () => {
      const b = new Book('Total.xlsx')
      for (const name of ['Jan', "Q1 '27"]) b.sheet(name).row('A1', ['Region', 1])
      b.name('Budget', "'Q1 ''27'!$A$1:$B$9")
      const total = b.sheet('Panel').row('A1', ['Region', 2])
      total.links.push({ type: 'externalLinkPath', path: 'file:///C:\\Packs\\Feb%20Pack.xlsx' })
      total.rules = `<dataConsolidate leftLabels="1" topLabels="1"><dataRefs count="5"><dataRef ref="A1:B5" sheet="Jan"/><dataRef ref="C1:D5" sheet="Q1 '27"/><dataRef name="Budget"/><dataRef ref="A1:B5" sheet="Data" r:id="rIdX1"/><dataRef ref="H1:I5"/></dataRefs></dataConsolidate>`
      expect(panel(parse(b)).references.map((r) => [r.sourceCell, r.targetWorkbook, r.targetSheet, r.cells.join(' ')])).toEqual([
        ['Consolidated data', null, 'Jan', 'A1:B5'],
        ['Consolidated data', null, "Q1 '27", 'C1:D5'],
        ['Consolidated data', 'Feb Pack.xlsx', 'Data', 'A1:B5'],
        ['Consolidated data', null, "Q1 '27", '$A$1:$B$9'],
      ])
      // For Problems, which says where a file that isn't loaded was saved
      expect(parse(b).linkTargets).toEqual([{ file: 'Feb Pack.xlsx', path: 'file:///C:\\Packs\\Feb Pack.xlsx' }])
      // What an empty dialog leaves behind
      total.rules = '<dataConsolidate/>'
      expect(panel(parse(b)).references).toEqual([])
    })

    it('links a sheet to the cells its form controls and ActiveX controls show', () => {
      const file = withExtras('',
        control(1, 'Drop Down 1') + control(2, 'Scroll Bar 2') + control(3, 'Button 3') + control(5, 'List Box 5') + control(4, 'ComboBox1', ' linkedCell="Lists!C1" listFillRange="Lists!A2:A5"') +
        '<control shapeId="1" r:id="rIdX1" name="Drop Down 1"/><control shapeId="9" r:id="rIdX9" name="Gone"/>',
        [
          [1, 'ctrlProp', '<formControlPr objectType="Drop" dropStyle="combo" fmlaLink="\'My Data\'!$A$1" fmlaRange="Region" sel="1"/>'],
          [2, 'ctrlProp', '<formControlPr objectType="Scroll" fmlaLink="$B$2" max="100"/>'],
          [3, 'ctrlProp', '<formControlPr objectType="Button" lockText="1"/>'],
          [4, 'control', '<ax:ocx/>'],
          // Takes several choices, so its linked cell does nothing
          [5, 'ctrlProp', '<formControlPr objectType="List" selType="extended" fmlaLink="\'My Data\'!$A$1" fmlaRange="Lists!$A$2:$A$9"/>'],
        ])
      expect(list(file)).toEqual([
        ['Combo box “Drop Down 1” at B4', 'My Data', '$A$1'],
        ['Combo box “Drop Down 1” at B4', 'Lists', '$A$2:$A$5'],
        ['List box “List Box 5” at F4', 'Lists', '$A$2:$A$9'],
        ['Control “ComboBox1” at E4', 'Lists', 'A2:A5 C1'],
      ])
    })

    it('links a sheet to the cells a linked picture shows', () => {
      const pictured = dashboardBook()
      pictured.parts['xl/drawings/drawing1.xml'] = pictured.parts['xl/drawings/drawing1.xml'].replace('<xdr:pic>',
        '<xdr:pic><xdr:nvPicPr><xdr:cNvPicPr><a:extLst><a:ext uri="{84589F7E-364E-4C9E-8A38-B11213B215E9}"><a14:cameraTool cellRange="Targets!$A$1:$A$4" spid="_x0000_s1030"/></a:ext></a:extLst></xdr:cNvPicPr></xdr:nvPicPr>')
      expect(parse(pictured).sheets.find((s) => s.sheetName === 'Dashboard')!.references.filter((r) => r.sourceCell.startsWith('Linked')).map((r) => [r.sourceCell, r.targetSheet, r.cells]))
        .toEqual([['Linked picture at A6', 'Targets', ['$A$1:$A$4']]])
    })
  })
})
