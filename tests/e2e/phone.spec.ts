import { test, expect, type Locator, type Page } from '@playwright/test'
import { uploadFiles, waitForNodes, waitForStill } from './helpers'

// A phone: narrow, and a first visit, so the sidebar starts closed.
test.use({ viewport: { width: 390, height: 780 }, storageState: { cookies: [], origins: [] } })

const MODEL = ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`)

async function box(locator: Locator) {
  const b = await locator.boundingBox()
  expect(b).not.toBeNull()
  return { left: b!.x, top: b!.y, right: b!.x + b!.width, bottom: b!.y + b!.height }
}

async function load(page: Page) {
  await page.goto('/')
  await uploadFiles(page, MODEL)
  await waitForNodes(page)
  await waitForStill(page, '.react-flow__viewport')
}

// E2E-97: At phone width nothing in the header overlaps or runs off the window
test('E2E-97: the header fits a phone', async ({ page }) => {
  await load(page)
  const parts = ['sidebar-toggle', 'view-graph', 'view-matrix', 'reorganize', 'cycle-warning-badge', 'theme-cycle', 'stats-toggle', 'problems-toggle', 'search-bar', 'filter-strip']
  const boxes = await Promise.all(parts.map((id) => box(page.getByTestId(id))))
  boxes.forEach((a, i) => {
    expect(a.left, parts[i]).toBeGreaterThanOrEqual(0)
    expect(a.right, parts[i]).toBeLessThanOrEqual(390)
    boxes.slice(i + 1).forEach((b, j) => {
      const apart = a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1
      expect(apart, `${parts[i]} and ${parts[i + 1 + j]}`).toBe(true)
    })
  })

  // Both menus open inside the window
  for (const [button, menu] of [['reorganize', page.getByRole('menu', { name: 'View options' })], ['cycle-warning-badge', page.getByTestId('cycle-warning-panel')]] as const) {
    await page.getByTestId(button).click()
    const m = await box(menu)
    expect(m.left).toBeGreaterThanOrEqual(0)
    expect(m.right).toBeLessThanOrEqual(390)
    await page.getByTestId(button).click()
  }
})

// E2E-98: On a phone the graph starts uncovered, and details open as a sheet along the bottom
test('E2E-98: the pane is a bottom sheet on a phone', async ({ page }) => {
  await load(page)
  const pane = page.getByRole('complementary', { name: /Statistics|Selection details/ })
  await expect(pane).toHaveCount(0)

  await page.getByTestId('stats-toggle').click()
  const stats = await box(pane)
  expect(stats.left).toBeLessThan(20)
  expect(stats.right).toBeGreaterThan(370)
  expect(stats.top).toBeGreaterThan(390)
  // The graph moves up into what is left
  await expect.poll(async () => Math.max(...await page.getByTestId('island').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom)))).toBeLessThanOrEqual(stats.top)
  await page.getByTestId('stats-toggle').click()
  await expect(pane).toHaveCount(0)

  // A picked sheet's card stays clear of its details
  await waitForStill(page, '.react-flow__viewport')
  await page.getByTestId('sheet-node').filter({ hasText: 'Dashboard' }).click()
  await waitForStill(page, '.react-flow__viewport')
  const card = await box(page.getByTestId('sheet-card'))
  expect(card.left).toBeGreaterThanOrEqual(0)
  expect(card.right).toBeLessThanOrEqual(390)
  expect(card.bottom).toBeLessThanOrEqual((await box(pane)).top)

  // Also after the window narrows under it
  await page.setViewportSize({ width: 320, height: 780 })
  await expect.poll(async () => (await box(page.getByTestId('sheet-card'))).right).toBeLessThanOrEqual(320)
})

// E2E-99: On a phone the sidebar covers the header, and a tap beside it closes it
test('E2E-99: tapping beside the sidebar closes it on a phone', async ({ page }) => {
  await load(page)
  const toggle = page.getByTestId('sidebar-toggle')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('sidebar-backdrop').click({ position: { x: 360, y: 400 } })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('sidebar-backdrop')).toHaveCount(0)
})

// E2E-103: A phone on its side is too short for a bottom sheet, so the pane opens on the right
test('E2E-103: a phone on its side keeps the pane beside the graph', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 360 })
  await load(page)
  await expect(page.getByTestId('search-bar')).toBeVisible()
  const search = await box(page.getByTestId('search-bar'))
  expect(search.right).toBeLessThanOrEqual(740)
  // Short of height, so the filters keep to one row and nothing lies over the graph below them
  const filters = await box(page.getByTestId('filter-strip'))
  expect(filters.bottom - filters.top).toBeLessThan(44)
  await expect(page.getByText('Hover a sheet to peek')).toHaveCount(0)
  const islands = await page.getByTestId('island').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  expect(Math.min(...islands.map((r) => r.top))).toBeGreaterThanOrEqual(filters.bottom - 1)
  expect(Math.max(...islands.map((r) => r.bottom)) - Math.min(...islands.map((r) => r.top))).toBeGreaterThan(180)

  const pane = page.getByRole('complementary', { name: 'Statistics' })
  await expect(pane).toHaveCount(0)
  await page.getByTestId('stats-toggle').click()
  expect((await box(pane)).left).toBeGreaterThan(400)
})

// E2E-106: On a phone workbooks stack upright, so the graph fills the tall canvas instead of a strip across it
test('E2E-106: the graph is laid out for a tall canvas on a phone', async ({ page }) => {
  await load(page)
  const islands = await page.getByTestId('island').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  const height = Math.max(...islands.map((r) => r.bottom)) - Math.min(...islands.map((r) => r.top))
  expect(height).toBeGreaterThan(400)
  const sheet = await box(page.getByTestId('sheet-node').first())
  expect(sheet.right - sheet.left).toBeGreaterThan(60)
})

// E2E-114: Sheets moved up under the title fade out, and the graph can still be dragged there
for (const [name, width, height] of [['a phone', 390, 780], ['a wide window', 1280, 720]] as const) {
  test(`E2E-114: the title stays readable over the graph on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await load(page)
    const title = await box(page.getByTestId('graph-subtitle'))
    const viewport = page.locator('.react-flow__viewport')
    const before = await viewport.getAttribute('style')
    // Drag from beside the title, where the fade lies over the canvas
    const y = title.top
    await page.mouse.move(title.right + 14, y)
    await page.mouse.down()
    await page.mouse.move(title.right + 14, y + 60, { steps: 4 })
    await page.mouse.up()
    await expect(viewport).not.toHaveAttribute('style', before!)

    // Bring a sheet under the title
    const sheet = await box(page.getByTestId('sheet-node').first())
    const from = { x: width / 2, y: height - 90 }
    for (let left = sheet.top - title.top; left > 1; left -= 300) {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x, from.y - Math.min(left, 300), { steps: 4 })
      await page.mouse.up()
    }
    await waitForStill(page, '.react-flow__viewport')
    const moved = await box(page.getByTestId('sheet-node').first())
    expect(moved.top).toBeLessThan(title.bottom)

    // The fade is over the sheets, solid down to the title's last line
    const fade = page.getByTestId('header-fade')
    const area = await box(fade)
    expect(area.top + (area.bottom - area.top) * 0.6).toBeGreaterThan(title.bottom)
    const above = await fade.evaluate((el) => Number(getComputedStyle(el).zIndex) > Number(getComputedStyle(document.querySelector('.react-flow')!).zIndex))
    expect(above).toBe(true)
  })
}

