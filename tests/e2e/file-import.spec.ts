import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { fixturePath, uploadFile, waitForNodes } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// E2E-27: Unicode filename (财务数据.xlsx) appears in sidebar after upload
test('E2E-27: unicode filename appears in sidebar after upload', async ({ page }) => {
  await uploadFile(page, '财务数据.xlsx')
  await waitForNodes(page)

  // The filename should appear in the file list
  await expect(
    page.getByTestId('file-list-item').filter({ hasText: '财务数据' })
  ).toBeVisible()
})

// E2E-28: Unicode filename fixture renders graph nodes
test('E2E-28: unicode filename fixture renders graph nodes', async ({ page }) => {
  await uploadFile(page, '财务数据.xlsx')
  await waitForNodes(page)

  // At least one node should be visible
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
})

// E2E-29: Adding a file that is already loaded changes nothing and says so
test('E2E-29: adding the same file again keeps one copy', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  await uploadFile(page, 'cross-sheet.xlsx')

  await expect(page.getByTestId('upload-notice')).toContainText('cross-sheet.xlsx is already loaded')
  await expect(page.getByTestId('file-list-item').filter({ hasText: 'cross-sheet.xlsx' })).toHaveCount(1)
  await expect(page.getByTestId('island').filter({ hasText: 'cross-sheet (2)' })).toHaveCount(0)
})

// E2E-30: Two different files of one name in one upload both stay, numbered; a changed
// version added later replaces the loaded one
test('E2E-30: same-named files of one upload are numbered, a later version replaces', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  const a = readFileSync(fixturePath('cross-sheet.xlsx'))
  const b = readFileSync(fixturePath('circular.xlsx'))
  await input.setInputFiles([
    { name: 'TB.xlsx', mimeType: 'application/octet-stream', buffer: a },
    { name: 'TB.xlsx', mimeType: 'application/octet-stream', buffer: b },
  ])
  await waitForNodes(page)
  await expect(page.getByTestId('file-list-item').filter({ hasText: 'TB.xlsx' })).toHaveCount(2)
  await expect(page.getByTestId('island').filter({ hasText: 'TB (2)' })).toBeVisible()

  await input.setInputFiles([{ name: 'Other.xlsx', mimeType: 'application/octet-stream', buffer: a }])
  await input.setInputFiles([{ name: 'Other.xlsx', mimeType: 'application/octet-stream', buffer: b }])
  await expect(page.getByTestId('upload-notice')).toContainText('Replaced Other.xlsx')
  await expect(page.getByTestId('file-list-item').filter({ hasText: 'Other.xlsx' })).toHaveCount(1)
})

