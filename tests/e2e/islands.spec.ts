import { test, expect } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { Book } from '../fixtures/models/xlsx-writer'
import { addQueries, bytesOf } from '../fixtures/power-query/books'
import { fixturePath, openViewOptions, uploadFiles, waitForNodes, waitForStill } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// E2E-50: Sheets are grouped in one island per workbook, external files dashed apart.
test('E2E-50: each workbook gets an island', async ({ page }) => {
  await uploadFiles(page, ['cross-sheet.xlsx', 'external-ref.xlsx'])
  await waitForNodes(page)
  await expect(page.getByTestId('island').filter({ hasText: 'cross-sheet.xlsx' })).toContainText('2 sheets')
  await expect(page.getByTestId('island').filter({ hasText: 'external-ref.xlsx' })).toContainText('1 sheet')
  await expect(page.getByTestId('island').filter({ hasText: 'not loaded' })).toHaveCount(1)
})

// E2E-135: Many files that aren't loaded share an island, so the workbook's own sheets stay readable.
test('E2E-135: files not loaded share one island', async ({ page }) => {
  await uploadFiles(page, ['many-externals.xlsx'])
  await waitForNodes(page)
  await expect(page.getByTestId('island')).toHaveCount(2)
  await expect(page.getByTestId('island').filter({ hasText: 'Files not loaded' })).toContainText('25 files')
  await waitForStill(page, '[data-testid="sheet-node"]')
  expect((await page.getByTestId('sheet-node').filter({ hasText: 'Dashboard' }).boundingBox())!.width).toBeGreaterThan(100)

  await page.getByTestId('sheet-node').filter({ hasText: 'External25' }).click()
  await expect(page.getByTestId('sheet-card')).toContainText('External25.xlsx')
  await expect(page.getByTestId('detail-panel')).toContainText('File not loaded')
})

// E2E-136: A folder that Power Query combines is drawn as one, with its place in the details.
test('E2E-136: a query’s folder is drawn as a folder', async ({ page }) => {
  const book = new Book('Group TB.xlsx')
  book.sheet('All packs').table({ topLeft: 'A1', name: 'All', columns: ['Entity'], rows: [['UK']] })
  addQueries(book, 'section Section1; shared Packs = Folder.Files("C:\\Finance\\Packs");', ['Packs'], { table1: 'Packs' })
  await page.locator('input[type="file"]').first().setInputFiles({ name: book.file, mimeType: 'application/octet-stream', buffer: bytesOf(book) })
  await waitForNodes(page)
  await expect(page.getByTestId('island').filter({ hasText: 'folder' })).toHaveText('Packsfolder')

  await page.getByTestId('sheet-node').filter({ hasText: /^Packs/ }).click()
  await expect(page.getByTestId('detail-panel')).toContainText('C:\\Finance\\Packs')
  await expect(page.getByTestId('detail-panel')).not.toContainText('Hide workbook')
})

// E2E-51: Hover peeks at a sheet; clicking opens its card, and Close shuts it.
test('E2E-51: hover peeks, click opens the card, Close closes it', async ({ page }) => {
  await uploadFiles(page, ['cross-sheet.xlsx'])
  await waitForNodes(page)
  const node = page.getByTestId('sheet-node').filter({ hasText: 'Sheet1' })

  await node.hover()
  await expect(page.getByTestId('sheet-peek')).toContainText('Click for details')

  await node.click()
  const card = page.getByTestId('sheet-card')
  await expect(card).toContainText('cross-sheet.xlsx')
  await expect(page.getByTestId('detail-panel')).toBeVisible()

  await card.getByRole('button', { name: 'Close' }).click()
  await expect(card).toBeHidden()
  await expect(page.getByTestId('stats-panel')).toBeVisible()
})

