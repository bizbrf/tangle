import Dagre from '@dagrejs/dagre';
import type { Node, Edge } from '@xyflow/react';
import type { AccessObject, WorkbookFile, EdgeReference, SheetReference, SheetWorkload, NamedRange } from '../types';
import { WHOLE_SHEET, structuredRanges } from './cellGraph';
import { EXCEL_EXT_RE, isFolder } from './fileKinds';
import { islandsLayout, pushTo } from './islands';
import { distinguishingNames } from './names';

/** Strip any known Excel extension from a filename */
export function stripExcelExt(name: string): string {
  return name.replace(EXCEL_EXT_RE, '');
}

export type NodeData = {
  label: string;
  workbookName: string;
  sheetName: string;
  isExternal: boolean;
  isFileNode: boolean;
  isNamedRange: boolean;
  namedRangeName?: string;
  namedRangeRef?: string;
  namedRangeScope?: 'workbook' | 'sheet';
  namedRangeScopeSheet?: string;
  isTable: boolean;
  tableName?: string;
  tableRef?: string;
  tableColumns?: string[];
  sheetCount?: number;
  /** A loaded sheet's place among its workbook's tabs. Absent on names, tables and files. */
  tabIndex?: number;
  outgoingCount: number;
  incomingCount: number;
  workload: SheetWorkload | null;
  /** Set when the node is a table, linked table or query of a loaded Access database. */
  access?: AccessObject;
  /**
   * Set when nodes in other workbooks share this node's name: the part of
   * its workbook's name that tells it apart (`DE01` for `TB_DE01_Q3.xlsx`).
   */
  nameHint?: string;
  /** Set on a file that isn't loaded when it shares an island with others that the same workbooks use. */
  shelf?: string;
  /** For a folder that a query reads: where it is. */
  folder?: string;
  [key: string]: unknown;
};

/** `query`: a query reads a table or query of its own database. `writes`: an action query changes a table. */
export type EdgeKind = 'internal' | 'cross-file' | 'external' | 'named-range' | 'table' | 'query' | 'writes';

export type EdgeData = {
  references: EdgeReference[];
  refCount: number;
  edgeKind: EdgeKind;
  [key: string]: unknown;
};

export type LayoutMode = 'graph' | 'overview';
export type LayoutDirection = 'LR' | 'TB';
/** `islands` groups sheets by workbook; `structured` is dagre's layered layout. */
export type LayoutAlgorithm = 'islands' | 'structured' | 'classic' | 'organic' | 'radial';
type LayoutOptions = {
  preserveInputOrder?: boolean;
  compactRanks?: boolean;
};

const NODE_W = 190;
const NODE_H = 88;

// Normalize a workbook name for fuzzy matching:
// - Extract filename from bracket notation: "[FileB.xlsx]" → "FileB.xlsx"
// - Strip .xlsx extension
// - Lowercase for case-insensitive comparison
export function normWb(name: string): string {
  let n = name.normalize('NFC');
  // Extract from bracket notation if present
  const bracketMatch = n.match(/\[([^\]]+)\]/);
  if (bracketMatch) n = bracketMatch[1];
  return stripExcelExt(n.toLowerCase());
}

// Formulas name the file as it was saved, so match on the uploaded filename.
// Every loaded copy of that file is a match.
function registerWorkbookAlias(map: Map<string, WorkbookFile[]>, workbook: WorkbookFile) {
  const key = normWb(workbook.originalName);
  const existing = map.get(key) ?? [];
  if (!existing.some((candidate) => candidate.name === workbook.name)) {
    existing.push(workbook);
    map.set(key, existing);
  }
}

/**
 * The references of a sheet, plus the sheets inside external 3D spans
 * ([Book.xlsx]Jan:Mar!A1 reads Feb too) whose workbook is loaded, in that
 * workbook's own sheet order. A formula cell's references into a spanned
 * workbook are kept per loaded copy (`only`), one per target sheet, so a sheet
 * reached by a span and also named directly, or by two spans, gets one
 * reference with all of its ranges. Names and tables stay as they are.
 */
function withSpanSheets(references: SheetReference[], loaded: Map<string, WorkbookFile[]>): Array<{ ref: SheetReference; only?: WorkbookFile; written?: SheetReference }> {
  if (!references.some((r) => r.spanThrough)) return references.map((ref) => ({ ref }));
  // [Budget.xlsx] and [budget] are one workbook, as getMatchedWorkbooks reads them.
  const cellBook = (r: SheetReference) => `${r.sourceCell}|${r.targetWorkbook ? normWb(r.targetWorkbook) : ''}`;
  const spanned = new Set(references.filter((r) => r.spanThrough && r.targetWorkbook).map(cellBook));
  const out: Array<{ ref: SheetReference; only?: WorkbookFile; written?: SheetReference }> = [];
  const pinned = new Map<string, { ref: SheetReference; only: WorkbookFile; written: SheetReference }>();
  const pin = (base: SheetReference, target: WorkbookFile, written: string, cells: string[]) => {
    // Node ids are case-sensitive: use the loaded workbook's own spelling of the sheet.
    const sheet = target.sheets.find((s) => s.sheetName.toLowerCase() === written.toLowerCase())?.sheetName ?? written;
    const key = `${target.name}|${sheet.toLowerCase()}|${base.sourceCell}`;
    const entry = pinned.get(key);
    if (entry) {
      for (const c of cells) if (!entry.ref.cells.includes(c)) entry.ref.cells.push(c);
    } else {
      pinned.set(key, { ref: { ...base, targetSheet: sheet, cells: [...cells], spanThrough: undefined }, only: target, written: base });
    }
  };
  // Names and tables keep their own references: they route through their node, and an
  // external name's sheet is only found later, in the loaded workbook.
  const plain = (r: SheetReference) => r.targetSheet !== '' && !r.namedRangeName && !r.tableName && !r.externalName && !r.remoteName;
  for (const ref of references) {
    const targets = ref.targetWorkbook && plain(ref) && spanned.has(cellBook(ref)) ? getMatchedWorkbooks(loaded, ref.targetWorkbook) : [];
    if (targets.length === 0) {
      out.push({ ref });
      continue;
    }
    for (const target of targets) pin(ref, target, ref.targetSheet, ref.cells);
  }
  for (const ref of references) {
    if (!ref.spanThrough || !ref.targetWorkbook) continue;
    for (const target of getMatchedWorkbooks(loaded, ref.targetWorkbook)) {
      const order = target.sheets.map((s) => s.sheetName);
      const at = (name: string) => order.findIndex((s) => s.toLowerCase() === name.toLowerCase());
      const start = at(ref.targetSheet);
      for (const span of ref.spanThrough) {
        const stop = at(span.sheet);
        if (start === -1 || stop === -1) continue;
        for (let i = Math.min(start, stop) + 1; i < Math.max(start, stop); i++) pin(ref, target, order[i], span.cells);
      }
    }
  }
  return [...out, ...pinned.values()];
}

