// Moves the relative references in a formula, as Excel does when a formula is copied.

function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function indexToCol(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const MAX_COL = 16383; // XFD
const MAX_ROW = 1048576;

function inGrid(col: string, row: string): boolean {
  const r = Number(row);
  return colToIndex(col) <= MAX_COL && r >= 1 && r <= MAX_ROW;
}

/** A cell address, `$B$4`, as a zero-based column and one-based row. */
export function parseAddress(a: string): { col: number; row: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(a);
  return m ? { col: colToIndex(m[1]), row: Number(m[2]) } : null;
}

const SHIFT_TOKENS = new RegExp(
  [
    '("(?:[^"]|"")*")', // 1 string literal
    "('(?:[^']|'')*'!?)", // 2 quoted sheet name
    '(\\[)', // 3 bracket: external qualifier or structured reference
    '((?<![\\w.$])[\\w.\\u00C0-\\uFFFF]+(?::[\\w.\\u00C0-\\uFFFF]+)?!)', // 4 unquoted sheet name or 3D span
    '((?<![\\w.$])\\$?[A-Z]{1,3}:\\$?[A-Z]{1,3}(?![\\w(!.]))', // 5 whole columns
    '((?<![\\w.$])\\$?\\d+:\\$?\\d+(?![\\w(!.]))', // 6 whole rows
    '((?<![\\w.])\\$?[A-Z]{1,3}\\$?\\d+(?![\\w(!.]))', // 7 cell
    '([A-Za-z_\\\\\\u00C0-\\uFFFF][\\w.\\u00C0-\\uFFFF]*)', // 8 other identifier: function, name, TRUE
  ].join('|'),
  'g',
);

/**
 * Shift the relative cell references in an A1 formula by (dc, dr), the way
 * Excel fills a shared formula. Sheet names, text, structured references and
 * $-anchored parts are left alone.
 */
export function shiftFormula(formula: string, dc: number, dr: number): string {
  let out = '';
  let i = 0;
  const shiftCol = (abs: string, col: string) => abs + (abs ? col : indexToCol(colToIndex(col) + dc));
  const shiftRow = (abs: string, row: string) => abs + (abs ? row : String(Number(row) + dr));
  while (i < formula.length) {
    SHIFT_TOKENS.lastIndex = i;
    const m = SHIFT_TOKENS.exec(formula);
    if (!m) return out + formula.slice(i);
    out += formula.slice(i, m.index);
    i = m.index;
    const [whole, , , bracket, , cols, rows, cell] = m;
    if (bracket) {
      let depth = 0;
      let j = i;
      for (; j < formula.length; j++) {
        if (formula[j] === "'" && depth > 0) j++; // '[ or '] escapes a bracket in a column name
        else if (formula[j] === '[') depth++;
        else if (formula[j] === ']' && --depth === 0) break;
      }
      out += formula.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (cols) {
      const [a, b] = cols.split(':');
      const [, aAbs, aCol] = /^(\$?)([A-Z]+)$/.exec(a)!;
      const [, bAbs, bCol] = /^(\$?)([A-Z]+)$/.exec(b)!;
      out += inGrid(aCol, '1') && inGrid(bCol, '1') ? `${shiftCol(aAbs, aCol)}:${shiftCol(bAbs, bCol)}` : cols;
    } else if (rows) {
      const [a, b] = rows.split(':');
      const [, aAbs, aRow] = /^(\$?)(\d+)$/.exec(a)!;
      const [, bAbs, bRow] = /^(\$?)(\d+)$/.exec(b)!;
      out += `${shiftRow(aAbs, aRow)}:${shiftRow(bAbs, bRow)}`;
    } else if (cell) {
      const [, cAbs, col, rAbs, row] = /^(\$?)([A-Z]+)(\$?)(\d+)$/.exec(cell)!;
      // XFE1 or A1048577 is outside the grid, so it is a name, not a cell
      out += inGrid(col, row) ? shiftCol(cAbs, col) + shiftRow(rAbs, row) : cell;
    } else {
      out += whole;
    }
    i += whole.length;
  }
  return out;
}