// E2E-53: Focus lines up what feeds a sheet and what reads from it; Back and Exit focus undo it.
test('E2E-53: focus columns, Back and Exit focus', async ({ page }) => {
  await uploadFiles(page, ['finance-model.xlsx'])
  await waitForNodes(page)
  const sheet = (name: string) => page.getByTestId('sheet-node').filter({ hasText: name }).first()
  const bar = page.getByTestId('focus-panel')

  await sheet('Balance').click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(bar).toContainText('Focused on Balance')
  await expect(page.getByTestId('focus-label')).toHaveText(['Feeds it', 'Reads from it'])
  await expect(page.getByTestId('island')).toHaveCount(0)

  await sheet('CashFlow').click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(bar).toContainText('Focused on CashFlow')

  await page.getByTestId('focus-back').click()
  await expect(bar).toContainText('Focused on Balance')

  await bar.getByRole('button', { name: 'Exit focus' }).click()
  await expect(bar).toBeHidden()
  await expect(page.getByTestId('island').first()).toBeVisible()

  // Escape leaves focus too.
  await sheet('Balance').click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(bar).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bar).toBeHidden()
})

// E2E-54: picking a layout while focused leaves focus and lays the whole graph out again.
test('E2E-54: Reset during focus returns to islands', async ({ page }) => {
  await uploadFiles(page, ['finance-model.xlsx'])
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Balance' }).first().click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-panel')).toBeVisible()
  await expect(page.getByTestId('island')).toHaveCount(0)

  await page.getByTestId('reorganize').click()
  await page.getByTestId('layout-reset').click()
  await expect(page.getByTestId('focus-panel')).toBeHidden()
  await expect(page.getByTestId('focus-label')).toHaveCount(0)
  await expect(page.getByTestId('island').first()).toBeVisible()
})

// E2E-63: Focus shows the longest chain through the sheet; clicking a step focuses it.
test('E2E-63: focus chain strip', async ({ page }) => {
  await uploadFiles(page, ['finance-model.xlsx'])
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Balance' }).first().click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()

  const strip = page.getByTestId('focus-chain')
  await expect(strip).toContainText('Longest chain through Balance')
  await expect(strip.locator('[aria-current="step"]')).toHaveText('Balance')
  const steps = strip.getByTestId('focus-chain-step')
  expect(await steps.count()).toBeGreaterThanOrEqual(2)

  const other = steps.filter({ hasNotText: 'Balance' }).first()
  const name = (await other.textContent())!
  await other.click()
  await expect(page.getByTestId('focus-panel')).toContainText(`Focused on ${name}`)
  await expect(strip.locator('[aria-current="step"]')).toHaveText(name)
})

// E2E-65: On a busy graph links rest faint; hovering a sheet lights its own links and fades the rest.
test('E2E-65: busy graph links rest faint and light up on hover', async ({ page }) => {
  const dir = 'models/three-statement/'
  await uploadFiles(page, ['Board-Pack.xlsx', 'DCF-Valuation.xlsx', 'Drivers.xlsx', 'Operating-Model.xlsx'].map((f) => dir + f))
  await waitForNodes(page)
  const opacities = () => page.locator('.react-flow__edge-path').evaluateAll((paths) => paths.map((p) => (p as SVGPathElement).style.opacity))

  await expect.poll(async () => new Set(await opacities())).toEqual(new Set(['0.7']))

  await page.getByTestId('sheet-node').filter({ hasText: 'DCF' }).first().hover()
  await expect.poll(async () => (await opacities()).filter((o) => o === '1').length).toBeGreaterThan(0)
  const after = await opacities()
  expect(after.every((o) => o === '1' || o === '0.12')).toBe(true)

  await page.mouse.move(5, 890)
  await expect.poll(async () => new Set(await opacities())).toEqual(new Set(['0.7']))
})