function getMatchedWorkbooks(map: Map<string, WorkbookFile[]>, rawWorkbookName: string): WorkbookFile[] {
  return map.get(normWb(rawWorkbookName)) ?? [];
}

/** The loaded workbooks a formula's `[Book.xlsx]` qualifier means. */
export function workbooksNamed(workbooks: readonly WorkbookFile[], rawWorkbookName: string): WorkbookFile[] {
  const key = normWb(rawWorkbookName);
  return workbooks.filter((wb) => normWb(wb.originalName) === key);
}

/** A workbook-scope name or table defined in `wb`, for resolving an external name ([1]!Name). */
export function namedRangeOf(wb: WorkbookFile, name: string): { targetSheet: string; cells: string } | null {
  const lower = name.toLowerCase();
  const nr = wb.namedRanges.find((n) => n.scope === 'workbook' && !n.targetWorkbook && n.targetSheet && n.name.toLowerCase() === lower);
  if (nr) return { targetSheet: nr.targetSheet, cells: nr.cells };
  const table = wb.tables.find((t) => t.name.toLowerCase() === lower);
  return table ? { targetSheet: table.targetSheet, cells: table.cells } : null;
}

export function sheetOfName(wb: WorkbookFile, name: string): string {
  return namedRangeOf(wb, name)?.targetSheet ?? '';
}

/** What a name or table of `wb` covers when a formula in another file reads it: the cells, by sheet. */
function remoteTargets(wb: WorkbookFile, name: string, ref: SheetReference): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (sheet: string, cells: string[]) => found.set(sheet, [...(found.get(sheet) ?? []), ...cells]);
  const lower = name.toLowerCase();
  const sheet = ref.orSheet && wb.sheets.find((s) => s.sheetName.toLowerCase() === lower);
  if (sheet) return found.set(sheet.sheetName, [WHOLE_SHEET]);
  // A sheet's own name (Jan!Rates), which only Power Query reads from another file, is no other sheet's
  const owner = ref.namedRangeScopeSheet?.toLowerCase();
  const nr = wb.namedRanges.find((n) => (owner === undefined ? n.scope === 'workbook' : n.scopeSheet?.toLowerCase() === owner)
    && !n.targetWorkbook && n.targetSheet && n.name.toLowerCase() === lower);
  const table = nr || owner !== undefined ? undefined : wb.tables.find((t) => t.name.toLowerCase() === lower);
  if (nr) {
    for (const target of nr.targets ?? [nr]) if (!target.targetWorkbook && target.targetSheet) add(target.targetSheet, areas([target.cells]));
  } else if (table) {
    for (const part of ref.tableParts ?? ['']) add(table.targetSheet, structuredRanges(table, part, ref.sourceCell));
  }
  return found;
}

/** The graph in the layered layout: `connectSheets`, then dagre. */
export function buildGraph(
  workbooks: WorkbookFile[],
  layoutMode: LayoutMode = 'graph',
  hiddenFiles: Set<string> = new Set(),
  showNamedRanges: boolean = false,
  showTables: boolean = false,
  layoutDirection: LayoutDirection = 'LR',
): { nodes: Node<NodeData>[]; edges: Edge<EdgeData>[] } {
  const overview = layoutMode === 'overview';
  const { nodes, edges } = overview
    ? buildOverviewGraph(withoutHidden(workbooks, hiddenFiles))
    : connectSheets(workbooks, hiddenFiles, showNamedRanges, showTables);
  return { nodes: applyLayoutAlgorithm(nodes, edges, 'structured', overview ? 'LR' : layoutDirection), edges };
}

function withoutHidden(workbooks: WorkbookFile[], hiddenFiles: Set<string>): WorkbookFile[] {
  return hiddenFiles.size > 0 ? workbooks.filter((wb) => !hiddenFiles.has(wb.name)) : workbooks;
}

/**
 * The graph's nodes and edges, not yet placed: every node sits at the origin until
 * `applyLayoutAlgorithm` lays it out. On big files a layout takes longer than all of
 * this, so only the one that is shown gets computed.
 */
