// What a sheet reads other than through its cells' formulas: its charts, sparklines, PivotTables,
// linked text boxes and pictures, form controls, the results of queries it holds, its dropdown
// lists and other data validation, and its conditional formats. SheetJS passes them over, so they come from the zip.

import type { LinkTarget } from '../types';
import { colToIndex, indexToCol, parseAddress, rewriteReferences } from './shiftFormula';
import type { Connections } from './connections';
import type { FileRead, QueryReads } from './powerQuery';
import { attr, decodeUriSafe, decodeXml, isBinaryPart, type WorkbookParts } from './workbookParts';

export interface ObjectRead {
  /** What reads, and where it is: `Chart “Revenue” at F2`, `Dropdown list at B2:B9`. */
  label: string;
  /** What it reads, each as a formula would write it: `'Sales Data'!$B$2:$B$13`, a name or a table. */
  reads: string[];
  /** The same as the workbook has it, where `reads` is widened to all the cells of a rule. */
  written?: string[];
  /** What a query or connection behind it reads in other files. Set for every one: its names are the workbook's, never the sheet's own. */
  files?: FileRead[];
  /** Where other files that `reads` names were saved. */
  targets?: LinkTarget[];
}

const MAX_TITLE = 60;
/** Excel's grid; a damaged file can place an object anywhere. */
const MAX_COLS = 16_384;
const MAX_ROWS = 1_048_576;
const ANCHOR_RE = /<(?:\w+:)?(twoCellAnchor|oneCellAnchor|absoluteAnchor)\b[\s\S]*?<\/(?:\w+:)?\1>/g;

/** The objects on the sheet at `sheetPath`, a worksheet or a chart sheet, that read cells. */
export function readObjects(parts: WorkbookParts, sheetPath: string, connections: Connections): ObjectRead[] {
  const out: ObjectRead[] = [];
  for (const { type, target } of parts.rels(sheetPath).values()) {
    if (type.endsWith('/drawing')) out.push(...drawingReads(parts, target));
    else if (type.endsWith('/pivotTable') && !isBinaryPart(target)) out.push(...pivotReads(parts, target, connections));
    else if (connections.size && (type.endsWith('/table') || type.endsWith('/queryTable'))) out.push(...queryResults(parts, target, connections));
  }
  // An .xlsb keeps these in binary records, which aren't read
  if (!isBinaryPart(sheetPath)) {
    const xml = parts.readAfterCells(sheetPath);
    out.push(...rules(xml), ...sparklines(xml), ...controls(parts, sheetPath, xml), ...consolidated(parts, sheetPath, xml));
  }
  return out.filter((object) => object.reads.length > 0 || object.files?.length);
}

/** The query or connection that fills a table, or a plain range in files of older versions. */
function queryResults(parts: WorkbookParts, path: string, connections: Connections): ObjectRead[] {
  const results = /\/queryTable$/;
  const table = [...parts.rels(path).values()].find(({ type }) => results.test(type))?.target;
  const query = connections.get(attr(startTag(parts.read(table ?? path), 'queryTable'), 'connectionId') ?? '');
  if (!query) return [];
  const at = table ? attr(startTag(parts.read(path), 'table'), 'ref')?.split(':')[0] : undefined;
  return [{ label: `${query.label}${at ? ` at ${at}` : ''}`, ...queryRead(query.reads) }];
}

const queryRead = ({ local, files }: QueryReads) => ({ reads: local.map(tableOrName), files });

/** A table, headers too, or a name, whichever the workbook has. */
const tableOrName = (name: string) => `${name}[[#Headers],[#Data]]`;

const startTag = (xml: string | null, tag: string) => new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>`).exec(xml ?? '')?.[0] ?? '';

/** Text between the first `<tag>` and its end tag, whatever its namespace prefix. */
function inside(xml: string, tag: string): string | null {
  return new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`).exec(xml)?.[1] ?? null;
}

