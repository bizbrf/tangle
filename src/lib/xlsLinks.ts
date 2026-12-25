// Links to other files in an old .xls workbook. The file lists every linked
// workbook with its sheet names in a SUPBOOK record ([MS-XLS] 2.4.271), but
// SheetJS writes a formula that reads one as `Sheet!A1`, without the workbook,
// so the sheet looks like one of the file's own. Putting the workbook's number
// in front of the sheet names in those records makes SheetJS write
// `[1]Sheet!A1`, the form an .xlsx uses.

import * as XLSX from 'xlsx';
import { decodeUriSafe, type ExternalLink } from './workbookParts';

const BOF = 0x0809, EOF = 0x0a, FILE_PASS = 0x2f, CONTINUE = 0x3c, BOUND_SHEET = 0x85, SUP_BOOK = 0x01ae;
const BIFF8 = 0x0600;
/** A record can't hold more than this; longer ones go on in CONTINUE records. */
const MAX_RECORD = 8224;

export interface NumberedXls {
  /** The workbook stream, which SheetJS reads like the file itself. */
  stream: Uint8Array;
  /** The linked files, by the number their sheets now carry. */
  links: Map<string, ExternalLink>;
}

/** Number the linked files of a .xls. Null when it has none, or is another kind of file. */
export function numberXlsLinks(file: Uint8Array): NumberedXls | null {
  const stream = workbookStream(file);
  if (!stream) return null;
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  if (stream.length < 8 || view.getUint16(0, true) !== BOF || view.getUint16(4, true) !== BIFF8) return null;

  const links = new Map<string, ExternalLink>();
  const pieces: Uint8Array[] = [];
  const sheetOffsets: number[] = [];
  let copied = 0;
  let grown = 0;
  // The records about the whole workbook come first and end with an EOF
  for (let at = 0; at + 4 <= stream.length;) {
    const type = view.getUint16(at, true);
    const end = at + 4 + view.getUint16(at + 2, true);
    if (type === EOF || end > stream.length) break;
    if (type === FILE_PASS) return null; // encrypted
    if (type === BOUND_SHEET) sheetOffsets.push(at + 4);
    if (type === SUP_BOOK) {
      const book = readSupBook(stream.subarray(at + 4, end));
      const continues = end + 2 <= stream.length && view.getUint16(end, true) === CONTINUE;
      if (book && !continues) {
        const number = String(links.size + 1);
        const record = writeSupBook(book, `[${number}]`);
        if (record.length <= MAX_RECORD + 4) {
          const path = linkPath(book.path);
          links.set(number, { file: path.split(/[\\/]/).pop() || path, path, sheetNames: book.sheets, names: new Map() });
          pieces.push(stream.subarray(copied, at), record);
          copied = end;
          grown += record.length - (end - at);
        }
      }
    }
    at = end;
  }
  if (links.size === 0) return null;

  pieces.push(stream.subarray(copied));
  const out = new Uint8Array(stream.length + grown);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  // A sheet is found by its position in the stream. The list of sheets comes before the links, so only the positions move
  const outView = new DataView(out.buffer);
  for (const offset of sheetOffsets) outView.setUint32(offset, view.getUint32(offset, true) + grown, true);
  return { stream: out, links };
}

/** SheetJS writes a run of sheets in a linked file as `[1]Jan:[1]Mar`; Excel names the file once. */
export function tidySheetRuns(wb: XLSX.WorkBook): void {
  // SheetJS puts every name with a bracket in quotes; text in a formula stays as it is
  const tidy = (formula: string) => formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, (quoted) => quoted.replace(/^('\[(\d+)\][^[\]]*:)\[\2\]/, '$1'));
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    for (const cell in sheet) {
      const formula = (sheet[cell] as XLSX.CellObject | undefined)?.f;
      if (cell[0] !== '!' && formula?.includes(':[')) (sheet[cell] as XLSX.CellObject).f = tidy(formula);
    }
  }
  for (const name of wb.Workbook?.Names ?? []) if (name.Ref?.includes(':[')) name.Ref = tidy(name.Ref);
}

function workbookStream(file: Uint8Array): Uint8Array | null {
  if (file[0] !== 0xd0 || file[1] !== 0xcf) return null;
  try {
    // From the root: without the slash, an Excel object embedded in the file can come first
    const content = XLSX.CFB.find(XLSX.CFB.read(file, { type: 'array' }), '/Workbook')?.content;
    return content ? Uint8Array.from(content as ArrayLike<number>) : null;
  } catch {
    return null; // damaged; SheetJS says so when it reads the file
  }
}

interface SupBook { path: string; sheets: string[] }

/** The linked workbook in a SUPBOOK record, or null when it stands for this workbook, an add-in or a DDE link. */
function readSupBook(data: Uint8Array): SupBook | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 5) return null;
  const sheetCount = view.getUint16(0, true);
  const pathLength = view.getUint16(2, true);
  if (sheetCount === 0 || pathLength === 0 || pathLength > 0xff) return null;
  let at = 4;
  const text = (length: number): string | null => {
    const flags = data[at++];
    const size = flags & 1 ? 2 : 1;
    if (flags & 0x0c || at + length * size > data.length) return null; // formatted text never names a sheet
    let out = '';
    for (let i = 0; i < length; i++) out += String.fromCharCode(size === 2 ? view.getUint16(at + i * 2, true) : data[at + i]);
    at += length * size;
    return out;
  };
  const path = text(pathLength);
  if (path === null) return null;
  const sheets: string[] = [];
  while (sheets.length < sheetCount && at + 3 <= data.length) {
    at += 2;
    const name = text(view.getUint16(at - 2, true));
    if (name === null) return null;
    sheets.push(name);
  }
  return sheets.length === sheetCount ? { path, sheets } : null;
}

function writeSupBook({ path, sheets }: SupBook, prefix: string): Uint8Array {
  const names = sheets.map((name) => prefix + name);
  const length = 5 + path.length * 2 + names.reduce((sum, name) => sum + 3 + name.length * 2, 0);
  const out = new Uint8Array(4 + length);
  const view = new DataView(out.buffer);
  let at = 0;
  const u16 = (value: number) => { view.setUint16(at, value, true); at += 2; };
  const text = (value: string) => {
    u16(value.length);
    out[at++] = 1; // two bytes a character
    for (let i = 0; i < value.length; i++) u16(value.charCodeAt(i));
  };
  u16(SUP_BOOK);
  u16(length);
  u16(sheets.length);
  text(path);
  names.forEach(text);
  return out;
}

/** The path of a linked file as people write it, from the coded form in the file ([MS-XLS] 2.5.277). */
export function linkPath(stored: string): string {
  if (stored[0] !== '\x01') return stored;
  if (stored[1] === '\x05') return decodeUriSafe(stored.slice(3)); // a web address, after its length
  let out = '';
  for (let i = 1; i < stored.length; i++) {
    const char = stored[i];
    if (char === '\x01') { // a drive letter, or @ for a server
      const drive = stored[++i] ?? '';
      out += drive === '@' ? '\\\\' : `${drive}:\\`;
    } else if (char === '\x02' || char === '\x03') out += '\\';
    else if (char === '\x04') out += '..\\';
    else if (char >= ' ') out += char;
  }
  return out;
}
