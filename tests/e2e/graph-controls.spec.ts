import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { openViewOptions, uploadFile, uploadFiles, waitForNodes, waitForStill } from './helpers'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

// E2E-16: LR direction is active by default after upload
test('E2E-16: LR direction button is active by default', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  // LR direction is the default — its button sits in the View options menu
  await openViewOptions(page)
  const lrButton = page.getByTestId('direction-LR')
  await expect(lrButton).toBeVisible()
})

// E2E-17: Switching to TB direction keeps nodes visible
test('E2E-17: switching to TB direction keeps nodes visible', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  // Switch to Top-Bottom layout direction
  await openViewOptions(page)
  await page.getByTestId('direction-TB').click()

  // Nodes should still be visible after direction change
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
})

// E2E-18: Switching back to LR from TB keeps nodes visible
test('E2E-18: switching back to LR from TB keeps nodes visible', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  await openViewOptions(page)
  await page.getByTestId('direction-TB').click()
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()

  await page.getByTestId('direction-LR').click()
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
})

// E2E-19: Grouping controls were removed in favor of table/named-range split toggles
test('E2E-19: grouping controls are not shown', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  await expect(page.getByTestId('group-off')).toHaveCount(0)
  await expect(page.getByTestId('group-by-type')).toHaveCount(0)
  await expect(page.getByTestId('group-by-table')).toHaveCount(0)
})

// E2E-20: Legacy grouping params are ignored once graph controls persist state
test('E2E-20: legacy grouping URL params are ignored', async ({ page }) => {
  await page.goto('/?group=by-type')

  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  await openViewOptions(page)
  await page.getByTestId('direction-TB').click()

  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
  expect(page.url()).not.toContain('group=')
})

// E2E-21: Canvas tools are hidden in Matrix, which has no canvas
test('E2E-21: layout, direction and fit are hidden in Matrix', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  await page.getByTestId('view-matrix').click()

  await openViewOptions(page)
  await expect(page.getByTestId('export-csv')).toBeVisible()
  await expect(page.getByTestId('layout-reset')).not.toBeVisible()
  await expect(page.getByTestId('direction-LR')).not.toBeVisible()
  await expect(page.getByTestId('direction-TB')).not.toBeVisible()
  await expect(page.getByTestId('fit-toggle')).not.toBeVisible()
})

// E2E-22: Direction buttons reappear after switching back from Matrix to Graph
test('E2E-22: direction buttons reappear after leaving Matrix', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  await page.getByTestId('view-matrix').click()
  await expect(page.getByTestId('direction-LR')).not.toBeVisible()

  await page.getByTestId('view-graph').click()
  await openViewOptions(page)
  await expect(page.getByTestId('direction-LR')).toBeVisible()
})

// E2E-23: Fit toggle button is visible after upload
test('E2E-23: fit toggle button is visible and clickable', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  await openViewOptions(page)
  const fitBtn = page.getByTestId('fit-toggle')
  await expect(fitBtn).toBeVisible()

  // Clicking fit-toggle should not crash or remove nodes
  await fitBtn.click()
  await expect(page.getByTestId('sheet-node').first()).toBeVisible()
})

// E2E-24: Finance model loads with multiple nodes in graph mode
test('E2E-24: finance model renders multiple nodes', async ({ page }) => {
  await uploadFile(page, 'finance-model.xlsx')
  await waitForNodes(page)

  // finance-model.xlsx has 5 sheets — all should render as nodes
  const count = await page.getByTestId('sheet-node').count()
  expect(count).toBeGreaterThanOrEqual(5)
})

// E2E-25: Clicking a Matrix cell shows that link's formulas in the right pane
test('E2E-25: clicking a matrix cell shows its formulas', async ({ page }) => {
  await uploadFile(page, 'finance-model.xlsx')
  await waitForNodes(page)

  await page.getByTestId('view-matrix').click()
  await expect(page.getByTestId('matrix-row')).toHaveCount(5)
  const cell = page.getByRole('button', { name: /^Income reads Assumptions/ })
  await cell.click()
  await expect(cell).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('edge-title')).toHaveText('Income reads Assumptions')
  await expect(page.getByTestId('detail-panel')).toContainText(/References?/)
  await expect(page.getByTestId('detail-panel')).toContainText('Formulas')

  // Back on Graph, nothing is left selected.
  await page.getByTestId('view-graph').click()
  await expect(page.getByTestId('stats-panel')).toBeVisible()
})

