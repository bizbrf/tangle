import type { WorkbookFile } from '../../types';

// `file` and `sheet` are singular nouns for running text (the graph's subtitle).
// `cells`: there are formula cells to check for circular references (Access has none).
const SHEET_LOOPS = { loops: 'Sheets that read each other', loop: 'sheet loop', cells: true };

export type StatsWords = ReturnType<typeof statsWords>;

/** The words the panel uses for what is loaded: Excel, Access, or both. */
export function statsWords(workbooks: Pick<WorkbookFile, 'format'>[]) {
  const access = workbooks.filter((wb) => wb.format === 'access').length;
  const excel = workbooks.length - access;
  // Tile labels fit one line (about 12 characters); the tooltip says the rest.
  if (access === 0) return { excel: true, files: excel === 1 ? 'Workbook' : 'Workbooks', sheets: 'Sheets', sheetsTitle: 'sheets', formulas: 'Formulas', hidden: 'Hidden workbooks', file: 'workbook', sheet: 'sheet', ...SHEET_LOOPS };
  if (excel === 0) return { excel: false, files: access === 1 ? 'Database' : 'Databases', sheets: 'Objects', sheetsTitle: 'tables, linked tables and queries', formulas: 'Queries', hidden: 'Hidden databases', file: 'database', sheet: 'object', loops: 'Objects that read each other', loop: 'object loop', cells: false };
  return { excel: true, files: 'Files', sheets: 'Sheets', sheetsTitle: 'Excel sheets, and Access tables and queries', formulas: 'Formulas', hidden: 'Hidden files', file: 'file', sheet: 'sheet', ...SHEET_LOOPS };
}

/** A tile's label for its count: 1 Sheet, 2 Sheets, 1 Query. */
export function countLabel(count: number, plural: string): string {
  return count === 1 ? plural.replace(/ies$/, 'y').replace(/s$/, '') : plural;
}
