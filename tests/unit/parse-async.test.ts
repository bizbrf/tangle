import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseFileFromBuffer, UnreadableFileError } from '../../src/lib/importFile'
import { parseFileAsync, workerLimit, type ParseRequest, type ParseResponse } from '../../src/lib/parseAsync'

const bytes = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
const fixture = (name: string) => bytes(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))

// A stand-in for the browser's Worker that runs parseWorker.ts's job synchronously
// and passes the answer through structuredClone, as postMessage does.
class FakeWorker {
  static started = 0
  static running = 0
  static most = 0
  onmessage: ((event: { data: ParseResponse }) => void) | null = null
  onerror: ((event: { preventDefault(): void }) => void) | null = null
  constructor() {
    FakeWorker.started++
    FakeWorker.most = Math.max(FakeWorker.most, ++FakeWorker.running)
  }
  postMessage(request: ParseRequest) {
    setTimeout(() => {
      let response: ParseResponse
      try {
        response = { ok: true, workbook: parseFileFromBuffer(request.buffer, request.fileName, request.id) }
      } catch (err) {
        const e = err as UnreadableFileError
        response = { ok: false, message: e.message, unreadable: { fileName: e.fileName, reason: e.reason } }
      }
      this.onmessage?.({ data: structuredClone(response) })
    }, 5)
  }
  terminate() {
    FakeWorker.running--
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('parsing off the main thread', () => {
  it('runs at most four workers, and leaves a core for the page', () => {
    expect(workerLimit(undefined)).toBe(1)
    expect(workerLimit(1)).toBe(1)
    expect(workerLimit(4)).toBe(3)
    expect(workerLimit(16)).toBe(4)
  })

  it('parses on the main thread where there are no workers', async () => {
    const data = fixture('cross-sheet.xlsx')
    expect(await parseFileAsync(data, 'cross-sheet.xlsx', 'id')).toEqual(parseFileFromBuffer(data, 'cross-sheet.xlsx', 'id'))
  })

  it('gives the same workbook through a worker, and the same refusal for a broken file', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const data = fixture('cross-sheet.xlsx')
    expect(await parseFileAsync(data, 'cross-sheet.xlsx', 'id')).toEqual(parseFileFromBuffer(data, 'cross-sheet.xlsx', 'id'))
    const junk = bytes(new TextEncoder().encode('not a workbook'))
    const refusal = parseFileAsync(junk, 'Junk.xlsx', 'id')
    await expect(refusal).rejects.toBeInstanceOf(UnreadableFileError)
    await expect(refusal).rejects.toThrow("Junk.xlsx isn't a valid Excel file")
  })

  it('queues files beyond the worker limit, and starts no worker for each', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    vi.stubGlobal('navigator', { hardwareConcurrency: 3 })
    FakeWorker.most = FakeWorker.started = 0
    const data = fixture('cross-sheet.xlsx')
    const all = await Promise.all(Array.from({ length: 6 }, (_, i) => parseFileAsync(data, `f${i}.xlsx`, `id${i}`)))
    expect(all.map((wb) => wb.id)).toEqual(['id0', 'id1', 'id2', 'id3', 'id4', 'id5'])
    expect(FakeWorker.most).toBe(2)
    expect(FakeWorker.started).toBe(2)
    await vi.waitFor(() => expect(FakeWorker.running).toBe(0)) // none is left holding memory

    // One that can't be read doesn't take its worker with it
    const mixed = await Promise.allSettled([bytes(Buffer.from('junk')), data, data].map((each, i) => parseFileAsync(each, `g${i}.xlsx`, `id${i}`)))
    expect(mixed.map((each) => each.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
    expect(FakeWorker.started).toBe(4)
  })
})
