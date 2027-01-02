import * as XLSX from 'xlsx';
import type { WorkbookFile, ParsedSheet, SheetReference, SheetWorkload, NamedRange, NamedRangeTarget, ExcelTable, CellIssue, LinkTarget, OwnFormulas } from '../types';
import { ACCESS_EXT_RE, EXCEL_EXT_RE } from './fileKinds';
import { maskStringLiterals, withoutOwnNumber } from './formulaText';
import { readTypedLines } from './typedLines';
import { OwnFormulaList, pinned, tableRange } from './ownFormulas';
import { WHOLE_SHEET, analyzeCells, boxRange, rangeBox, structuredRanges, type FormulaDeps } from './cellGraph';

export { structuredRanges };
import {
  CELL_LIKE_SHEET_RE, WorkbookParts, readExternalLinks, readTables, isBinaryPart, repairSharedFormulas, splitSheetRef,
  type ExternalLink,
} from './workbookParts';
import { readObjects, type ObjectRead } from './objectReads';
import { readConnections } from './connections';
import type { CellTable, FileRead } from './powerQuery';
import { indexToCol } from './shiftFormula';
import { numberXlsLinks, tidySheetRuns } from './xlsLinks';
import { dropAddedSheets, numberXlsbLinks } from './xlsbLinks';

/** The most #REF! and INDIRECT cells listed per sheet; the workload counts them all. */
export const MAX_ISSUE_CELLS = 500;

// Cell-ref portion supports: A1, $A$1, A1:B2, $A$1:$B$2, A:A, 1:10
const CELL_RE = '(?:\\$?[A-Z]+\\$?\\d+(?::\\$?[A-Z]+\\$?\\d+)?|\\$?[A-Z]+:\\$?[A-Z]+|\\$?\\d+:\\$?\\d+)';
// Unquoted sheet names: start with letter, digit, or underscore, continue with word chars, dots, spaces
const UNQUOTED_SHEET = '[A-Za-z0-9_\\u00C0-\\u024F][\\w. ]*';
// Full reference regex with cell capture. An unquoted sheet name starts a
// word, so #REF!B4 (a deleted reference) is not a sheet called REF.
const REF_WITH_CELL_RE = new RegExp(
  `(?:'(?:\\[([^\\]]+)\\])?([^']*(?:''[^']*)*)'|(?:\\[([^\\]]+)\\])?(?<![#\\w.])(${UNQUOTED_SHEET}))!(${CELL_RE})`,
  'g',
);
const MALFORMED_EXT_QUOTED_RE = new RegExp(
  `\\[([^\\]]+)\\]'([^']*(?:''[^']*)*)'!(${CELL_RE})`,
  'g',
);

// 3D reference: Sheet1:Sheet3!A1 or 'Sheet 1':'Sheet 3'!A1:B2
// Captures: [1] startSheet quoted, [2] endSheet quoted, [3] startSheet unquoted,
//           [4] endSheet unquoted, [5] cell range
const REF_3D_RE = new RegExp(
  `(?:'([^']*(?:''[^']*)*)':'([^']*(?:''[^']*)*)'|(${UNQUOTED_SHEET}):(${UNQUOTED_SHEET}))!(${CELL_RE})`,
  'g',
);

