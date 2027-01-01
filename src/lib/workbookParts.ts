import type * as XLSX from 'xlsx';
import type { ExcelTable } from '../types';
import { parseAddress, shiftFormula } from './shiftFormula';
import { BUNDLE_SHEET, END_BUNDLE_SHEETS, records, wideString } from './xlsbRecords';

// Reads the OOXML parts of an .xlsx that SheetJS Community Edition reads
// incompletely: worksheet paths, table parts, external-link parts and the raw
// shared formulas. The parts come from `wb.files`, which SheetJS fills when
// `read` is called with `bookFiles: true`. An .xls has none and gives empty
// results; in an .xlsb the sheets and tables are binary, but its drawings and
// charts are the same XML.

// File entry from SheetJS bookFiles: a string, raw bytes, or a CFB-style
// object with `.content`.
interface CfbEntry { content: unknown; [k: string]: unknown }

function decodeEntry(entry: unknown): string | null {
  if (!entry) return null;
  if (typeof entry === 'string') return entry;
  if (entry instanceof Uint8Array || entry instanceof ArrayBuffer) return new TextDecoder().decode(entry);
  const content = (entry as CfbEntry).content;
  if (!content) return null;
  if (typeof content === 'string') return content;
  if (content instanceof Uint8Array || content instanceof ArrayBuffer) return new TextDecoder().decode(content);
  // Node Buffer (a Uint8Array that may fail instanceof across realms)
  if (typeof (content as { toString?: unknown }).toString === 'function') {
    return (content as { toString: (enc: string) => string }).toString('utf8');
  }
  return null;
}

/** Ends the cells, with or without a namespace prefix. */
const CELLS_END = 'sheetData>';

export class WorkbookParts {
  private readonly files: Record<string, unknown>;
  private lowerKeys: Map<string, string> | null = null;

  constructor(wb: XLSX.WorkBook) {
    this.files = ((wb as unknown as Record<string, unknown>).files as Record<string, unknown> | undefined) ?? {};
  }

  /** The text of the part at `path` (no leading slash), or null. */
  read(path: string): string | null {
    return decodeEntry(this.entry(path));
  }

