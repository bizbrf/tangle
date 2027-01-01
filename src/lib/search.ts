// Search across what is loaded: sheets, workbooks, named ranges and Excel
// tables, whether or not names and tables are drawn as nodes, and cells (Inputs!B4).

import type { WorkbookFile } from '../types';
import { boxRange } from './cellGraph';
import { parseCells } from './cellLinks';
import { normWb, scopedName, sheetOfName, type NodeData } from './graph';

export type SearchKind = 'sheet' | 'workbook' | 'file' | 'name' | 'table' | 'cell';

export interface SearchResult {
  key: string;
  kind: SearchKind;
  /** What matched: the sheet's, file's, name's or table's own name. */
  label: string;
  /** Where it is: the workbook, or the range a name or table covers. */
  detail: string;
  /** The nodes to go to: one sheet, or every sheet of a workbook. Empty when nothing on the canvas stands for it. */
  nodeIds: string[];
  /** For a cell: its address or range on the sheet, `B4`. */
  cells?: string;
}

type SearchNode = { id: string; data: NodeData };

/** Lower is better: the whole name, its start, the start of a word in it, anywhere. -1 when it doesn't match. */
function rank(text: string, query: string): number {
  const name = text.toLowerCase();
  const at = name.indexOf(query);
  if (at === -1) return -1;
  if (name === query) return 0;
  if (at === 0) return 1;
  for (let i = at; i !== -1; i = name.indexOf(query, i + 1)) {
    if (/[^\p{L}\p{N}]/u.test(name[i - 1])) return 2;
  }
  return 3;
}

const KIND_ORDER: Record<SearchKind, number> = { sheet: 0, workbook: 1, file: 2, name: 3, table: 4, cell: 5 };

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** `Inputs!B4`, `'Net Debt'!$B$4` or `[Model.xlsx]Inputs!B4:B9` in parts, lower-cased; null for any other text. */
function cellQuery(query: string): { file: string; sheet: string; cells: string } | null {
  const bang = query.lastIndexOf('!');
  const box = bang > 0 ? parseCells(query.slice(bang + 1)) : null;
  if (!box) return null;
  const place = query.slice(0, bang).replace(/^=/, '').replace(/^'(.*)'$/, '$1').replace(/''/g, "'");
  const [, file = '', sheet] = /^(?:\[([^\]]*)\])?(.*)$/.exec(place)!;
  return sheet.trim() ? { file, sheet: sheet.trim(), cells: boxRange(box) } : null;
}

/** That cell on every loaded sheet whose name matches. */
function searchCells(workbooks: readonly WorkbookFile[], nodes: readonly SearchNode[], { file, sheet, cells }: NonNullable<ReturnType<typeof cellQuery>>): SearchResult[] {
  // Two loaded copies of a file have names of their own, and a formula means both by the one they share
  const books = new Set(workbooks.filter((wb) => [wb.name, wb.originalName].some((name) => normWb(name) === normWb(file))).map((wb) => wb.name));
  return nodes
    .filter(({ data }) => !data.isNamedRange && !data.isTable && !data.isFileNode && !data.isExternal && !data.access)
    .filter(({ data }) => !file || books.has(data.workbookName))
    .map(({ id, data }) => ({ id, data, rank: rank(data.sheetName, sheet) }))
    .filter((n) => n.rank !== -1)
    .sort((a, b) => a.rank - b.rank || collator.compare(a.data.sheetName, b.data.sheetName) || collator.compare(a.data.workbookName, b.data.workbookName))
    .map(({ id, data }) => ({ key: `${id} cell`, kind: 'cell', label: `${data.sheetName}!${cells}`, detail: data.workbookName, nodeIds: [id], cells }));
}

/**
 * Everything whose name contains `query`, best match first; sheets come
 * before workbooks, names and tables that match as well. `workbooks` are the
 * ones shown, and `nodes` the graph built from them. A cell address lists that
 * cell on the sheets it may mean instead.
 */
