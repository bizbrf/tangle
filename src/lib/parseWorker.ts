// Runs in a Web Worker: parses one file off the main thread, so a big workbook
// doesn't freeze the page while it loads. parseAsync.ts starts it.

import { parseFileFromBuffer, UnreadableFileError } from './importFile';
import type { ParseRequest, ParseResponse } from './parseAsync';

self.onmessage = (event: MessageEvent<ParseRequest>) => {
  const { buffer, fileName, id } = event.data;
  let response: ParseResponse;
  try {
    response = { ok: true, workbook: parseFileFromBuffer(buffer, fileName, id) };
  } catch (err) {
    response = err instanceof UnreadableFileError
      ? { ok: false, message: err.message, unreadable: { fileName: err.fileName, reason: err.reason } }
      : { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(response);
};