export function connectSheets(
  workbooks: WorkbookFile[],
  hiddenFiles: Set<string> = new Set(),
  showNamedRanges: boolean = false,
  showTables: boolean = false,
): { nodes: Node<NodeData>[]; edges: Edge<EdgeData>[] } {
  const visibleWorkbooks = withoutHidden(workbooks, hiddenFiles);
  const uploadedSheetIds = new Set<string>();
  const uploadedWorkbookAliases = new Map<string, WorkbookFile[]>();
  const visibleWorkbookAliases = new Map<string, WorkbookFile[]>();
  const nodesMap = new Map<string, Node<NodeData>>();
  const edgesMap: EdgeMap = new Map();

  for (const wb of workbooks) {
    registerWorkbookAlias(uploadedWorkbookAliases, wb);
  }
  for (const wb of visibleWorkbooks) {
    registerWorkbookAlias(visibleWorkbookAliases, wb);
  }

  // Build workload lookup from all workbooks (including hidden, for resolution)
  const workloadMap = new Map<string, SheetWorkload>();
  const accessMap = new Map<string, AccessObject>();
  const tabMap = new Map<string, number>();
  for (const wb of workbooks) {
    for (const [tab, sheet] of wb.sheets.entries()) {
      tabMap.set(sheetNodeId(wb.name, sheet.sheetName), tab);
      workloadMap.set(sheetNodeId(wb.name, sheet.sheetName), sheet.workload);
      if (sheet.access) accessMap.set(sheetNodeId(wb.name, sheet.sheetName), sheet.access);
    }
  }
  const sheetNode = (id: string, workbookName: string, sheetName: string) =>
    makeSheetNode(id, workbookName, sheetName, workloadMap.get(id) ?? null, tabMap.get(id), accessMap.get(id));

  // Build lookup maps for named range scope and table columns
  const namedRangeMap = new Map<string, NamedRange>();
  const tableColumnsMap = new Map<string, string[]>();
  for (const wb of workbooks) {
    for (const nr of wb.namedRanges) {
      const key = `${wb.name}::${scopedName(nr.name, nr.scope === 'sheet' ? nr.scopeSheet : undefined)}`;
      if (!namedRangeMap.has(key)) namedRangeMap.set(key, nr);
    }
    for (const tbl of wb.tables) {
      if (tbl.columns && tbl.columns.length > 0) {
        tableColumnsMap.set(`${wb.name}::${tbl.name}`, tbl.columns);
      }
    }
  }

  // Pass 1 — register all uploaded sheet nodes
  for (const wb of visibleWorkbooks) {
    for (const sheet of wb.sheets) {
      const id = sheetNodeId(wb.name, sheet.sheetName);
      uploadedSheetIds.add(id);
      if (!nodesMap.has(id)) {
        nodesMap.set(id, sheetNode(id, wb.name, sheet.sheetName));
      }
    }
  }

  // Pass 2 — build edges
  for (const wb of visibleWorkbooks) {
    for (const sheet of wb.sheets) {
      const consumerId = sheetNodeId(wb.name, sheet.sheetName);

      for (const { ref, only, written = ref } of withSpanSheets(sheet.references, visibleWorkbookAliases)) {
        const visibleTargets = only ? [only] : ref.targetWorkbook
          ? getMatchedWorkbooks(visibleWorkbookAliases, ref.targetWorkbook)
          : [wb];
        const uploadedTargets = only ? [only] : ref.targetWorkbook
          ? getMatchedWorkbooks(uploadedWorkbookAliases, ref.targetWorkbook)
          : [wb];
        const edgeKind = edgeKindOf(ref, uploadedTargets.length > 0);

        const edgeRef: EdgeReference = {
          sourceCell: ref.sourceCell,
          ...(ref.outputCells ? { outputCells: ref.outputCells } : {}),
          targetCells: areas(ref.cells),
          formula: ref.formula,
          written,
          ...((showNamedRanges && ref.namedRangeName) || (showTables && ref.tableName) ? { sourceNode: consumerId } : {}),
        };

        const dataSourceIds: string[] = [];
        // For an external name ([1]!Name): the loaded workbook each data source belongs to
        const sourceBooks: Array<WorkbookFile | undefined> = [];
        // The reference as each data source has it: only its workbook knows a remote name's cells
        const sourceRefs: EdgeReference[] = [];
        if (visibleTargets.length > 0) {
          for (const targetWorkbook of visibleTargets) {
            // A name or table defined in the target workbook, whose sheet the link did not record
            const remoteName = ref.targetSheet ? undefined : (ref.remoteName ?? (ref.externalName ? (ref.namedRangeName ?? ref.tableName) : undefined));
            const remote = remoteName ? remoteTargets(targetWorkbook, remoteName, ref) : null;
            // Not found there, or the file as a whole
            if (remote?.size === 0 || (!remoteName && !ref.targetSheet)) {
              const fileId = fileNodeId(targetWorkbook.originalName);
              if (!nodesMap.has(fileId)) nodesMap.set(fileId, makeFileNode(fileId, targetWorkbook.originalName));
              dataSourceIds.push(fileId);
              sourceBooks.push(targetWorkbook);
              sourceRefs.push(edgeRef);
              continue;
            }
            for (const [targetSheet, targetCells] of remote ?? [[ref.targetSheet, edgeRef.targetCells] as const]) {
              const dataSourceId = sheetNodeId(targetWorkbook.name, accessObjectName(targetWorkbook, targetSheet));
              if (!nodesMap.has(dataSourceId)) {
                nodesMap.set(dataSourceId, sheetNode(dataSourceId, targetWorkbook.name, targetSheet));
              }
              if (dataSourceId !== consumerId) {
                dataSourceIds.push(dataSourceId);
                sourceBooks.push(targetWorkbook);
                sourceRefs.push(remote ? { ...edgeRef, targetCells } : edgeRef);
              }
            }
          }
        } else {
          const fallbackWorkbookName = uploadedTargets[0]?.originalName ?? ref.targetWorkbook ?? wb.originalName;
          const dataSourceId = fileNodeId(fallbackWorkbookName);
          if (!nodesMap.has(dataSourceId)) {
            const node = makeFileNode(dataSourceId, fallbackWorkbookName);
            if (isFolder(fallbackWorkbookName)) node.data.folder = wb.linkTargets?.find(({ file }) => file === fallbackWorkbookName)?.path ?? fallbackWorkbookName;
            nodesMap.set(dataSourceId, node);
          }
          if (dataSourceId !== consumerId) {
            dataSourceIds.push(dataSourceId);
            sourceBooks.push(undefined);
            sourceRefs.push(edgeRef);
          }
        }

        if (dataSourceIds.length === 0) continue;

        // Named range: when toggle is ON, create intermediate NR node + two edges
        if (showNamedRanges && ref.namedRangeName) {
          // An external name ([1]!Name) belongs to the workbook it is defined in,
          // so each loaded copy of that workbook gets its own name node.
          // A sheet-scoped name gets its own node (Jan!MonthNum), apart from
          // a workbook name or another sheet's name spelled the same.
          const name = ref.namedRangeName;
          const label = scopedName(name, ref.namedRangeScopeSheet);
          dataSourceIds.forEach((dataSourceId, i) => {
            const ownerBook = ref.externalName ? sourceBooks[i] : undefined;
            const owner = ref.externalName ? (ownerBook?.name ?? ref.targetWorkbook ?? wb.name) : wb.name;
            const nrId = `[nr]${owner}::${label}`;
            if (!nodesMap.has(nrId)) {
              const nrMeta = namedRangeMap.get(`${owner}::${label}`);
              const resolved = !ref.targetSheet && ownerBook ? namedRangeOf(ownerBook, name) : null;
              nodesMap.set(nrId, makeNamedRangeNode(
                nrId, owner, label,
                nrMeta?.formula ? `=${nrMeta.ref}` : `${resolved ? resolved.targetSheet : ref.targetSheet}!${resolved ? resolved.cells : ref.cells.join(', ')}`,
                nrMeta?.scope, nrMeta?.scopeSheet,
              ));
            }
            // data source → NR node → consumer
            addRef(edgesMap, dataSourceId, nrId, 'named-range', sourceRefs[i]);
            addRef(edgesMap, nrId, consumerId, 'named-range', sourceRefs[i]);
          });
        } else if (showTables && ref.tableName) {
          // Table: when toggle is ON, create intermediate table node + two edges.
          // A table in another workbook ([1]!Sales[Amount]) belongs to that workbook.
          const tableName = ref.tableName;
          dataSourceIds.forEach((dataSourceId, i) => {
            const ownerBook = ref.externalName ? sourceBooks[i] : wb;
            const owner = ownerBook?.name ?? ref.targetWorkbook ?? wb.name;
            // The table as declared, so every spelling of its name is one node
            const table = ownerBook?.tables.find((t) => t.name.toLowerCase() === tableName.toLowerCase());
            const name = table?.name ?? tableName;
            const tableId = `[table]${owner}::${name}`;
            if (!nodesMap.has(tableId)) {
              const cols = tableColumnsMap.get(`${owner}::${name}`);
              nodesMap.set(tableId, makeTableNode(tableId, owner, name, table?.cells ?? ref.cells.join(', '), table?.targetSheet ?? ref.targetSheet, cols));
            }
            // data source → table node → consumer
            addRef(edgesMap, dataSourceId, tableId, 'table', sourceRefs[i]);
            addRef(edgesMap, tableId, consumerId, 'table', sourceRefs[i]);
          });
        } else {
          // Standard direct edge: data SOURCE → data CONSUMER. An action query
          // is the source of the table it changes.
          dataSourceIds.forEach((dataSourceId, i) => {
            if (ref.flow === 'writes') addRef(edgesMap, consumerId, dataSourceId, edgeKind, sourceRefs[i]);
            else addRef(edgesMap, dataSourceId, consumerId, edgeKind, sourceRefs[i]);
          });
        }
      }
    }
  }

  // A sheet is external when no loaded workbook has it. A name, table or
  // whole-file node is external when its workbook isn't loaded.
  const visibleNames = new Set(visibleWorkbooks.map((wb) => wb.name));
  for (const [id, node] of nodesMap.entries()) {
    const { data } = node;
    data.isExternal = data.isNamedRange || data.isTable || data.isFileNode
      ? !visibleNames.has(data.workbookName) && getMatchedWorkbooks(visibleWorkbookAliases, data.workbookName).length === 0
      : !uploadedSheetIds.has(id);
  }

  addNameHints(nodesMap.values());
  addShelves(nodesMap, edgesMap.values());
  return finalize(nodesMap, edgesMap);
}

