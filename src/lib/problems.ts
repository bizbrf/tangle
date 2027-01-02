// Everything in the loaded workbooks that needs a look, as one list: circular
// references, #REF! errors, links to files that aren't loaded, INDIRECT that
// can't be followed, sheets hidden in Excel and files linked to nothing.

import type { WorkbookFile } from '../types';
import { boxRange, rangeBox, type Box } from './cellGraph';
import { circularLabel, type CircularCell, type CircularResult } from './circular';
import { compactBoxes, groupFormulas } from './formulaGroups';
import { normWb, workbooksNamed } from './graph';
import { pushTo } from './islands';
import { isFolder } from './fileKinds';
import { csvField } from './linksCsv';
import { maskStringLiterals } from './formulaText';
import { parseAddress } from './shiftFormula';

export type ProblemKind = 'circular' | 'broken' | 'missing-file' | 'indirect' | 'hidden-sheet' | 'unlinked-file' | 'unchecked';

export interface Problem {
  kind: ProblemKind;
  /** The loaded workbook it is in (WorkbookFile.name). */
  workbook: string;
  /** Empty when the problem is the whole workbook, or a workbook-level name. */
  sheet: string;
  /** Empty when the problem is not one cell. */
  cell: string;
  /** What is wrong, in plain words. */
  detail: string;
  /** What the pane's row says in place of `detail`, where the heading above it already says the rest. */
  note?: string;
  formula?: string;
  /** The file that isn't loaded, the references to it on the sheet, and where it was when the workbook was saved. */
  missing?: { file: string; count: number; path?: string };
  /** The cells of a circular reference, each reading the next. */
  loop?: CircularCell[];
}

/** Each kind's heading and one-line explanation, in the order the list shows them. */
export const PROBLEM_KINDS: Record<ProblemKind, { label: string; about: string }> = {
  circular: { label: 'Circular references', about: 'A cell depends on itself, so Excel warns and may not calculate it.' },
  broken: { label: 'Broken references (#REF!)', about: 'A formula, name, chart or dropdown list points at cells that were deleted.' },
  'missing-file': { label: 'Links to files not loaded', about: 'Formulas or queries read a file you haven’t added, so what it feeds can’t be checked.' },
  indirect: { label: 'INDIRECT not followed', about: 'The address is built when Excel calculates, so Tangle can’t tell what it reads.' },
  'hidden-sheet': { label: 'Sheets hidden in Excel', about: 'Easy to miss when reviewing the workbook. Home › Format › Unhide Sheet shows a hidden sheet; only VBA can show a very hidden one.' },
  'unlinked-file': { label: 'Files linked to nothing', about: 'They don’t read the other loaded files, and none of those read them.' },
  unchecked: { label: 'Not checked for circular references', about: 'Too big to check cell by cell, so a circular reference through it may be missed.' },
};

export const PROBLEM_KIND_ORDER = Object.keys(PROBLEM_KINDS) as ProblemKind[];

/**
 * Where a problem is: `Workbook › Sheet!B3`, or as much of that as it has.
 * An Access object has no cells: the part that reads ("linked table",
 * "INSERT INTO") follows its name in brackets.
 */