export function searchModel(workbooks: readonly WorkbookFile[], nodes: readonly SearchNode[], query: string): SearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const cell = cellQuery(q);
  if (cell) return searchCells(workbooks, nodes, cell);
  const found: Array<SearchResult & { rank: number }> = [];
  const add = (r: SearchResult) => {
    const score = rank(r.label, q);
    if (score !== -1) found.push({ ...r, rank: score });
  };

  const sheetNodes = nodes.filter(({ data }) => !data.isNamedRange && !data.isTable);
  // Two loaded files can differ only by case (Model.xlsx, model.xlsx), so a loaded file is found by its exact name
  const sheetKey = (workbook: string, sheet: string) => `${workbook}\u0000${sheet.toLowerCase()}`;
  const bySheet = new Map(sheetNodes.map(({ id, data }) => [sheetKey(data.isExternal ? normWb(data.workbookName) : data.workbookName, data.sheetName), id]));
  const byWorkbook = new Map<string, string[]>();
  for (const { id, data } of sheetNodes) {
    const ids = byWorkbook.get(data.workbookName);
    if (ids) ids.push(id);
    else byWorkbook.set(data.workbookName, [id]);
  }
  const sheetNode = (workbook: string, sheet: string | undefined) => {
    const id = sheet ? bySheet.get(sheetKey(workbook, sheet)) : undefined;
    return id ? [id] : [];
  };

  // Names and tables drawn as nodes of their own are gone to directly
  const drawnNodes = nodes.filter(({ data }) => data.isNamedRange || data.isTable);
  const drawnKey = (kind: 'name' | 'table', workbook: string, name: string) => [kind, workbook, name.toLowerCase()].join('\u0000');
  const drawn = new Map(drawnNodes.map(({ id, data }) =>
    [drawnKey(data.isTable ? 'table' : 'name', data.workbookName, (data.isTable ? data.tableName : data.namedRangeName) ?? data.label), id]));
  const drawnNode = (kind: 'name' | 'table', workbook: string, name: string) => {
    const id = drawn.get(drawnKey(kind, workbook, name));
    return id ? [id] : [];
  };
  // A file that isn't loaded, or whose sheet isn't known, is drawn as one node
  const fileNodes = new Map(sheetNodes.filter(({ data }) => data.isFileNode).map(({ id, data }) => [normWb(data.workbookName), id]));
  /** The sheet a range, name or table of another file is on, or that file. */
  const linkedSheet = (file: string, sheet: string, remoteName: string | undefined) => {
    const loaded = workbooks.filter((wb) => normWb(wb.originalName) === normWb(file));
    const sheets = loaded.length === 0
      ? sheetNode(normWb(file), sheet)
      : loaded.flatMap((wb) => sheetNode(wb.name, sheet || (remoteName ? sheetOfName(wb, remoteName) : '')));
    const fileNode = fileNodes.get(normWb(file));
    return sheets.length > 0 || !fileNode ? sheets : [fileNode];
  };
  const firstOf = (...lists: string[][]) => lists.find((ids) => ids.length > 0) ?? [];

  for (const { id, data } of sheetNodes) {
    if (data.isFileNode) add({ key: id, kind: 'file', label: data.folder === undefined ? data.workbookName : data.label, detail: data.folder ?? 'Not loaded', nodeIds: [id] });
    else add({ key: id, kind: 'sheet', label: data.sheetName, detail: data.isExternal ? `${data.workbookName} (not in the file)` : data.workbookName, nodeIds: [id] });
  }
  for (const wb of workbooks) {
    const count = wb.sheets.length;
    const what = wb.format === 'access' ? 'object' : 'sheet';
    add({ key: `workbook ${wb.name}`, kind: 'workbook', label: wb.name, detail: `${count} ${what}${count === 1 ? '' : 's'}`, nodeIds: byWorkbook.get(wb.name) ?? [] });
    wb.namedRanges.forEach((nr, i) => {
      // A name goes to the sheet it points at, in this workbook or another one;
      // failing that (a constant), to the sheet it belongs to or its workbook
      const scopeSheet = nr.scope === 'sheet' ? nr.scopeSheet ?? '' : '';
      const nodeIds = firstOf(
        drawnNode('name', wb.name, scopedName(nr.name, scopeSheet)),
        nr.targetWorkbook ? linkedSheet(nr.targetWorkbook, nr.targetSheet, nr.targets?.[0]?.remoteName) : sheetNode(wb.name, nr.targetSheet),
        sheetNode(wb.name, scopeSheet),
        byWorkbook.get(wb.name) ?? [],
      );
      // [2]Control!$B$5 says which file it means
      const ref = nr.targetWorkbook ? nr.ref.replace(/^('?)\[\d+\]/, (_, quote: string) => `${quote}[${nr.targetWorkbook}]`) : nr.ref;
      const scope = scopeSheet ? ` (only on ${scopeSheet})` : '';
      add({ key: `name ${wb.name} ${i}`, kind: 'name', label: nr.name, detail: `${ref}${scope} · ${wb.name}`, nodeIds });
    });
    wb.tables.forEach((t, i) => {
      add({ key: `table ${wb.name} ${i}`, kind: 'table', label: t.name, detail: `${t.targetSheet}!${t.ref} · ${wb.name}`, nodeIds: firstOf(drawnNode('table', wb.name, t.name), sheetNode(wb.name, t.targetSheet)) });
    });
  }

  // Names and tables of files that aren't loaded are known only from their nodes
  const loaded = new Set(workbooks.map((wb) => wb.name));
  for (const { id, data } of drawnNodes) {
    if (loaded.has(data.workbookName)) continue;
    const name = (data.isTable ? data.tableName : data.namedRangeName) ?? data.label;
    add({ key: id, kind: data.isTable ? 'table' : 'name', label: name, detail: `${data.workbookName} (not loaded)`, nodeIds: [id] });
  }

  found.sort((a, b) => a.rank - b.rank || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || collator.compare(a.label, b.label) || collator.compare(a.detail, b.detail));
  return found.map((r): SearchResult => ({ key: r.key, kind: r.kind, label: r.label, detail: r.detail, nodeIds: r.nodeIds }));
}
