// Replace content inside "..." with spaces so regex passes don't match
// ref-like patterns inside string literals. Preserves string length to keep
// index positions stable. Excel uses "" for literal quote inside strings,
// so we greedily consume non-quote chars and "" pairs.
export function maskStringLiterals(formula: string): string {
  return formula.replace(/"(?:[^"]|"")*"/g, (match) => '"' + ' '.repeat(match.length - 2) + '"');
}
