import { test, expect } from '@playwright/test'
import { fixturePath, uploadFile, uploadFiles, waitForNodes } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// E2E-01: Filename appears in sidebar after upload
test('E2E-01: filename appears in sidebar after upload', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  await expect(
    page.getByTestId('file-list-item').filter({ hasText: 'cross-sheet.xlsx' })
  ).toBeVisible()
})

// E2E-02: Uploaded file's sheets are listed in sidebar (FilePanel auto-expands on upload)
test('E2E-02: sheet list appears in sidebar after upload', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  // FilePanel auto-expands on upload — no click needed
  await expect(page.getByTestId('sheet-list-item').first()).toBeVisible()
})

// E2E-03: Graph canvas renders at least one node after upload
test('E2E-03: graph renders at least one node after upload', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
})

// E2E-04: Multiple files upload and all appear in sidebar and graph
test('E2E-04: multiple files upload and appear in sidebar and graph', async ({ page }) => {
  await uploadFiles(page, ['cross-sheet.xlsx', 'external-ref.xlsx'])
  await waitForNodes(page)
  await expect(page.getByTestId('file-list-item')).toHaveCount(2)
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
})

// E2E-05: The sidebar shows the filename as uploaded
test('E2E-05: original filename is displayed in the UI sidebar', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  // The sidebar must show the original name 'cross-sheet.xlsx'.
  await expect(
    page.getByTestId('file-list-item').filter({ hasText: 'cross-sheet.xlsx' })
  ).toBeVisible()
})


// E2E-73: A big workbook parses in a worker: the page shows how far it has got and keeps drawing.
test('E2E-73: reading a big workbook shows progress and keeps the page responsive', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { gaps: number[] }
    w.gaps = []
    let last = performance.now()
    const tick = (t: number) => { w.gaps.push(t - last); last = t; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await page.locator('input[type="file"]').setInputFiles(fixturePath('real-world/PolicyData.xlsx'))
  await expect(page.getByTestId('reading-progress')).toContainText('Reading the file')
  await waitForNodes(page)
  await expect(page.getByTestId('reading-progress')).toHaveCount(0)
  const longest = await page.evaluate(() => Math.max(...(window as unknown as { gaps: number[] }).gaps.slice(2)))
  // Parsing on the page used to stop it drawing for over three seconds.
  expect(longest).toBeLessThan(1500)
})
