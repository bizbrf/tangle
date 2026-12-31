// Parses imported files in Web Workers, a few at a time, so the page keeps
// responding while big workbooks load. Where workers can't run (tests in Node,
// a page that refuses them) it parses on the main thread instead.

import type { WorkbookFile } from '../types';
import { UnreadableFileError } from './fileKinds';

export type ParseRequest = { buffer: ArrayBuffer; fileName: string; id: string };
export type ParseResponse =
  | { ok: true; workbook: WorkbookFile }
  | { ok: false; message: string; unreadable?: { fileName: string; reason: string } };

/** Workers running at once: each holds a copy of the parser and the file being read. */
export function workerLimit(cores: number | undefined): number {
  return Math.max(1, Math.min(4, (cores ?? 2) - 1));
}

let active = 0;
const waiting: (() => void)[] = [];
/** Workers that have read a file and wait for the next one. Starting one loads the whole parser, which takes longer than most files do. */
const idle: Worker[] = [];

async function slot<T>(run: () => Promise<T>): Promise<T> {
  const limit = workerLimit(typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency);
  if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await run();
  } finally {
    active--;
    const next = waiting.shift();
    if (next) next();
    // Each holds memory, so none outlives the files it was started for
    else for (const worker of idle.splice(0)) worker.terminate();
  }
}

function errorFrom(response: Extract<ParseResponse, { ok: false }>): Error {
  return response.unreadable
    ? new UnreadableFileError(response.unreadable.fileName, response.unreadable.reason)
    : new Error(response.message);
}

/** Parse on this thread. The parser loads only now, so the page starts without SheetJS and mdb-reader. */
async function parseHere({ buffer, fileName, id }: ParseRequest): Promise<WorkbookFile> {
  const { parseFileFromBuffer } = await import('./importFile');
  return parseFileFromBuffer(buffer, fileName, id);
}

function parseInWorker(request: ParseRequest): Promise<WorkbookFile> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = idle.pop() ?? new Worker(new URL('./parseWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(parseHere(request));
      return;
    }
    worker.onmessage = (event: MessageEvent<ParseResponse>) => {
      idle.push(worker);
      const response = event.data;
      if (response.ok) resolve(response.workbook);
      else reject(errorFrom(response));
    };
    // The worker itself failed to start or crashed: parse here instead.
    worker.onerror = (event) => {
      event.preventDefault();
      worker.terminate();
      resolve(parseHere(request));
    };
    // Copied, not transferred: the caller still saves these bytes.
    worker.postMessage(request);
  });
}

/** Parse one imported file. Same result and errors as parseFileFromBuffer. */
export function parseFileAsync(buffer: ArrayBuffer, fileName: string, id: string): Promise<WorkbookFile> {
  if (typeof Worker === 'undefined') {
    return parseHere({ buffer, fileName, id });
  }
  return slot(() => parseInWorker({ buffer, fileName, id }));
}
