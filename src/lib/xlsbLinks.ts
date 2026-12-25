// Links to other files in an .xlsb workbook. SheetJS turns a formula that reads
// one into `SH33TJSSRC355!A1`: the file and the sheet are both lost. Sheets of
// the workbook itself it names correctly, by their position in the list of
// sheets. So each linked file's sheets join the end of that list as `[1]Sheet`,
// the references to them point there, and SheetJS writes `[1]Sheet!A1`, the
// form an .xlsx uses. The added sheets are dropped again after reading.

import * as XLSX from 'xlsx';
import { decodeUriSafe, WorkbookParts, type ExternalLink } from './workbookParts';

// Record types, [MS-XLSB] 2.3
const BUNDLE_SHEET = 0x9c, END_BUNDLE_SHEETS = 0x90;
const SUP_BOOK_SRC = 0x163, SUP_SELF = 0x165, SUP_SAME = 0x166, SUP_TABS = 0x167, BEGIN_SUP_BOOK = 0x168, EXTERN_SHEET = 0x16a, SUP_ADDIN = 0x29b;

export interface NumberedXlsb {
  /** The workbook with the added sheets, as a zip package. */
  stream: Uint8Array;
  /** The linked files, by the number their sheets carry. */
  links: Map<string, ExternalLink>;
  /** How many sheets were added to the end of the list. */
  addedSheets: number;
}

