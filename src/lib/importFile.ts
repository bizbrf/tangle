// Picks the reader for an imported file by its extension, and turns away
// files that only look like workbooks.

import type { WorkbookFile } from '../types';
import { parseWorkbookFromBuffer } from './parser';
import { parseAccessFromBuffer } from './accessParser';
import { isAccessFile, lockedFile, OLD_EXCEL_EXT_RE, UnreadableFileError } from './fileKinds';

export { isLockFile, isSupportedFile, SUPPORTED_EXTENSIONS, UnreadableFileError } from './fileKinds';


const startsWith = (bytes: Uint8Array, magic: readonly number[]) => magic.every((b, i) => bytes[i] === b);
const ZIP = [0x50, 0x4b];
const CFB = [0xd0, 0xcf, 0x11, 0xe0];

/**
 * SheetJS reads any bytes as a one-sheet text file, so a corrupt or renamed
 * file would otherwise load as an empty workbook. All are zip
 * packages but .xls (and its template .xlt and add-in .xla), which is a compound
 * file, an old BIFF stream, or the HTML and XML that Excel also saves under that
 * extension.
 */
function checkExcelBytes(bytes: Uint8Array, fileName: string): void {
  if (OLD_EXCEL_EXT_RE.test(fileName)) {
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(encoding).decode(bytes.subarray(0, 128)).replace(/^\uFEFF/, '').trimStart();
    if (startsWith(bytes, CFB) || bytes[0] === 0x09 || text.startsWith('<')) return;
  } else if (startsWith(bytes, ZIP)) {
    return;
  } else if (startsWith(bytes, CFB) && new TextDecoder('utf-16le').decode(bytes).includes('EncryptedPackage')) {
    // Excel wraps a workbook that needs a password to open in a compound file
    throw lockedFile(fileName);
  }
  throw new UnreadableFileError(fileName, "isn't a valid Excel file. It may be damaged, or another kind of file renamed.");
}

/** A fingerprint of the file's bytes, to tell an unchanged re-add from a new version. */
export function contentHash(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  // Two FNV-1a passes with different seeds: 64 bits, enough to tell versions of one file apart
  let a = 0x811c9dc5, b = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 0x01000193);
    b = Math.imul(b ^ bytes[i], 0x5bd1e995);
  }
  return `${bytes.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

export function parseFileFromBuffer(buffer: ArrayBuffer, fileName: string, id: string): WorkbookFile {
  if (isAccessFile(fileName)) return { ...parseAccessFromBuffer(buffer, fileName, id), contentHash: contentHash(buffer) };
  checkExcelBytes(new Uint8Array(buffer), fileName);
  try {
    return { ...parseWorkbookFromBuffer(buffer, fileName, id), contentHash: contentHash(buffer) };
  } catch (err) {
    // An old .xls says so inside its workbook stream
    if (err instanceof Error && /password/i.test(err.message)) throw lockedFile(fileName);
    throw err;
  }
}
