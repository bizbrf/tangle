import { test, expect } from '@playwright/test'
import { uploadFiles, waitForNodes } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await uploadFiles(page, ['Drivers', 'Operating-Model', 'DCF-Valuation'].map((f) => `models/three-statement/${f}.xlsx`))
  await waitForNodes(page)
})

// E2E-88: Search finds named ranges that are not drawn, and Enter opens the sheet behind the first result.
test('E2E-88: searching a named range opens the sheet it points at', async ({ page }) => {
  await page.keyboard.press('/')
  const field = page.getByRole('combobox', { name: /Search/ })
  await expect(field).toBeFocused()
  await field.fill('wacc_rate')
  const results = page.getByTestId('search-results')
  await expect(results.getByRole('option')).toHaveCount(1)
  await expect(results.getByRole('option')).toContainText('WACC_Rate')
  // Enter that only confirms a word typed with an input method leaves the list as it is
  await field.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })))
  await expect(results).toBeVisible()
  await expect(field).toBeFocused()
  await field.press('Enter')
  await expect(results).toBeHidden()
  await expect(field).toHaveValue('')
  await expect(page.getByTestId('detail-panel')).toContainText('WACC')
  await expect(page.getByTestId('sheet-card')).toBeVisible()
})

// E2E-89: The arrows and the mouse both pick a result, and a workbook brings all its sheets.
test('E2E-89: results can be picked with the arrows or the mouse', async ({ page }) => {
  const field = page.getByRole('combobox', { name: /Search/ })
  await field.fill('debt')
  const options = page.getByTestId('search-results').getByRole('option')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await field.press('ArrowDown')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(options.first()).toHaveAttribute('aria-selected', 'false')
  await options.filter({ hasText: 'Debt Schedule' }).first().click()
  await expect(page.getByTestId('detail-panel')).toContainText('Debt Schedule')

  await field.fill('drivers.xlsx')
  await field.press('Enter')
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(5)

  await field.fill('nothing like this')
  await expect(page.getByTestId('search-results')).toContainText('Nothing is named like')
  await field.press('Escape')
  await expect(field).toHaveValue('')
  await expect(page.getByTestId('search-results')).toBeHidden()
})

test('E2E-108: searching a cell lists the formulas that read it, on its own sheet and on others', async ({ page }) => {
  const field = page.getByRole('combobox', { name: /^Search/ })
  await field.fill('macro!c6')
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(/Macro!C6/)
  await field.press('Enter')
  await expect(page.getByTestId('cell-lookup-input')).toHaveValue('C6')
  await expect(page.getByTestId('cell-read-by')).toContainText('C6 is read by')
  await expect(page.getByTestId('cell-read-by')).toContainText('Debt Schedule')

  // On to the cell that reads it, on its own sheet
  await page.getByTestId('cell-read-by').getByRole('button', { name: 'C19' }).click()
  await expect(page.getByTestId('detail-panel')).toContainText('Operating-Model.xlsx')
  await expect(page.getByTestId('cell-lookup-input')).toHaveValue('C19')
  await expect(page.getByTestId('cell-reads')).toContainText('Macro')
  await expect(page.getByTestId('own-read-by').getByRole('button', { name: 'C20' })).toBeVisible()
  // And from there to the link between them, with both its sheets in view
  await page.getByTestId('cell-reads').getByRole('button', { name: /^Macro/ }).click()
  await expect(page.getByTestId('edge-title')).toHaveText('Debt Schedule reads Macro')
  for (const name of ['Debt Schedule', 'Macro']) await expect(page.getByTestId('sheet-node').filter({ hasText: name })).toBeInViewport({ ratio: 0.99 })
  await page.getByTestId('edge-title').getByText('Macro').click()

  // Another cell, one nothing reads, and Escape empties the field without closing the pane
  const cell = page.getByTestId('cell-lookup-input')
  await cell.fill('zz9')
  await expect(page.getByTestId('cell-lookup')).toContainText('No formula reads ZZ9')
  await cell.fill('rate')
  await expect(page.getByTestId('cell-lookup')).toContainText('Type a cell or range')
  await cell.press('Escape')
  await expect(cell).toHaveValue('')
  await expect(page.getByTestId('detail-panel')).toBeVisible()
})
