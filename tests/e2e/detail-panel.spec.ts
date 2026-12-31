import { test, expect } from '@playwright/test'
import { uploadFile, uploadFiles, waitForNodes, waitForDetailPanel, waitForStill } from './helpers'
import { bytesOf, ledgerBook, reportBook } from '../fixtures/power-query/books'
import { dashboardBytes } from '../fixtures/dashboard'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// E2E-10: Clicking a sheet node opens the detail panel with sheet name
test('E2E-10: clicking sheet node opens detail panel', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const firstNode = page.getByTestId('sheet-node').first()

  // Detail panel should appear (retries click on slower browsers)
  await waitForDetailPanel(page, firstNode)
  await expect(page.getByTestId('detail-panel')).toBeVisible()

  // Panel title should show 'Sheet' (not 'References' or a multi-select count)
  await expect(page.getByTestId('detail-panel-title')).toContainText('Sheet')
})

// E2E-11: Detail panel shows workload metrics
test('E2E-11: detail panel shows workload metrics', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const firstNode = page.getByTestId('sheet-node').first()
  await waitForDetailPanel(page, firstNode)

  // Workload metrics grid should be visible (only shows for nodes with workload data)
  // cross-sheet.xlsx has formulas, so workload is non-null
  await expect(page.getByTestId('workload-metrics')).toBeVisible()

  // At least one metric label should be visible ('formulas' is always shown)
  await expect(page.getByTestId('workload-metrics')).toContainText('formulas')
})

// E2E-12: Clicking an edge opens the detail panel in References mode.
// We click the wide invisible hit path that WeightedEdge renders for hover —
// it's the only stroke wide enough to hit reliably across browsers.
test('E2E-12: clicking an edge opens detail panel with Selected link header', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  // Wait for an edge to render, then give layout a frame to settle so React
  // Flow's click handler is wired up before we hit it.
  const edgeGroup = page.locator('.react-flow__edge').first()
  await edgeGroup.waitFor({ state: 'attached' })
  await page.waitForTimeout(200)

  await waitForDetailPanel(page, edgeGroup)
  await expect(page.getByTestId('detail-panel-title')).toContainText('Selected link')
})

test('E2E-31: multi-select panel close button dismisses reliably', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const nodes = page.getByTestId('sheet-node')
  await nodes.first().click()
  // Apply Shift atomically with the click — separate keyboard.down/up races
  // on Linux runners where the Shift release lands before the click registers.
  await nodes.nth(1).click({ modifiers: ['Shift'] })

  await expect(page.getByTestId('detail-panel-title')).toContainText('selected')
  await page.getByTestId('detail-panel-close').click()
  await expect(page.getByTestId('detail-panel')).toBeHidden()
})

test('E2E-32: pane click clears multi-select panel', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const nodes = page.getByTestId('sheet-node')
  await nodes.first().click()
  await nodes.nth(1).click({ modifiers: ['Shift'] })

  await expect(page.getByTestId('detail-panel-title')).toContainText('selected')
  // Empty canvas below the header and above the legend, clear of the sidebar and the pane.
  const pane = await page.locator('.react-flow__pane').boundingBox()
  await page.locator('.react-flow__pane').click({ position: { x: pane!.width / 2, y: pane!.height - 90 } })
  await expect(page.getByTestId('detail-panel')).toBeHidden()
})

// E2E-91: A link's tooltip opens for a moving pointer, not when the canvas slides a link under a resting one.
test('E2E-91: a link that slides under a resting pointer opens no tooltip', async ({ page }) => {
  await uploadFiles(page, ['models/three-statement/Drivers.xlsx', 'models/three-statement/Operating-Model.xlsx', 'models/three-statement/DCF-Valuation.xlsx', 'models/three-statement/Board-Pack.xlsx'])
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Cash Flow' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await page.waitForTimeout(600) // the columns slide into place, then the canvas fits them
  await waitForStill(page, '.react-flow__viewport')
  await waitForStill(page, '[data-testid="focus-label"]')
  await expect(page.getByTestId('link-tooltip')).toHaveCount(0)

  // Moving onto a link still opens it
  const point = await page.locator('path[pointer-events="stroke"]').evaluateAll((paths) => {
    for (const path of paths as SVGPathElement[]) {
      const matrix = path.getScreenCTM()!
      for (const part of [0.5, 0.3, 0.7]) {
        const { x, y } = path.getPointAtLength(path.getTotalLength() * part).matrixTransform(matrix)
        if (document.elementFromPoint(x, y) === path) return { x, y }
      }
    }
    return null
  })
  expect(point).not.toBeNull()
  await page.mouse.move(point!.x - 3, point!.y)
  await page.mouse.move(point!.x, point!.y)
  await expect(page.getByTestId('link-tooltip')).toBeVisible()
  await page.waitForTimeout(200) // the count that appears on the link must not take the pointer from it
  await expect(page.getByTestId('link-tooltip')).toBeVisible()
})

