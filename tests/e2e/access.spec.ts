import { test, expect } from '@playwright/test'
import { uploadFiles, waitForNodes, waitForDetailPanel, waitForStill } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// E2E-ACC-01: an Access front end, its back end and a linked workbook load as one graph
test('E2E-ACC-01: Access databases show tables, queries and their SQL', async ({ page }) => {
  await uploadFiles(page, [
    'access/claims-system/Claims_FE.accdb',
    'access/claims-system/Claims_BE.accdb',
    'models/actuarial-reserving/Claims-Data.xlsx',
  ])
  await waitForNodes(page)
  await expect(page.getByTestId('upload-error')).toHaveCount(0)

  const query = page.getByTestId('sheet-node').filter({ hasText: 'qupd_ReserveLoad' })
  await waitForDetailPanel(page, query)
  await expect(query.getByTestId('access-chip')).toHaveText('Update query')
  await expect(page.getByTestId('detail-panel-title')).toContainText('Update query')
  await expect(page.getByTestId('access-sql')).toContainText('UPDATE tblReserve INNER JOIN tmpClaimSummary')

  // An update query writes the table it changes: listed as Writes to, not as what it feeds
  const panel = page.getByTestId('detail-panel')
  await expect(panel).toContainText('Writes to (1)')
  await expect(panel).toContainText('Reads (')
  await expect(panel).not.toContainText('Feeds (')
})

// E2E-119: Details of an object at the bottom open upwards, clear of the legend, which speaks of objects.
test('E2E-119: a peek at the bottom stays clear of the legend', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await uploadFiles(page, ['access/claims-system/Claims_FE.accdb', 'access/claims-system/Claims_BE.accdb'])
  await waitForNodes(page)
  await expect(page.getByTestId('legend')).toContainText('Hover an object to peek')
  await waitForStill(page, '.react-flow__viewport')
  await page.getByTestId('sheet-node').filter({ hasText: 'ClaimsHistory' }).hover()
  const peek = page.getByTestId('sheet-peek')
  await expect(peek).toContainText('Not loaded · written by 1')
  const card = (await peek.boundingBox())!
  expect(card.y + card.height).toBeLessThan((await page.getByTestId('legend').boundingBox())!.y)
})
