// What differs between two versions of one workbook, as far as the graph is
// concerned: its sheets, the links between them, its formulas and its names.
// Values are not kept after parsing.

import type { Edge, Node } from '@xyflow/react';
import type { ParsedSheet, SheetReference, WorkbookFile } from '../types';
import { boxRange, rangeBox, type Box } from './cellGraph';
import { compactBoxes, copyPattern, upperCase } from './formulaGroups';
import { normWb, type EdgeData, type NodeData } from './graph';
import { csvField } from './linksCsv';
import { describeMoves, findMoves, moveLines } from './movedLines';
import { compareOwn, ownFormulasAt } from './ownChanges';
import { indexToCol, parseAddress } from './shiftFormula';

export type ChangeKind = 'sheet' | 'lines' | 'link-added' | 'link-removed' | 'formula' | 'own-formula' | 'name' | 'count';

export interface Change {
  kind: ChangeKind;
  /** The sheet it is on; empty for a name. */
  sheet: string;
  /** Whether `sheet` is in the new version, so it can be shown on the graph. */
  present: boolean;
  /** The formula cell, where there is one; for a formula within a sheet, the range it changed in. */
  cell: string;
  detail: string;
  /** Formulas (or a name's target), without the leading =. */
  before?: string;
  after?: string;
  /** For a new link: what it reads or writes, and the cells it does so from. */
  link?: { workbook: string | null; sheet: string; cells: ReadonlySet<string> };
}

/** The changes in one replaced workbook. */
export interface VersionChanges {
  /** WorkbookFile.name of the loaded, newer version. */
  workbook: string;
  changes: Change[];
}

