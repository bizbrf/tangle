// What a sheet's charts, PivotTables and linked text boxes read. They sit on a sheet
// without being in a cell, so SheetJS passes them over; their parts come from the zip.

import { indexToCol } from './shiftFormula';
import { attr, decodeUriSafe, decodeXml, type WorkbookParts } from './workbookParts';

export interface ObjectRead {
  /** What reads, and where it is: `Chart “Revenue” at F2`. */
  label: string;
  /** What it reads, each as a formula would write it: `'Sales Data'!$B$2:$B$13`, a name or a table. */
  reads: string[];
}

const MAX_TITLE = 60;
/** Excel's grid; a damaged file can place an object anywhere. */
const MAX_COLS = 16_384;
const MAX_ROWS = 1_048_576;
const ANCHOR_RE = /<(?:\w+:)?(twoCellAnchor|oneCellAnchor|absoluteAnchor)\b[\s\S]*?<\/(?:\w+:)?\1>/g;

/** The objects on the sheet at `sheetPath`, a worksheet or a chart sheet, that read cells. */
export function readObjects(parts: WorkbookParts, sheetPath: string): ObjectRead[] {
  const out: ObjectRead[] = [];
  for (const { type, target } of parts.rels(sheetPath).values()) {
    if (type.endsWith('/drawing')) out.push(...drawingReads(parts, target));
    else if (type.endsWith('/pivotTable')) out.push(...pivotReads(parts, target));
  }
  return out.filter((object) => object.reads.length > 0);
}

/** Text between the first `<tag>` and its end tag, whatever its namespace prefix. */
function inside(xml: string, tag: string): string | null {
  return new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`).exec(xml)?.[1] ?? null;
}

/** The decoded text of every `<tag>`. */
function texts(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${tag}>`, 'g'))].map((m) => decodeXml(m[1]));
}

function drawingReads(parts: WorkbookParts, path: string): ObjectRead[] {
  const xml = parts.read(path);
  if (!xml) return [];
  const rels = parts.rels(path);
  const out: ObjectRead[] = [];
  for (const [anchor] of xml.matchAll(ANCHOR_RE)) {
    const from = inside(anchor, 'from');
    const col = from && inside(from, 'col'), row = from && inside(from, 'row');
    // A chart sheet's chart fills it, so it has no cell
    const at = col && row && Number(col) < MAX_COLS && Number(row) < MAX_ROWS ? ` at ${indexToCol(Number(col))}${Number(row) + 1}` : '';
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
  }
  return out;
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

/** A PivotTable reads the range, name or table its cache was filled from; one filled from a database or the data model reads no sheet. */
function pivotReads(parts: WorkbookParts, path: string): ObjectRead[] {
  const xml = parts.read(path);
  if (!xml) return [];
  const name = attr(/<(?:\w+:)?pivotTableDefinition\b[^>]*>/.exec(xml)?.[0] ?? '', 'name');
  const ref = attr(/<(?:\w+:)?location\b[^>]*>/.exec(xml)?.[0] ?? '', 'ref');
  const label = `PivotTable${name ? ` “${name}”` : ''}${ref ? ` at ${ref.split(':')[0]}` : ''}`;
  const reads: string[] = [];
  for (const { type, target } of parts.rels(path).values()) {
    if (!type.endsWith('/pivotCacheDefinition')) continue;
    const cache = parts.read(target);
    if (!cache) continue;
    const rels = parts.rels(target);
    for (const [tag] of cache.matchAll(/<(?:\w+:)?(?:worksheetSource|rangeSet)\s[^>]*>/g)) {
      const link = rels.get(attr(tag, 'r:id') ?? '')?.target;
      const file = link ? decodeUriSafe(link).replace(/\\/g, '/').split('/').pop()! : '';
      const sheet = attr(tag, 'sheet'), cells = attr(tag, 'ref'), named = attr(tag, 'name');
      const onSheet = sheet ? sheet.replace(/'/g, "''") : '';
      if (sheet && cells) reads.push(`'${file ? `[${file}]` : ''}${onSheet}'!${cells}`);
      else if (named && file) reads.push(`'[${file}]'!${named}`);
      // A name, perhaps one of that sheet's own, or a table: PivotTables read its headers too
      else if (named) reads.push(`${sheet ? `'${onSheet}'!` : ''}${named}[[#Headers],[#Data]]`);
    }
  }
  return [{ label, reads: distinct(reads) }];
}