  /** The paths of the parts that match, without a leading slash. */
  paths(pattern: RegExp): string[] {
    return Object.keys(this.files).map((path) => path.replace(/^\//, '')).filter((path) => pattern.test(path));
  }

  /** The bytes of the part at `path`, for one that isn't UTF-8 text. */
  bytes(path: string): Uint8Array | null {
    const entry = this.entry(path);
    const content = entry instanceof Uint8Array ? entry : (entry as CfbEntry | undefined)?.content;
    return content && typeof content !== 'string' ? Uint8Array.from(content as ArrayLike<number>) : null;
  }

  private entry(path: string): unknown {
    const direct = this.files[path] ?? this.files[`/${path}`];
    if (direct) return direct;
    if (!this.lowerKeys) {
      this.lowerKeys = new Map(Object.keys(this.files).map((k) => [k.replace(/^\//, '').toLowerCase(), k]));
    }
    const key = this.lowerKeys.get(path.toLowerCase());
    return key ? this.files[key] : undefined;
  }

  /** The text of a worksheet part after its cells, which can be most of a big file. */
  readAfterCells(path: string): string {
    const entry = this.entry(path);
    const content = entry instanceof Uint8Array ? entry : (entry as CfbEntry | undefined)?.content;
    if (!(content instanceof Uint8Array)) return this.read(path)?.split(CELLS_END).pop() ?? '';
    const end = new TextEncoder().encode(CELLS_END);
    let at = content.length - end.length;
    while (at >= 0 && !end.every((byte, i) => content[at + i] === byte)) at--;
    return new TextDecoder().decode(content.subarray(Math.max(at, 0)));
  }

  /** Relationship id → target path for the part at `path`. */
  rels(path: string): Map<string, { type: string; target: string }> {
    const map = new Map<string, { type: string; target: string }>();
    const slash = path.lastIndexOf('/');
    const dir = slash === -1 ? '' : path.slice(0, slash);
    const xml = this.read(`${dir ? `${dir}/` : ''}_rels/${path.slice(slash + 1)}.rels`);
    if (!xml) return map;
    for (const tag of xml.match(/<(?:\w+:)?Relationship\b[^>]*>/g) ?? []) {
      const id = attr(tag, 'Id');
      const target = attr(tag, 'Target');
      if (!id || target === null) continue;
      const external = attr(tag, 'TargetMode') === 'External';
      map.set(id, { type: attr(tag, 'Type') ?? '', target: external ? target : resolvePath(dir, target) });
    }
    return map;
  }

  /** Sheet name → worksheet part path, from xl/workbook.xml, or xl/workbook.bin in an .xlsb. */
  sheetPaths(): Map<string, string> {
    const map = new Map<string, string>();
    const xml = this.read('xl/workbook.xml');
    if (!xml) return this.binarySheetPaths();
    const rels = this.rels('xl/workbook.xml');
    for (const tag of xml.match(/<(?:\w+:)?sheet\b[^>]*>/g) ?? []) {
      const name = attr(tag, 'name');
      const rid = attr(tag, 'r:id') ?? attr(tag, 'id');
      const target = rid ? rels.get(rid)?.target : undefined;
      if (name !== null && target) map.set(name, target);
    }
    return map;
  }

  private binarySheetPaths(): Map<string, string> {
    const map = new Map<string, string>();
    const content = (this.entry('xl/workbook.bin') as CfbEntry | undefined)?.content;
    if (!content) return map;
    const rels = this.rels('xl/workbook.bin');
    try {
      for (const { type, body } of records(Uint8Array.from(content as ArrayLike<number>))) {
        if (type === END_BUNDLE_SHEETS) break;
        if (type !== BUNDLE_SHEET) continue;
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const id = wideString(view, 8); // after its visibility and number
        const target = rels.get(id.text)?.target;
        if (target) map.set(wideString(view, id.end).text, target);
      }
    } catch {
      // A damaged list: SheetJS says so if it can't read the workbook, and only what charts read is missed
    }
    return map;
  }
}

/** Whether a part is one of an .xlsb's binary ones, which hold no XML to look through. */
export const isBinaryPart = (path: string) => /\.bin$/i.test(path);

/** Resolve a relationship target against the directory of its source part. */
function resolvePath(dir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = dir ? dir.split('/') : [];
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

export function decodeXml(s: string): string {
  return s.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (_m, hex: string, dec: string, named: string) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(parseInt(dec, 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[named as 'amp']!;
  });
}

/** The decoded value of attribute `name` in an XML start tag, or null. */
export function attr(tag: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`\\s${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  if (!m) return null;
  return decodeXml(m[1] ?? m[2]);
}

// ── Tables ───────────────────────────────────────────────────────────────────

/** Excel tables, from the table parts each worksheet links to. */
export function readTables(parts: WorkbookParts, sheetNames: readonly string[]): ExcelTable[] {
  const tables: ExcelTable[] = [];
  const paths = parts.sheetPaths();
  for (const sheetName of sheetNames) {
    const sheetPath = paths.get(sheetName);
    if (!sheetPath) continue;
    for (const rel of parts.rels(sheetPath).values()) {
      if (!/\/table$/.test(rel.type)) continue;
      const xml = parts.read(rel.target);
      const tag = xml ? /<(?:\w+:)?table\b[^>]*>/.exec(xml)?.[0] : undefined;
      if (!xml || !tag) continue;
      const ref = attr(tag, 'ref');
      const name = attr(tag, 'displayName') ?? attr(tag, 'name');
      if (!ref || !name) continue;
      const columns = (xml.match(/<(?:\w+:)?tableColumn\b[^>]*>/g) ?? [])
        .map((t) => attr(t, 'name') ?? '')
        .filter(Boolean);
      const totalsRows = Number(attr(tag, 'totalsRowCount') ?? 0);
      tables.push({ name, ref, targetSheet: sheetName, cells: ref, ...(columns.length ? { columns } : {}), ...(totalsRows > 0 ? { totalsRows } : {}), ...(attr(tag, 'headerRowCount') === '0' ? { headerless: true as const } : {}) });
    }
  }
  return tables;
}

// ── External links ──────────────────────────────────────────────────────────

export interface ExternalName {
  sheet: string;
  cells: string;
}

export interface ExternalLink {
  /** The linked file's name, without its folder. */
  file: string;
  /** The link's target as stored: a relative or absolute path, or a URL. */
  path: string;
  /** The linked workbook's sheet names, as cached in the link part. */
  sheetNames: string[];
  /** Workbook-scope names in the linked workbook, lowercase name → target. */
  names: Map<string, ExternalName>;
}

/**
 * Formulas name an external workbook by its 1-based position among the
 * workbook's <externalReference> elements: `[1]Sheet!A1`. Returns those
 * positions as strings mapped to the link they name. Without workbook.xml,
 * falls back to the externalLinkN.xml part numbers.
 */
export function readExternalLinks(parts: WorkbookParts): Map<string, ExternalLink> {
  const out = new Map<string, ExternalLink>();
  const linkPaths: string[] = [];
  const wbXml = parts.read('xl/workbook.xml');
  if (wbXml) {
    const rels = parts.rels('xl/workbook.xml');
    for (const tag of wbXml.match(/<(?:\w+:)?externalReference\b[^>]*>/g) ?? []) {
      const rid = attr(tag, 'r:id') ?? attr(tag, 'id');
      const target = rid ? rels.get(rid)?.target : undefined;
      if (target) linkPaths.push(target);
    }
  }
  if (linkPaths.length === 0) {
    for (let i = 1; parts.read(`xl/externalLinks/externalLink${i}.xml.rels`) !== null || parts.read(`xl/externalLinks/externalLink${i}.xml`) !== null; i++) {
      linkPaths.push(`xl/externalLinks/externalLink${i}.xml`);
    }
  }

  linkPaths.forEach((path, i) => {
    const xml = parts.read(path) ?? '';
    const book = /<(?:\w+:)?externalBook\b[^>]*>/.exec(xml)?.[0];
    const rid = book ? attr(book, 'r:id') ?? attr(book, 'id') : null;
    const rels = parts.rels(path);
    const target = (rid ? rels.get(rid)?.target : undefined) ?? [...rels.values()][0]?.target;
    if (!target) return;
    const file = decodeUriSafe(target.replace(/\\/g, '/').split('/').pop() ?? target);
    if (!file) return;
    const sheetNames = (xml.match(/<(?:\w+:)?sheetName\b[^>]*>/g) ?? []).map((t) => attr(t, 'val') ?? '');
    const names = new Map<string, ExternalName>();
    for (const tag of xml.match(/<(?:\w+:)?definedName\b[^>]*>/g) ?? []) {
      const name = attr(tag, 'name');
      const refersTo = attr(tag, 'refersTo');
      if (!name || !refersTo || attr(tag, 'sheetId') !== null) continue;
      const parsed = splitSheetRef(refersTo.replace(/^=/, ''));
      if (parsed?.sheet && !parsed.workbook) names.set(name.toLowerCase(), { sheet: parsed.sheet, cells: parsed.cells });
    }
    out.set(String(i + 1), { file, path: decodeUriSafe(target), sheetNames, names });
  });
  return out;
}

/** Percent-decode a link target's file name; a literal % (Rates 100%.xlsx) is kept as is. */
export function decodeUriSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Split a single sheet-qualified reference such as `'IBNR Summary'!$E$15`,
 * `[2]Control!$B$5` or `'[2]Sheet Name'!A1` into its parts. Returns null for
 * anything else, such as a formula.
 */
export function splitSheetRef(ref: string): { workbook: string | null; sheet: string; cells: string } | null {
  const m = /^(?:'(?:\[([^\]]+)\])?((?:[^']|'')+)'|(?:\[([^\]]+)\])?([^'![\]()=,+\-*/&^<>" ]+))!(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d+:\$?\d+)$/.exec(ref.trim());
  if (!m) return null;
  const [, wbQuoted, sheetQuoted, wbUnquoted, sheetUnquoted, cells] = m;
  return {
    workbook: wbQuoted ?? wbUnquoted ?? null,
    sheet: sheetQuoted ? sheetQuoted.replace(/''/g, "'") : sheetUnquoted,
    cells,
  };
}

// ── Shared formulas ─────────────────────────────────────────────────────────

/** A sheet name SheetJS would mistake for a cell address. */
export const CELL_LIKE_SHEET_RE = /^\$?[A-Za-z]{1,3}\$?\d+$/;

/**
 * SheetJS expands a shared formula by shifting every cell-like token in it,
 * including sheet names such as Q1 or M01, so `SUM(Q1:Q4!C12)` filled right
 * becomes `SUM(R1:R4!D12)`. For a sheet whose shared formulas mention any of
 * `cellLikeSheets`, this re-expands them from the raw worksheet XML with
 * `shiftFormula`, which leaves sheet names alone, and writes the result back
 * to the cells' `f`.
 */
export function repairSharedFormulas(
  parts: WorkbookParts,
  sheetPath: string,
  sheet: XLSX.WorkSheet,
  cellLikeSheets: readonly string[],
): void {
  if (cellLikeSheets.length === 0) return;
  const xml = parts.read(sheetPath);
  if (!xml || !xml.includes('t="shared"')) return;
  const mention = new RegExp(
    `(?<![\\w.])(?:${cellLikeSheets.map((s) => s.replace(/[.*+?^${}()|[\]\\$]/g, '\\$&')).join('|')})(?![\\w(])`,
    'i',
  );

  const masters = new Map<string, { formula: string; col: number; row: number }>();
  const dependents: Array<{ address: string; si: string }> = [];
  // <f> is the first child of <c> in a worksheet.
  const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>\s*<(?:\w+:)?f\b([^>]*?)(?:\/>|>([^<]*)<\/(?:\w+:)?f>))/g;
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(xml)) !== null) {
    const fAttrs = m[2];
    if (fAttrs === undefined || !/\st\s*=\s*"shared"/.test(fAttrs)) continue;
    const address = attr(m[1], 'r');
    const si = attr(fAttrs, 'si');
    if (!address || si === null) continue;
    const text = m[3] !== undefined ? decodeXml(m[3]) : '';
    if (text && attr(fAttrs, 'ref') !== null) {
      if (!mention.test(text)) continue;
      const a = parseAddress(address);
      if (a) masters.set(si, { formula: text, ...a });
    } else {
      dependents.push({ address, si });
    }
  }
  if (masters.size === 0) return;

  for (const { address, si } of dependents) {
    const master = masters.get(si);
    const cell = (sheet as Record<string, XLSX.CellObject | undefined>)[address];
    const a = parseAddress(address);
    if (!master || !cell || !a) continue;
    cell.f = shiftFormula(master.formula, a.col - master.col, a.row - master.row);
  }
}