/** Fewer files than this keep an island each. */
const MIN_SHELF = 3;

/** Puts the files that aren't loaded and that the same workbooks use together, so they don't each take the room of a workbook. */
function addShelves(nodes: Map<string, Node<NodeData>>, edges: Iterable<Pick<Edge, 'source' | 'target'>>) {
  const inFile = new Map<string, number>();
  for (const { data } of nodes.values()) inFile.set(data.workbookName, (inFile.get(data.workbookName) ?? 0) + 1);
  // A file with names or tables of its own on the graph keeps its island for them
  const users = new Map<string, Set<string>>();
  for (const [id, { data }] of nodes) if (data.isFileNode && data.isExternal && data.folder === undefined && inFile.get(data.workbookName) === 1) users.set(id, new Set());
  for (const { source, target } of edges) {
    users.get(source)?.add(nodes.get(target)!.data.workbookName);
    users.get(target)?.add(nodes.get(source)!.data.workbookName);
  }
  const shelves = new Map<string, string[]>();
  for (const [id, books] of users) pushTo(shelves, [...books].sort().join('\u0000'), id);
  for (const [books, ids] of shelves) {
    if (ids.length < MIN_SHELF) continue;
    const files = ids.map((id) => nodes.get(id)!.data);
    const named = new Map<string, number>();
    for (const { label } of files) named.set(label.toLowerCase(), (named.get(label.toLowerCase()) ?? 0) + 1);
    for (const data of files) {
      data.shelf = `\u0000files of ${books}`;
      // No title above it tells `Rates.xlsx` from `Rates.xlsm` here
      if (named.get(data.label.toLowerCase())! > 1) data.label = data.workbookName;
    }
  }
}

/** Gives each sheet, name or table whose name another workbook also uses its `nameHint`. */
function addNameHints(nodes: Iterable<Node<NodeData>>) {
  const byName = new Map<string, Node<NodeData>[]>();
  for (const n of nodes) {
    if (n.data.isFileNode) continue;
    const key = `${n.data.isNamedRange ? 'n' : n.data.isTable ? 't' : 's'}:${n.data.label.toLowerCase()}`;
    byName.set(key, [...(byName.get(key) ?? []), n]);
  }
  // One hint per workbook across all such names, so a file reads the same everywhere
  const shared = [...byName.values()].filter((group) => new Set(group.map((n) => n.data.workbookName)).size > 1);
  const hints = distinguishingNames(shared.flatMap((group) => group.map((n) => n.data.workbookName)));
  for (const group of shared) {
    for (const n of group) n.data.nameHint = hints.get(n.data.workbookName);
  }
}

// ── Layout strategies ─────────────────────────────────────────────────────────