/** The decoded text of every `<tag>`. */
function texts(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${tag}>`, 'g'))].map((m) => decodeXml(m[1]));
}

/** ` at F2`, the cell under an object's top left corner; nothing where there is none, as for the chart that fills a chart sheet. */
function place(anchor: string): string {
  const from = inside(anchor, 'from');
  const col = from && inside(from, 'col'), row = from && inside(from, 'row');
  return col && row && Number(col) < MAX_COLS && Number(row) < MAX_ROWS ? ` at ${indexToCol(Number(col))}${Number(row) + 1}` : '';
}

function drawingReads(parts: WorkbookParts, path: string): ObjectRead[] {
  const xml = parts.read(path);
  if (!xml) return [];
  const rels = parts.rels(path);
  const out: ObjectRead[] = [];
  for (const [anchor] of xml.matchAll(ANCHOR_RE)) {
    const at = place(anchor);
    for (const [tag] of anchor.matchAll(/<(?:\w+:)?chart\s[^>]*>/g)) {
      const chart = parts.read(rels.get(attr(tag, 'r:id') ?? '')?.target ?? '');
      if (!chart) continue;
      const title = chartTitle(chart);
      out.push({ label: `Chart${title ? ` “${title}”` : ''}${at}`, reads: distinct(texts(chart, 'f').map(localName)) });
    }
    for (const [tag] of anchor.matchAll(/<(?:\w+:)?sp\s[^>]*>/g)) {
      const link = attr(tag, 'textlink');
      if (link) out.push({ label: `Text box${at}`, reads: [localName(link)] });
    }
    // A picture of cells, pasted as a linked picture or taken with the camera
    for (const [tag] of anchor.matchAll(/<(?:\w+:)?cameraTool\s[^>]*>/g)) {
      const cells = attr(tag, 'cellRange');
      if (cells) out.push({ label: `Linked picture${at}`, reads: [localName(cells)] });
    }
  }
  return out;
}

/** Areas named in a label. */
const AREAS = 3;
const areaNames = (areas: string[]) => `${areas.slice(0, AREAS).join(', ')}${areas.length > AREAS ? ` and ${areas.length - AREAS} more` : ''}`;

/**
 * The small charts inside cells. Each has its own range, mostly the next row's or column's, so a
 * group of them reads one block: `Data!B2:M2`, `Data!B3:M3` and so on are `Data!B2:M9`.
 */
function sparklines(xml: string): ObjectRead[] {
  const groups: { each: { read: string; cell: string }[]; dates: string[] }[] = [];
  for (const [, group] of xml.matchAll(/<(?:\w+:)?sparklineGroup\b[^>]*>([\s\S]*?)<\/(?:\w+:)?sparklineGroup>/g)) {
    const each = [...group.matchAll(/<(?:\w+:)?sparkline>([\s\S]*?)<\/(?:\w+:)?sparkline>/g)]
      .map(([, one]) => ({ read: texts(one, 'f')[0], cell: texts(one, 'sqref')[0] ?? '' }))
      .filter(({ read }) => read)
      .sort((a, b) => byPlace(a.cell, b.cell));
    // The dates along the axis come before the sparklines
    if (each.length) groups.push({ each, dates: texts(group.slice(0, group.search(/<(?:\w+:)?sparklines\b/)), 'f') });
  }
  const found: { cells: string[]; reads: string[]; dates: string[]; count: number }[] = [];
  for (const { each, dates } of groups.sort((a, b) => byPlace(a.each[0].cell, b.each[0].cell))) {
    const cells = joinAreas(each.map(({ cell }) => cell).filter(Boolean)), reads = joinAreas(each.map(({ read }) => read));
    // Sparklines made one by one are a group each; a run of them reads on where the last one stopped
    const last = found.at(-1);
    if (last && last.dates[0] === dates[0]) {
      const run = { cells: joinAreas([...last.cells, ...cells]), reads: joinAreas([...last.reads, ...reads]) };
      if (run.cells.length === last.cells.length && run.reads.length === last.reads.length) {
        Object.assign(last, run, { count: last.count + each.length });
        continue;
      }
    }
    found.push({ cells, reads, dates, count: each.length });
  }
  return found.map(({ cells, reads, dates, count }) => ({
    label: `${count === 1 ? 'Sparkline' : 'Sparklines'}${cells.length ? ` at ${areaNames(cells)}` : ''}`,
    reads: distinct([...dates, ...reads].map(localName)),
  }));
}

/** Down the first column, then down the next: a file lists them in the order they were made. */
function byPlace(a: string, b: string): number {
  const [p, q] = [a, b].map(parseAddress);
  return p && q ? p.col - q.col || p.row - q.row : 0;
}

/** Ranges with each run of neighbours, down or across, as one block. Names and the like stay as they are. */
function joinAreas(refs: string[]): string[] {
  const out: { text: string; sheet?: string; box?: { c1: number; r1: number; c2: number; r2: number } }[] = [];
  for (const text of refs) {
    const cut = text.lastIndexOf('!') + 1;
    const sheet = text.slice(0, cut);
    const [a, b] = text.slice(cut).split(':').map(parseAddress);
    // Outside the sheet it is a name, such as XFE1 or A0
    if (!a || b === null || [a, b].some((cell) => cell && (cell.col >= MAX_COLS || cell.row < 1 || cell.row > MAX_ROWS))) {
      out.push({ text });
      continue;
    }
    const end = b ?? a;
    const box = { c1: Math.min(a.col, end.col), r1: Math.min(a.row, end.row), c2: Math.max(a.col, end.col), r2: Math.max(a.row, end.row) };
    const last = out.at(-1);
    const to = last?.box;
    // What they read can run the other way
    const beside = to && ((to.c1 === box.c1 && to.c2 === box.c2 && (to.r2 + 1 === box.r1 || box.r2 + 1 === to.r1)) ||
      (to.r1 === box.r1 && to.r2 === box.r2 && (to.c2 + 1 === box.c1 || box.c2 + 1 === to.c1)));
    if (beside && last.sheet === sheet) {
      const joined = { c1: Math.min(to.c1, box.c1), r1: Math.min(to.r1, box.r1), c2: Math.max(to.c2, box.c2), r2: Math.max(to.r2, box.r2) };
      last.box = joined;
      last.text = `${sheet}${indexToCol(joined.c1)}${joined.r1}:${indexToCol(joined.c2)}${joined.r2}`;
    } else out.push({ text, sheet, box });
  }
  return out.map(({ text }) => text);
}

/** Excel's names for the form controls that can read cells. */
const CONTROLS: Record<string, string> = { CheckBox: 'Check box', Drop: 'Combo box', List: 'List box', Radio: 'Option button', Scroll: 'Scroll bar', Spin: 'Spin button' };

/** Form controls and ActiveX controls: they show their linked cell, and fill a list from a range. */
function controls(parts: WorkbookParts, sheetPath: string, xml: string): ObjectRead[] {
  const out = new Map<string, ObjectRead>();
  const rels = parts.rels(sheetPath);
  for (const [, tag, body = ''] of xml.matchAll(/(<(?:\w+:)?control\s[^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?control>)/g)) {
    const id = attr(tag, 'r:id') ?? '';
    const part = rels.get(id);
    // For older versions the sheet lists the same controls again
    if (!part || out.has(id)) continue;
    const form = part.type.endsWith('/ctrlProp') ? startTag(parts.read(part.target), 'formControlPr') : '';
    const active = startTag(body, 'controlPr');
    const name = attr(tag, 'name');
    // A list box that takes several choices ignores its linked cell
    const linked = /^(multi|extended)$/i.test(attr(form, 'selType') ?? '') ? null : attr(form, 'fmlaLink');
    const reads = [attr(form, 'fmlaRange'), linked, attr(active, 'listFillRange'), attr(active, 'linkedCell')];
    out.set(id, {
      label: `${CONTROLS[attr(form, 'objectType') ?? ''] ?? 'Control'}${name ? ` “${name}”` : ''}${place(body)}`,
      reads: distinct(reads.map((read) => localName(read ?? ''))),
    });
  }
  return [...out.values()];
}

/**
 * Data validation and conditional formats. Excel keeps the ones that read another sheet
 * apart, in an extension with its cells and formulas in elements of their own (`<xm:f>`).
 */
function rules(xml: string): ObjectRead[] {
  // Copying cells leaves the same rule behind in pieces, so equal ones are one entry
  const found = new Map<string, { kind: string; areas: string[]; reads: string[]; written: string[] }>();
  for (const [, tag, attributes, body] of xml.matchAll(/<(?:\w+:)?(dataValidation|conditionalFormatting)(\s[^>]*)?(?<!\/)>([\s\S]*?)<\/(?:\w+:)?\1>/g)) {
    // The limits of a color scale, data bar or icon set are attributes, most of them plain numbers
    const limits = [...body.matchAll(/<(?:\w+:)?cfvo\s[^>]*>/g)].map(([cfvo]) => attr(cfvo, 'val') ?? '').filter((val) => Number.isNaN(Number(val)));
    const written = distinct([...texts(body, 'formula[12]?'), ...texts(body, 'f'), ...limits].map(localName));
    const list = attr(attributes ?? '', 'type') === 'list';
    const kind = tag === 'conditionalFormatting' ? 'Conditional format' : list ? 'Dropdown list' : 'Data validation';
    const areas = (attr(attributes ?? '', 'sqref') ?? texts(body, 'sqref')[0] ?? '').split(/\s+/).filter(Boolean);
    const key = [kind, ...written].join('\u0000');
    const reads = readsAcross(written, areas);
    const same = found.get(key);
    if (same) {
      same.areas.push(...areas);
      same.reads.push(...reads);
    } else found.set(key, { kind, areas, reads, written });
  }
  return [...found.values()].map(({ kind, areas, reads, written }) => {
    return { label: `${kind} at ${areaNames(areas)}`, reads: distinct(reads), written };
  });
}

/** Areas a rule is followed over one by one; more are taken as the block around them. */
const FOLLOWED_AREAS = 20;

/**
 * A rule's formulas as all its cells read them. They are written for its top left cell, and move
 * with each cell as a copied formula does: over B2:B9, `Targets!A2` reads `Targets!A2:A9`.
 */
function readsAcross(formulas: string[], areas: string[]): string[] {
  const boxes = areas.flatMap((area) => {
    const [a, b] = area.split(':').map(parseAddress);
    return a ? [{ c1: a.col, r1: a.row, c2: (b ?? a).col, r2: (b ?? a).row }] : [];
  });
  if (!boxes.length) return formulas;
  const least = (side: 'c1' | 'r1') => boxes.reduce((min, box) => Math.min(min, box[side]), Infinity);
  const most = (side: 'c2' | 'r2') => boxes.reduce((max, box) => Math.max(max, box[side]), 0);
  const c0 = least('c1'), r0 = least('r1');
  const over = boxes.length > FOLLOWED_AREAS ? [{ c1: c0, r1: r0, c2: most('c2'), r2: most('r2') }] : boxes;
  return distinct(formulas.flatMap((formula) => over.map((box) => rewriteReferences(formula, (ref) => widen(ref, [
    { dc: box.c1 - c0, dr: box.r1 - r0 }, { dc: box.c2 - c0, dr: box.r2 - r0 },
  ])))));
}

const REF_PART = /^(?:(\$?)([A-Z]+))?(?:(\$?)(\d+))?$/;

/**
 * What a cell or range (`$A2`, `A1:A$5`), whole columns or whole rows cover between two moves, kept on the grid. Either
 * end of a range can become its first: `A1:A$5` moved down ten rows is `A11:A$5`.
 */
function widen(ref: string, moves: { dc: number; dr: number }[]): string {
  const cols: { at: number; text: string }[] = [], rows: { at: number; text: string }[] = [];
  for (const part of ref.split(':')) {
    const [, fixedCol = '', col, fixedRow = '', row] = REF_PART.exec(part) ?? [];
    for (const { dc, dr } of moves) {
      if (col) {
        const at = fixedCol ? colToIndex(col) : Math.min(colToIndex(col) + dc, MAX_COLS - 1);
        cols.push({ at, text: fixedCol + indexToCol(at) });
      }
      if (row) {
        const at = fixedRow ? Number(row) : Math.min(Number(row) + dr, MAX_ROWS);
        rows.push({ at, text: fixedRow + at });
      }
    }
  }
  const ends = [cols, rows].map((axis) => axis.sort((a, b) => a.at - b.at));
  const first = ends.map((axis) => axis[0]?.text ?? '').join(''), last = ends.map((axis) => axis.at(-1)?.text ?? '').join('');
  return first === last && !ref.includes(':') ? first : `${first}:${last}`;
}

const distinct = (list: string[]) => [...new Set(list)].filter((text) => text.trim() !== '');

/** Excel writes a name of the chart's own workbook as `[0]!Name`. */
const localName = (formula: string) => formula.replace(/^=/, '').replace(/\[0\]!/g, '');

/** The chart's own title, typed or read from a cell; the titles of its axes come later, in the plot area. */
function chartTitle(xml: string): string {
  const plot = xml.search(/<(?:\w+:)?plotArea\b/);
  const title = inside(plot === -1 ? xml : xml.slice(0, plot), 'title');
  if (!title) return '';
  const typed = title.split(/<\/(?:\w+:)?p>/).map((paragraph) => texts(paragraph, 't').join('')).join(' ');
  const text = (typed.trim() || texts(title, 'v').join(' ')).replace(/\s+/g, ' ').trim();
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1).trimEnd()}…` : text;
}