// E2E-72: The first fit centers the graph in the space the sidebar and the Statistics
// pane leave free, not in the whole window (where it would hug the pane).
test('E2E-72: the graph is centered between the sidebar and the Statistics pane', async ({ page }) => {
  await uploadFiles(page, ['cross-sheet.xlsx'])
  await waitForNodes(page)
  await expect(page.getByTestId('stats-panel')).toBeVisible()
  // Closing the sidebar widens the free canvas and refits to it.
  const sidebar = page.getByTestId('sidebar-toggle')
  if ((await sidebar.getAttribute('aria-expanded')) === 'true') await sidebar.click()
  await page.waitForTimeout(800)
  const island = (await page.getByTestId('island').first().boundingBox())!
  // The filter row starts where the free canvas does; the pane's card ends it.
  const freeLeft = (await page.getByRole('button', { name: /^Cross-sheet/ }).first().boundingBox())!.x
  const freeRight = await page.getByTestId('stats-panel').evaluate((el) => {
    let card: Element | null = el
    while (card && card.getBoundingClientRect().width < 280) card = card.parentElement
    return card!.getBoundingClientRect().left
  })
  const gapLeft = island.x - freeLeft
  const gapRight = freeRight - (island.x + island.width)
  expect(Math.abs(gapLeft - gapRight)).toBeLessThan(60)
})

// E2E-74: With auto-fit off, a graph loaded after Clear all is still fitted into view.
test('E2E-74: the first graph after Clear all is fitted even with auto-fit off', async ({ page }) => {
  await page.goto('/?fit=false')
  await uploadFiles(page, ['cross-sheet.xlsx'])
  await waitForNodes(page)
  await page.getByTestId('clear-all-files').click()
  await expect(page.getByTestId('sheet-node')).toHaveCount(0)
  await uploadFiles(page, ['external-ref.xlsx'])
  await waitForNodes(page)
  await page.waitForTimeout(500)
  const island = (await page.getByTestId('island').first().boundingBox())!
  const pane = (await page.getByTestId('stats-panel').boundingBox())!
  // Inside the window and clear of the Statistics pane.
  expect(island.x).toBeGreaterThan(0)
  expect(island.y).toBeGreaterThan(60)
  expect(island.x + island.width).toBeLessThan(pane.x)
})

// E2E-76: Fitting a big set of islands on a laptop screen fills the free canvas,
// with no wide empty band under the filter row.
test('E2E-76: a fitted graph starts just below the filter row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const fs = await import('node:fs')
  const dir = 'models/group-consolidation/'
  const files = fs.readdirSync(fixturePath(dir)).filter((f) => f.endsWith('.xlsx')).map((f) => dir + f)
  await uploadFiles(page, files)
  await waitForNodes(page)
  // With the sidebar closed the graph is short for the canvas, so it fits to the height
  const sidebar = page.getByTestId('sidebar-toggle')
  if ((await sidebar.getAttribute('aria-expanded')) === 'true') await sidebar.click()
  await page.waitForTimeout(1500)
  const filterBottom = await page.getByRole('group', { name: 'Link kinds' }).evaluate((el) => el.getBoundingClientRect().bottom)
  const top = Math.min(...await page.getByTestId('island').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top)))
  expect(top).toBeGreaterThan(filterBottom)
  expect(top - filterBottom).toBeLessThan(48)
})