function dagreLayout(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  rankdir: 'LR' | 'TB',
  options: LayoutOptions = {},
): Node<NodeData>[] {
  const g = new Dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir,
    ranksep: rankdir === 'LR' ? 130 : 90,
    nodesep: rankdir === 'LR' ? 55 : 45,
    marginx: 60,
    marginy: 60,
  });

  const orderedNodes = options.preserveInputOrder
    ? [...nodes]
    : [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const orderedEdges = options.preserveInputOrder
    ? [...edges]
    : [...edges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  orderedNodes.forEach((n) => g.setNode(n.id, { width: NODE_W, height: NODE_H }));
  orderedEdges.forEach((e) => g.setEdge(e.source, e.target));

  Dagre.layout(g);

  const positionedNodes = nodes.map((node) => {
    const pos = g.node(node.id);
    return {
      ...node,
      position: { x: pos.x - NODE_W / 2, y: pos.y - NODE_H / 2 },
    };
  });

  if (rankdir === 'TB' && options.compactRanks !== false) {
    return compactVerticalRanks(positionedNodes);
  }

  return positionedNodes;
}

function compactVerticalRanks(nodes: Node<NodeData>[]): Node<NodeData>[] {
  if (nodes.length < 12) return nodes;

  const rankMap = new Map<number, Node<NodeData>[]>();
  for (const node of nodes) {
    const rankKey = Math.round(node.position.y);
    const rank = rankMap.get(rankKey) ?? [];
    rank.push(node);
    rankMap.set(rankKey, rank);
  }

  const sortedRanks = Array.from(rankMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, rankNodes]) => rankNodes.sort((a, b) => a.position.x - b.position.x));
  if (sortedRanks.length < 2) return nodes;

  const targetColumns = Math.max(8, Math.min(16, Math.ceil(Math.sqrt(nodes.length) + sortedRanks.length / 2)));
  const slotX = NODE_W + 52;
  const slotY = NODE_H + 28;
  const rankGap = 76;

  const wrappedRanks = sortedRanks.map((rankNodes) => {
    const rows: Node<NodeData>[][] = [];
    const rowSize = rankNodes.length > targetColumns ? targetColumns : rankNodes.length;
    for (let index = 0; index < rankNodes.length; index += rowSize) {
      rows.push(rankNodes.slice(index, index + rowSize));
    }
    return rows;
  });

  const maxColumns = Math.max(...wrappedRanks.flatMap((rows) => rows.map((row) => row.length)));
  const maxWidth = maxColumns * slotX - (slotX - NODE_W);
  const positionedById = new Map<string, { x: number; y: number }>();
  let cursorY = 60;

  for (const rows of wrappedRanks) {
    rows.forEach((row, rowIndex) => {
      const rowWidth = row.length * slotX - (slotX - NODE_W);
      const rowStartX = Math.max(0, Math.round((maxWidth - rowWidth) / 2));
      row.forEach((node, colIndex) => {
        positionedById.set(node.id, {
          x: rowStartX + colIndex * slotX,
          y: cursorY + rowIndex * slotY,
        });
      });
    });

    const rankHeight = rows.length * NODE_H + (rows.length - 1) * (slotY - NODE_H);
    cursorY += rankHeight + rankGap;
  }

  return nodes.map((node) => ({
    ...node,
    position: positionedById.get(node.id) ?? node.position,
  }));
}

// ── Overview graph (file-level) ───────────────────────────────────────────────

function buildOverviewGraph(
  workbooks: WorkbookFile[],
): { nodes: Node<NodeData>[]; edges: Edge<EdgeData>[] } {
  const uploadedWorkbookAliases = new Map<string, WorkbookFile[]>();
  for (const wb of workbooks) {
    registerWorkbookAlias(uploadedWorkbookAliases, wb);
  }

  const nodesMap = new Map<string, Node<NodeData>>();
  const edgesMap: EdgeMap = new Map();

  // Create one file node per uploaded workbook
  for (const wb of workbooks) {
    const id = fileNodeId(wb.name);
    if (!nodesMap.has(id)) nodesMap.set(id, makeFileNode(id, wb.name, false, wb.sheets.length));
  }

  // Build inter-file edges only
  for (const wb of workbooks) {
    const sourceFileId = fileNodeId(wb.name);
    for (const sheet of wb.sheets) {
      for (const ref of sheet.references) {
        if (!ref.targetWorkbook) continue; // skip internal refs

        const targetWorkbooks = getMatchedWorkbooks(uploadedWorkbookAliases, ref.targetWorkbook);
        const targets = targetWorkbooks.length > 0
          ? targetWorkbooks.map((targetWorkbook) => ({ workbookName: targetWorkbook.name, isExternal: false }))
          : [{ workbookName: ref.targetWorkbook, isExternal: true }];

        for (const target of targets) {
          const targetId = fileNodeId(target.workbookName);
          if (!nodesMap.has(targetId)) nodesMap.set(targetId, makeFileNode(targetId, target.workbookName, target.isExternal));
          const edgeRef = { sourceCell: ref.sourceCell, targetCells: ref.cells, formula: ref.formula };
          const kind = edgeKindOf(ref, !target.isExternal);
          if (ref.flow === 'writes') addRef(edgesMap, sourceFileId, targetId, kind, edgeRef);
          else addRef(edgesMap, targetId, sourceFileId, kind, edgeRef);
        }
      }
    }
  }

  return finalize(nodesMap, edgesMap);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function edgeKindOf(ref: SheetReference, targetLoaded: boolean): EdgeKind {
  if (ref.flow === 'writes') return 'writes';
  if (ref.targetWorkbook === null) return ref.flow === 'reads' ? 'query' : 'internal';
  return targetLoaded ? 'cross-file' : 'external';
}

function sheetNodeId(workbook: string, sheet: string): string {
  return `${workbook}::${sheet}`;
}

function fileNodeId(workbook: string): string {
  return `[file]${workbook}`;
}

function edgeId(source: string, target: string): string {
  return `${source}->${target}`;
}

/** Access names are case-insensitive: a reference into a loaded database uses the object's own spelling. */
function accessObjectName(wb: WorkbookFile, name: string): string {
  if (wb.format !== 'access') return name;
  const lower = name.toLowerCase();
  return wb.sheets.find((s) => s.sheetName.toLowerCase() === lower)?.sheetName ?? name;
}

type EdgeMap = Map<string, { source: string; target: string; data: EdgeData }>;

/** A name can cover several areas, `$C$3, $C$9`: each is a range of its own. */
function areas(cells: string[]): string[] {
  return cells.some((c) => c.includes(',')) ? cells.flatMap((c) => c.split(/,\s*/)) : cells;
}

/** Record one reference on the source → target edge, creating the edge on first use. */
function addRef(edges: EdgeMap, source: string, target: string, edgeKind: EdgeKind, ref: EdgeReference) {
  // A write and a read between the same two nodes stay separate edges, so each keeps its kind.
  const id = edgeKind === 'writes' ? `${edgeId(source, target)}#writes` : edgeId(source, target);
  let edge = edges.get(id);
  if (!edge) {
    edge = { source, target, data: { references: [], refCount: 0, edgeKind } };
    edges.set(id, edge);
  }
  edge.data.references.push(ref);
  edge.data.refCount = edge.data.references.length;
}

/** Count each node's edges and materialize the edges. */
function finalize(
  nodesMap: Map<string, Node<NodeData>>,
  edgesMap: EdgeMap,
): { nodes: Node<NodeData>[]; edges: Edge<EdgeData>[] } {
  const edges: Edge<EdgeData>[] = [];
  for (const [id, { source, target, data }] of edgesMap) {
    const from = nodesMap.get(source);
    const to = nodesMap.get(target);
    if (from) from.data.outgoingCount++;
    if (to) to.data.incomingCount++;
    edges.push({
      id,
      source,
      target,
      data,
      type: 'weighted',
      markerEnd: { type: 'arrowclosed', width: 7, height: 7 },
    });
  }
  return { nodes: Array.from(nodesMap.values()), edges };
}

function makeSheetNode(id: string, workbookName: string, sheetName: string, workload: SheetWorkload | null, tabIndex?: number, access?: AccessObject): Node<NodeData> {
  return {
    id,
    type: 'sheet',
    position: { x: 0, y: 0 },
    data: {
      label: sheetName, workbookName, sheetName, isExternal: false, isFileNode: false, isNamedRange: false, isTable: false,
      outgoingCount: 0, incomingCount: 0, workload, tabIndex, ...(access ? { access } : {}),
    },
  };
}

function makeFileNode(id: string, workbookName: string, isExternal = true, sheetCount?: number): Node<NodeData> {
  const displayName = stripExcelExt(workbookName).replace(/[\\/]$/, '');
  return {
    id,
    type: 'sheet',
    position: { x: 0, y: 0 },
    data: { label: displayName, workbookName, sheetName: displayName, sheetCount, isExternal, isFileNode: true, isNamedRange: false, isTable: false, outgoingCount: 0, incomingCount: 0, workload: null },
  };
}

/** How a formula on another sheet writes a name: Jan!MonthNum for a sheet-scoped one. */
export function scopedName(name: string, scopeSheet: string | undefined): string {
  if (!scopeSheet) return name;
  return /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(scopeSheet) ? `${scopeSheet}!${name}` : `'${scopeSheet.replace(/'/g, "''")}'!${name}`;
}

/** `ref` is `Sheet!cells`, or `=formula` for a name defined by a formula. */
function makeNamedRangeNode(id: string, workbookName: string, name: string, ref: string, scope?: 'workbook' | 'sheet', scopeSheet?: string): Node<NodeData> {
  return {
    id,
    type: 'sheet',
    position: { x: 0, y: 0 },
    data: {
      label: name,
      workbookName,
      sheetName: name,
      isExternal: false,
      isFileNode: false,
      isNamedRange: true,
      namedRangeName: name,
      namedRangeRef: ref,
      namedRangeScope: scope,
      namedRangeScopeSheet: scopeSheet,
      isTable: false,
      outgoingCount: 0,
      incomingCount: 0,
      workload: null,
    },
  };
}

function makeTableNode(id: string, workbookName: string, tableName: string, cells: string, targetSheet: string, columns?: string[]): Node<NodeData> {
  return {
    id,
    type: 'sheet',
    position: { x: 0, y: 0 },
    data: {
      label: tableName,
      workbookName,
      sheetName: tableName,
      isExternal: false,
      isFileNode: false,
      isNamedRange: false,
      isTable: true,
      tableName,
      tableRef: `${targetSheet}!${cells}`,
      tableColumns: columns,
      outgoingCount: 0,
      incomingCount: 0,
      workload: null,
    },
  };
}

// ── Reorganize layout ─────────────────────────────────────────────────────────

/** Seeded LCG pseudo-random number generator. Returns values in [0, 1). */
function seededPrng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = ((Math.imul(1664525, s) + 1013904223) >>> 0);
    return s / 0x100000000;
  };
}

