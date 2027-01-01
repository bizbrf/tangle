export interface SheetReference {
  targetWorkbook: string | null; // null = same workbook
  targetSheet: string;
  cells: string[];
  /** Empty for what is no cell's formula: a chart, a PivotTable, a dropdown list (objectReads.ts). */
  formula: string;
  /** The formula's cell; for those, what reads and where: `Chart “Revenue” at F2`. */
  sourceCell: string;
  /** The range an array formula fills, from sourceCell on. */
  outputCells?: string;
  namedRangeName?: string; // set when this ref was detected via a named range
  tableName?: string;      // set when this ref was detected via an Excel table
  /** The part of a table in targetWorkbook each use reads, `Amount` in Sales[Amount]; only that workbook knows its cells. */
  tableParts?: string[];
  /** The name is defined in targetWorkbook ([1]!Name). An empty targetSheet means the link did not say where it points. */
  externalName?: boolean;
  /** With externalName: it can also be the name of a sheet there. */
  orSheet?: true;
  /** The sheet a sheet-scoped name belongs to (Jan for Jan!MonthNum). */
  namedRangeScopeSheet?: string;
  /**
   * The name in targetWorkbook that this reference reaches through a local name
   * (`Base` defined as `[1]!BaseRate`), when the link did not say where it points.
   */
  remoteName?: string;
  /**
   * External 3D references ([Book.xlsx]Jan:Mar!A1) starting at targetSheet: the sheet each
   * runs to and the ranges it reads. Only the loaded workbook knows the sheets between,
   * so connectSheets adds them.
   */
  spanThrough?: Array<{ sheet: string; cells: string[] }>;
  /**
   * Set on Access query references. `reads`: the query reads the target.
   * `writes`: the query changes the target (append, update, delete, make-table, DDL),
   * so data flows from the query to the target.
   */
  flow?: 'reads' | 'writes';
}

/** What an object in an Access database is. */
export type AccessObjectKind = 'table' | 'linked-table' | 'query';

export type AccessQueryType =
  | 'select' | 'crosstab' | 'union' | 'append' | 'update' | 'delete'
  | 'make-table' | 'pass-through' | 'data-definition';

export interface AccessObject {
  kind: AccessObjectKind;
  queryType?: AccessQueryType;
  /** The query's SQL, rebuilt from MSysQueries. */
  sql?: string;
  /** Where a linked table's data lives: a file path, or an ODBC connection's label. */
  linkedTo?: string;
}

export interface NamedRange {
  name: string;
  ref: string;           // raw Ref string from workbook, e.g. "Sheet1!A1:B10"
  targetSheet: string;
  targetWorkbook: string | null;
  cells: string;         // cell/range portion, e.g. "A1:B10"
  scope: 'workbook' | 'sheet';
  scopeSheet?: string;   // sheet name when scope is 'sheet'
  /**
   * Every range the definition reads. A plain range has one; a name defined by
   * a formula (OFFSET(Data!$A$1,0,0,COUNTA(Data!$A:$A),1)) has one per sheet it
   * reads, and a constant (0.035) has none. targetSheet and cells repeat the first.
   * Absent means the one range in targetSheet and cells.
   */
  targets?: NamedRangeTarget[];
  /** The definition is a formula or a constant rather than a single range. */
  formula?: boolean;
}

export interface NamedRangeTarget {
  targetWorkbook: string | null;
  targetSheet: string;
  cells: string;
  /** A name defined in targetWorkbook whose sheet the link did not record; targetSheet is empty. */
  remoteName?: string;
}

export interface ExcelTable {
  name: string;         // displayName if available, else name
  ref: string;          // raw range, e.g. "A1:D10"
  targetSheet: string;  // sheet where table is defined
  cells: string;        // same as ref (the cell range)
  columns?: string[];   // column header names extracted from table metadata
  /** Rows of totals at the bottom of ref (totalsRowCount); not part of the table's data. */
  totalsRows?: number;
  /** The table hides its headers, so ref begins with data. */
  headerless?: true;
}

export interface ParsedSheet {
  workbookName: string;
  sheetName: string;
  references: SheetReference[];
  workload: SheetWorkload;
  /** The formulas that read cells of this same sheet, which `references` leaves out. */
  ownFormulas?: OwnFormulas;
  /** What is typed on each row and column, for telling lines that moved from lines that changed. Absent on a very big sheet. */
  typed?: TypedLines;
  /** Set when the "sheet" is a table or query of an Access database. */
  access?: AccessObject;
  /** Hidden in Excel: `hidden` (Unhide lists it) or `very` (only VBA can show it). */
  hidden?: 'hidden' | 'very';
  /** Formula cells with a #REF! error or an INDIRECT Tangle cannot follow, at most MAX_ISSUE_CELLS per sheet. */
  issues?: CellIssue[];
  /** Flagged cells past MAX_ISSUE_CELLS, counted but not listed. */
  unlistedIssues?: Record<CellIssue['kind'], number>;
}

