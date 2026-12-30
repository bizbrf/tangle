import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fixturePath, waitForNodes } from './helpers'

// A first visit: nothing saved, so the sidebar's default applies.
test.use({ storageState: { cookies: [], origins: [] } })

// E2E-61: The workbook sidebar starts closed, so the graph gets the whole window; the button opens it.
test('E2E-61: sidebar starts closed and opens from the top-left button', async ({ page }) => {
  await page.goto('/')
  const toggle = page.getByTestId('sidebar-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('complementary', { name: 'Workbooks' })).toBeVisible()
})

// E2E-62: Files dropped on the window, outside the sidebar, load like picked ones.
test('E2E-62: dropping a file anywhere loads it', async ({ page }) => {
  await page.goto('/')
  const bytes = [...readFileSync(fixturePath('cross-sheet.xlsx'))]
  const transfer = await page.evaluateHandle((data) => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(data)], 'cross-sheet.xlsx'))
    return dt
  }, bytes)
  await page.locator('.app-shell').dispatchEvent('dragover', { dataTransfer: transfer })
  await page.locator('.app-shell').dispatchEvent('drop', { dataTransfer: transfer })
  await waitForNodes(page)
  await expect(page.getByTestId('graph-subtitle')).toContainText('1 workbook')
})

// E2E-96: With the sidebar closed, as it starts, an import that fails still says so
test('E2E-96: a failed import is reported while the sidebar is closed', async ({ page }) => {
  await page.goto('/')
  const input = page.locator('input[type="file"]')
  const junk = (name: string) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('not a zip at all') })
  const toast = page.getByTestId('import-toast')
  await expect(page.getByTestId('sidebar-toggle')).toHaveAttribute('aria-expanded', 'false')
  await input.setInputFiles([junk('Damaged.xlsx')])
  await expect(toast).toBeInViewport()
  await expect(toast).toContainText("Damaged.xlsx isn't a valid Excel file")

  // The next import replaces the message, and gives each reason once
  await input.setInputFiles([junk('Comps.xlsx'), junk('Rates.xlsx'), { name: 'cross-sheet.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(fixturePath('cross-sheet.xlsx')) }])
  await waitForNodes(page)
  await expect(toast).toContainText("Comps.xlsx and Rates.xlsx: isn't a valid Excel file")
  await expect(toast).not.toContainText('Damaged.xlsx')

  // The sidebar says it too, so opening it takes the toast away
  await page.getByTestId('sidebar-toggle').click()
  await expect(toast).toHaveCount(0)
  await expect(page.getByTestId('upload-error')).toBeInViewport()
  await page.getByTestId('sidebar-toggle').click()
  await toast.getByRole('button', { name: 'Dismiss' }).click()
  await expect(toast).toHaveCount(0)
})

// E2E-125: A message about an import stands in the legend's place, clear of every sheet, and gives it back.
test('E2E-125: an import message covers no sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const files = ['Assumptions', 'Claims-Data', 'Reserving-Model', 'Board-Exhibits'].map((name) => fixturePath(`models/actuarial-reserving/${name}.xlsx`))
  const input = page.locator('input[type="file"]')
  await input.setInputFiles(files)
  await waitForNodes(page)
  await expect(page.getByTestId('legend')).toBeVisible()
  await input.setInputFiles([files[1]])
  const toast = page.getByTestId('import-toast')
  await expect(toast).toContainText('Claims-Data.xlsx')
  await expect(page.getByTestId('legend')).toHaveCount(0)
  const measure = () => page.evaluate(() => {
    const rect = (el: Element) => el.getBoundingClientRect()
    const t = rect(document.querySelector('[data-testid="import-toast"]')!)
    const sheets = [...document.querySelectorAll('[data-testid="sheet-node"]')].map(rect)
    return { box: t.height, covered: sheets.filter((s) => s.right > t.left && s.left < t.right && s.bottom > t.top && s.top < t.bottom).length }
  })
  const line = await measure()
  expect(line.box).toBeGreaterThan(20)
  expect(line.covered).toBe(0)

  // One of many lines gets more room, though no file was added
  const junk = Array.from({ length: 14 }, (_, i) => ({ name: `Quarterly forecast by department ${i + 1}.xlsx`, mimeType: 'application/octet-stream', buffer: Buffer.from('not a zip at all') }))
  await input.setInputFiles(junk)
  await expect(toast).toContainText('Quarterly forecast')
  await expect.poll(async () => (await measure()).box).toBeGreaterThan(90)
  await expect.poll(async () => (await measure()).covered).toBe(0)
  await toast.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.getByTestId('legend')).toBeVisible()
})
