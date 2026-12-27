// Moves the relative references in a formula, as Excel does when a formula is copied.

export function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function indexToCol(index: number): string {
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

/** In Jan!A1:Jan!B2 what follows the first name looks like a run of sheets, A1:Jan!, but starts with a cell: that cell. */
const cellBeforeSheet = (plain: string | undefined) => (plain ? /^\$?[A-Z]{1,3}\$?\d+(?=:)/.exec(plain)?.[0] : undefined);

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

/** Where the bracket that opens at `from` closes: the index after its ]. */
function bracketEnd(formula: string, from: number): number {
  let depth = 0;
  for (let j = from; j < formula.length; j++) {
    if (formula[j] === "'" && depth > 0) j++; // '[ or '] escapes a bracket in a column name
    else if (formula[j] === '[') depth++;
    else if (formula[j] === ']' && --depth === 0) return j + 1;
  }
  return formula.length;
}

/**
 * Shift the relative cell references in an A1 formula by (dc, dr), the way
 * Excel fills a shared formula. Sheet names, text, structured references and
 * $-anchored parts are left alone.
 */
export function shiftFormula(formula: string, dc: number, dr: number): string {
  let out = '';
  let i = 0;
  let from = -1; // where a reference that follows a sheet's name has to start
  const shiftCol = (abs: string, col: string) => abs + (abs ? col : indexToCol(colToIndex(col) + dc));
  const shiftRow = (abs: string, row: string) => abs + (abs ? row : String(Number(row) + dr));
  while (i < formula.length) {
    SHIFT_TOKENS.lastIndex = i;
    const m = SHIFT_TOKENS.exec(formula);
    if (!m) return out + formula.slice(i);
    out += formula.slice(i, m.index);
    i = m.index;
    const [, , quoted, bracket, plain, cols, rows] = m;
    const inner = i === from ? cellBeforeSheet(plain) : undefined;
    const whole = inner ?? m[0], cell = inner ?? m[7];
    if (bracket) {
      const end = bracketEnd(formula, i);
      out += formula.slice(i, end);
      i = end;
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
      if (plain || quoted?.endsWith('!')) from = i + whole.length;
    }
    i += whole.length;
  }
  return out;
}

/**
 * Rewrites the references of an A1 formula to cells of its own workbook: `rewrite` gets each cell, range, whole columns
 * or whole rows as written, and the sheet named before it, or null for the formula's own. References to
 * other files and across a run of sheets (Jan:Mar!A1) stay as they are.
 */
export function rewriteReferences(formula: string, rewrite: (ref: string, sheet: string | null) => string): string {
  let out = '';
  let i = 0;
  let sheet: string | null = null;
  let skip = false; // the sheet named just before is another file's, or a run of sheets
  let run = -1; // where the last sheet of a run would start: 'Jan':'Mar'!A1
  let qualifier = ''; // the sheet as written before the reference: Jan! or 'My sheet'!
  let from = -1; // where a reference that follows the sheet's name has to start
  while (i < formula.length) {
    SHIFT_TOKENS.lastIndex = i;
    const m = SHIFT_TOKENS.exec(formula);
    if (!m) break;
    out += formula.slice(i, m.index);
    const [, , quoted, bracket, , cols, rows] = m;
    const inner = m.index === from ? cellBeforeSheet(m[4]) : undefined;
    const whole = inner ?? m[0], cell = inner ?? m[7], plain = inner ? undefined : m[4];
    let end = m.index + whole.length;
    if (bracket) {
      end = bracketEnd(formula, m.index);
      out += formula.slice(m.index, end);
    } else if (plain || quoted?.endsWith('!')) {
      const name = plain ? plain.slice(0, -1) : quoted.slice(1, -2).replace(/''/g, "'");
      sheet = name;
      skip = /[[:]/.test(name) || formula[m.index - 1] === ']' || m.index === run;
      from = end;
      qualifier = whole;
      out += whole;
    } else if (cols || rows || cell) {
      const box = cell && formula[end] === ':' ? /^:\$?[A-Z]{1,3}\$?\d+(?![\w(!.])/.exec(formula.slice(end, end + 13)) : null;
      if (box) end += box[0].length;
      let ref = formula.slice(m.index, end);
      const named = m.index === from;
      // Jan!A1:Jan!B2 is one range, which moves as one
      const far = named && cell && !box && formula.startsWith(`:${qualifier}`, end) ? /^\$?[A-Z]{1,3}\$?\d+(?![\w(!.:])/.exec(formula.slice(end + 1 + qualifier.length))?.[0] : undefined;
      if (far) {
        ref += `:${far}`;
        end += 1 + qualifier.length + far.length;
      }
      const inside = !cell || ref.split(':').every((part) => inGrid(...(/^\$?([A-Z]+)\$?(\d+)$/.exec(part)!.slice(1) as [string, string])));
      const now = (named && skip) || !inside ? ref : rewrite(ref, named ? sheet : null);
      out += far ? now.replace(':', `:${qualifier}`) : now;
    } else {
      if (formula[end] === ':') run = end + 1;
      out += whole;
    }
    i = end;
  }
  return out + formula.slice(i);
}