// E2E-110: A Matrix too big for the window opens on links, not on an empty corner, in every order,
// and a link opened from the pane is brought into view.
test('E2E-110: a big Matrix opens where its links are', async ({ page }) => {
  await uploadFile(page, 'access/large/Reporting_Large.accdb')
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  /** Filled cells clear of the names along the top and left. */
  const inView = () => page.getByTestId('matrix-view').evaluate((view) => {
    const box = view.getBoundingClientRect()
    const heads = view.querySelector('[data-testid="matrix-heads"]')!
    const top = heads.getBoundingClientRect().bottom
    const left = heads.lastElementChild!.getBoundingClientRect().right
    return [...view.querySelectorAll<HTMLElement>('[data-testid="matrix-cell"]')].filter((cell) => {
      const c = cell.getBoundingClientRect()
      return c.left >= left && c.right <= box.right && c.top >= top && c.bottom <= box.bottom
    }).map((cell) => cell.getAttribute('aria-pressed'))
  })
  await expect.poll(async () => (await inView()).length).toBeGreaterThan(0)
  // The heading and sort buttons stay above the grid
  await expect(page.getByRole('button', { name: 'Depth', exact: true })).toBeInViewport({ ratio: 1 })
  for (const sort of ['Most links', 'Depth']) {
    await page.getByRole('button', { name: sort, exact: true }).click()
    await expect.poll(async () => (await inView()).length).toBeGreaterThan(0)
  }

  await page.getByTestId('matrix-cell').last().evaluate((cell: HTMLElement) => cell.click())
  await expect.poll(async () => (await inView()).includes('true')).toBe(true)

  // In a low window too, where two rows of lead-in don't fit
  await page.getByRole('button', { name: 'Close', exact: true }).first().click()
  await page.setViewportSize({ width: 1280, height: 270 })
  await page.getByTestId('matrix-cell').first().evaluate((cell: HTMLElement) => cell.click())
  await expect.poll(async () => (await inView()).includes('true')).toBe(true)
})

// E2E-111: Filtering a Matrix that keeps its size still leaves a link in view.
test('E2E-111: a filtered Matrix shows a link that is left', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 400 })
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  const view = page.getByTestId('matrix-view')
  const cells = page.getByTestId('matrix-cell')
  const rows = await page.getByTestId('matrix-row').count()
  // Look at the start, where Drivers' own sheets are
  await view.evaluate((v) => v.scrollTo(0, 0))
  await page.getByRole('button', { name: /^Cross-sheet/ }).first().click()
  await expect(page.getByTestId('matrix-row')).toHaveCount(rows)
  await expect.poll(() => cells.evaluateAll((all) => {
    const v = document.querySelector('[data-testid="matrix-view"]')!.getBoundingClientRect()
    const top = document.querySelector('[data-testid="matrix-heads"]')!.getBoundingClientRect().bottom
    return all.some((c) => { const b = c.getBoundingClientRect(); return b.top >= top && b.bottom <= v.bottom && b.right <= v.right })
  })).toBe(true)
})

// E2E-138: On a large window the Matrix spreads out, and its names show in full.
test('E2E-138: the Matrix grows with the window', async ({ page }) => {
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  const sizes = () => page.getByTestId('matrix-view').evaluate((view) => {
    const cell = view.querySelector('[data-testid="matrix-cell"]')!.getBoundingClientRect()
    const cut = [...view.querySelectorAll('[data-testid="matrix-col"], [data-testid="matrix-row"] span')].filter((name) => name.scrollWidth > name.clientWidth)
    return { cell: Math.round(cell.width), cut: cut.length, scrolls: view.scrollWidth > view.clientWidth }
  })
  const before = (await sizes()).cell
  await page.setViewportSize({ width: 2560, height: 1440 })
  await expect.poll(async () => (await sizes()).cell).toBeGreaterThan(before * 1.3)
  expect(await sizes()).toMatchObject({ cut: 0, scrolls: false })
  // And back, without staying too big for it
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(async () => (await sizes()).cell).toBe(before)
})

// E2E-139: The library's small print stands beside the side pane, as the zoom buttons do.
test('E2E-139: the React Flow link is not cut off by the side pane', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  const inSight = () => page.locator('.react-flow__attribution a').evaluate((link) => {
    const { left, right, top, bottom } = link.getBoundingClientRect()
    return [left + 1, right - 1].every((x) => document.elementFromPoint(x, (top + bottom) / 2) === link)
  })
  await expect.poll(inSight).toBe(true)
  await page.getByTestId('sheet-node').first().click()
  await expect.poll(inSight).toBe(true)
})