/** Number the linked files of an .xlsb. Null when it has none, or is another kind of file. */
export function numberXlsbLinks(file: Uint8Array): NumberedXlsb | null {
  if (file[0] !== 0x50 || file[1] !== 0x4b) return null;
  // Unpacking takes a while on a big file, and its list of parts says whether there is any need
  const directory = new TextDecoder('latin1').decode(file.subarray(directoryStart(file)));
  if (!/xl\/workbook\.bin/i.test(directory) || !/xl\/externalLinks\//i.test(directory)) return null;
  try {
    const zip = XLSX.CFB.read(file, { type: 'array' });
    const parts = new WorkbookParts({ files: Object.fromEntries(zip.FullPaths.map((p: string, i: number) => [p.replace(/^Root Entry\//, ''), zip.FileIndex[i]])) } as unknown as XLSX.WorkBook);
    const entry = XLSX.CFB.find(zip, '/xl/workbook.bin');
    if (!entry) return null;
    const numbered = numberWorkbook(Uint8Array.from(entry.content as ArrayLike<number>), (relId) => readLink(zip, parts, relId));
    if (!numbered) return null;
    entry.content = numbered.workbook as unknown as typeof entry.content;
    entry.size = numbered.workbook.length;
    const stream = new Uint8Array(XLSX.CFB.write(zip, { type: 'array', fileType: 'zip' }) as unknown as ArrayLike<number>);
    return { stream, links: numbered.links, addedSheets: numbered.addedSheets };
  } catch {
    return null; // damaged; SheetJS says so when it reads the file
  }
}

/** Where a zip's list of parts starts: its last record says so. The start of the file when it doesn't. */
function directoryStart(zip: Uint8Array): number {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  for (let at = zip.length - 22; at >= 0; at--) {
    if (view.getUint32(at, true) !== 0x06054b50) continue;
    const start = view.getUint32(at + 16, true);
    return start < at ? start : 0;
  }
  return 0;
}

/** Take the added sheets out of what SheetJS read. */
export function dropAddedSheets(wb: XLSX.WorkBook, count: number): void {
  for (const name of wb.SheetNames.splice(wb.SheetNames.length - count, count)) delete wb.Sheets[name];
  wb.Workbook?.Sheets?.splice(wb.SheetNames.length);
}

function numberWorkbook(data: Uint8Array, link: (relId: string) => ExternalLink | null) {
  const links = new Map<string, ExternalLink>();
  const added: Uint8Array[] = [];
  /** Per linked book, in the order references count them: where its sheets start in the list, or null for this workbook. */
  const books: Array<{ start: number; count: number } | null> = [];
  let self = -1;
  let ownSheets = 0;
  let borrowedRel = '';
  let listEnd = 0;
  const out: Uint8Array[] = [];
  let copied = 0;

  for (const { type, start, end, body } of records(data)) {
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    if (type === BUNDLE_SHEET) {
      ownSheets++;
    } else if (type === END_BUNDLE_SHEETS) {
      listEnd = start;
    } else if (type === SUP_SELF || type === SUP_SAME || type === SUP_ADDIN) {
      if (type === SUP_SELF) self = books.length;
      books.push(null);
    } else if (type === SUP_BOOK_SRC) {
      const relId = wideString(view, 0).text;
      const found = link(relId);
      const number = String(links.size + 1);
      if (!found?.sheetNames.length) {
        books.push(null);
        continue;
      }
      // An added sheet needs a part; one that isn't a sheet costs nothing to read
      borrowedRel ||= relId;
      books.push({ start: ownSheets + added.length, count: found.sheetNames.length });
      for (const name of found.sheetNames) added.push(bundleSheet(borrowedRel, `[${number}]${name}`));
      links.set(number, found);
    } else if (type === EXTERN_SHEET && links.size > 0) {
      out.push(data.subarray(copied, start));
      if (self === -1) {
        self = books.length;
        out.push(record(SUP_SELF, new Uint8Array(0)));
      }
      const moved = body.slice();
      const refs = new DataView(moved.buffer);
      for (let at = 4; at + 12 <= moved.length; at += 12) {
        const book = books[refs.getUint32(at, true)];
        const first = refs.getInt32(at + 4, true);
        const last = refs.getInt32(at + 8, true);
        if (!book || first >= book.count || last >= book.count || first < -1 || last < -1) continue;
        refs.setUint32(at, self, true);
        // -1 is a deleted sheet, #REF!
        if (first >= 0) refs.setInt32(at + 4, book.start + first, true);
        if (last >= 0) refs.setInt32(at + 8, book.start + last, true);
      }
      out.push(record(EXTERN_SHEET, moved));
      copied = end;
    }
  }
  if (links.size === 0 || listEnd === 0 || out.length === 0) return null;
  out.push(data.subarray(copied));
  // The list of sheets comes before the links, so it is in the first piece
  const head = out[0];
  return { workbook: join([head.subarray(0, listEnd), ...added, head.subarray(listEnd), ...out.slice(1)]), links, addedSheets: added.length };
}

/** The file and sheet names behind a link, from its part of the package. */
function readLink(zip: ReturnType<typeof XLSX.CFB.read>, parts: WorkbookParts, relId: string): ExternalLink | null {
  const path = parts.rels('xl/workbook.bin').get(relId)?.target;
  const content = path ? XLSX.CFB.find(zip, `/${path}`)?.content : undefined;
  if (!path || !content) return null;
  const rels = parts.rels(path);
  let target = [...rels.values()][0]?.target;
  const sheetNames: string[] = [];
  for (const { type, body } of records(Uint8Array.from(content as ArrayLike<number>))) {
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    if (type === BEGIN_SUP_BOOK) target = rels.get(wideString(view, 2).text)?.target ?? target;
    if (type !== SUP_TABS) continue;
    for (let left = view.getUint32(0, true), at = 4; left > 0; left--) {
      const { text, end } = wideString(view, at);
      sheetNames.push(text);
      at = end;
    }
    break;
  }
  if (!target) return null;
  const stored = decodeUriSafe(target);
  return { file: stored.split(/[\\/]/).pop() || stored, path: stored, sheetNames, names: new Map() };
}

interface BinRecord { type: number; start: number; end: number; body: Uint8Array }

/** The records of a binary part: a type and a size, each in 7-bit groups, then the data. */
function* records(data: Uint8Array): Generator<BinRecord> {
  for (let at = 0; at < data.length;) {
    const start = at;
    let type = data[at++];
    if (type & 0x80) type = (type & 0x7f) | ((data[at++] & 0x7f) << 7);
    let size = 0;
    for (let i = 0; i < 4; i++) {
      const byte = data[at++];
      size |= (byte & 0x7f) << (7 * i);
      if (!(byte & 0x80)) break;
    }
    const end = at + size;
    if (end > data.length) throw new Error('A record runs past the end of its part');
    yield { type, start, end, body: data.subarray(at, end) };
    at = end;
  }
}

function record(type: number, body: Uint8Array): Uint8Array {
  const head = type < 0x80 ? [type] : [(type & 0x7f) | 0x80, type >> 7];
  let left = body.length;
  do {
    head.push((left & 0x7f) | (left > 0x7f ? 0x80 : 0));
    left >>= 7;
  } while (left > 0);
  return join([Uint8Array.from(head), body]);
}

/** A sheet in the workbook's list: visible, with the part `relId` names. */
function bundleSheet(relId: string, name: string): Uint8Array {
  const body = new Uint8Array(16 + 2 * (relId.length + name.length));
  const view = new DataView(body.buffer);
  let at = 8; // shown, and no sheet id
  for (const text of [relId, name]) {
    view.setUint32(at, text.length, true);
    at += 4;
    for (let i = 0; i < text.length; i++, at += 2) view.setUint16(at, text.charCodeAt(i), true);
  }
  return record(BUNDLE_SHEET, body);
}

function wideString(view: DataView, at: number): { text: string; end: number } {
  const stored = view.getUint32(at, true);
  const length = stored === 0xffffffff ? 0 : stored; // no string at all
  const end = at + 4 + length * 2;
  let text = '';
  for (let i = at + 4; i < end; i += 2) text += String.fromCharCode(view.getUint16(i, true));
  return { text, end };
}

function join(pieces: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(pieces.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}