export function problemPlace(p: Pick<Problem, 'workbook' | 'sheet' | 'cell'>): string {
  if (!p.sheet) return p.workbook;
  const at = !p.cell ? '' : /^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/.test(p.cell) ? `!${p.cell}` : ` (${p.cell.length > 24 ? p.cell : p.cell.replace(/ /g, '\u00a0')})`; // a short one is kept whole when the row wraps
  return `${p.workbook} › ${p.sheet}${at}`;
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** The location stored with a link to `file`, as the reading workbook saved it. */
function storedPath(wb: WorkbookFile, file: string): string | undefined {
  const lower = file.toLowerCase();
  return wb.linkTargets?.find((t) => t.file.toLowerCase() === lower)?.path;
}

/**
 * The problems in `workbooks`, grouped by kind in PROBLEM_KIND_ORDER and in
 * workbook and sheet order within a kind. `circular` is
 * findCircularReferences on the same workbooks.
 */
export function findProblems(workbooks: readonly WorkbookFile[], circular: CircularResult): Problem[] {
  const out: Record<ProblemKind, Problem[]> = { circular: [], broken: [], 'missing-file': [], indirect: [], 'hidden-sheet': [], 'unlinked-file': [], unchecked: [] };

  for (const ref of circular.circular) {
    const first = ref.cells[0];
    out.circular.push({ kind: 'circular', workbook: first.workbook, sheet: first.sheet, cell: first.cell, detail: circularLabel(ref), loop: ref.cells });
  }

  // Which loaded workbooks each one reads, to find files linked to nothing
  const linked = new Map<WorkbookFile, Set<WorkbookFile>>(workbooks.map((wb) => [wb, new Set()]));

  for (const wb of workbooks) {
    for (const nr of wb.namedRanges) {
      if (!maskStringLiterals(nr.ref).includes('#REF!')) continue;
      out.broken.push({ kind: 'broken', workbook: wb.name, sheet: nr.scopeSheet ?? '', cell: '', detail: `The name ${nr.name} refers to #REF!`, formula: nr.ref });
    }
    for (const sheet of wb.sheets) {
      for (const issue of sheet.issues ?? []) {
        out[issue.kind].push({
          kind: issue.kind, workbook: wb.name, sheet: sheet.sheetName, cell: issue.cell, formula: issue.formula,
          detail: issue.kind === 'broken' ? (parseAddress(issue.cell) ? 'The formula has a #REF! error' : 'It reads cells that were deleted (#REF!)') : 'INDIRECT reads an address built from other cells',
          note: `=${issue.formula}`,
        });
      }
      // Cells past the per-sheet limit are counted, not listed
      for (const kind of ['broken', 'indirect'] as const) {
        const more = sheet.unlistedIssues?.[kind] ?? 0;
        if (more > 0) out[kind].push({ kind, workbook: wb.name, sheet: sheet.sheetName, cell: '', detail: `${more.toLocaleString()} more cells like this on the sheet` });
      }

      if (sheet.hidden) {
        out['hidden-sheet'].push({
          kind: 'hidden-sheet', workbook: wb.name, sheet: sheet.sheetName, cell: '',
          detail: sheet.hidden === 'very' ? 'Very hidden: Excel’s Unhide doesn’t list it; only VBA can show it' : 'Hidden: Home › Format › Unhide Sheet shows it',
          note: sheet.hidden === 'very' ? 'Very hidden' : 'Hidden',
        });
      }

      // Links to files that aren't loaded: one row per file this sheet reads
      const missing = new Map<string, { file: string; count: number; cell: string; formula: string }>();
      for (const ref of sheet.references) {
        // A folder is no file to load
        if (!ref.targetWorkbook || isFolder(ref.targetWorkbook)) continue;
        const targets = workbooksNamed(workbooks, ref.targetWorkbook);
        if (targets.length > 0) {
          for (const t of targets) if (t !== wb) linked.get(wb)!.add(t);
          continue;
        }
        const entry = missing.get(ref.targetWorkbook.toLowerCase());
        if (entry) entry.count++;
        else missing.set(ref.targetWorkbook.toLowerCase(), { file: ref.targetWorkbook, count: 1, cell: ref.sourceCell, formula: ref.formula });
      }
      for (const { file, count, cell, formula } of missing.values()) {
        const stored = storedPath(wb, file);
        const path = stored === file ? undefined : stored;
        out['missing-file'].push({
          kind: 'missing-file', workbook: wb.name, sheet: sheet.sheetName, cell, formula,
          detail: `Reads ${file} (${plural(count, 'reference')})${path ? `, stored as ${path}` : ''}`,
          missing: { file, count, ...(path ? { path } : {}) },
        });
      }
    }
  }

  if (workbooks.length > 1) {
    const readBy = new Set([...linked.values()].flatMap((set) => [...set]));
    for (const wb of workbooks) {
      if (linked.get(wb)!.size === 0 && !readBy.has(wb)) {
        out['unlinked-file'].push({ kind: 'unlinked-file', workbook: wb.name, sheet: '', cell: '', detail: 'It doesn’t read the other loaded files, and none of them read it' });
      }
    }
  }

  for (const name of circular.unchecked) {
    out.unchecked.push({ kind: 'unchecked', workbook: name, sheet: '', cell: '', detail: PROBLEM_KINDS.unchecked.about });
  }

  return PROBLEM_KIND_ORDER.flatMap((kind) => out[kind]);
}

/** A row of the pane: a problem, or a range of cells whose formula, one copied across them, has it. For circular references, a range where one loop repeats; for a file that isn't loaded, all sheets that read it. */
export interface ProblemRow {
  /** For a range, as its first cell has it, with the range as its `cell`. */
  problem: Problem;
  /** How many cells, loops or sheets the row stands for. */
  count: number;
}

const cellCount = ({ c1, c2, r1, r2 }: Box) => (c2 - c1 + 1) * (r2 - r1 + 1);

/** A loop by how its cells lie from the first one, the same in every column or row it was copied to. */
function loopShape(loop: readonly CircularCell[]): string {
  const start = parseAddress(loop[0].cell)!;
  return loop.map(({ workbook, sheet, cell }) => {
    const at = parseAddress(cell)!;
    return [workbook, sheet, at.col - start.col, at.row - start.row].join('\u0000');
  }).join('\u0001');
}

/** The rows for circular references: a loop copied across the months of a model is one row. */
function loopRows(problems: readonly Problem[]): ProblemRow[] {
  const shapes = new Map<string, Map<string, Problem>>();
  for (const p of problems) {
    const shape = loopShape(p.loop!);
    if (!shapes.has(shape)) shapes.set(shape, new Map());
    shapes.get(shape)!.set(p.cell, p);
  }
  return [...shapes.values()].flatMap((copies) => compactBoxes([...copies.keys()].map((cell) => rangeBox(cell)!)).map((box) => {
    const range = boxRange(box);
    return { problem: { ...copies.get(range.split(':')[0])!, cell: range }, count: cellCount(box) };
  }));
}

/** Sheets named in the row of a file that isn't loaded. */
const READERS = 3;

/** The rows for files that aren't loaded: each once, with the sheets that read it, since it is the file that has to be found. */
function missingRows(problems: readonly Problem[]): ProblemRow[] {
  const files = new Map<string, Problem[]>();
  // Spellings that one loaded file would answer to are one file
  for (const p of problems) pushTo(files, normWb(p.missing!.file), p);
  return [...files.values()].map((readers) => {
    const [first] = readers;
    const inOne = readers.every(({ workbook }) => workbook === first.workbook);
    const names = readers.slice(0, READERS).map((p) => (inOne ? p.sheet : `${p.workbook} › ${p.sheet}`));
    const more = readers.length - names.length;
    const last = more > 0 ? `${more} more` : names.length > 1 ? names.pop()! : '';
    const by = `Read by ${names.join(', ')}${last && ` and ${last}`}${inOne ? ` in ${first.workbook}` : ''}`;
    const path = readers.find(({ missing }) => missing!.path)?.missing!.path;
    const references = readers.reduce((sum, { missing }) => sum + missing!.count, 0);
    return { problem: { ...first, note: `${by} (${plural(references, 'reference')})${path ? `. It was at ${path}` : ''}` }, count: readers.length };
  });
}

/** The rows for problems of one kind. A formula filled down a column is one row; the CSV has one for each cell. */
export function problemRows(problems: readonly Problem[]): ProblemRow[] {
  if (problems.length > 0 && problems.every((p) => p.loop)) return loopRows(problems);
  if (problems.length > 0 && problems.every((p) => p.missing)) return missingRows(problems);
  const inCell = (p: Problem) => (p.kind === 'broken' || p.kind === 'indirect') && parseAddress(p.cell) !== null && p.formula !== undefined;
  const sheetOf = (p: Problem) => `${p.workbook}\u0000${p.sheet}`;
  const bySheet = new Map<string, Problem[]>();
  for (const p of problems) if (inCell(p)) pushTo(bySheet, sheetOf(p), p);
  return problems.flatMap((problem) => {
    if (!inCell(problem)) return [{ problem, count: 1 }];
    // The first formula on a sheet brings all of that sheet's
    const onSheet = bySheet.get(sheetOf(problem))!;
    if (onSheet[0] !== problem) return [];
    const at = new Map(onSheet.map((p) => [p.cell, p]));
    return groupFormulas(onSheet.map((p) => ({ sourceCell: p.cell, formula: p.formula!, targetCells: [] }))).flatMap((group) => group.cells.map((range) => {
      return { problem: { ...at.get(range.split(':')[0])!, cell: range }, count: cellCount(rangeBox(range)!) };
    }));
  });
}

const HEADER = ['Problem', 'Workbook', 'Sheet', 'Cell', 'Details', 'Formula'];

/** The problems as a CSV table, one row each, for Excel or an audit file. */
export function problemsToCsv(problems: readonly Problem[]): string {
  const rows = [HEADER, ...problems.map((p) => [PROBLEM_KINDS[p.kind].label, p.workbook, p.sheet, p.cell, p.detail, p.formula ?? ''])];
  return rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}