// E2E-132: Links cover much of a full canvas, so a drag that begins on one moves the canvas, and a click on it still opens it
test('E2E-132: the canvas can be dragged by a link', async ({ page }) => {
  await load(page)
  const viewport = page.locator('.react-flow__viewport')
  const place = () => viewport.evaluate((el) => { const { e, f } = new DOMMatrix(getComputedStyle(el).transform); return { x: e, y: f } })
  // A spot where a link is on top, clear of the header and of the sheets
  const on = await page.evaluate(() => {
    for (let y = 300; y < 640; y += 5) for (let x = 60; x < 330; x += 5) {
      const link = document.elementFromPoint(x, y)?.closest('.react-flow__edge')
      if (link) return { x, y }
    }
    return null
  })
  expect(on).not.toBeNull()
  const before = await place()
  await page.mouse.move(on!.x, on!.y)
  await page.mouse.down()
  await page.mouse.move(on!.x, on!.y + 80, { steps: 4 })
  await page.mouse.up()
  await waitForStill(page, '.react-flow__viewport')
  const after = await place()
  expect(after.x).toBeCloseTo(before.x, 0)
  expect(after.y).toBeCloseTo(before.y + 80, 0)
  await expect(page.getByTestId('detail-panel')).toHaveCount(0)

  await page.mouse.click(on!.x, on!.y + 80)
  await expect(page.getByTestId('detail-panel')).toBeVisible()
})