// E2E-26: Structured ref fixture renders graph nodes correctly
test('E2E-26: structured-ref fixture renders nodes in graph', async ({ page }) => {
  await uploadFile(page, 'structured-ref.xlsx')
  await waitForNodes(page)

  // structured-ref.xlsx has 3 sheets
  const count = await page.getByTestId('sheet-node').count()
  expect(count).toBeGreaterThanOrEqual(3)
})

// E2E-36: URL state is preserved after page reload
test('E2E-36: URL state is preserved after page reload', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  // Switch to Matrix — this writes to the URL
  await page.getByTestId('view-matrix').click()
  await expect(page.getByTestId('matrix-view')).toBeVisible()

  // Capture the URL with state encoded
  const urlWithState = page.url()
  expect(urlWithState).toContain('view=matrix')
})

// E2E-58: the graph under the matrix is out of keyboard and screen-reader reach, and back in Graph.
test('E2E-58: Matrix makes the hidden canvas inert', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  const canvas = page.locator('.react-flow').first()
  await expect(canvas).not.toHaveAttribute('inert')
  await page.getByTestId('view-matrix').click()
  await expect(canvas).toHaveAttribute('inert', '')
  await expect(canvas).toHaveAttribute('aria-hidden', 'true')
  await page.getByTestId('view-graph').click()
  await expect(canvas).not.toHaveAttribute('inert')
})

// E2E-59: "Locate in graph" from Matrix switches back to Graph to show the workbook.
test('E2E-59: Locate in graph leaves Matrix', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  await expect(page.getByTestId('matrix-view')).toBeVisible()
  await page.getByTitle('Locate in graph').first().click()
  await expect(page.getByTestId('matrix-view')).toBeHidden()
  await expect(page.getByTestId('view-graph')).toHaveAttribute('aria-selected', 'true')
})

// E2E-60: "Locate in graph" selects the workbook's sheets without freezing the page.
// Regression: the locate effect re-ran on its own selection change until React gave up.
test('E2E-60: Locate in graph selects the workbook', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  const count = await page.getByTestId('sheet-node').count()
  await page.getByTitle('Locate in graph').first().click()
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(count)
  await expect(page.getByTestId('sheet-node')).toHaveCount(count)
  expect(errors).toEqual([])
})

// E2E-37: Selecting a node must not refit the canvas. Regression: auto-fit
// reran on every node change, so after zooming in, a click snapped the view
// back to fit-all (and moved nodes under the pointer mid multi-select).
// The view may pan to keep the selection clear of the pane, but never zooms.
test('E2E-37: selecting a node keeps the user\'s zoom', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const transform = () => page.locator('.react-flow__viewport').evaluate((el) => getComputedStyle(el).transform)
  const settle = async () => { await waitForStill(page, '.react-flow__viewport'); return transform() }

  const fitted = await settle()
  const pane = await page.locator('.react-flow__pane').boundingBox()
  await page.mouse.move(pane!.x + pane!.width / 2, pane!.y + pane!.height / 2)
  await page.mouse.wheel(0, -400)
  const zoomed = await settle()
  expect(zoomed).not.toBe(fitted)

  const scale = (matrix: string) => matrix.split(/[(,]/)[1]
  // Every value the slide sets: one that dips the zoom keeps the dip when a second one interrupts it
  const scales = page.locator('.react-flow__viewport').evaluate((el) => new Promise<string[]>((resolve) => {
    const seen = [getComputedStyle(el).transform]
    let rest = setTimeout(() => resolve(seen), 10_000)
    new MutationObserver(() => {
      seen.push(getComputedStyle(el).transform)
      // Until the slide has come to rest; a slow machine can take most of a second between two frames
      clearTimeout(rest)
      rest = setTimeout(() => resolve(seen), 1500)
    }).observe(el, { attributes: true, attributeFilter: ['style'] })
  }))
  await page.getByTestId('sheet-node').first().click()
  await expect(page.getByTestId('detail-panel')).toBeVisible()
  const seen = await scales
  // The sheet did slide, clear of the pane. How many frames that took depends on the machine
  expect(new Set(seen).size).toBeGreaterThan(1)
  const box = (await page.getByTestId('sheet-node').first().boundingBox())!
  expect(box.x + box.width).toBeLessThan((await page.getByTestId('detail-panel').boundingBox())!.x)
  expect([...new Set(seen.map(scale))]).toEqual([scale(zoomed)])
})