export function applyLayoutAlgorithm(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  algorithm: LayoutAlgorithm,
  direction: LayoutDirection = 'LR',
  seed: number = 1,
  /** Width over height of the canvas; only islands use it. */
  aspect?: number,
): Node<NodeData>[] {
  if (algorithm === 'structured') return dagreLayout(nodes, edges, direction, { preserveInputOrder: false, compactRanks: true });
  if (algorithm === 'islands') return islandsLayout(nodes, edges, direction, aspect);
  if (algorithm === 'classic') return classicLayout(nodes, edges, direction, seed);
  if (algorithm === 'radial') return radialLayout(nodes, edges, direction, seed);
  return organicLayout(nodes, edges, direction, seed);
}

function classicLayout(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  direction: LayoutDirection,
  seed: number,
): Node<NodeData>[] {
  let baseLayout: Node<NodeData>[];
  try {
    baseLayout = dagreLayout(nodes, edges, direction, {
      preserveInputOrder: false,
      compactRanks: true,
    });
  } catch {
    return nodes;
  }

  const shuffled = shuffleWithinRanks(baseLayout, direction, seed);
  return rotateLayout(shuffled, direction, seed);
}

function organicLayout(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  direction: LayoutDirection,
  seed: number,
): Node<NodeData>[] {
  let baseLayout: Node<NodeData>[];
  try {
    baseLayout = dagreLayout(nodes, edges, direction, {
      preserveInputOrder: false,
      compactRanks: true,
    });
  } catch {
    return nodes;
  }

  const positions = new Map<string, { x: number; y: number }>(
    baseLayout.map((node) => [node.id, { x: node.position.x, y: node.position.y }]),
  );
  const rng = seededPrng(seed ^ 0x85ebca6b);
  const axis = direction === 'LR' ? 'x' : 'y';
  const crossAxis = direction === 'LR' ? 'y' : 'x';
  const iterations = Math.min(240, Math.max(120, nodes.length * 3));
  const nodeWeights = new Map(baseLayout.map((node) => [node.id, computeNodeWeight(node)]));
  const edgeWeights = edges.map((edge) => ({
    edge,
    weight: computeEdgeWeight(edge),
  }));

  for (const pos of positions.values()) {
    pos[axis] += Math.round((rng() - 0.5) * 40);
    pos[crossAxis] += Math.round((rng() - 0.5) * 120);
  }

  const area = Math.max(nodes.length, 1) * 90000;
  const k = Math.sqrt(area / Math.max(nodes.length, 1));

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const temperature = (1 - iteration / iterations) * Math.max(24, k * 0.08);
    const disp = new Map<string, { x: number; y: number }>(
      baseLayout.map((node) => [node.id, { x: 0, y: 0 }]),
    );

    for (let i = 0; i < baseLayout.length; i += 1) {
      for (let j = i + 1; j < baseLayout.length; j += 1) {
        const a = baseLayout[i];
        const b = baseLayout[j];
        const posA = positions.get(a.id)!;
        const posB = positions.get(b.id)!;
        let dx = posB.x - posA.x;
        let dy = posB.y - posA.y;
        let distance = Math.hypot(dx, dy);
        if (distance < 1) {
          dx = (rng() - 0.5) * 2;
          dy = (rng() - 0.5) * 2;
          distance = Math.hypot(dx, dy);
        }

        const weightA = nodeWeights.get(a.id) ?? 1;
        const weightB = nodeWeights.get(b.id) ?? 1;
        const repulsive = ((k * k) / distance) * (0.6 + (weightA + weightB) * 0.18);
        const collisionGap = 80 + Math.sqrt(weightA + weightB) * 18;
        const collisionBoost = distance < collisionGap
          ? (collisionGap - distance) * 2.8
          : 0;
        const factor = (repulsive + collisionBoost) / distance;
        const offsetX = dx * factor;
        const offsetY = dy * factor;

        disp.get(a.id)!.x -= offsetX;
        disp.get(a.id)!.y -= offsetY;
        disp.get(b.id)!.x += offsetX;
        disp.get(b.id)!.y += offsetY;
      }
    }

    for (const { edge, weight } of edgeWeights) {
      const source = positions.get(edge.source);
      const target = positions.get(edge.target);
      if (!source || !target) continue;

      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const desiredLength = k * (0.85 + 0.18 / weight);
      const spring = ((distance - desiredLength) * 0.08 * weight) / distance;
      const offsetX = dx * spring;
      const offsetY = dy * spring;

      disp.get(edge.source)!.x += offsetX;
      disp.get(edge.source)!.y += offsetY;
      disp.get(edge.target)!.x -= offsetX;
      disp.get(edge.target)!.y -= offsetY;

      const flowGap = NODE_W * 0.9 + weight * 12;
      const flowAxisDelta = direction === 'LR' ? dx : dy;
      if (flowAxisDelta < flowGap) {
        const correction = ((flowGap - flowAxisDelta) * 0.18 * weight);
        if (direction === 'LR') {
          disp.get(edge.source)!.x -= correction;
          disp.get(edge.target)!.x += correction;
        } else {
          disp.get(edge.source)!.y -= correction;
          disp.get(edge.target)!.y += correction;
        }
      }
    }

    const gravityX = average(baseLayout.map((node) => positions.get(node.id)!.x));
    const gravityY = average(baseLayout.map((node) => positions.get(node.id)!.y));
    for (const node of baseLayout) {
      const pos = positions.get(node.id)!;
      const delta = disp.get(node.id)!;
      const weight = nodeWeights.get(node.id) ?? 1;
      delta.x += (gravityX - pos.x) * 0.0025 * weight;
      delta.y += (gravityY - pos.y) * 0.0025 * weight;

      const magnitude = Math.max(1, Math.hypot(delta.x, delta.y));
      pos.x += (delta.x / magnitude) * Math.min(temperature, magnitude);
      pos.y += (delta.y / magnitude) * Math.min(temperature, magnitude);
    }
  }

  const organicNodes = baseLayout.map((node) => ({
    ...node,
    position: positions.get(node.id) ?? node.position,
  }));
  const orderedNodes = enforceFlowOrdering(normalizeLayoutBounds(organicNodes), edgeWeights, direction);
  return rotateLayout(orderedNodes, direction, seed);
}