// E2E-83: The island already names the workbook, so capsules on it show the sheet's name alone; Focus has no islands and tells repeats apart.
test('E2E-83: repeated sheet names say their file in Focus, not on islands', async ({ page }) => {
  await uploadFiles(page, ['Actuals-FY2026', 'Budget-FY2026', 'Variance-Report'].map((f) => `models/annual-budget/${f}.xlsx`))
  await waitForNodes(page)
  await expect(page.getByTestId('name-hint')).toHaveCount(0)
  await page.getByTestId('sheet-node').filter({ hasText: 'GL Export' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  const hint = page.getByTestId('name-hint').filter({ hasText: 'Actuals' }).first()
  await expect(hint).toBeVisible()
  // The file goes under the sheet's name, so neither squeezes the other
  // (measured in one go: the canvas is still sliding into place)
  const gap = await hint.evaluate((el) => {
    const name = el.parentElement!.querySelector('[data-testid="sheet-name"]')!
    return el.getBoundingClientRect().top - name.getBoundingClientRect().bottom
  })
  expect(gap).toBeGreaterThanOrEqual(-1)
})

// E2E-82: On a busy graph a hub's fan of links fades behind a count, and lights up on hover.
test('E2E-82: hub sheets wear a count chip until their links are wanted', async ({ page }) => {
  await uploadFiles(page, ['Actuals-FY2026', 'Budget-FY2026', 'Variance-Report'].map((f) => `models/annual-budget/${f}.xlsx`))
  await waitForNodes(page)
  const ledger = page.getByTestId('sheet-node').filter({ hasText: 'GL Export' })
  await expect(ledger.getByTestId('hub-chip')).toHaveAttribute('aria-label', 'Feeds 14 others')
  const link = page.locator('path.react-flow__edge-path[id="Actuals-FY2026.xlsx::GL Export->Actuals-FY2026.xlsx::Jan"]')
  await expect(link).toHaveCSS('opacity', '0.24')
  await ledger.hover()
  await expect(link).toHaveCSS('opacity', '1')
  await page.mouse.move(5, 400)
  await expect(link).toHaveCSS('opacity', '0.24')
  await openViewOptions(page)
  await page.getByTestId('hubs-toggle').click()
  await expect(page.getByTestId('hub-chip')).toHaveCount(0)
  await expect(link).toHaveCSS('opacity', '0.7')
  await expect(page).toHaveURL(/hubs=false/)
})

// E2E-81: Focus fits its columns between the focus bar and the longest-chain strip.
test('E2E-81: a focused sheet with many readers keeps them clear of the bars', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await uploadFiles(page, ['models/annual-budget/Actuals-FY2026.xlsx'])
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'GL Export' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await page.waitForTimeout(1200) // the columns slide into place, then the canvas fits them
  await waitForStill(page, '[data-testid="focus-label"]')
  const bar = (await page.getByTestId('focus-panel').boundingBox())!
  const strip = (await page.getByTestId('focus-chain').boundingBox())!
  const heading = (await page.getByTestId('focus-label').filter({ hasText: 'Reads from it' }).boundingBox())!
  expect(heading.y).toBeGreaterThan(bar.y + bar.height)
  const bottoms = await page.getByTestId('sheet-node').filter({ hasText: /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/ })
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom))
  expect(bottoms).toHaveLength(12)
  expect(Math.max(...bottoms)).toBeLessThan(strip.y)
})

// E2E-116: The first row of sheets that aren't connected shows above the longest-chain strip when there is room.
test("E2E-116: Focus shows the sheets that aren't connected", async ({ page }) => {
  await page.setViewportSize({ width: 1530, height: 720 })
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Cover' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await page.waitForTimeout(600) // the columns slide into place, then the canvas fits them
  await waitForStill(page, '[data-testid="focus-label"]')
  const bar = (await page.getByTestId('focus-panel').boundingBox())!
  const strip = (await page.getByTestId('focus-chain').boundingBox())!
  const [feeds, , parked] = await page.getByTestId('focus-label').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  expect(feeds.top).toBeGreaterThan(bar.y + bar.height)
  const firstRow = await page.getByTestId('sheet-node').evaluateAll((els, below) => {
    const tops = els.map((el) => el.getBoundingClientRect()).filter((r) => r.top > below)
    return Math.min(...tops.map((r) => r.bottom))
  }, parked.top)
  expect(firstRow).toBeLessThan(strip.y)
})

// E2E-84: Scrolling a matrix bigger than the window keeps the row and column names in view.
test('E2E-84: matrix headings stay in view while the cells scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const fs = await import('node:fs')
  const dir = 'models/group-consolidation/'
  await uploadFiles(page, fs.readdirSync(fixturePath(dir)).filter((f) => f.endsWith('.xlsx')).map((f) => dir + f))
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  const view = page.getByTestId('matrix-view')
  await view.evaluate((el) => el.scrollTo(400, 600))
  const panel = (await view.boundingBox())!
  const heads = (await page.getByTestId('matrix-heads').boundingBox())!
  expect(Math.abs(heads.y - panel.y)).toBeLessThan(4)
  const row = (await page.getByTestId('matrix-row').nth(40).boundingBox())!
  expect(row.x).toBeGreaterThanOrEqual(panel.x)
  expect(row.x).toBeLessThan(panel.x + 60)
})

