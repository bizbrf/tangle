import { test, expect } from '@playwright/test'
import * as XLSX from 'xlsx'
import { uploadFile, waitForNodes } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

test('E2E-71: the Problems pane lists a link to a file not loaded, opens its sheet and exports CSV', async ({ page }) => {
  await uploadFile(page, 'external-ref.xlsx')
  await waitForNodes(page)

  await page.getByTestId('problems-toggle').click()
  const panel = page.getByTestId('problems-panel')
  await expect(panel).toBeVisible()
  const missing = panel.getByTestId('problems-missing-file')
  await expect(missing).toContainText('Links to files not loaded')

  const downloadPromise = page.waitForEvent('download')
  await page.getByTestId('problems-export').click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/^tangle-problems-.*\.csv$/)
  const { readFileSync } = await import('node:fs')
  const lines = readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\r\n')
  expect(lines[0]).toBe('Problem,Workbook,Sheet,Cell,Details,Formula')
  expect(lines.some((l) => l.startsWith('Links to files not loaded,external-ref.xlsx,'))).toBe(true)

  // A row opens its sheet in the details pane
  await missing.getByRole('button').first().click()
  await expect(panel).toBeHidden()
  await expect(page.getByRole('complementary', { name: 'Selection details' })).toBeVisible()
})

// E2E-85: The heading explains INDIRECT once; each row shows its own formula.
test('E2E-85: rows of the Problems pane show their formulas, not the same sentence', async ({ page }) => {
  await uploadFile(page, 'models/annual-budget/Variance-Report.xlsx')
  await waitForNodes(page)
  await page.getByTestId('problems-toggle').click()
  const group = page.getByTestId('problems-indirect')
  await expect(group.getByRole('button').first()).toContainText('INDIRECT(')
  await expect(group.getByText('INDIRECT reads an address built from other cells')).toHaveCount(0)
})

// E2E-112: Clicking a broken cell shows what reads it, so its damage can be followed.
test('E2E-112: a broken reference opens with the formulas that read it', async ({ page }) => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, { '!ref': 'A1:B5', A1: { t: 'n', v: 1 }, B5: { t: 'e', v: 0x17, f: '#REF!*2' } }, 'Rates')
  XLSX.utils.book_append_sheet(book, { '!ref': 'C2', C2: { t: 'e', v: 0x17, f: 'SUM(Rates!B1:B9)' } }, 'Summary')
  XLSX.utils.book_append_sheet(book, { '!ref': 'A1', A1: { t: 'n', v: 1, f: 'Rates!A1' } }, 'Other')
  await page.locator('input[type="file"]').setInputFiles([{ name: 'Model.xlsx', mimeType: 'application/octet-stream', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer }])
  await waitForNodes(page)
  await page.getByTestId('problems-toggle').click()
  await page.getByTestId('problems-broken').getByRole('button', { name: /Rates!B5/ }).click()

  await expect(page.getByTestId('cell-lookup-input')).toHaveValue('B5')
  const readers = page.getByTestId('cell-read-by')
  await expect(readers).toContainText('B5 is read by 1 sheet')
  await expect(readers).toContainText('SUM(Rates!B1:B9)')
})