function shuffleWithinRanks(
  nodes: Node<NodeData>[],
  direction: LayoutDirection,
  seed: number,
): Node<NodeData>[] {
  const rankAxis = direction === 'LR' ? 'x' : 'y';
  const peerAxis = direction === 'LR' ? 'y' : 'x';
  const ranks = new Map<number, Node<NodeData>[]>();

  for (const node of nodes) {
    const rankKey = Math.round(node.position[rankAxis]);
    const rank = ranks.get(rankKey) ?? [];
    rank.push(node);
    ranks.set(rankKey, rank);
  }

  const positionedById = new Map<string, { x: number; y: number }>();
  let rankIndex = 0;

  for (const [, rankNodes] of Array.from(ranks.entries()).sort((a, b) => a[0] - b[0])) {
    const orderedNodes = [...rankNodes].sort((a, b) => a.position[peerAxis] - b.position[peerAxis]);
    const availableSlots = orderedNodes.map((node) => node.position[peerAxis]);
    const rng = seededPrng(seed + rankIndex * 9973);
    const shuffledNodes = [...orderedNodes];

    for (let index = shuffledNodes.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(rng() * (index + 1));
      [shuffledNodes[index], shuffledNodes[swapIndex]] = [shuffledNodes[swapIndex], shuffledNodes[index]];
    }

    shuffledNodes.forEach((node, index) => {
      const nextPeerPos = availableSlots[index];
      positionedById.set(node.id, direction === 'LR'
        ? { x: node.position.x, y: nextPeerPos }
        : { x: nextPeerPos, y: node.position.y });
    });

    rankIndex += 1;
  }

  return nodes.map((node) => ({
    ...node,
    position: positionedById.get(node.id) ?? node.position,
  }));
}

function rotateLayout(
  nodes: Node<NodeData>[],
  direction: LayoutDirection,
  seed: number,
): Node<NodeData>[] {
  if (nodes.length < 2) return nodes;

  const rng = seededPrng(seed ^ 0x9e3779b9);
  const baseAngle = direction === 'LR' ? 0.22 : 0.18;
  const angle = (rng() - 0.5) * 2 * baseAngle;
  if (Math.abs(angle) < 0.02) return nodes;

  const bounds = nodes.reduce((acc, node) => ({
    minX: Math.min(acc.minX, node.position.x),
    minY: Math.min(acc.minY, node.position.y),
    maxX: Math.max(acc.maxX, node.position.x + NODE_W),
    maxY: Math.max(acc.maxY, node.position.y + NODE_H),
  }), {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  });

  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const margin = 40;

  const rotated = nodes.map((node) => {
    const x = node.position.x - centerX;
    const y = node.position.y - centerY;
    return {
      node,
      x: x * cos - y * sin,
      y: x * sin + y * cos,
    };
  });

  const minRotatedX = Math.min(...rotated.map((entry) => entry.x));
  const minRotatedY = Math.min(...rotated.map((entry) => entry.y));
  const offsetX = margin - minRotatedX;
  const offsetY = margin - minRotatedY;

  return rotated.map(({ node, x, y }) => ({
    ...node,
    position: {
      x: Math.round(x + offsetX),
      y: Math.round(y + offsetY),
    },
  }));
}