// E2E-80: A file with a single column of sheets still shows its whole name inside its island.
test('E2E-80: island titles fit inside their islands', async ({ page }) => {
  const dir = 'real-world/cash-value-split/'
  const fs = await import('node:fs')
  await uploadFiles(page, fs.readdirSync(fixturePath(dir)).filter((f) => f.endsWith('.xlsx')).map((f) => dir + f))
  await waitForNodes(page)
  const titles = await page.getByTestId('island').evaluateAll((els) => els.map((el) => {
    const name = el.querySelector('[data-testid="island-name"]')!
    const note = el.querySelector('[data-testid="island-note"]')!.getBoundingClientRect()
    return { name: name.textContent, cut: name.scrollWidth > name.clientWidth, room: el.getBoundingClientRect().right - note.right }
  }))
  expect(titles).toHaveLength(3)
  for (const t of titles) {
    expect(t.cut, `${t.name} is cut off`).toBe(false)
    expect(t.room, `${t.name} runs past its island`).toBeGreaterThan(0)
  }
})

// E2E-86: Links arriving from an island above pass under the title, not through its letters.
test('E2E-86: links run under island titles', async ({ page }) => {
  await uploadFiles(page, ['Actuals-FY2026', 'Budget-FY2026', 'Variance-Report'].map((f) => `models/annual-budget/${f}.xlsx`))
  await waitForNodes(page)
  await page.addStyleTag({ content: '.react-flow__viewport * { pointer-events: all !important }' }) // so elementFromPoint sees what is drawn on top
  const title = page.getByTestId('island').filter({ hasText: 'Variance-Report.xlsx' }).getByTestId('island-name')
  const covered = await title.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const hits = []
    for (let x = box.left + 1; x < box.right; x++) hits.push(document.elementFromPoint(x, box.top + box.height / 2))
    return hits.filter((hit) => hit !== el).length
  })
  expect(covered).toBe(0)
})

// E2E-92: On a zoomed-out graph a sheet's peek and card keep a readable size, and a peek doesn't block the sheets it covers.
test('E2E-92: cards stay readable on a zoomed-out graph', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await uploadFiles(page, ['Actuals-FY2026', 'Budget-FY2026', 'Variance-Report'].map((f) => `models/annual-budget/${f}.xlsx`))
  await waitForNodes(page)
  await page.waitForTimeout(800)
  const sheet = (name: string) => page.locator(`.react-flow__node[data-id="Actuals-FY2026.xlsx::${name}"]`).getByTestId('sheet-node')
  expect((await sheet('Mar').boundingBox())!.width).toBeLessThan(120) // zoomed out to about half size

  const sep = (await sheet('Sep').boundingBox())!
  await sheet('Aug').hover()
  const peek = page.getByTestId('sheet-peek')
  await expect(peek).toContainText('Aug')
  expect((await peek.boundingBox())!.width).toBeGreaterThan(200)
  // Sep lies under Aug's peek, and can still be pointed at
  await page.mouse.move(sep.x + sep.width / 2, sep.y + sep.height / 2)
  await expect(peek).toContainText('Sep')

  await sheet('Mar').click()
  const card = page.getByTestId('sheet-card')
  await expect.poll(async () => (await card.boundingBox())!.width).toBeGreaterThan(200)
  await expect(sheet('Mar')).toHaveCSS('box-shadow', 'none') // its corners don't show around the card's
  await card.getByRole('button', { name: 'Close' }).click()
  await expect(card).toBeHidden()
})

// E2E-90: A name too long for one line of its capsule wraps instead of being cut.
test('E2E-90: long sheet names show in full on two lines', async ({ page }) => {
  await uploadFiles(page, ['models/three-statement/Operating-Model.xlsx', 'models/actuarial-reserving/Board-Exhibits.xlsx'])
  await waitForNodes(page)
  const names = await page.getByTestId('sheet-name').evaluateAll((els) => els.map((el) => {
    const capsule = el.closest('[data-testid="sheet-node"]')!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    // A line much shorter than the letters cuts the tails off g and y
    const style = getComputedStyle(el)
    const tails = parseFloat(style.lineHeight) / parseFloat(style.fontSize) >= 1.2
    return { name: el.textContent, tails, cut: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth, inside: box.top >= capsule.top && box.bottom <= capsule.bottom }
  }))
  expect(names.map((n) => n.name)).toContain("Shareholders' Equity")
  for (const n of names) {
    expect(n.cut, `${n.name} is cut off`).toBe(false)
    expect(n.tails, `${n.name} has no room for the tails of its letters`).toBe(true)
    expect(n.inside, `${n.name} leaves its capsule`).toBe(true)
  }
})

