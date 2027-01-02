// Runs in a Web Worker: compares two big versions of a workbook off the main
// thread, so the page doesn't freeze meanwhile. compareAsync.ts starts it.

import { compareVersions } from './changes';
import type { CompareRequest } from './compareAsync';

self.onmessage = (event: MessageEvent<CompareRequest>) => {
  self.postMessage(compareVersions(event.data.before, event.data.after));
};