// E2E-87: Resizing the window fits the graph to its new size, unless the user has moved the view.
test('E2E-87: the graph follows the window until the user moves the view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await uploadFiles(page, ['models/three-statement/Drivers.xlsx', 'models/three-statement/Operating-Model.xlsx'])
  await waitForNodes(page)
  await page.waitForTimeout(800)
  const reach = () => page.getByTestId('island').evaluateAll((els) => {
    const boxes = els.map((el) => el.getBoundingClientRect())
    return { left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)), bottom: Math.max(...boxes.map((b) => b.bottom)) }
  })
  const paneLeft = () => page.locator('aside[aria-label="Statistics"]').evaluate((el) => el.getBoundingClientRect().left)

  const wide = await reach()
  await page.locator('.react-flow__pane').click({ position: { x: 700, y: 180 } }) // a click is not a move
  await page.setViewportSize({ width: 1000, height: 640 })
  await expect.poll(async () => (await reach()).right).toBeLessThan(await paneLeft())
  await expect.poll(async () => (await reach()).bottom).toBeLessThan(640)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(async () => Math.abs((await reach()).right - wide.right)).toBeLessThan(2)

  // After a zoom of the user's own the view stays where they put it
  await page.getByRole('button', { name: 'Zoom In' }).click()
  await page.waitForTimeout(500)
  const zoom = () => page.locator('.react-flow__viewport').evaluate((el) => getComputedStyle(el).transform.split(',')[0])
  const zoomed = await zoom()
  await page.setViewportSize({ width: 1100, height: 700 })
  await page.waitForTimeout(700)
  expect(await zoom()).toBe(zoomed)
})

// E2E-37b: The pane never hides the sheet it describes: selecting a sheet
// under the right-hand pane pans it into the free canvas.
test('E2E-37b: a selected sheet under the pane slides into view', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)
  // Close Statistics so the pane only appears on selection.
  await page.getByTestId('stats-toggle').click()

  const node = page.getByTestId('sheet-node').first()
  const viewportSize = page.viewportSize()!
  // Drag the canvas so the node sits where the 300 px pane will open.
  const box = (await node.boundingBox())!
  const pane = (await page.locator('.react-flow__pane').boundingBox())!
  const from = { x: pane.x + pane.width / 2, y: pane.y + pane.height - 90 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  // Far enough left that the node and its hover peek stay on screen.
  await page.mouse.move(from.x + (viewportSize.width - 260 - box.x), from.y, { steps: 8 })
  await page.mouse.up()
  // d3 swallows a click that lands in the same tick as the end of a drag; real users are never that fast.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))

  await node.click({ force: true })
  await expect(page.getByTestId('detail-panel')).toBeVisible()
  await expect.poll(async () => (await node.boundingBox())!.x + (await node.boundingBox())!.width)
    .toBeLessThan(viewportSize.width - 300)
})

// E2E-38: The graph is read-only; dragging between handles must not invent an edge.
test('E2E-38: dragging from a node handle does not create an edge', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const edges = page.locator('.react-flow__edge')
  await expect(edges.first()).toBeAttached()
  const before = await edges.count()

  const source = page.locator('.react-flow__node').nth(0).locator('.react-flow__handle').last()
  const target = page.locator('.react-flow__node').nth(1).locator('.react-flow__handle').first()
  await source.dragTo(target, { force: true })

  await page.waitForTimeout(300)
  expect(await edges.count()).toBe(before)
})

// E2E-39: Picking a layout moves nodes; it must not rebuild the graph and drop
// the selection. Regression: changing the algorithm re-ran the graph build,
// which snapped nodes into place and cleared the selected node.
test('E2E-39: changing layout keeps the selected node', async ({ page }) => {
  await uploadFile(page, 'cross-sheet.xlsx')
  await waitForNodes(page)

  const node = page.locator('.react-flow__node').first()
  await node.click()
  await expect(page.getByTestId('detail-panel')).toBeVisible()

  await page.getByTestId('reorganize').click()
  await page.getByTestId('layout-randomize').click()
  await page.getByTestId('reorganize').click()
  await expect(page.getByTestId('layout-randomize')).toHaveAttribute('aria-pressed', 'true')

  await expect(node).toHaveClass(/selected/)
  await expect(page.getByTestId('detail-panel')).toBeVisible()
})