/** A fingerprint of the text typed on each line of a sheet, or of its numbers where it has no text; 0 for neither. The first line comes first. */
export interface TypedLines {
  row: Uint32Array;
  col: Uint32Array;
}

export interface OwnFormulas {
  formulas: OwnFormula[];
  /** The sheet has more different formulas than are kept. */
  cut?: boolean;
}

/** A formula that reads its own sheet, and the cells it and its copies fill. */
export interface OwnFormula {
  /** As its first cell has it. */
  formula: string;
  cell: string;
  /** Every cell with a copy, the first included, as ranges. */
  cells: string[];
  /** The ranges on its own sheet the first cell reads; in the copies, the parts without a $ move along. */
  reads: string[];
  /** An array formula: one formula whose results fill `cells`. */
  array?: true;
}

/** A formula cell Tangle flags: a `#REF!` error, or an INDIRECT whose address is built when Excel calculates. */
export interface CellIssue {
  kind: 'broken' | 'indirect';
  /** Its address, or what else reads: `Chart “Revenue” at F2`. */
  cell: string;
  formula: string;
}

export interface WorkbookFile {
  id: string;
  /**
   * Unique among loaded workbooks: the filename, or `File (2).xlsx` for a
   * second copy. Used for graph node IDs, graph labels and hide/highlight state.
   */
  name: string;
  /** The filename as uploaded. Shown in the file list and matched against formula references. */
  originalName: string;
  sheets: ParsedSheet[];
  namedRanges: NamedRange[];
  tables: ExcelTable[];
  /** Set for an Access database (.accdb, .mdb). Its sheets are its tables and queries. */
  format?: 'access';
  /** Cell-level dependencies, for telling real circular references from sheets that read each other. Absent for Access. */
  cellCheck?: CellCheck;
  /** A fingerprint of the file's bytes, so adding the same file again changes nothing. */
  contentHash?: string;
  /** Each linked workbook's file name and the location stored with the link (a path or URL, as Excel saved it). */
  linkTargets?: LinkTarget[];
}

export interface LinkTarget {
  file: string;
  path: string;
}

/** A cell of a workbook: `{ sheet: 'Debt', cell: 'E12' }`. */
export interface CellRef {
  sheet: string;
  cell: string;
}

/** A formula cell that reads a range in another workbook. */
export interface ExternalRead extends CellRef {
  workbook: string;
  /** Empty when the range is a name or table (remoteName) whose sheet the link did not record. */
  targetSheet: string;
  range: string;
  remoteName?: string;
  /** The structured reference's selector when remoteName is a table: `[Amount]`, `[#All]`. */
  spec?: string;
  /** The last sheet of a 3D span (`[Data.xlsx]Jan:Mar!A1`): the read covers targetSheet through this sheet, in that workbook's order. */
  throughSheet?: string;
}

export interface CellCheck {
  /** Circular references inside the workbook: loops of cells, each reading the next and the last reading the first. */
  circular: CellRef[][];
  externalReads: ExternalRead[];
  /** `sheet\u0000cell` (lower-case sheet, cell without $; an array formula's whole output range) → the externalReads that cell depends on, its own included. */
  externalReach: Map<string, number[]>;
  /** False when the workbook was too big to check cell by cell. */
  complete: boolean;
}

export interface SheetWorkload {
  totalFormulas: number;
  withinSheetRefs: number;
  crossSheetRefs: number;
  crossFileRefs: number;
  /** `#REF!` errors in formulas: references Excel could no longer resolve. */
  brokenRefs: number;
  /** INDIRECT calls whose address is built when Excel calculates, so Tangle cannot follow them. */
  indirectRefs: number;
}

export interface EdgeReference {
  sourceCell: string;
  /** The range an array formula fills, from sourceCell on. */
  outputCells?: string;
  targetCells: string[];
  formula: string;
  /** The formula's sheet, by node id, on the links through a drawn name or table: the one into it gathers several sheets. */
  sourceNode?: string;
  /** The reference as its sheet has it, before names and copies of a file were looked up. */
  written?: SheetReference;
}