// E2E-105: A newer version of a loaded workbook opens the list of what is different
test('E2E-105: replacing a workbook shows what changed in it', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  const version = (rate: string, extra: boolean) => {
    const wb = XLSX.utils.book_new()
    const sheet = (cells: XLSX.WorkSheet) => ({ '!ref': 'A1:B5', ...cells })
    XLSX.utils.book_append_sheet(wb, sheet({ A1: { t: 'n', v: 1 }, A2: { t: 'n', v: 2 } }), 'Inputs')
    XLSX.utils.book_append_sheet(wb, sheet({ B2: { t: 'n', v: 1, f: `Inputs!${rate}*2` }, B4: { t: 'n', v: 1, f: extra ? 'B2+B3' : 'B2' } }), 'Model')
    if (extra) XLSX.utils.book_append_sheet(wb, sheet({ A1: { t: 'n', v: 1, f: 'Model!B2' } }), 'Report')
    return [{ name: 'Plan.xlsx', mimeType: 'application/octet-stream', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer }]
  }
  await input.setInputFiles(version('A1', false))
  await waitForNodes(page)
  await expect(page.getByTestId('changes-panel')).toHaveCount(0)
  await input.setInputFiles(version('A2', true))

  const panel = page.getByTestId('changes-panel')
  await expect(panel.getByTestId('changes-sheet')).toContainText('Report')
  await expect(panel.getByTestId('changes-formula')).toContainText('Inputs!A1*2')
  await expect(panel.getByTestId('changes-formula')).toContainText('Inputs!A2*2')
  // A formula that reads only its own sheet is compared too
  await expect(panel.getByTestId('changes-own-formula')).toContainText('Model!B4')
  await expect(panel.getByTestId('changes-own-formula')).toContainText('B2+B3')
  const download = page.waitForEvent('download')
  await panel.getByTestId('changes-export').click()
  expect((await download).suggestedFilename()).toMatch(/^tangle-changes.*\.csv$/)

  // The changed sheets wear their number of changes while the list is open
  const mark = (sheet: string) => page.getByTestId('sheet-node').filter({ hasText: sheet }).getByTestId('changed-mark')
  await expect(mark('Model')).toHaveText('2')
  await expect(mark('Report')).toBeVisible()
  await expect(mark('Inputs')).toHaveCount(0)

  // So do the links: Report's is new, and a formula behind Model's changed
  await expect(page.locator('.react-flow__edge-path[data-mark="new"]')).toHaveCount(1)
  await expect(page.locator('.react-flow__edge-path[data-mark="changed"]')).toHaveCount(1)
  await expect(panel.getByTestId('changes-link-key')).toContainText('A new link')

  // A row goes to its sheet, and Statistics leads back to the list
  await panel.getByRole('button', { name: /Model!B2/ }).click()
  await expect(page.locator('.react-flow__node.selected').filter({ hasText: 'Model' })).toHaveCount(1)
  await expect(page.getByTestId('cell-read-by')).toContainText('Model!B2')
  await page.getByTestId('detail-panel-close').click()
  await panel.getByRole('button', { name: 'Hide changes' }).click()
  await expect(page.getByTestId('changed-mark')).toHaveCount(0)
  await expect(page.locator('.react-flow__edge-path[data-mark]')).toHaveCount(0)
  await page.getByTestId('stats-toggle').click()
  await page.getByRole('button', { name: /Changes in new versions/ }).click()
  await expect(panel).toBeVisible()

  // Removing the workbook leaves nothing to list
  await input.setInputFiles([{ name: 'Other.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(fixturePath('cross-sheet.xlsx')) }])
  await page.getByTestId('file-list-item').filter({ hasText: 'Plan.xlsx' }).getByRole('button', { name: 'Remove file' }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByText('Changes in new versions')).toHaveCount(0)
})

// E2E-140: Big versions are compared in a worker, so the page doesn't freeze; the list opens when it is done
test('E2E-140: a big workbook is compared in the background', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  const version = (added: number) => {
    const wb = XLSX.utils.book_new()
    const rows = Array.from({ length: 3000 }, (_, i) => i + 1)
    const inputs: XLSX.WorkSheet = { '!ref': `A1:A${3000 + added}` }, calc: XLSX.WorkSheet = { '!ref': 'A1:A3000' }
    for (const r of rows) {
      inputs[`A${r + added}`] = { t: 's', v: `Item ${r}` }
      calc[`A${r}`] = { t: 'n', v: 1, f: `Inputs!A${r + added}` }
    }
    if (added) inputs.A1 = { t: 's', v: 'New' }
    XLSX.utils.book_append_sheet(wb, inputs, 'Inputs')
    XLSX.utils.book_append_sheet(wb, calc, 'Calc')
    return [{ name: 'Big.xlsx', mimeType: 'application/octet-stream', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer }]
  }
  await input.setInputFiles(version(0))
  await waitForNodes(page)
  await input.setInputFiles(version(1))
  await expect(page.getByTestId('changes-panel').getByTestId('changes-lines')).toContainText('Row 1 added')
  await expect(page.getByTestId('comparing')).toHaveCount(0)
  expect(workers.some((url) => /compareWorker/.test(url))).toBe(true)
})

// E2E-133: Two loaded files are compared from the file list, and both stay
test('E2E-133: compares a workbook with another loaded file', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  const file = (name: string, formula: string, input = 1) => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, { '!ref': 'A1:A2', A1: { t: 'n', v: input }, A2: { t: 'n', v: 2 } }, 'Inputs')
    XLSX.utils.book_append_sheet(wb, { '!ref': 'A1', A1: { t: 'n', v: 1, f: formula } }, 'Model')
    return { name, mimeType: 'application/octet-stream', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer }
  }
  await input.setInputFiles([file('Plan v1.xlsx', 'Inputs!A1*2')])
  await waitForNodes(page)
  const row = (name: string) => page.getByTestId('file-list-item').filter({ hasText: name })
  await expect(page.getByTestId('sheet-list-item')).toHaveCount(2)
  await expect(page.getByTestId('compare-with')).toHaveCount(0) // nothing to compare with yet
  await input.setInputFiles([file('Plan v2.xlsx', 'Inputs!A2*2'), file('Copy.xlsx', 'Inputs!A2*2', 5)])
  const choose = page.getByLabel('Compare Plan v2.xlsx with an older version')
  await choose.selectOption('Plan v1.xlsx')

  const panel = page.getByTestId('changes-panel')
  await expect(panel).toContainText('Compared with Plan v1.xlsx')
  await expect(panel.getByTestId('changes-formula')).toContainText('Inputs!A1*2')
  await expect(page.getByTestId('file-list-item')).toHaveCount(3)

  // A comparison that finds nothing says so, and takes the place of the last one and of a sheet's details
  await page.locator('.react-flow__node').first().click()
  await expect(panel).toHaveCount(0)
  await choose.selectOption('Copy.xlsx')
  await expect(panel).toContainText('Same sheets, formulas and names as Copy.xlsx')
  await expect(panel).not.toContainText('Plan v1.xlsx')

  // Without the older file there is nothing to go back to
  await row('Copy.xlsx').getByRole('button', { name: 'Remove file' }).click()
  await expect(panel).toHaveCount(0)
})

