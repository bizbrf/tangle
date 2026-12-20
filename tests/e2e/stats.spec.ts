import { test, expect } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { fixturePath, waitForNodes } from './helpers'

// E2E-75: With 24 "Trial Balance" sheets loaded, Statistics says which workbook's it means.
test('E2E-75: Statistics names the workbook of a sheet whose name repeats', async ({ page }) => {
  await page.goto('/')
  const dir = 'models/group-consolidation'
  const files = readdirSync(fixturePath(dir)).filter((f) => f.endsWith('.xlsx')).map((f) => fixturePath(`${dir}/${f}`))
  await page.locator('input[type="file"]').setInputFiles(files)
  await waitForNodes(page)
  const row = page.getByTestId('stats-panel').getByText('Most depended on').locator('..')
  await expect(row).toContainText(/Trial Balance \(\d+\) ·\s\S+/)
})