// E2E-94: A peek beside the pane opens to the left, so the pane doesn't cover it.
test('E2E-94: a peek near the pane stays clear of it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await uploadFiles(page, ['Actuals-FY2026', 'Budget-FY2026', 'Variance-Report'].map((f) => `models/annual-budget/${f}.xlsx`))
  await waitForNodes(page)
  await page.waitForTimeout(800)
  const pane = (await page.getByTestId('stats-panel').boundingBox())!
  const peek = page.getByTestId('sheet-peek')
  const sheet = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`).getByTestId('sheet-node')
  const last = (await sheet('Actuals-FY2026.xlsx::YTD').boundingBox())!
  await sheet('Actuals-FY2026.xlsx::YTD').hover()
  await expect(peek).toContainText('YTD')
  const box = (await peek.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(pane.x)
  expect(Math.abs(box.x + box.width - (last.x + last.width))).toBeLessThan(2) // it ends where the sheet ends
  // With room to the right it opens that way
  const first = (await sheet('Budget-FY2026.xlsx::Assumptions').boundingBox())!
  await sheet('Budget-FY2026.xlsx::Assumptions').hover()
  await expect(peek).toContainText('Assumptions')
  expect(Math.abs((await peek.boundingBox())!.x - first.x)).toBeLessThan(2)
})

// E2E-100: The open card of a focused sheet doesn't cover the counts on its links.
test('E2E-100: link counts stand clear of the open card', async ({ page }) => {
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Cost Drivers' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await expect(page.getByTestId('link-count')).toHaveText(['5', '42'], { useInnerText: true })
  await page.waitForTimeout(600) // the columns slide into place, then the canvas fits them
  await waitForStill(page, '.react-flow__viewport')
  const card = (await page.getByTestId('sheet-card').boundingBox())!
  for (const count of await page.getByTestId('link-count').all()) {
    const b = (await count.boundingBox())!
    expect(b.x + b.width <= card.x || b.x >= card.x + card.width).toBe(true)
  }
})

// E2E-121: The counts on a picked sheet's links cover neither each other nor a workbook's title.
test('E2E-121: link counts stand clear of each other and of titles', async ({ page }) => {
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  // Debt Schedule and Cash Flow read each other, so two of its links share one arc
  await page.getByTestId('sheet-node').filter({ hasText: 'Debt Schedule' }).click()
  await expect(page.getByTestId('sheet-card')).toBeVisible()
  const counts = page.getByTestId('link-count')
  await expect(counts).toHaveCount(9)
  await waitForStill(page, '.react-flow__viewport')
  const rects = (els: (Element | null)[]) => els.map((el) => el!.getBoundingClientRect().toJSON() as DOMRect)
  const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
  const titles = await page.getByTestId('island-name').locator('..').evaluateAll(rects)
  // A link to a sheet right beside the card can lie under it for its whole length, count and all
  const [card] = await page.getByTestId('sheet-card').evaluateAll(rects)
  const boxes = (await counts.evaluateAll(rects)).filter((box) => apart(box, card))
  expect(boxes.length).toBeGreaterThanOrEqual(6)
  boxes.forEach((box, i) => {
    for (const other of [...boxes.slice(i + 1), ...titles]) expect(apart(box, other)).toBe(true)
  })
})

// E2E-118: Focus's links enter the side of a sheet at its middle, and their counts stand clear of its name and of each other.
test('E2E-118: links in Focus run from side to side', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await uploadFiles(page, ['Assumptions', 'Claims-Data', 'Reserving-Model', 'Board-Exhibits'].map((name) => `models/actuarial-reserving/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Exposure' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await page.waitForTimeout(600) // the columns slide into place, then the canvas fits them
  await waitForStill(page, '[data-testid="focus-label"]')

  const readers = await page.getByTestId('sheet-node').filter({ hasText: /^(Paid Triangle|Incurred Triangle|Claim Counts|BF)/ })
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  expect(readers).toHaveLength(4)
  const ends = await page.locator('.react-flow__edge-path').evaluateAll((paths) => (paths as SVGPathElement[]).map((path) => {
    const { x, y } = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!)
    return { x, y }
  }))
  for (const r of readers) expect(ends.some((p) => Math.abs(p.x - r.left) < 3 && Math.abs(p.y - (r.top + r.height / 2)) < 3)).toBe(true)

  const counts = await page.getByTestId('link-count').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  expect(counts).toHaveLength(5)
  const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
  counts.forEach((c, i) => {
    for (const other of [...counts.slice(i + 1), ...readers]) expect(apart(c, other)).toBe(true)
  })
})

