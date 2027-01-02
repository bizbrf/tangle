// Compares two versions of a workbook: big ones in a Web Worker, so the page
// keeps responding, and small ones at once, which takes less than starting one.

import type { WorkbookFile } from '../types';
import { compareVersions, type Change } from './changes';

export type CompareRequest = { before: WorkbookFile; after: WorkbookFile };

/** From this many formulas or links on, comparing takes long enough to notice: about a tenth of a second. */
const MANY = 5_000;

const sizeOf = (workbook: WorkbookFile) => workbook.sheets.reduce((sum, s) => sum + Math.max(s.references.length, s.workload.totalFormulas), 0);

function compareInWorker(request: CompareRequest): Promise<Change[]> {
  return new Promise((resolve, reject) => {
    let worker: Worker | undefined;
    const compareHere = () => {
      worker?.terminate();
      try {
        resolve(compareVersions(request.before, request.after));
      } catch (err) {
        reject(err);
      }
    };
    try {
      worker = new Worker(new URL('./compareWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<Change[]>) => {
        worker?.terminate();
        resolve(event.data);
      };
      // The worker failed to start or ran out of memory: compare on the page instead
      worker.onerror = (event) => {
        event.preventDefault();
        compareHere();
      };
      worker.postMessage(request);
    } catch {
      compareHere();
    }
  });
}

let last: Promise<unknown> = Promise.resolve();

/** Same result as compareVersions: at once for small workbooks, later for big ones. */
export function compareAsync(before: WorkbookFile, after: WorkbookFile): Change[] | Promise<Change[]> {
  if (typeof Worker === 'undefined' || sizeOf(before) + sizeOf(after) < MANY) return compareVersions(before, after);
  // One after another: each worker holds a copy of both versions
  const found = last.then(() => compareInWorker({ before, after }));
  last = found.catch(() => {});
  return found;
}
