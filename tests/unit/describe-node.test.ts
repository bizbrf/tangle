import { expect, it } from 'vitest'
import { spokenLabel } from '../../src/components/Graph/describeNode'
import type { NodeData } from '../../src/lib/graph'

const node = (data: Partial<NodeData>) => spokenLabel({
  label: 'Jan', workbookName: 'Model.xlsx', sheetName: 'Jan', isExternal: false, isFileNode: false, isNamedRange: false, isTable: false, outgoingCount: 2, incomingCount: 0, workload: null, ...data,
})

it('tells a file that isn’t loaded from a sheet that a loaded file doesn’t have', () => {
  expect(node({})).toBe('Jan, Model.xlsx, No formulas, reads 0, feeds 2')
  expect(node({ isExternal: true })).toBe('Jan, Model.xlsx, Not in the file, reads 0, feeds 2')
  expect(node({ isExternal: true, isFileNode: true, label: 'Model' })).toBe('Model, Model.xlsx, Not loaded, feeds 2')
})