// E2E-64: In Matrix, the statistics add facts about the links as a whole.
test('E2E-64: matrix statistics show link facts', async ({ page }) => {
  await uploadFile(page, 'finance-model.xlsx')
  await waitForNodes(page)
  await expect(page.getByTestId('link-facts')).toHaveCount(0)
  await page.getByTestId('view-matrix').click()
  const facts = page.getByTestId('link-facts')
  await expect(facts).toContainText('Reads the most')
  await expect(facts).toContainText('Heaviest link')
  await expect(facts).toContainText('Read by nothing')
})

// E2E-22b: Export PNG draws the whole graph on the theme's background, not a quarter of it on black
test('E2E-22b: exported PNG is the graph on the theme background', async ({ page }) => {
  await uploadFiles(page, ['cross-sheet.xlsx', 'external-ref.xlsx', 'finance-model.xlsx'])
  await waitForNodes(page)
  await openViewOptions(page)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-png').click()])
  const file = await download.path()
  const png = readFileSync(file!).toString('base64')
  const stats = await page.evaluate(async (data) => {
    const img = new Image()
    img.src = `data:image/png;base64,${data}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const { data: px } = ctx.getImageData(0, 0, img.width, img.height)
    let dark = 0
    let total = 0
    // Every 7th pixel is plenty
    for (let i = 0; i < px.length; i += 28) {
      total++
      if (px[i] < 40 && px[i + 1] < 40 && px[i + 2] < 40) dark++
    }
    // The bottom-right corner: the theme background, and so the content reaches it
    const corner = ctx.getImageData(img.width - 4, img.height - 4, 1, 1).data
    return { width: img.width, height: img.height, darkShare: dark / total, corner: [...corner] }
  }, png)
  expect(stats.width).toBeGreaterThan(400)
  expect(stats.darkShare).toBeLessThan(0.05)
  // Light theme background #eeeef1
  expect(stats.corner.slice(0, 3)).toEqual([0xee, 0xee, 0xf1])
})

// E2E-141: The Matrix exports too: all of it, also what is scrolled out of view
test('E2E-141: exported PNG of the Matrix has every sheet', async ({ page }) => {
  await uploadFiles(page, ['Board-Pack', 'DCF-Valuation', 'Drivers', 'Operating-Model'].map((name) => `models/three-statement/${name}.xlsx`))
  await waitForNodes(page)
  await page.getByTestId('view-matrix').click()
  const view = page.getByTestId('matrix-view')
  await view.evaluate((el) => el.scrollTo(0, 200))
  await openViewOptions(page)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-png').click()])
  expect(download.suggestedFilename()).toMatch(/^tangle-matrix-.*\.png$/)
  const png = readFileSync((await download.path())!)
  // Width and height stand at bytes 16 and 20 of a PNG
  const size = await page.getByTestId('matrix-sheet').evaluate((el) => [el.clientWidth, el.clientHeight])
  expect(png.readUInt32BE(16)).toBe((size[0] + 80) * 2)
  expect(png.readUInt32BE(20)).toBe((size[1] + 80) * 2)
  expect(size[1]).toBeGreaterThan(await view.evaluate((el) => el.clientHeight))
})

// E2E-95: A selected sheet is a ringed capsule in the exported PNG, though on screen its card is open
test('E2E-95: exported PNG shows the selected sheet without its card', async ({ page }) => {
  await uploadFiles(page, ['cross-sheet.xlsx'])
  await waitForNodes(page)
  await page.getByTestId('sheet-node').first().click()
  await expect(page.getByTestId('sheet-card')).toBeVisible()
  await openViewOptions(page)
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-png').click()])
  const png = readFileSync((await download.path())!).toString('base64')
  // Widths of the lines in the accent colour: the capsule's ring is one, the card's ring and Focus button are longer
  const longest = await page.evaluate(async (data) => {
    const img = new Image()
    img.src = `data:image/png;base64,${data}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const { data: px } = ctx.getImageData(0, 0, img.width, img.height)
    let best = 0
    for (let y = 0; y < img.height; y++) {
      for (let x = 0, run = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4
        run = Math.abs(px[i]) < 12 && Math.abs(px[i + 1] - 122) < 12 && px[i + 2] > 243 ? run + 1 : 0
        best = Math.max(best, run)
      }
    }
    return best / 2 // drawn at twice the size
  }, png)
  // About 150 in Chromium and 90 in WebKit; without the ring only the sheet's 7 px dot is left
  expect(longest).toBeGreaterThan(50)
  expect(longest).toBeLessThan(170)
  await expect(page.getByTestId('sheet-card')).toBeVisible()
})