// E2E-30b: Lock files and other files are skipped with a notice; a damaged workbook is refused
test('E2E-30b: lock, unsupported and damaged files are reported, not loaded', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  await input.setInputFiles([
    { name: '~$Budget.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('\u0005chase                                               ') },
    { name: 'comps.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
    { name: 'Damaged.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('not a zip at all') },
    { name: 'cross-sheet.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(fixturePath('cross-sheet.xlsx')) },
  ])
  await waitForNodes(page)
  await expect(page.getByTestId('upload-notice')).toContainText('Skipped ~$Budget.xlsx')
  await expect(page.getByTestId('upload-notice')).toContainText('Skipped comps.csv')
  await expect(page.getByTestId('upload-error')).toContainText("Damaged.xlsx isn't a valid Excel file")
  await expect(page.getByTestId('file-list-item')).toHaveCount(1)
})

// E2E-93: A workbook and a database that need a password say so
test('E2E-93: a file with a password is refused for that reason', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  const cfb = XLSX.CFB.utils.cfb_new()
  XLSX.CFB.utils.cfb_add(cfb, '/EncryptionInfo', new Uint8Array(64))
  XLSX.CFB.utils.cfb_add(cfb, '/EncryptedPackage', new Uint8Array(5000))
  await input.setInputFiles([{ name: 'Payroll.xlsx', mimeType: 'application/octet-stream', buffer: XLSX.CFB.write(cfb, { type: 'buffer' }) as Buffer }])
  await expect(page.getByTestId('upload-error')).toContainText('Payroll.xlsx needs a password to open')

  const data = readFileSync(fixturePath('access/claims-system/Claims_BE.accdb'))
  data[0x3e] ^= 0x31 // an encoding key: this database is encrypted
  // Access 2010 and later describe the encryption in XML, behind a version and a flag
  const how = `<encryption><keyData blockSize="16" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" saltValue="AAAA"/><keyEncryptors><keyEncryptor><p:encryptedKey spinCount="1" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512" saltValue="AAAA" encryptedVerifierHashInput="AAAA" encryptedVerifierHashValue="AAAA" encryptedKeyValue="AAAA"/></keyEncryptor></keyEncryptors></encryption>`
  data.set([(8 + how.length) & 0xff, (8 + how.length) >> 8, 4, 0, 4, 0, 0x40, 0, 0, 0, ...Buffer.from(how)], 0x299)
  await input.setInputFiles([{ name: 'Claims.accdb', mimeType: 'application/octet-stream', buffer: data }])
  await expect(page.getByTestId('upload-error')).toContainText('Claims.accdb needs a password to open')
})

// E2E-31: Structured-ref fixture uploads without error
test('E2E-31: structured-ref fixture uploads without error', async ({ page }) => {
  await uploadFile(page, 'structured-ref.xlsx')
  await waitForNodes(page)

  // No error shown
  await expect(page.getByTestId('upload-error')).not.toBeVisible()

  // Filename in sidebar
  await expect(
    page.getByTestId('file-list-item').filter({ hasText: 'structured-ref' })
  ).toBeVisible()
})

// E2E-32: Empty workbook uploads without error and shows filename
test('E2E-32: empty workbook uploads without error', async ({ page }) => {
  await uploadFile(page, 'empty.xlsx')

  // Empty workbook may not render nodes (0 cross-sheet refs), but no error should appear
  await expect(page.getByTestId('upload-error')).not.toBeVisible()

  // Filename should appear in sidebar
  await expect(
    page.getByTestId('file-list-item').filter({ hasText: 'empty.xlsx' })
  ).toBeVisible()
})

// E2E-33: Circular reference fixture uploads without crashing
test('E2E-33: circular reference fixture uploads without crash', async ({ page }) => {
  await uploadFile(page, 'circular.xlsx')
  await waitForNodes(page)

  // App should not crash — nodes should still render
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
  await expect(page.getByTestId('upload-error')).not.toBeVisible()
})

// E2E-34: Hub-and-spoke uploads and renders external reference nodes
test('E2E-34: hub-and-spoke renders external reference nodes', async ({ page }) => {
  await uploadFile(page, 'hub-and-spoke.xlsx')
  await waitForNodes(page)

  // hub-and-spoke has 5 external file refs — should render multiple nodes
  const count = await page.getByTestId('sheet-node').count()
  expect(count).toBeGreaterThan(1)
})

// E2E-35: Non-Excel file shows error and upload input remains available
test('E2E-35: non-excel file shows error, input still available', async ({ page }) => {
  await uploadFile(page, 'not-excel.txt')

  const error = page.getByTestId('upload-error')
  await error.waitFor({ state: 'visible' })
  await expect(error).toContainText('Excel')

  // File input still present — app not crashed
  await expect(page.locator('input[type="file"]')).toBeAttached()
})

// E2E-115: The switch for names is there when a link goes through a name, not for names no other sheet reads
test('E2E-115: Named ranges is offered only when a link goes through a name', async ({ page }) => {
  const input = page.locator('input[type="file"]')
  const book = (name: string, formula: string) => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, { '!ref': 'A1:A2', A1: { t: 'n', v: 1 }, A2: { t: 'n', v: 2 } }, 'Inputs')
    XLSX.utils.book_append_sheet(wb, { '!ref': 'A1:A1', A1: { t: 'n', v: 1, f: formula } }, 'Model')
    wb.Workbook = { Names: [{ Name: 'Rate', Ref: 'Inputs!$A$1' }] }
    return [{ name, mimeType: 'application/octet-stream', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer }]
  }
  const toggle = page.getByRole('button', { name: 'Named ranges', exact: true })
  await input.setInputFiles(book('Direct.xlsx', 'Inputs!A1*2'))
  await waitForNodes(page)
  await expect(toggle).toHaveCount(0)

  await input.setInputFiles(book('Named.xlsx', 'Rate*2'))
  await toggle.click()
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Rate' })).toHaveCount(1)

  // With the workbook that reads the name hidden there is nothing to switch on
  await page.getByTestId('file-list-item').filter({ hasText: 'Named.xlsx' }).getByRole('button', { name: /^Hide/ }).click()
  await expect(toggle).toHaveCount(0)
})