/** How many changes the list shows for each sheet that is still there, by its id on the graph (`Model.xlsx::Inputs`). */
export function changedSheets(versions: readonly VersionChanges[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { workbook, changes } of versions) {
    for (const { sheet, present } of changes) {
      if (!sheet || !present) continue;
      const id = `${workbook}::${sheet}`;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** What the new version did to a link: it is new, or a formula behind it changed. */
export type LinkMark = 'new' | 'changed';

/** The new links on the graph, and the ones with a changed formula, by edge id. */
export function changedLinks(versions: readonly VersionChanges[], nodes: readonly Node<NodeData>[], edges: readonly Edge<EdgeData>[]): Map<string, LinkMark> {
  const marks = new Map<string, LinkMark>();
  const bySheet = new Map<string, { added: boolean; links: NonNullable<Change['link']>[]; formulas: Set<string> }>();
  for (const { workbook, changes } of versions) {
    for (const change of changes) {
      if (!change.present || !['sheet', 'link-added', 'formula'].includes(change.kind)) continue;
      const id = `${workbook}::${change.sheet}`;
      let sheet = bySheet.get(id);
      if (!sheet) bySheet.set(id, (sheet = { added: false, links: [], formulas: new Set() }));
      if (change.kind === 'sheet') sheet.added ||= change.detail === ADDED;
      else if (change.link) sheet.links.push(change.link);
      else cellsIn(change.cell).forEach((cell) => sheet.formulas.add(cell));
    }
  }
  if (bySheet.size === 0) return marks;
  const dataOf = new Map(nodes.map((n) => [n.id, n.data]));
  for (const { id, source, target, data } of edges) {
    if (!data) continue;
    const reader = data.edgeKind === 'writes' ? source : target, other = dataOf.get(reader === source ? target : source);
    let fresh = 0, changed = false;
    for (const ref of data.references) {
      // Through a drawn name, the reference says which sheet reads
      const readerId = ref.sourceNode ?? reader;
      const sheet = bySheet.get(readerId);
      if (!sheet) continue;
      const own = dataOf.get(readerId)?.workbookName ?? '';
      if (sheet.added || sheet.links.some((link) => link.cells.has(ref.sourceCell) && leadsTo(link, other, own))) fresh++;
      else changed ||= sheet.formulas.has('') || sheet.formulas.has(ref.sourceCell);
    }
    if (fresh > 0 && fresh === data.references.length) marks.set(id, 'new');
    else if (fresh > 0 || changed) marks.set(id, 'changed');
  }
  return marks;
}

/** The cells of a range; an Access query, which has none, is ''. */
function cellsIn(range: string): string[] {
  const box = rangeBox(range);
  if (!box) return [range];
  const cells: string[] = [];
  for (let c = box.c1; c <= box.c2; c++) for (let r = box.r1; r <= box.r2; r++) cells.push(`${indexToCol(c - 1)}${r}`);
  return cells;
}

/** Whether a new link of a sheet in workbook `own` is to the node `to`. */
function leadsTo(link: NonNullable<Change['link']>, to: NodeData | undefined, own: string): boolean {
  if (!to) return false;
  if (to.isNamedRange || to.isTable) return true;
  if (normWb(link.workbook ?? own) !== normWb(to.workbookName)) return false;
  // A file that isn't loaded is one node; a name's sheet can be unknown
  return !link.sheet || to.isFileNode === true || fold(link.sheet) === fold(to.sheetName);
}

/** Each kind's heading and one-line explanation, in the order the list shows them. */
export const CHANGE_KINDS: Record<ChangeKind, { label: string; about: string }> = {
  sheet: { label: 'Sheets', about: 'Added, removed, hidden or shown again. A renamed sheet counts as one removed and one added.' },
  lines: { label: 'Rows and columns', about: 'Added or removed. Formulas that only moved with them, or read cells that did, aren’t listed below. Old formulas are shown as they would read after the move.' },
  'link-added': { label: 'New links', about: 'Reads something it didn’t read before.' },
  'link-removed': { label: 'Links gone', about: 'No longer reads what it used to.' },
  formula: { label: 'Changed formulas', about: 'Formulas that read another sheet, file, name or table. A formula filled into other cells is listed once.' },
  'own-formula': { label: 'Changed formulas within a sheet', about: 'Formulas that read only their own sheet. A formula filled into other cells is listed once.' },
  name: { label: 'Named ranges', about: 'Added, removed or pointing somewhere else.' },
  count: { label: 'Number of formulas', about: 'All formulas on the sheet, also those that stay on it.' },
};

export const CHANGE_KIND_ORDER = Object.keys(CHANGE_KINDS) as ChangeKind[];

const ADDED = 'Added';
const TOO_MANY = 'Too many different formulas to compare';
/** How long a list that stands for when two comparisons are weighed. */
const TOO_MANY_COUNTS = 10_000;

const fold = (s: string) => s.normalize('NFC').toLowerCase();
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** What a reference reads, for people: `Rates`, `Rates in Assumptions.xlsx`, or the name in a file that didn't say its sheet. */
function targetLabel(ref: SheetReference): string {
  const what = ref.targetSheet || ref.remoteName || ref.namedRangeName || ref.tableName || '';
  if (!ref.targetWorkbook) return what;
  return what ? `${what} in ${ref.targetWorkbook}` : ref.targetWorkbook;
}

interface Link { label: string; workbook: string | null; sheet: string; writes: boolean; cells: Set<string> }

function linksOf(sheet: ParsedSheet): Map<string, Link> {
  const links = new Map<string, Link>();
  for (const ref of sheet.references) {
    const label = targetLabel(ref);
    if (!label || (!ref.targetWorkbook && fold(ref.targetSheet) === fold(sheet.sheetName))) continue;
    const writes = ref.flow === 'writes';
    const key = `${writes}\u0000${fold(label)}`;
    let link = links.get(key);
    if (!link) links.set(key, (link = { label, workbook: ref.targetWorkbook, sheet: ref.targetSheet, writes, cells: new Set() }));
    link.cells.add(ref.sourceCell);
  }
  return links;
}

/** What reads through a link: `3 cells`, `Chart “Revenue” at F2`, or both. */
function readers(cells: Set<string>): string {
  const objects = [...cells].filter((cell) => !parseAddress(cell));
  const inCells = cells.size - objects.length;
  const more = objects.length - 3;
  return [...(inCells ? [plural(inCells, 'cell')] : []), ...objects.slice(0, 3), ...(more > 0 ? [`${more.toLocaleString()} more`] : [])].join(', ');
}

/** The formula of each cell that reads another place, or an Access query's SQL. */
function formulasOf(sheet: ParsedSheet): Map<string, string> {
  if (sheet.access) return new Map(sheet.access.sql ? [['', sheet.access.sql]] : []);
  return new Map(sheet.references.filter((r) => r.formula).map((r) => [r.sourceCell, r.formula]));
}

/** The cells whose formula reads another place, each with the cells its result fills. */
function linkingCells(sheet: ParsedSheet): Map<string, string> {
  return new Map(sheet.references.filter((r) => r.formula).map((r) => [r.sourceCell, r.outputCells ?? r.sourceCell]));
}

const hiddenWord = (sheet: ParsedSheet) => (sheet.hidden === 'very' ? 'Very hidden' : sheet.hidden ? 'Hidden' : 'Shown');

/** Compares two versions of a workbook. Sheets and names are matched as Excel does, in any case. */
export function compareVersions(before: WorkbookFile, after: WorkbookFile): Change[] {
  const moves = findMoves(before, after, (old, now) => compareAsIs(old, now).reduce((sum, c) => sum + cellsOf(c), 0));
  const lines = describeMoves(moves).map(({ sheet, detail }): Change => ({ kind: 'lines', sheet, present: true, cell: '', detail }));
  const rest = listCopiesOnce(compareAsIs(moveLines(before, moves), after));
  const sheets = rest.filter((c) => c.kind === 'sheet');
  return [...sheets, ...lines, ...rest.slice(sheets.length)];
}

/** How many cells a change is about; two versions are weighed by cells, as one changed range can stand for a whole column that moved. */
function cellsOf(change: Change): number {
  if (change.detail === TOO_MANY) return TOO_MANY_COUNTS;
  const box = change.cell ? rangeBox(change.cell) : null;
  return box ? (box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1) : 1;
}

/** Puts formulas that changed in the same way, copies of one before and of one now, together as the ranges they fill. */
function listCopiesOnce(changes: Change[]): Change[] {
  const groups = new Map<string, { cells: Map<string, Change>; boxes: Box[] }>();
  const out: Array<Change | string> = [];
  for (const change of changes) {
    const at = change.kind === 'formula' ? parseAddress(change.cell) : null;
    if (!at) {
      out.push(change);
      continue;
    }
    const pattern = (formula: string | undefined) => (formula === undefined ? '' : copyPattern(upperCase(formula), at));
    const key = [change.sheet, change.detail, pattern(change.before), pattern(change.after)].join('\u0000');
    const box = { c1: at.col + 1, c2: at.col + 1, r1: at.row, r2: at.row };
    let group = groups.get(key);
    if (!group) {
      groups.set(key, (group = { cells: new Map(), boxes: [] }));
      out.push(key);
    }
    group.cells.set(boxRange(box), change);
    group.boxes.push(box);
  }
  return out.flatMap((entry) => {
    if (typeof entry !== 'string') return [entry];
    const { cells, boxes } = groups.get(entry)!;
    // Each range shows the formulas its first cell had and has
    return compactBoxes(boxes).map((box): Change => ({ ...cells.get(`${indexToCol(box.c1 - 1)}${box.r1}`)!, cell: boxRange(box) }));
  });
}

/** The same, with every row and column taken to be where it was. */
function compareAsIs(before: WorkbookFile, after: WorkbookFile): Change[] {
  const out: Record<ChangeKind, Change[]> = { sheet: [], lines: [], 'link-added': [], 'link-removed': [], formula: [], 'own-formula': [], name: [], count: [] };
  const old = new Map(before.sheets.map((s) => [fold(s.sheetName), s]));
  const current = new Set(after.sheets.map((s) => fold(s.sheetName)));

  for (const sheet of after.sheets) {
    const at = { sheet: sheet.sheetName, present: true, cell: '' };
    const was = old.get(fold(sheet.sheetName));
    if (!was) {
      out.sheet.push({ kind: 'sheet', ...at, detail: ADDED });
      continue; // everything on it is new
    }
    if (was.hidden !== sheet.hidden) out.sheet.push({ kind: 'sheet', ...at, detail: `${hiddenWord(sheet)}, was ${hiddenWord(was).toLowerCase()}` });

    const oldLinks = linksOf(was), newLinks = linksOf(sheet);
    const cellCount = (link: Link) => (sheet.access ? '' : ` (${readers(link.cells)})`);
    for (const [key, link] of newLinks) {
      if (!oldLinks.has(key)) out['link-added'].push({ kind: 'link-added', ...at, detail: `Now ${link.writes ? 'writes' : 'reads'} ${link.label}${cellCount(link)}`, link: { workbook: link.workbook, sheet: link.sheet, cells: link.cells } });
    }
    for (const [key, link] of oldLinks) {
      if (!newLinks.has(key)) out['link-removed'].push({ kind: 'link-removed', ...at, detail: `No longer ${link.writes ? 'writes' : 'reads'} ${link.label}${cellCount(link)}` });
    }

    const oldFormulas = formulasOf(was), newFormulas = formulasOf(sheet);
    // A cell that began or stopped reading another place can have a formula within its sheet on the other side
    const ownBefore = ownFormulasAt(was.ownFormulas, [...newFormulas.keys()].filter((cell) => !oldFormulas.has(cell)));
    const ownAfter = ownFormulasAt(sheet.ownFormulas, [...oldFormulas.keys()].filter((cell) => !newFormulas.has(cell)));
    for (const cell of new Set([...newFormulas.keys(), ...oldFormulas.keys()])) {
      const a = oldFormulas.get(cell), b = newFormulas.get(cell);
      if (a === b) continue;
      out.formula.push({
        kind: 'formula', ...at, cell, before: a ?? ownBefore.get(cell), after: b ?? ownAfter.get(cell),
        detail: sheet.access ? 'The query’s SQL changed' : a === undefined ? 'Now reads another place' : b === undefined ? 'No longer reads another place' : 'Changed',
      });
    }

    const own = compareOwn(was.ownFormulas, sheet.ownFormulas, linkingCells(was), linkingCells(sheet));
    if (!own || was.ownFormulas?.cut || sheet.ownFormulas?.cut) {
      out['own-formula'].push({ kind: 'own-formula', ...at, detail: TOO_MANY });
    } else {
      for (const { cells, before: a, after: b } of own) {
        out['own-formula'].push({
          kind: 'own-formula', ...at, cell: cells, before: a, after: b,
          detail: a === undefined ? 'New formula' : b === undefined ? 'No longer a formula that reads its sheet' : 'Changed',
        });
      }
    }

    const a = was.workload.totalFormulas, b = sheet.workload.totalFormulas;
    if (a !== b && !sheet.access) out.count.push({ kind: 'count', ...at, detail: `${plural(b, 'formula')}, was ${a.toLocaleString()}` });
  }
  for (const sheet of before.sheets) {
    if (!current.has(fold(sheet.sheetName))) out.sheet.push({ kind: 'sheet', sheet: sheet.sheetName, present: false, cell: '', detail: 'Removed' });
  }

  const nameKey = (n: WorkbookFile['namedRanges'][number]) => `${fold(n.scopeSheet ?? '')}\u0000${fold(n.name)}`;
  const oldNames = new Map(before.namedRanges.map((n) => [nameKey(n), n]));
  const newNames = new Map(after.namedRanges.map((n) => [nameKey(n), n]));
  for (const key of new Set([...newNames.keys(), ...oldNames.keys()])) {
    const a = oldNames.get(key), b = newNames.get(key);
    if (a?.ref === b?.ref) continue;
    const name = (b ?? a)!;
    out.name.push({
      kind: 'name', sheet: '', present: false, cell: '', before: a?.ref, after: b?.ref,
      detail: `${name.name}${name.scopeSheet ? ` (on ${name.scopeSheet})` : ''}: ${!a ? 'added' : !b ? 'removed' : 'changed'}`,
    });
  }
  return CHANGE_KIND_ORDER.flatMap((kind) => out[kind]);
}

const HEADER = ['Change', 'Workbook', 'Sheet', 'Cell', 'Details', 'Before', 'After'];

/** The changes as a CSV table, one row each. */
export function changesToCsv(versions: readonly VersionChanges[]): string {
  const rows = [HEADER, ...versions.flatMap((v) => v.changes.map((c) => [CHANGE_KINDS[c.kind].label, v.workbook, c.sheet, c.cell, c.detail, c.before ?? '', c.after ?? '']))];
  return rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}
