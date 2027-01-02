import { afterEach, describe, expect, it, vi } from 'vitest'
import { compareVersions, type Change } from '../../src/lib/changes'
import { compareAsync, type CompareRequest } from '../../src/lib/compareAsync'
import { parseWorkbookFromBuffer } from '../../src/lib/parser'
import { Book } from '../fixtures/models/xlsx-writer'
import { bytesOf } from '../fixtures/power-query/books'

/** A workbook whose Calc sheet reads Inputs on `rows` rows, with a row added at the top of Inputs when `moved`. */
function plan(rows: number, moved = false) {
  const book = new Book('Plan.xlsx')
  const inputs = book.sheet('Inputs'), calc = book.sheet('Calc')
  if (moved) inputs.row('A1', ['New', 1])
  for (let r = 1; r <= rows; r++) {
    const at = moved ? r + 1 : r
    inputs.row(`A${at}`, [`Item ${r}`, r * 3])
    calc.row(`A${r}`, [`=Inputs!B${at}*2`])
  }
  const bytes = bytesOf(book)
  return parseWorkbookFromBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, book.file, String(moved))
}

// Does compareWorker.ts's job, and passes question and answer through structuredClone, as postMessage does
class FakeWorker {
  static running = 0
  static started = 0
  static fails = false
  onmessage: ((event: { data: Change[] }) => void) | null = null
  onerror: ((event: { preventDefault(): void }) => void) | null = null
  constructor() {
    FakeWorker.started++
    FakeWorker.running++
  }
  postMessage(request: CompareRequest) {
    const { before, after } = structuredClone(request)
    setTimeout(() => {
      if (FakeWorker.fails) this.onerror?.({ preventDefault() {} })
      else this.onmessage?.({ data: structuredClone(compareVersions(before, after)) })
    })
  }
  terminate() {
    FakeWorker.running--
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  Object.assign(FakeWorker, { running: 0, started: 0, fails: false })
})

describe('comparing big workbooks off the main thread', () => {
  const [before, after] = [plan(3000), plan(3000, true)]

  it('gives the same list through a worker, and stops the worker', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const found = compareAsync(before, after)
    expect(found).toBeInstanceOf(Promise)
    expect(await found).toEqual(compareVersions(before, after))
    expect((await found).map((c) => c.detail)).toEqual(['Row 1 added'])
    expect([FakeWorker.started, FakeWorker.running]).toEqual([1, 0])
  })

  it('compares small ones at once, without a worker', () => {
    vi.stubGlobal('Worker', FakeWorker)
    expect(compareAsync(plan(5), plan(5, true))).toMatchObject([{ detail: 'Row 1 added' }])
    expect(FakeWorker.started).toBe(0)
  })

  it('compares on the page where there are no workers, or one fails', async () => {
    expect(compareAsync(before, after)).toMatchObject([{ detail: 'Row 1 added' }])
    vi.stubGlobal('Worker', FakeWorker)
    FakeWorker.fails = true
    expect(await compareAsync(before, after)).toMatchObject([{ detail: 'Row 1 added' }])
    expect(FakeWorker.running).toBe(0)
    vi.stubGlobal('Worker', class { constructor() { throw new Error('refused') } })
    expect(await compareAsync(before, after)).toMatchObject([{ detail: 'Row 1 added' }])
  })
})