// E2E-124: Twenty-five sheets that feed one stand in lanes that keep them half as large again as one column would, and neither the links' counts nor the strip at the bottom cover any.
test('E2E-124: a long column in Focus splits into lanes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const dir = 'models/group-consolidation'
  await uploadFiles(page, readdirSync(fixturePath(dir)).filter((name) => name.endsWith('.xlsx')).map((name) => `${dir}/${name}`))
  await waitForNodes(page)
  await page.getByTestId('sheet-node').filter({ hasText: 'Eliminations' }).click()
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(page.getByTestId('focus-chain')).toBeVisible()
  await page.waitForTimeout(600) // the columns slide into place, then the canvas fits them
  await waitForStill(page, '[data-testid="focus-label"]')

  const rects = (id: string) => page.getByTestId(id).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  const [card] = await rects('sheet-card')
  const parkedTop = (await rects('focus-label')).at(-1)!.top
  const feeders = (await rects('sheet-node')).filter((r) => r.right < card.left && r.bottom < parkedTop)
  expect(feeders).toHaveLength(25)
  expect(Math.min(...feeders.map((r) => r.height))).toBeGreaterThan(20)
  const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
  const counts = await rects('link-count')
  expect(counts.length).toBeGreaterThan(20)
  counts.forEach((c, i) => {
    for (const other of [...counts.slice(i + 1), ...feeders]) expect(apart(c, other)).toBe(true)
  })
  const [strip] = await rects('focus-chain')
  for (const sheet of feeders) expect(sheet.bottom).toBeLessThan(strip.top)

  // Its links share one line per lane; pointing at a sheet's own stretch traces it to the end
  const lines = page.getByTestId('shared-line')
  expect(await lines.count()).toBe(feeders.length)
  const strokes = () => lines.evaluateAll((els) => [...new Set(els.map((el) => (el as SVGPathElement).style.stroke))])
  expect(await strokes()).toHaveLength(1)
  await page.mouse.move(counts[0].x + counts[0].width / 2, counts[0].y + counts[0].height / 2, { steps: 3 })
  await expect(page.getByTestId('link-tooltip')).toBeVisible()
  await expect(page.getByTestId('traced-line')).toHaveCount(1)
})