export function radialLayout(
  nodes: Node<NodeData>[],
  edges: Edge<EdgeData>[],
  direction: LayoutDirection = 'LR',
  seed: number = 1,
): Node<NodeData>[] {
  if (nodes.length === 0) return nodes;

  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  const incomingWeight = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const node of nodes) {
    incoming.set(node.id, 0);
    outgoing.set(node.id, 0);
    incomingWeight.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  for (const edge of edges) {
    const weight = computeEdgeWeight(edge);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1);
    incomingWeight.set(edge.target, (incomingWeight.get(edge.target) ?? 0) + weight);
    adjacency.get(edge.source)?.push(edge.target);
  }

  const roots = nodes
    .filter((node) => (incoming.get(node.id) ?? 0) === 0)
    .sort((a, b) => (outgoing.get(b.id) ?? 0) - (outgoing.get(a.id) ?? 0) || a.id.localeCompare(b.id));
  const traversalStarts = roots.length > 0
    ? roots.map((node) => node.id)
    : [...nodes]
      .sort((a, b) => (outgoing.get(b.id) ?? 0) - (outgoing.get(a.id) ?? 0) || a.id.localeCompare(b.id))
      .map((node) => node.id);

  const levels = new Map<string, number>();
  const visited = new Set<string>();
  const queue = traversalStarts.map((id) => ({ id, level: 0 }));
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    levels.set(current.id, current.level);
    for (const next of adjacency.get(current.id) ?? []) {
      if (!visited.has(next)) {
        queue.push({ id: next, level: current.level + 1 });
      }
    }
  }
  for (const node of nodes) {
    if (!levels.has(node.id)) levels.set(node.id, 0);
  }

  const layers = new Map<number, Node<NodeData>[]>();
  for (const node of nodes) {
    const level = levels.get(node.id) ?? 0;
    const layer = layers.get(level) ?? [];
    layer.push(node);
    layers.set(level, layer);
  }

  const sortedLayers = Array.from(layers.entries()).sort((a, b) => a[0] - b[0]);
  const angleOffset = seededPrng(seed ^ 0xc2b2ae35)() * Math.PI * 2;
  const centerX = 420;
  const centerY = 320;
  const baseRadiusStep = Math.max(NODE_W * 0.9, 170);
  const positions = new Map<string, { x: number; y: number }>();
  const nodeArc = NODE_W + 42;
  let radiusCursor = 0;

  sortedLayers.forEach(([level, layerNodes]) => {
    const sorted = [...layerNodes].sort((a, b) => {
      const weightDiff = (incomingWeight.get(b.id) ?? 0) - (incomingWeight.get(a.id) ?? 0);
      if (weightDiff !== 0) return weightDiff;
      const outDiff = (outgoing.get(b.id) ?? 0) - (outgoing.get(a.id) ?? 0);
      if (outDiff !== 0) return outDiff;
      return a.id.localeCompare(b.id);
    });

    if (level === 0 && sorted.length === 1) {
      positions.set(sorted[0].id, {
        x: Math.round(centerX - NODE_W / 2),
        y: Math.round(centerY - NODE_H / 2),
      });
      radiusCursor = Math.max(radiusCursor, 90);
      return;
    }

    const maxPerRing = Math.max(6, Math.floor((2 * Math.PI * Math.max(baseRadiusStep, radiusCursor + baseRadiusStep)) / nodeArc));
    const chunkSize = Math.max(4, maxPerRing);

    for (let start = 0; start < sorted.length; start += chunkSize) {
      const ringNodes = sorted.slice(start, start + chunkSize);
      const minRadiusForCount = Math.ceil((ringNodes.length * nodeArc) / (2 * Math.PI));
      const radius = Math.max(radiusCursor + baseRadiusStep, minRadiusForCount + 40);
      const ringPhase = angleOffset + level * (direction === 'LR' ? 0.22 : -0.22) + (start / chunkSize) * 0.35;

      ringNodes.forEach((node, index) => {
        const angle = ringPhase + (index / Math.max(ringNodes.length, 1)) * Math.PI * 2;
        const radialX = centerX + Math.cos(angle) * radius;
        const radialY = centerY + Math.sin(angle) * radius;
        positions.set(node.id, {
          x: Math.round(radialX - NODE_W / 2),
          y: Math.round(radialY - NODE_H / 2),
        });
      });

      radiusCursor = radius;
    }
  });

  return normalizeLayoutBounds(nodes.map((node) => ({
    ...node,
    position: positions.get(node.id) ?? node.position,
  })));
}

function enforceFlowOrdering(
  nodes: Node<NodeData>[],
  weightedEdges: Array<{ edge: Edge<EdgeData>; weight: number }>,
  direction: LayoutDirection,
): Node<NodeData>[] {
  const positions = new Map(nodes.map((node) => [node.id, { ...node.position }]));
  const axis = direction === 'LR' ? 'x' : 'y';

  for (let pass = 0; pass < 4; pass += 1) {
    for (const { edge, weight } of weightedEdges) {
      const source = positions.get(edge.source);
      const target = positions.get(edge.target);
      if (!source || !target) continue;
      const gap = NODE_W * 0.75 + weight * 10;
      const delta = target[axis] - source[axis];
      if (delta >= gap) continue;
      const correction = (gap - delta) / 2;
      source[axis] -= correction;
      target[axis] += correction;
    }
  }

  return normalizeLayoutBounds(nodes.map((node) => ({
    ...node,
    position: positions.get(node.id) ?? node.position,
  })));
}

function normalizeLayoutBounds(nodes: Node<NodeData>[]): Node<NodeData>[] {
  if (nodes.length === 0) return nodes;
  const minX = Math.min(...nodes.map((node) => node.position.x));
  const minY = Math.min(...nodes.map((node) => node.position.y));
  const margin = 40;
  const shiftX = minX < margin ? margin - minX : 0;
  const shiftY = minY < margin ? margin - minY : 0;
  if (shiftX === 0 && shiftY === 0) return nodes;
  return nodes.map((node) => ({
    ...node,
    position: {
      x: Math.round(node.position.x + shiftX),
      y: Math.round(node.position.y + shiftY),
    },
  }));
}

function computeNodeWeight(node: Node<NodeData>): number {
  const workload = node.data.workload;
  const formulaWeight = workload
    ? workload.totalFormulas + workload.crossFileRefs * 2 + workload.crossSheetRefs * 1.5
    : 0;
  return 1 + Math.log1p(formulaWeight + node.data.outgoingCount + node.data.incomingCount);
}

function computeEdgeWeight(edge: Edge<EdgeData>): number {
  const refCount = edge.data?.refCount ?? 1;
  const kindBoost = edge.data?.edgeKind === 'cross-file'
    ? 1.25
    : edge.data?.edgeKind === 'external'
      ? 0.9
      : 1;
  return Math.max(1, Math.log2(refCount + 1) * kindBoost + 0.75);
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}