// E2E-117: The same for sheets: one that stops under a resting pointer stays closed until the pointer moves.
test('E2E-117: a sheet that slides under a resting pointer opens no peek', async ({ page }) => {
  await uploadFiles(page, ['models/annual-budget/Actuals-FY2026.xlsx'])
  await waitForNodes(page)
  const settled = async () => {
    await page.waitForTimeout(600) // the sheets slide into place, then the canvas fits them
    await waitForStill(page, '.react-flow__viewport')
  }
  const may = page.getByTestId('sheet-node').filter({ hasText: 'May' })
  const focusButton = page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' })
  await page.getByTestId('sheet-node').filter({ hasText: 'GL Export' }).click()
  await focusButton.click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await settled()
  const { x, y, width, height } = (await may.boundingBox())!
  await page.keyboard.press('Escape')
  await settled()

  // Rest where May will be, then focus again from the keyboard
  await page.mouse.move(x + width / 2, y + height / 2)
  await focusButton.press('Enter')
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await settled()
  expect(Math.abs((await may.boundingBox())!.y - y)).toBeLessThan(2)
  await expect(page.getByTestId('sheet-peek')).toHaveCount(0)

  await page.mouse.move(x + width / 2 + 3, y + height / 2)
  await expect(page.getByTestId('sheet-peek')).toContainText('May')
})

// E2E-107: The count beside a linked sheet opens that link, with its formulas
test("E2E-107: a linked sheet's count opens the link and its formulas", async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  await waitForDetailPanel(page, page.getByTestId('sheet-node').filter({ hasText: 'Sheet1' }))
  await page.getByTestId('open-link').first().click()
  await expect(page.getByTestId('edge-title')).toHaveText('Sheet1 reads Sheet2')
  await expect(page.getByTestId('link-formula')).toContainText(['Sheet2!'])
  // The canvas shows the link as picked, not the sheet
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1)
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0)

  await page.getByTestId('detail-panel-close').click()
  await expect(page.getByTestId('stats-panel')).toBeVisible()
})

// E2E-109: A link whose kind is filtered out still opens from a sheet's details, and is drawn while it is picked
test('E2E-109: a filtered link opens from a sheet and shows while it is picked', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  await page.getByRole('button', { name: /^Cross-sheet/ }).click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(0)

  await waitForDetailPanel(page, page.getByTestId('sheet-node').filter({ hasText: 'Sheet1' }))
  await page.getByTestId('open-link').first().click()
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1)
  await expect(page.getByTestId('edge-title')).toHaveText('Sheet1 reads Sheet2')
  await page.getByTestId('detail-panel-close').click()
  await expect(page.locator('.react-flow__edge')).toHaveCount(0)
})

// E2E-122: A dashboard has no formulas; its charts and PivotTables are what it reads through.
test('E2E-122: a dashboard links to what its charts read, and the link names them', async ({ page }) => {
  await page.locator('input[type="file"]').setInputFiles([{ name: 'Sales.xlsx', mimeType: 'application/octet-stream', buffer: dashboardBytes() }])
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Dashboard' }).click()
  const panel = page.getByTestId('detail-panel')
  await expect(panel).toContainText('Reads from (3)')
  await panel.getByRole('button', { name: /linking Sales Data/ }).click()
  await expect(page.getByTestId('edge-title')).toHaveText('Dashboard reads Sales Data')
  const formulas = page.getByTestId('link-formulas')
  await expect(formulas).toContainText('Read by')
  await expect(formulas).toContainText('Chart “Revenue & cost” at F2')
  await expect(formulas).toContainText('PivotTable “ByMonth” at A20')
})

// E2E-131: A table filled by Power Query has no formulas; its sheet links to what the query reads.
test('E2E-131: a sheet links to what its Power Query reads, and the link names the query', async ({ page }) => {
  await page.locator('input[type="file"]').setInputFiles([reportBook(), ledgerBook()].map((book) => ({ name: book.file, mimeType: 'application/octet-stream', buffer: bytesOf(book) })))
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Summary' }).click()
  const panel = page.getByTestId('detail-panel')
  await expect(panel).toContainText('Reads from (5)')
  await expect(panel).toContainText('Rates.accdb')
  await panel.getByRole('button', { name: /linking Lines/ }).click()
  await expect(page.getByTestId('edge-title')).toHaveText('Summary reads Lines')
  await expect(page.getByTestId('link-formulas')).toContainText('Power Query “Summary” at B3')
  await expect(page.getByTestId('link-formulas')).toContainText('the whole sheet')
})