// E2E-101: The Matrix's first column name isn't cut by the corner it stands beside.
test('E2E-101: the first Matrix column shows its whole name', async ({ page }) => {
  await uploadFiles(page, ['Assumptions', 'Claims-Data', 'Reserving-Model', 'Board-Exhibits'].map((name) => `models/actuarial-reserving/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  const heads = page.getByTestId('matrix-heads')
  const corner = (await heads.locator('> div').last().boundingBox())!
  const first = (await page.getByTestId('matrix-col').first().boundingBox())!
  expect(first.x).toBeGreaterThanOrEqual(corner.x + corner.width - 0.5)
})

// E2E-104: Links between the same two workbooks run together until a sheet is hovered.
test('E2E-104: links between two workbooks are bundled at rest', async ({ page }) => {
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  await waitForStill(page, '.react-flow__viewport')
  const bundled = page.locator('path[data-bundled]')
  const atRest = await bundled.count()
  expect(atRest).toBeGreaterThan(10)

  // Hovering a sheet takes its own links out of their bundles
  const macro = page.getByTestId('sheet-node').filter({ hasText: 'Financing' })
  await macro.hover()
  await expect.poll(() => bundled.count()).toBeLessThan(atRest)

  // Pointing at a bundled link lights it, but not one that a selection has faded
  await page.mouse.move(2, 2)
  await expect(bundled).toHaveCount(atRest)
  const link = page.locator('.react-flow__edge').filter({ has: page.locator('path[data-bundled]') }).first()
  const opacity = () => link.locator('path[data-bundled]').evaluate((el) => Number((el as SVGPathElement).style.opacity))
  // Only a moving pointer hovers a link, and its ends are too thin to aim at reliably
  const point = () => link.locator('path').first().evaluate((el) => {
    const move = new MouseEvent('mousemove', { bubbles: true })
    Object.defineProperty(move, 'movementX', { value: 3 })
    el.dispatchEvent(move)
  })
  await point()
  await expect.poll(opacity).toBe(1)
  await macro.click()
  await point()
  await expect(page.locator('[data-testid="link-tooltip"]').first()).toBeVisible()
  expect(await opacity()).toBeLessThan(0.5)

  // Focus lays links out in columns, with no islands to run between
  await page.getByTestId('sheet-card').getByRole('button', { name: 'Focus' }).click()
  await expect(bundled).toHaveCount(0)
})

// E2E-120: A second sheet picked near the bottom moves clear of the legend, as the first does.
test('E2E-120: two picked sheets move clear of the legend', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await uploadFiles(page, ['Actuals-FY2026', 'Budget-FY2026', 'Variance-Report'].map((f) => `models/annual-budget/${f}.xlsx`))
  await waitForNodes(page)
  await waitForStill(page, '.react-flow__viewport')
  const legend = (await page.locator('.tg-legend').boundingBox())!
  const sheets = page.getByTestId('sheet-node')
  const boxes = await sheets.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
  const lowest = boxes.reduce((best, b, i) => (b.y > boxes[best].y ? i : best), 0)
  const upper = boxes.reduce((best, b, i) => (b.y < boxes[best].y ? i : best), 0)
  // Drag the graph down until the legend covers half of the lowest sheet
  await page.mouse.move(600, 180)
  await page.mouse.down()
  await page.mouse.move(600, 180 + legend.y - boxes[lowest].y - boxes[lowest].height / 2, { steps: 5 })
  await page.mouse.up()
  await sheets.nth(upper).click()
  await waitForStill(page, '.react-flow__viewport')
  const covered = (await sheets.nth(lowest).boundingBox())!
  expect(covered.y + covered.height).toBeGreaterThan(legend.y)
  await sheets.nth(lowest).click({ modifiers: ['Shift'], position: { x: 20, y: 3 } })
  await expect(page.getByTestId('sheet-card')).toBeHidden()
  await waitForStill(page, '.react-flow__viewport')
  const now = (await sheets.nth(lowest).boundingBox())!
  expect(now.y + now.height).toBeLessThanOrEqual(legend.y)

  // The same for a box drawn around it, once the box is done
  await page.keyboard.press('Escape')
  await page.mouse.move(600, 180)
  await page.mouse.down()
  await page.mouse.move(600, 180 + legend.y - now.y - now.height / 2, { steps: 5 })
  await page.mouse.up()
  const low = (await sheets.nth(lowest).boundingBox())!
  expect(low.y + low.height).toBeGreaterThan(legend.y)
  await page.keyboard.down('Shift')
  await page.mouse.move(low.x + low.width + 7, low.y - 3)
  await page.mouse.down()
  await page.mouse.move(low.x - 3, low.y + low.height + 3, { steps: 5 })
  expect((await sheets.nth(lowest).boundingBox())!.y).toBeCloseTo(low.y, 0)
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await expect(page.getByTestId('sheet-card')).toBeVisible()
  await waitForStill(page, '.react-flow__viewport')
  const boxed = (await sheets.nth(lowest).boundingBox())!
  expect(boxed.y + boxed.height).toBeLessThanOrEqual(legend.y)
})