// External defined name: [1]!Name or '[1]'!Name (not a function call)
const EXTERNAL_NAME_RE = /(?:'\[([^\]]+)\]'|\[([^\]]+)\])!([\p{L}_\\][\p{L}\p{N}_.]*)(?![\p{L}\p{N}_.([!])/gu;
// A table in another workbook: [1]!Sales[Amount]
const EXTERNAL_TABLE_RE = /(?:'\[([^\]]+)\]'|\[([^\]]+)\])!([\p{L}_\\][\p{L}\p{N}_.]*)(?=\[)/gu;
// A reference to a cell on the formula's own sheet: B6, $C$1, B3:B5, $A:$A, 2:2.
// Not part of a name, a function call, a sheet-qualified or 3D reference.
const LOCAL_CELL_RE = /(?<![\p{L}\p{N}_.!'\]$:#])(?:\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+)(?![\p{L}\p{N}_.(![:])/gu;
const LAMBDA_RE = /^(?:_xlfn\.)?LAMBDA\(/i;

/** `Data!a1` → `Data!A1`: Excel reads a text address in any case; sheet and workbook names keep theirs. */
function upperCaseCell(address: string): string {
  const bang = address.lastIndexOf('!');
  const cell = bang === -1 ? address : address.slice(bang + 1);
  if (!/^\$?[a-z]{1,3}\$?\d+(:\$?[a-z]{1,3}\$?\d+)?$/i.test(cell)) return address;
  return address.slice(0, bang + 1) + cell.toUpperCase();
}

/**
 * The text addresses in INDIRECT("...") calls, appended to a formula so the
 * reference passes read them, and the number of INDIRECT calls whose address
 * is built when Excel calculates or written in R1C1 style.
 */
function indirectAddresses(formula: string): { text: string; dynamic: number } {
  if (!/INDIRECT\(/i.test(formula)) return { text: '', dynamic: 0 };
  let text = '';
  let dynamic = 0;
  // Text comes first, so an INDIRECT( inside it, as in a typed list of choices, is no call
  const call = /"(?:[^"]|"")*"|INDIRECT\(\s*(?:"((?:[^"]|"")*)"\s*(?=[,)]))?/gi;
  let m: RegExpExecArray | null;
  while ((m = call.exec(formula)) !== null) {
    if (m[0].startsWith('"')) continue;
    // INDIRECT("R1C1",FALSE) is in R1C1 style, which these passes do not read
    const mode = m[1] === undefined ? null : /^\s*,([^,)]*)\)/.exec(formula.slice(call.lastIndex));
    if (m[1] === undefined || (mode && !/^\s*(TRUE|1)\s*$/i.test(mode[1]))) dynamic++;
    else text += `,${upperCaseCell(m[1].replace(/""/g, '"'))}`; // a comma, so B1 before it cannot join the sheet name
  }
  return { text, dynamic };
}

/**
 * ROW(A1), COLUMN(Data!B2), ROWS(A1:A9) and COLUMNS(...) use where a range is,
 * not what it holds, so their lone reference is blanked: it neither links the
 * sheets nor makes a cell depend on itself.
 */
// A bare reference: A1, $A$1:$B$9, A:A, 2:2, optionally Sheet! or 'My Sheet'! first
const ADDRESS_ONLY_RE = /^\s*(?:(?:'(?:[^']|'')*'|[\p{L}\p{N}_.[\]]+)!)?(?:\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+)\s*$/iu;

function maskAddressOnly(formula: string): string {
  if (!/\b(?:ROWS?|COLUMNS?)\(/i.test(formula)) return formula;
  return formula.replace(/(\b(?:ROWS?|COLUMNS?)\()([^(),"]+)(?=\))/gi, (whole, fn: string, arg: string) =>
    ADDRESS_ONLY_RE.test(arg) ? fn + ' '.repeat(arg.length) : whole);
}

const REF_BODY = String.raw`\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+`;
const REF_QUALIFIER = String.raw`(?:'(?:[^']|'')*'|[\p{L}\p{N}_.[\]]+)!`;
// Two references with only whitespace between them: Excel's intersection operator
const INTERSECTION_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_.$:!'\]])(${REF_QUALIFIER})?(${REF_BODY})\s+(${REF_QUALIFIER})?(${REF_BODY})(?![\p{L}\p{N}_.$:!(])`, 'gu');

/**
 * Excel's space operator reads only where two ranges cross: `SUM(A1:C3 B2:B5)`
 * reads B2:B3. Each crossing of two ranges on the same sheet becomes that
 * range, or `#NULL!` when they don't cross, so the cells it never reads
 * don't make a loop. Ranges on different sheets are left as written.
 */
export function intersectRanges(formula: string): string {
  if (!/[\dA-Z$]\s+['$\p{L}\p{N}_.[]/u.test(formula)) return formula;
  let out = formula;
  for (let before = ''; before !== out; ) {
    before = out;
    out = out.replace(INTERSECTION_RE, (whole, q1: string | undefined, r1: string, q2: string | undefined, r2: string, at: number, text: string) => {
      // Words inside a quoted sheet name ('Data A1 B2'!C1) or a column header (Sales[Code A1 B2]) are not references
      if (text.slice(0, at).split("'").length % 2 === 0 || insideBrackets(text, at)) return whole;
      if (q1 !== q2 && !(q1 && q2 && q1.toLowerCase() === q2.toLowerCase())) return whole;
      const a = rangeBox(r1), b = rangeBox(r2);
      if (!a || !b) return whole;
      const box = { c1: Math.max(a.c1, b.c1), c2: Math.min(a.c2, b.c2), r1: Math.max(a.r1, b.r1), r2: Math.min(a.r2, b.r2) };
      if (box.c1 > box.c2 || box.r1 > box.r2) return '#NULL!';
      return (q1 ?? '') + boxRange(box);
    });
  }
  return out;
}

/** Whether `index` falls inside [...], such as a structured reference's column list. */
function insideBrackets(formula: string, index: number): boolean {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    if (formula[i] === "'" && depth > 0) i++; // '[ or '] escapes a bracket in a column name
    else if (formula[i] === '[') depth++;
    else if (formula[i] === ']' && depth > 0) depth--;
  }
  return depth > 0;
}

/** The bracketed part right after `index` in a formula, `[...]` with nested brackets, or ''. */
function bracketAt(formula: string, index: number): string {
  if (formula[index] !== '[') return '';
  let depth = 0;
  for (let i = index; i < formula.length; i++) {
    if (formula[i] === "'") i++;
    else if (formula[i] === '[') depth++;
    else if (formula[i] === ']' && --depth === 0) return formula.slice(index + 1, i);
  }
  return '';
}

function unescapeQuotedSheetName(sheetName: string): string {
  return sheetName.replace(/''/g, "'");
}

// ── External links ──────────────────────────────────────────────────────────

function linkFiles(links: Map<string, ExternalLink>): Map<string, string> {
  return new Map([...links].map(([index, link]) => [index, link.file]));
}

/** Link index as formulas write it ("1" in [1]Sheet!A1) → the linked file's name. */
export function buildExternalLinkMap(wb: XLSX.WorkBook): Map<string, string> {
  return linkFiles(readExternalLinks(new WorkbookParts(wb)));
}

// ── Named range extraction ───────────────────────────────────────────────────

/**
 * Defined names. A name that points into another workbook (`[2]Control!$B$5`)
 * gets that workbook as its target, resolved through `linkMap` when the
 * qualifier is a link index. A name defined by a formula
 * (`OFFSET(Ledger!$B$2,0,0,COUNTA(Ledger!$A:$A)-1,1)`) targets every sheet the
 * formula reads, and a constant (`0.035`) targets none.
 */
export function extractNamedRanges(
  wb: XLSX.WorkBook,
  linkMap: Map<string, string> = new Map(),
  externalLinks: ReadonlyMap<string, ExternalLink> = new Map(),
  workbookName = '',
): NamedRange[] {
  const names = (wb.Workbook?.Names ?? []) as Array<{
    Name?: string;
    Ref?: string;
    Sheet?: number;
  }>;
  const ranges: NamedRange[] = [];

  for (const entry of names) {
    if (!entry.Name || !entry.Ref) continue;
    // Skip Excel built-in names like _xlnm.Print_Area
    if (entry.Name.startsWith('_xlnm.') || entry.Name.startsWith('_xlnm\\')) continue;

    const ref = withoutOwnNumber(entry.Ref.replace(/^=/, ''), workbookName);
    const scope: 'workbook' | 'sheet' = entry.Sheet != null ? 'sheet' : 'workbook';
    const scopeSheet = entry.Sheet != null ? (wb.SheetNames[entry.Sheet] ?? undefined) : undefined;

    // A single range: "Sheet1!A1:B10", "'Sheet Name'!C3" or "[2]Control!$B$5"
    const split = ref.includes('#REF!') ? null : splitSheetRef(ref);
    if (split) {
      const targetWorkbook = split.workbook ? (linkMap.get(split.workbook) ?? split.workbook) : null;
      ranges.push({ name: entry.Name, ref, targetSheet: split.sheet, targetWorkbook, cells: split.cells, scope, scopeSheet });
      continue;
    }
    // A formula or a constant: its targets come below; a #REF! name reads nothing
    ranges.push({ name: entry.Name, ref, targetSheet: '', targetWorkbook: null, cells: ref, scope, scopeSheet, targets: [], formula: true });
  }

  resolveFormulaNames(ranges, wb.SheetNames, linkMap, externalLinks);
  return ranges;
}

/**
 * Fill in the targets of names defined by formulas. A definition that uses
 * other names (`TotalLoad = OffBal*(1+ExpenseLoad)`, or a LAMBDA) reads what
 * they read, so the targets are recomputed until no name gains one; each round
 * follows one more step of a chain.
 */
function resolveFormulaNames(
  ranges: NamedRange[],
  sheetNames: readonly string[],
  linkMap: Map<string, string>,
  externalLinks: ReadonlyMap<string, ExternalLink>,
) {
  const formulaNames = ranges.filter((nr) => nr.formula);
  if (formulaNames.length === 0) return;
  // Definitions are read in one pass per scope, as the cells of a scratch sheet
  const byScope = new Map<string, NamedRange[]>();
  for (const nr of formulaNames) {
    const scope = nr.scope === 'sheet' ? (nr.scopeSheet ?? '') : '';
    byScope.set(scope, [...(byScope.get(scope) ?? []), nr]);
  }
  for (let round = 0; round < 20; round++) {
    let changed = false;
    for (const [scope, names] of byScope) {
      const definitions: Record<string, unknown> = {};
      names.forEach((nr, i) => { definitions[`A${i + 1}`] = { t: 'n', v: 0, f: nr.ref }; });
      // No sheet is the definition's own, so every sheet reference comes back
      const { references } = extractReferences(
        definitions as XLSX.WorkSheet, '', '', linkMap, namesVisibleFrom(ranges, scope), new Map(), sheetNames, externalLinks,
      );
      const found = new Map<number, NamedRangeTarget[]>();
      for (const r of references) {
        if (r.tableName) continue;
        const i = Number(r.sourceCell.slice(1)) - 1;
        const remoteName = r.remoteName ?? (r.externalName && !r.targetSheet ? r.namedRangeName : undefined);
        const target: NamedRangeTarget = {
          targetWorkbook: r.targetWorkbook, targetSheet: r.targetSheet, cells: r.cells.join(', '), ...(remoteName ? { remoteName } : {}),
        };
        const list = found.get(i) ?? [];
        const same = list.find((t) => t.targetWorkbook === target.targetWorkbook && t.targetSheet === target.targetSheet && t.remoteName === target.remoteName);
        if (!same) list.push(target);
        else for (const c of target.cells.split(', ')) if (!same.cells.split(', ').includes(c)) same.cells += `, ${c}`;
        found.set(i, list);
      }
      names.forEach((nr, i) => {
        const targets = found.get(i) ?? [];
        if (JSON.stringify(targets) === JSON.stringify(nr.targets)) return;
        changed = true;
        nr.targets = targets;
        nr.targetSheet = targets[0]?.targetSheet ?? '';
        nr.targetWorkbook = targets[0]?.targetWorkbook ?? null;
        nr.cells = targets[0]?.cells ?? nr.ref;
      });
    }
    if (!changed) return;
  }
}

/** Every range a name reads: its targets, or the one range in targetSheet. */
export function namedRangeTargets(nr: NamedRange): NamedRangeTarget[] {
  if (nr.targets) return nr.targets;
  return nr.targetSheet ? [{ targetWorkbook: nr.targetWorkbook, targetSheet: nr.targetSheet, cells: nr.cells }] : [];
}

/**
 * The names a formula on `sheetName` can use, keyed by lower-case name: the
 * workbook's names with that sheet's own names in their place. Each
 * sheet-scoped name is also keyed as `sheet!name`, for a formula elsewhere that
 * qualifies it (Jan!MonthNum), and each workbook name as `!name`, for one that
 * qualifies it with the workbook (Book.xlsx!Rate).
 */
export function namesVisibleFrom(namedRanges: readonly NamedRange[], sheetName: string): Map<string, NamedRange> {
  const map = new Map<string, NamedRange>();
  const own = sheetName.toLowerCase();
  for (const nr of namedRanges) {
    if (nr.scope !== 'workbook' || map.has(nr.name.toLowerCase())) continue;
    map.set(nr.name.toLowerCase(), nr);
    map.set(`!${nr.name.toLowerCase()}`, nr);
  }
  for (const nr of namedRanges) {
    if (nr.scope !== 'sheet' || !nr.scopeSheet) continue;
    const scopeSheet = nr.scopeSheet.toLowerCase();
    map.set(`${scopeSheet}!${nr.name.toLowerCase()}`, nr);
    if (scopeSheet === own) map.set(nr.name.toLowerCase(), nr);
  }
  return map;
}

// ── Excel table extraction ───────────────────────────────────────────────────

/**
 * Excel tables. SheetJS Community Edition does not read table parts, so they
 * come from the zip (`xl/tables/*.xml`); a SheetJS build that exposes
 * `!tables` on a sheet is used when the zip has none.
 */
export function extractTables(wb: XLSX.WorkBook, parts: WorkbookParts = new WorkbookParts(wb)): ExcelTable[] {
  const fromParts = readTables(parts, wb.SheetNames);
  if (fromParts.length > 0) return fromParts;
  const tables: ExcelTable[] = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName] as Record<string, unknown>;
    if (!ws) continue;
    const rawTables = ws['!tables'];
    if (!Array.isArray(rawTables)) continue;
    for (const entry of rawTables as {
      name?: string;
      displayName?: string;
      ref?: string;
      columns?: Array<{ name?: string } | string>;
    }[]) {
      if (!entry.ref) continue;
      const name = entry.displayName ?? entry.name ?? 'Table';
      let columns: string[] | undefined;
      if (Array.isArray(entry.columns) && entry.columns.length > 0) {
        const names = entry.columns.map((c) =>
          typeof c === 'string' ? c : (c as { name?: string }).name ?? '',
        ).filter(Boolean);
        if (names.length > 0) columns = names;
      }
      tables.push({
        name,
        ref: entry.ref,
        targetSheet: sheetName,
        cells: entry.ref,
        ...(columns ? { columns } : {}),
      });
    }
  }
  return tables;
}


/**
 * The formula as Excel shows it, with each link index named:
 * `[3]Sheet!A1` → `[Prior.xlsx]Sheet!A1`, quoted as Excel quotes it when
 * the file name has spaces: `'[Prior Year.xlsx]Sheet'!A1`.
 */
export function displayFormula(formula: string, linkMap: ReadonlyMap<string, string>): string {
  if (linkMap.size === 0 || !formula.includes('[')) return formula;
  const masked = maskStringLiterals(formula);
  // [n] opening a reference to another workbook: followed by its sheet and !, or by ! and a name.
  // After a comma it can also be a column called 3: Sales[[#This Row],[3]]
  const re = /(?<![\w\][#@])\[(\d+)\]/g;
  const UNQUOTED_SHEET = /^[^\s!'"(),;+\-*/^&=<>[\]]*!/;
  const QUOTED_SHEET = /^(?:[^']|'')*'!/;
  let out = '';
  let last = 0;
  for (const m of masked.matchAll(re)) {
    const file = linkMap.get(m[1]);
    if (!file || insideBrackets(masked, m.index)) continue;
    const rest = masked.slice(m.index + m[0].length);
    const quoted = formula[m.index - 1] === "'";
    const sheet = (quoted ? QUOTED_SHEET : UNQUOTED_SHEET).exec(rest)?.[0];
    if (sheet === undefined) continue;
    out += formula.slice(last, m.index);
    if (quoted) {
      out += `[${file.replace(/'/g, "''")}]`;
      last = m.index + m[0].length;
    } else {
      const sheetName = sheet.slice(0, -1);
      const needsQuotes = sheetName !== '' && /[^\p{L}\p{N}_.]/u.test(file + sheetName);
      out += needsQuotes ? `'[${file.replace(/'/g, "''")}]${sheetName.replace(/'/g, "''")}'!` : `[${file}]${sheet}`;
      last = m.index + m[0].length + sheet.length;
    }
  }
  return out + formula.slice(last);
}

// ── Reference extraction ────────────────────────────────────────────────────

/** The workbook in a `[Book.xlsx]` qualifier ending right at `index`, if any. */
function externalWorkbookBefore(formula: string, index: number): string | null {
  return /\[([^\]]+)\]$/.exec(formula.slice(0, index))?.[1] ?? null;
}

export function extractReferences(
  sheet: XLSX.WorkSheet,
  sheetName: string,
  workbookName: string,
  linkMap: Map<string, string>,
  namedRangeMap: Map<string, NamedRange>,
  tableMap: Map<string, ExcelTable> = new Map(),
  sheetNames: readonly string[] = [],
  externalLinks: ReadonlyMap<string, ExternalLink> = new Map(),
  /** When given, receives each formula cell with every range it reads, for the cell-level check. */
  deps?: FormulaDeps[],
): { references: SheetReference[]; workload: SheetWorkload; issues: CellIssue[]; unlisted: Record<CellIssue['kind'], number>; own?: OwnFormulas } {
  const refs: SheetReference[] = [];
  const workload: SheetWorkload = { totalFormulas: 0, withinSheetRefs: 0, crossSheetRefs: 0, crossFileRefs: 0, brokenRefs: 0, indirectRefs: 0 };
  const issues: CellIssue[] = [];
  const unlisted = { broken: 0, indirect: 0 };
  const ownList = deps ? new OwnFormulaList() : null;
  if (!sheet) return { references: refs, workload, issues, unlisted };

  const selfSheet = sheetName.toLowerCase();
  const selfWb = workbookName.toLowerCase().replace(EXCEL_EXT_RE, '');
  const sheetIndex = new Map<string, number>();
  sheetNames.forEach((name, i) => {
    if (!sheetIndex.has(name.toLowerCase())) sheetIndex.set(name.toLowerCase(), i);
  });

  // Build a single combined regex for all named range names: \b(Name1|Name2|...)\b(?!!)
  // The (?!!) avoids sheet refs like Sheet2!A1; a name followed by ( is a
  // function call unless the name is a LAMBDA
  let namedRangeRe: RegExp | null = null;
  if (namedRangeMap.size > 0) {
    // One spelling per name, as defined: lower-casing can change a name's
    // letters (İ), and the regex then no longer matches it
    const spellings = new Map<string, string>();
    for (const nr of namedRangeMap.values()) {
      if (!spellings.has(nr.name.toLowerCase())) spellings.set(nr.name.toLowerCase(), nr.name);
    }
    const escaped = [...spellings.values()].map((name) =>
      name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
    // A LAMBDA parameter or LET variable is saved as _xlpm.Name and is not the workbook name
    namedRangeRe = new RegExp(`(?<!_xlpm\\.)\\b(${escaped.join('|')})\\b(?!!)`, 'gi');
  }

  // Build a regex for Excel table names: TableName[ means structured reference like TableName[Column]
  // Also match plain TableName\b when not followed by ( (to catch full-table references)
  let tableRe: RegExp | null = null;
  if (tableMap.size > 0) {
    // Longest names first, so Sales.Total wins over Sales
    const escaped = Array.from(tableMap.values())
      .map((t) => t.name)
      .sort((x, y) => y.length - x.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    // TableName[ (structured ref, also Query.Result[) or TableName not followed
    // by more of a name, a function call or a sheet qualifier
    tableRe = new RegExp(`(?<![\\w.])(${escaped.join('|')})(?:\\[|(?![\\w(!]))`, 'gi');
  }

  for (const [cellAddr, cell] of Object.entries(sheet)) {
    if (cellAddr.startsWith('!') || !cell || typeof cell !== 'object') continue;
    const raw: string | undefined = (cell as XLSX.CellObject).f;
    if (!raw) continue;
    const formula = withoutOwnNumber(raw, workbookName);
    const formulaText = displayFormula(formula, linkMap);
    // Mask string literals so regex passes don't produce false-positive refs
    // from ref-like patterns inside "..." segments. Keep original for display.
    // The text address of an INDIRECT is a reference, so it is read too.
    const indirect = indirectAddresses(formula);
    const written = maskAddressOnly(maskStringLiterals(formula));
    const crossed = intersectRanges(written);
    const maskedFormula = crossed + indirect.text;
    workload.indirectRefs += indirect.dynamic;
    const broken = maskedFormula.split('#REF!').length - 1;
    workload.brokenRefs += broken;
    for (const kind of [...(broken ? ['broken' as const] : []), ...(indirect.dynamic ? ['indirect' as const] : [])]) {
      if (issues.length < MAX_ISSUE_CELLS) issues.push({ kind, cell: cellAddr, formula: formulaText });
      else unlisted[kind]++;
    }
    // For the local name and table passes, external names ([1]!Total), tables
    // in other workbooks ([1]!Sales[) and quoted sheet names ('Sales Data'!A1)
    // are blanked too
    let namesFormula = maskedFormula.includes(']!')
      ? maskedFormula.replace(EXTERNAL_NAME_RE, (m) => ' '.repeat(m.length)).replace(EXTERNAL_TABLE_RE, (m) => ' '.repeat(m.length))
      : maskedFormula;
    if (namesFormula.includes("'")) {
      namesFormula = namesFormula.replace(/'(?:[^']|'')*'(?=!)/g, (m) => ' '.repeat(m.length));
    }

    workload.totalFormulas++;
    // Most formulas in a big model read only their own sheet, so the passes for other sheets and books are skipped
    const qualified = maskedFormula.includes('!');
    const bracketed = maskedFormula.includes('[');

    let match: RegExpExecArray | null;
    // Group matches per (workbook, sheet) pair within this formula
    const byTarget = new Map<string, SheetReference>();
    // Ranges on this formula's own sheet, and the cells of tables it reads, for the cell-level check
    const ownReads: string[] = [];
    // The same through a name, and through a table as its cells move when the formula is copied
    const ownNamed: string[] = [];
    const ownTable: string[] = [];
    const tableReads: Array<{ sheet: string; range: string }> = [];
    // Tables and 3D spans in other workbooks, whose cells only the loaded workbook knows
    const externalTableReads: FormulaDeps['external'] = [];

    function addFormulaReference(targetWorkbook: string | null, targetSheet: string, cellRange: string) {
      if (!targetSheet) return;

      if (targetWorkbook && linkMap.has(targetWorkbook)) {
        targetWorkbook = linkMap.get(targetWorkbook)!;
      }

      // Skip self-sheet references (case-insensitive), but count them
      const tgtSheet = targetSheet.toLowerCase();
      if (!targetWorkbook && tgtSheet === selfSheet) {
        workload.withinSheetRefs++;
        ownReads.push(cellRange);
        return;
      }
      if (targetWorkbook) {
        const tgtWb = targetWorkbook.toLowerCase().replace(EXCEL_EXT_RE, '');
        if (tgtWb === selfWb && tgtSheet === selfSheet) {
          workload.withinSheetRefs++;
          ownReads.push(cellRange);
          return;
        }
      }

      const key = `${targetWorkbook ?? ''}|${targetSheet}`;
      if (!byTarget.has(key)) {
        byTarget.set(key, {
          targetWorkbook,
          targetSheet,
          cells: [],
          formula: formulaText,
          sourceCell: cellAddr,
        });
      }
      byTarget.get(key)!.cells.push(cellRange);
    }

    // A 3D reference covers every sheet from the first to the last in workbook
    // order. An external one records only its two ends as sheet links, since
    // that workbook's sheet order is unknown; the cell-level check reads the
    // whole span once that workbook is loaded. For a local unquoted one
    // (Jan:Dec!A1) the first pass has already recorded the end sheet.
    function add3D(external: string | null, startSheet: string, endSheet: string, cellRange: string, withEnd: boolean) {
      addFormulaReference(external, startSheet, cellRange);
      if (external || withEnd) addFormulaReference(external, endSheet, cellRange);
      if (external) {
        const workbook = linkMap.get(external) ?? external;
        const start = byTarget.get(`${workbook}|${startSheet}`);
        if (start && startSheet.toLowerCase() !== endSheet.toLowerCase()) {
          const spans = (start.spanThrough ??= []);
          const span = spans.find((s) => s.sheet.toLowerCase() === endSheet.toLowerCase());
          if (span) span.cells.push(cellRange);
          else spans.push({ sheet: endSheet, cells: [cellRange] });
        }
        const self = workbook.toLowerCase().replace(EXCEL_EXT_RE, '') === selfWb;
        if (deps && !self) {
          for (const range of cellRange.split(/,\s*/)) externalTableReads.push({ workbook, targetSheet: startSheet, range, throughSheet: endSheet });
        }
        return;
      }
      const a = sheetIndex.get(startSheet.toLowerCase());
      const b = sheetIndex.get(endSheet.toLowerCase());
      if (a === undefined || b === undefined) return;
      for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) {
        addFormulaReference(null, sheetNames[i], cellRange);
      }
    }

    // External 3D references ([Book.xlsx]Jan:Mar!A1) are recorded in the 3D
    // pass below, so the first pass skips the end sheet it would otherwise take
    // for a local one.
    const externalSpans3D: Array<[number, number]> = [];
    REF_3D_RE.lastIndex = 0;
    while (qualified && (match = REF_3D_RE.exec(maskedFormula)) !== null) {
      if (externalWorkbookBefore(maskedFormula, match.index)) {
        externalSpans3D.push([match.index, match.index + match[0].length]);
      }
    }

    REF_WITH_CELL_RE.lastIndex = 0;
    while (qualified && (match = REF_WITH_CELL_RE.exec(maskedFormula)) !== null) {
      const [, wbQuoted, sheetQuoted, wbUnquoted, sheetUnquoted, cellRange] = match;
      if (!wbQuoted && sheetQuoted && match.index > 0 && maskedFormula[match.index - 1] === ']') {
        continue;
      }
      const at = match.index;
      if (externalSpans3D.some(([start, end]) => at > start && at < end)) continue;
      const targetSheet = sheetQuoted ? unescapeQuotedSheetName(sheetQuoted) : sheetUnquoted;
      // Sheet names cannot contain ':', so a quoted 'Jan:Dec' is a 3D span.
      const colon = sheetQuoted ? targetSheet.indexOf(':') : -1;
      if (colon !== -1) {
        add3D(wbQuoted ?? null, targetSheet.slice(0, colon), targetSheet.slice(colon + 1), cellRange, true);
        continue;
      }
      addFormulaReference(wbQuoted ?? wbUnquoted ?? null, targetSheet, cellRange);
    }

    MALFORMED_EXT_QUOTED_RE.lastIndex = 0;
    while (qualified && bracketed && (match = MALFORMED_EXT_QUOTED_RE.exec(maskedFormula)) !== null) {
      const [, wbMalformed, sheetMalformed, cellRange] = match;
      addFormulaReference(wbMalformed, unescapeQuotedSheetName(sheetMalformed), cellRange);
    }

    // Second pass: detect named range references in this formula
    if (namedRangeRe) {
      namedRangeRe.lastIndex = 0;
      let nrMatch: RegExpExecArray | null;
      while ((nrMatch = namedRangeRe.exec(namesFormula)) !== null) {
        const matchedName = nrMatch[0];
        if (insideBrackets(namesFormula, nrMatch.index)) continue; // a column header: T[Rate]
        // [1]!Name is an external name, read below
        if (maskedFormula.slice(Math.max(0, nrMatch.index - 2), nrMatch.index) === ']!') continue;
        // Jan!MonthNum names the sheet whose name it means
        const qualifier = maskedFormula[nrMatch.index - 1] === '!'
          ? /(?:'((?:[^']|'')+)'|([\p{L}\p{N}_.]+))!$/u.exec(maskedFormula.slice(0, nrMatch.index))
          : null;
        const qualifiedSheet = qualifier ? (qualifier[1] ? unescapeQuotedSheetName(qualifier[1]) : qualifier[2]) : null;
        const lower = matchedName.toLowerCase();
        // Book.xlsx!Rate (or any qualifier without a sheet name of its own) means the workbook name
        const nr = qualifiedSheet
          ? (namedRangeMap.get(`${qualifiedSheet.toLowerCase()}!${lower}`) ?? namedRangeMap.get(`!${lower}`))
          : namedRangeMap.get(lower);
        if (!nr) continue;
        if (namesFormula[nrMatch.index + matchedName.length] === '(' && !LAMBDA_RE.test(nr.ref)) continue;
        for (const target of namedRangeTargets(nr)) {
          // A range on this sheet is a within-sheet reference
          if (!target.targetWorkbook && !target.remoteName && target.targetSheet.toLowerCase() === selfSheet) {
            workload.withinSheetRefs++;
            ownNamed.push(...target.cells.split(/,\s*/));
            continue;
          }
          const scopeKey = nr.scope === 'sheet' ? `${nr.scopeSheet ?? ''}!` : '';
          const key = `NR|${scopeKey}${nr.name}|${target.targetWorkbook ?? ''}|${target.targetSheet}|${target.remoteName ?? ''}`;
          if (byTarget.has(key)) continue;
          byTarget.set(key, {
            targetWorkbook: target.targetWorkbook,
            targetSheet: target.targetSheet,
            cells: [target.cells],
            formula: formulaText,
            sourceCell: cellAddr,
            namedRangeName: nr.name,
            ...(nr.scope === 'sheet' && nr.scopeSheet ? { namedRangeScopeSheet: nr.scopeSheet } : {}),
            ...(target.remoteName ? { remoteName: target.remoteName } : {}),
          });
        }
      }
    }

    // Third pass: Excel table references. Matching the table name covers every
    // form (Table[Col], Table[[#Headers],[Col]], Query.Result[Col]) with one entry.
    if (tableRe) {
      tableRe.lastIndex = 0;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tableRe.exec(namesFormula)) !== null) {
        if (insideBrackets(namesFormula, tMatch.index)) continue; // a column header: Sales[Revenue]
        const matchedName = tMatch[1] ?? tMatch[0].replace(/\[$/, '');
        const table = tableMap.get(matchedName.toLowerCase());
        if (!table) continue;
        const spec = bracketAt(namesFormula, tMatch.index + matchedName.length);
        const ranges = structuredRanges(table, spec, cellAddr);
        if (deps) for (const range of ranges) tableReads.push({ sheet: table.targetSheet, range });
        // Tables are local to the workbook; skip if same sheet as source
        if (table.targetSheet.toLowerCase() === selfSheet) {
          for (const range of ranges) ownTable.push(tableRange(table, spec, range));
          workload.withinSheetRefs++;
          continue;
        }
        const key = `TBL|${table.name}|${table.targetSheet}`;
        const known = byTarget.get(key);
        if (known) {
          for (const range of ranges) if (!known.cells.includes(range)) known.cells.push(range);
        } else {
          byTarget.set(key, {
            targetWorkbook: null,
            targetSheet: table.targetSheet,
            cells: ranges,
            formula: formulaText,
            sourceCell: cellAddr,
            tableName: table.name,
          });
        }
      }
    }

    // Tables in other workbooks: [1]!Sales[Amount]. connectSheets finds the
    // table's sheet in that workbook when it is loaded.
    EXTERNAL_TABLE_RE.lastIndex = 0;
    while (qualified && bracketed && (match = EXTERNAL_TABLE_RE.exec(maskedFormula)) !== null) {
      const [, wbQuoted, wbUnquoted, name] = match;
      const index = wbQuoted ?? wbUnquoted;
      const targetWorkbook = externalLinks.get(index)?.file ?? linkMap.get(index) ?? index;
      const spec = bracketAt(maskedFormula, match.index + match[0].length);
      if (deps) externalTableReads.push({ workbook: targetWorkbook, targetSheet: '', range: '', remoteName: name, spec });
      const key = `XT|${name.toLowerCase()}|${targetWorkbook}`;
      const known = byTarget.get(key);
      if (known) {
        if (!known.tableParts?.includes(spec)) known.tableParts?.push(spec);
        continue;
      }
      byTarget.set(key, {
        targetWorkbook,
        targetSheet: '',
        cells: [name],
        formula: formulaText,
        sourceCell: cellAddr,
        tableName: name,
        tableParts: [spec],
        externalName: true,
      });
    }

    // Plain references to cells on this sheet: B6, $C$1:$C$9
    LOCAL_CELL_RE.lastIndex = 0;
    while ((match = LOCAL_CELL_RE.exec(namesFormula)) !== null) {
      if (bracketed && insideBrackets(namesFormula, match.index)) continue;
      workload.withinSheetRefs++;
      ownReads.push(match[0]);
    }

    // Fourth pass: [@Rate], [Rate] and [[#This Row],[Rate]] with no table
    // name, in a formula inside a table, read that table
    if (bracketed) {
      let home: ExcelTable | null | undefined;
      for (let i = 0; i < maskedFormula.length; i++) {
        if (maskedFormula[i] !== '[') continue;
        const spec = bracketAt(maskedFormula, i);
        const end = i + spec.length + 2;
        if (!spec || /[\p{L}\p{N}_.\]'!]$/u.test(maskedFormula.slice(0, i)) || /^[\p{L}\p{N}_.'!]/u.test(maskedFormula.slice(end))) { i = Math.max(i, end - 1); continue; }
        i = end - 1;
        if (spec.startsWith('@')) workload.withinSheetRefs++;
        if (!deps) continue;
        if (home === undefined) {
          home = [...tableMap.values()].find((t) => {
            const b = rangeBox(t.ref);
            const c = rangeBox(cellAddr);
            return t.targetSheet.toLowerCase() === selfSheet && b && c && c.c1 >= b.c1 && c.c1 <= b.c2 && c.r1 >= b.r1 && c.r1 <= b.r2;
          }) ?? null;
        }
        if (home) {
          for (const range of structuredRanges(home, spec, cellAddr)) {
            tableReads.push({ sheet: sheetName, range });
            ownTable.push(tableRange(home, spec, range));
          }
        }
      }
    }

    REF_3D_RE.lastIndex = 0;
    while (qualified && (match = REF_3D_RE.exec(maskedFormula)) !== null) {
      const [, startQuoted, endQuoted, startUnquoted, endUnquoted, cellRange] = match;
      add3D(
        externalWorkbookBefore(maskedFormula, match.index),
        startQuoted ? unescapeQuotedSheetName(startQuoted) : startUnquoted,
        endQuoted ? unescapeQuotedSheetName(endQuoted) : endUnquoted,
        cellRange,
        false,
      );
    }

    // External defined names: [1]!TotalIBNR. The link part usually caches
    // where the name points; when it does not, the sheet is left empty and
    // connectSheets resolves the name against the loaded workbook.
    EXTERNAL_NAME_RE.lastIndex = 0;
    while (qualified && bracketed && (match = EXTERNAL_NAME_RE.exec(maskedFormula)) !== null) {
      const [, wbQuoted, wbUnquoted, name] = match;
      const index = wbQuoted ?? wbUnquoted;
      const link = externalLinks.get(index);
      const targetWorkbook = link?.file ?? linkMap.get(index) ?? index;
      const cached = link?.names.get(name.toLowerCase());
      const key = `XN|${name.toLowerCase()}|${targetWorkbook}`;
      if (byTarget.has(key)) continue;
      byTarget.set(key, {
        targetWorkbook,
        targetSheet: cached?.sheet ?? '',
        cells: [cached?.cells ?? name],
        formula: formulaText,
        sourceCell: cellAddr,
        namedRangeName: name,
        externalName: true,
      });
    }

    // An array formula fills a range; its other cells hold no formula of their own
    const filled = (cell as XLSX.CellObject).F;
    const output = filled && filled !== cellAddr ? filled : undefined;
    for (const ref of byTarget.values()) {
      if (output) ref.outputCells = output;
      if (ref.targetWorkbook) {
        workload.crossFileRefs++;
      } else {
        workload.crossSheetRefs++;
      }
      refs.push(ref);
    }
    // INDIRECT("B4") reads the same cell in every copy, and an intersection was worked out for this cell alone
    ownList?.add(cellAddr, formulaText, ownReads, [...ownNamed.map(pinned), ...ownTable], output, indirect.text !== '' || crossed !== written);
    if (deps) {
      const item = formulaDeps(sheetName, cellAddr, [...ownReads, ...ownNamed], tableReads, externalTableReads, byTarget.values(), (book) => book.toLowerCase().replace(EXCEL_EXT_RE, '') === selfWb);
      if (output) item.output = output;
      deps.push(item);
    }
  }

  return { references: refs, workload, issues, unlisted, own: ownList?.result() };
}

/**
 * One formula cell's reads, split into this workbook's ranges and other
 * workbooks'. A reference that names this workbook's own file
 * ([Self.xlsx]B!A1) is a read in this workbook.
 */
function formulaDeps(
  sheet: string, cell: string, ownReads: string[], tableReads: FormulaDeps['reads'],
  externalTableReads: FormulaDeps['external'], refs: Iterable<SheetReference>, isSelf: (workbook: string) => boolean,
): FormulaDeps {
  const reads = [...ownReads.map((range) => ({ sheet, range })), ...tableReads];
  const external: FormulaDeps['external'] = [...externalTableReads];
  for (const ref of refs) {
    const ranges = ref.cells.flatMap((c) => c.split(/,\s*/));
    const local = !ref.targetWorkbook || isSelf(ref.targetWorkbook);
    if (ref.tableName) continue; // in tableReads or externalTableReads
    if (local) {
      if (ref.targetSheet && !ref.remoteName) for (const range of ranges) reads.push({ sheet: ref.targetSheet, range });
      continue;
    }
    const remoteName = ref.targetSheet ? undefined : (ref.remoteName ?? (ref.externalName ? ref.namedRangeName : undefined));
    if (!ref.targetSheet && !remoteName) continue;
    if (remoteName) external.push({ workbook: ref.targetWorkbook!, targetSheet: '', range: '', remoteName });
    else for (const range of ranges) external.push({ workbook: ref.targetWorkbook!, targetSheet: ref.targetSheet, range });
  }
  return { sheet, cell, reads, external };
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Parse a workbook from a raw ArrayBuffer (a fresh upload or a copy restored
 * from IndexedDB).
 */
export function parseWorkbookFromBuffer(data: ArrayBuffer, fileName: string, fileId: string): WorkbookFile {
  const bytes = new Uint8Array(data);
  const xlsb = numberXlsbLinks(bytes);
  const numbered = xlsb ?? numberXlsLinks(bytes);
  // Files made by scripts often have formulas without a saved result. SheetJS
  // leaves those cells out unless it is asked for empty cells (stubs) too. An
  // .xls (0xD0) always has the result, and often blank formatted cells by the 100,000.
  const wb = XLSX.read(numbered?.stream ?? data, { type: 'array', cellFormula: true, cellText: false, cellHTML: false, sheetStubs: bytes[0] !== 0xd0, bookFiles: true });
  if (xlsb) dropAddedSheets(wb, xlsb.addedSheets);
  // A name for a value (`Tax_Rate` = 0.25) in an .xls comes as that value; everywhere else it is text
  for (const name of wb.Workbook?.Names ?? []) {
    if (name.Ref !== undefined && typeof name.Ref !== 'string') name.Ref = String(name.Ref).toUpperCase();
  }
  if (numbered) tidySheetRuns(wb);
  const parts = new WorkbookParts(wb);
  const externalLinks = numbered?.links ?? readExternalLinks(parts);
  const linkMap = linkFiles(externalLinks);
  repairCellLikeSheetNames(wb, parts, externalLinks);
  const allNames = extractNamedRanges(wb, linkMap, externalLinks, fileName);
  const namedRanges = allNames.filter((nr) => !CHART_NAME_RE.test(nr.name));
  const tables = extractTables(wb, parts);
  // Build lookup map: lowercase name → ExcelTable
  const tableMap = new Map<string, ExcelTable>();
  for (const t of tables) {
    tableMap.set(t.name.toLowerCase(), t);
  }
  const deps: FormulaDeps[] = [];
  const sheetPaths = parts.sheetPaths();
  const bookNames = namesVisibleFrom(allNames, '');
  const connections = readConnections(parts, (name) => cellTable(wb, tableMap.get(name.toLowerCase()) ?? bookNames.get(name.toLowerCase())));
  const queried: LinkTarget[] = [];
  const sheets: ParsedSheet[] = wb.SheetNames.map((sheetName, i) => {
    const names = namesVisibleFrom(allNames, sheetName);
    const { references, workload, issues, unlisted, own } = extractReferences(
      wb.Sheets[sheetName], sheetName, fileName, linkMap, names, tableMap, wb.SheetNames, externalLinks, deps,
    );
    const objects = readObjects(parts, sheetPaths.get(sheetName) ?? '', connections);
    if (objects.length) {
      for (const { file, path } of objects.flatMap((object) => [...(object.files ?? []), ...(object.targets ?? [])])) queried.push({ file, path });
      // A query names the workbook's own names, also where the sheet it fills has one of the same name
      for (const [some, visible] of [[objects.filter((o) => !o.files), names], [objects.filter((o) => o.files), bookNames]] as const) {
        if (some.length) references.push(...objectReferences(some, sheetName, fileName, linkMap, visible, tableMap, wb.SheetNames, externalLinks));
      }
      for (const { count, ...issue } of objectIssues(objects, linkMap, names)) {
        workload[issue.kind === 'broken' ? 'brokenRefs' : 'indirectRefs'] += count;
        if (issues.length < MAX_ISSUE_CELLS) issues.push(issue);
        else unlisted[issue.kind]++;
      }
    }
    const typed = readTypedLines(wb.Sheets[sheetName]);
    const state = wb.Workbook?.Sheets?.[i]?.Hidden;
    return {
      workbookName: fileName, sheetName, references, workload,
      ...(state === 1 ? { hidden: 'hidden' as const } : state === 2 ? { hidden: 'very' as const } : {}),
      ...(own ? { ownFormulas: own } : {}),
      ...(typed ? { typed } : {}),
      ...(issues.length ? { issues } : {}),
      ...(unlisted.broken || unlisted.indirect ? { unlistedIssues: unlisted } : {}),
    };
  });
  nameUnknownFiles(sheets, namedRanges, deps, fileName);
  const linkTargets = [...externalLinks.values(), ...queried].map(({ file, path }) => ({ file, path }));
  return {
    id: fileId, name: fileName, originalName: fileName, sheets, namedRanges, tables, cellCheck: analyzeCells(deps),
    ...(linkTargets.length ? { linkTargets } : {}),
  };
}

/** Hidden names Excel makes for what a waterfall, treemap or other newer chart reads. */
const CHART_NAME_RE = /^_xlchart\./i;

/** What charts, dropdown lists and the like read, found as in formulas: as the cells of a scratch sheet. */
function objectReferences(
  objects: ObjectRead[], sheetName: string, workbookName: string, linkMap: Map<string, string>,
  names: Map<string, NamedRange>, tableMap: Map<string, ExcelTable>, sheetNames: readonly string[], externalLinks: ReadonlyMap<string, ExternalLink>,
): SheetReference[] {
  const scratch: Record<string, unknown> = {};
  objects.forEach(({ reads }, i) => { scratch[`A${i + 1}`] = { t: 'n', v: 0, f: reads.join(',') }; });
  const { references } = extractReferences(scratch as XLSX.WorkSheet, sheetName, workbookName, linkMap, names, tableMap, sheetNames, externalLinks);
  const inCells = references.map(({ namedRangeName, ...ref }): SheetReference => ({
    ...ref,
    sourceCell: objects[Number(ref.sourceCell.slice(1)) - 1].label,
    formula: '',
    ...(namedRangeName && !CHART_NAME_RE.test(namedRangeName) ? { namedRangeName } : {}),
  }));
  return [...inCells, ...objects.flatMap(({ label, files = [] }) => files.map((read) => fileReference(read, label)))]
    .filter((ref) => !(ref.targetWorkbook?.toLowerCase() === workbookName.toLowerCase() && ref.targetSheet.toLowerCase() === sheetName.toLowerCase()));
}

/** Rows and columns of a table or name a query's path is looked up in: settings, not data. */
const SETTINGS = { rows: 1000, columns: 50 };

/** The cells of one of the workbook's tables, or of a name, whose columns Power Query calls Column1, Column2. */
function cellTable(wb: XLSX.WorkBook, source: ExcelTable | NamedRange | undefined): CellTable | null {
  if (!source || ('scope' in source && (source.formula || source.targetWorkbook))) return null;
  // A name can spell the sheet in another case
  const sheet = wb.Sheets[wb.SheetNames.find((name) => name.toLowerCase() === source.targetSheet.toLowerCase()) ?? ''];
  const box = rangeBox(source.cells);
  if (!sheet || !box) return null;
  const text = (row: number, column: number) => {
    const cell = sheet[`${indexToCol(column - 1)}${row}`] as XLSX.CellObject | undefined;
    return cell?.v === undefined || cell.t === 'e' || cell.t === 'z' ? null : String(cell.v);
  };
  const width = Math.min(box.c2 - box.c1 + 1, SETTINGS.columns);
  const headers = 'scope' in source ? undefined : source.columns ?? [];
  const first = box.r1 + (headers && !('headerless' in source) ? 1 : 0);
  const end = box.r2 - (('totalsRows' in source && source.totalsRows) || 0);
  const last = Math.min(end, first + SETTINGS.rows - 1);
  return {
    columns: Array.from({ length: width }, (_, i) => headers?.[i] ?? `Column${i + 1}`),
    rows: Array.from({ length: Math.max(last - first + 1, 0) }, (_, row) => Array.from({ length: width }, (_, i) => text(first + row, box.c1 + i))),
    more: end > last,
  };
}

/** What a query or connection reads in another file, as the reference a formula would make. */
function fileReference({ file, kind, item, sheet }: FileRead, sourceCell: string): SheetReference {
  const base = { targetWorkbook: file, targetSheet: '', cells: item ? [item] : [], formula: '', sourceCell };
  switch (kind) {
    case 'sheet': return { ...base, targetSheet: item, cells: ACCESS_EXT_RE.test(file) ? [] : [WHOLE_SHEET] };
    case 'table': return { ...base, tableName: item, tableParts: ['[#Headers],[#Data]'], externalName: true };
    case 'name': return { ...base, namedRangeName: item, externalName: true, ...(sheet ? { namedRangeScopeSheet: sheet } : {}) };
    case 'any': return { ...base, namedRangeName: item, externalName: true, orSheet: true };
    case 'file': return { ...base, externalName: true };
  }
}

/** What is wrong in the ranges and formulas of charts, dropdown lists and the like: one issue for each that is, with how often. */
function objectIssues(objects: ObjectRead[], linkMap: Map<string, string>, names: Map<string, NamedRange>): Array<CellIssue & { count: number }> {
  const out: Array<CellIssue & { count: number }> = [];
  for (const { label, reads, written = reads } of objects) {
    for (const text of written) {
      // A newer chart reads through hidden names, which aren't listed themselves
      const formula = (CHART_NAME_RE.test(text) && names.get(text.toLowerCase())?.ref) || text;
      const { text: addresses, dynamic } = indirectAddresses(formula);
      const counts = { broken: (maskStringLiterals(formula) + addresses).split('#REF!').length - 1, indirect: dynamic };
      for (const kind of ['broken', 'indirect'] as const) {
        if (counts[kind]) out.push({ kind, cell: label, formula: displayFormula(formula, linkMap), count: counts[kind] });
      }
    }
  }
  return out;
}

/**
 * A formula names a linked file by number ([1]Sheet!A1), and the workbook says
 * which file that is. When it doesn't, the number alone means nothing on the
 * graph, and another workbook's [1] is another file, so say whose link it is.
 */
function nameUnknownFiles(sheets: ParsedSheet[], namedRanges: NamedRange[], deps: FormulaDeps[], fileName: string) {
  const isNumber = (workbook: string | null): workbook is string => workbook !== null && /^\d+$/.test(workbook);
  // Square brackets would read as a formula's [Book.xlsx] when the graph looks for the file; Excel writes them round too
  const owner = fileName.replace(/\[/g, '(').replace(/\]/g, ')');
  const unknown = (index: string) => `Unknown file ${index} (${owner})`;
  const targets = [...sheets.flatMap((s) => s.references), ...namedRanges, ...namedRanges.flatMap((nr) => nr.targets ?? [])];
  for (const target of targets) if (isNumber(target.targetWorkbook)) target.targetWorkbook = unknown(target.targetWorkbook);
  for (const { external } of deps) for (const read of external) if (isNumber(read.workbook)) read.workbook = unknown(read.workbook);
}

/** Undo SheetJS's shifting of sheet names like Q1 or M01 in shared formulas. */
function repairCellLikeSheetNames(wb: XLSX.WorkBook, parts: WorkbookParts, externalLinks: Map<string, ExternalLink>) {
  const cellLike = [...wb.SheetNames, ...[...externalLinks.values()].flatMap((l) => l.sheetNames)]
    .filter((name) => CELL_LIKE_SHEET_RE.test(name));
  if (cellLike.length === 0) return;
  const paths = parts.sheetPaths();
  for (const sheetName of wb.SheetNames) {
    const path = paths.get(sheetName);
    if (path && !isBinaryPart(path) && wb.Sheets[sheetName]) repairSharedFormulas(parts, path, wb.Sheets[sheetName], [...new Set(cellLike)]);
  }
}