/** What Excel's Consolidate command added up on the sheet. It leaves values, no formulas, and keeps the ranges it read. */
function consolidated(parts: WorkbookParts, sheetPath: string, xml: string): ObjectRead[] {
  const refs = [...(inside(xml, 'dataConsolidate') ?? '').matchAll(/<(?:\w+:)?dataRef\s[^>]*>/g)];
  if (refs.length === 0) return [];
  return [{ label: 'Consolidated data', ...sources(refs.map(([tag]) => tag), parts.rels(sheetPath)) }];
}

/** The ranges, names and tables that a PivotTable or a consolidation takes its data from, perhaps in other files. Ranges on its own sheet are left out. */
function sources(tags: string[], rels: ReturnType<WorkbookParts['rels']>): { reads: string[]; targets: LinkTarget[] } {
  const reads: string[] = [], targets: LinkTarget[] = [];
  for (const tag of tags) {
    const link = rels.get(attr(tag, 'r:id') ?? '')?.target;
    const path = link ? decodeUriSafe(link) : '';
    const file = path.replace(/\\/g, '/').split('/').pop()!;
    if (file) targets.push({ file, path });
    const sheet = attr(tag, 'sheet'), cells = attr(tag, 'ref'), named = attr(tag, 'name');
    const onSheet = sheet ? sheet.replace(/'/g, "''") : '';
    if (sheet && cells) reads.push(`'${file ? `[${file}]` : ''}${onSheet}'!${cells}`);
    // A name, perhaps one of that sheet's own, or a table
    else if (named) reads.push(`${file ? `'[${file}]'!` : sheet ? `'${onSheet}'!` : ''}${tableOrName(named)}`);
  }
  return { reads: distinct(reads), targets };
}

/**
 * A PivotTable reads the range, name or table its cache was filled from, or what the query
 * or connection behind it reads. One filled from a server or the data model reads no sheet.
 */
function pivotReads(parts: WorkbookParts, path: string, connections: Connections): ObjectRead[] {
  const xml = parts.read(path);
  if (!xml) return [];
  const name = attr(/<(?:\w+:)?pivotTableDefinition\b[^>]*>/.exec(xml)?.[0] ?? '', 'name');
  const ref = attr(/<(?:\w+:)?location\b[^>]*>/.exec(xml)?.[0] ?? '', 'ref');
  const label = `PivotTable${name ? ` “${name}”` : ''}${ref ? ` at ${ref.split(':')[0]}` : ''}`;
  const reads: string[] = [];
  const targets: LinkTarget[] = [];
  let files: FileRead[] | undefined;
  for (const { type, target } of parts.rels(path).values()) {
    if (!type.endsWith('/pivotCacheDefinition')) continue;
    const cache = parts.read(target);
    if (!cache) continue;
    const query = connections.get(attr(startTag(cache, 'cacheSource'), 'connectionId') ?? '');
    if (query) {
      const read = queryRead(query.reads);
      reads.push(...read.reads);
      files = [...(files ?? []), ...read.files];
    }
    const from = sources([...cache.matchAll(/<(?:\w+:)?(?:worksheetSource|rangeSet)\s[^>]*>/g)].map(([tag]) => tag), parts.rels(target));
    reads.push(...from.reads);
    targets.push(...from.targets);
  }
  return [{ label, reads: distinct(reads), targets, ...(files ? { files } : {}) }];
}
