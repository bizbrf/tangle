// Replace content inside "..." with spaces so regex passes don't match
// ref-like patterns inside string literals. Preserves string length to keep
// index positions stable. Excel uses "" for literal quote inside strings,
// so we greedily consume non-quote chars and "" pairs.
export function maskStringLiterals(formula: string): string {
  return formula.replace(/"(?:[^"]|"")*"/g, (match) => '"' + ' '.repeat(match.length - 2) + '"');
}

/**
 * Excel writes `[0]!Name` for a name of the formula's own workbook, which a sheet's name of the same spelling can't
 * hide: as it shows it, that is `'Book.xlsx'!Name`. `[0]Sheet!A1` is just the sheet. A column called 0 (`Sales[0]`,
 * `Sales[[#All],[0]]`) and text in quotes stay.
 */
export function withoutOwnNumber(formula: string, workbookName = ''): string {
  if (!formula.includes('[0]')) return formula;
  const self = workbookName && `'${workbookName.replace(/'/g, "''")}'!`;
  return formula.replace(/"(?:[^"]|"")*"|'\[0\]'!|(?<![\w.\]['\u00C0-\uFFFF])\[0\]!|'\[0\](?=(?:[^']|'')+'!)|(?<![\w.\]['\u00C0-\uFFFF])\[0\](?=[\w\u00C0-\uFFFF])/g, (found) => {
    if (found[0] === '"') return found;
    return found.endsWith('!') ? self : found[0] === "'" ? "'" : '';
  });
}
