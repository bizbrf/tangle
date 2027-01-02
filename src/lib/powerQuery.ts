// Power Query: which tables, sheets and files a workbook's queries read. Excel keeps the
// queries as M code in a zip inside a customXml part (MS-QDEFF). Only what the code and the workbook spell out is followed:
// a path typed in, read from a cell, or built from texts and parameters.

import * as XLSX from 'xlsx';
import type { LinkTarget } from '../types';
import { ACCESS_EXT_RE, EXCEL_EXT_RE } from './fileKinds';
import { decodeUriSafe, type WorkbookParts } from './workbookParts';

/** What a query or connection reads in another file: one of its sheets, tables or names, or the file as a whole. */
export interface FileRead extends LinkTarget {
  /** `any` for a sheet, table or name when the code doesn't say which. */
  kind: 'sheet' | 'table' | 'name' | 'any' | 'file';
  /** The sheet, table or name; empty for a whole file. */
  item: string;
  /** The sheet that a name of its own belongs to. */
  sheet?: string;
}

export interface QueryReads {
  /** Tables and names of this workbook. */
  local: string[];
  files: FileRead[];
}

/** The cells of a table or name of the workbook, as a query sees them. A cell without a value is null. `more` marks a long table whose last rows are left out, and `blurred` the columns where a change of type gave a text that isn't known. `doubted` marks rows that were picked by a text which could be a number. */
export interface CellTable { columns: string[]; rows: (string | null)[][]; more?: boolean; blurred?: ReadonlySet<number>; doubted?: boolean }
export type CellTables = (name: string) => CellTable | null;

/** What each of the workbook's queries reads, by its name. Null for a workbook whose queries can't be read. */
export function readPowerQueries(parts: WorkbookParts, cells?: CellTables): ((name: string) => QueryReads | null) | null {
  const code = sectionCode(parts);
  return code ? queryReads(code, cells) : null;
}

/** The M code of all queries, from the part that holds them. */
function sectionCode(parts: WorkbookParts): string | null {
  for (const path of parts.paths(/^customXml\/item\d+\.xml$/i)) {
    const bytes = parts.bytes(path);
    if (!bytes) continue;
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
    const base64 = /<(?:\w+:)?DataMashup\b[^>]*>([^<]+)</.exec(new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(bytes))?.[1];
    if (!base64) continue;
    try {
      const blob = Uint8Array.from(atob(base64.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
      // A version, the zip's length and the zip
      const length = new DataView(blob.buffer).getUint32(4, true);
      const zip = XLSX.CFB.read(blob.slice(8, 8 + length), { type: 'array' });
      const content = XLSX.CFB.find(zip, '/Formulas/Section1.m')?.content;
      if (content) return new TextDecoder().decode(Uint8Array.from(content as ArrayLike<number>));
    } catch {
      // Damaged or in another form: the workbook still opens, without what its queries read
    }
  }
  return null;
}

// ── M code ──────────────────────────────────────────────────────────────────

/** A `word` is a name written plainly, so it can be one of the language's own: `#"in"` is always a name. */
interface Token { kind: 'text' | 'name' | 'mark'; text: string; word?: boolean }

// A dot joins names and numbers, but two make a list: {1..N}
const TOKEN_RE = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(#?)"((?:[^"]|"")*)"|(#?[\p{L}_][\p{L}\p{M}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{M}\p{N}_]*)*)|\d\w*(?:\.\d\w*)?|\S/gu;

function tokensOf(code: string): Token[] {
  const out: Token[] = [];
  for (const [all, quotedName, quoted, name] of code.matchAll(TOKEN_RE)) {
    if (all.startsWith('//') || all.startsWith('/*')) continue;
    if (quoted !== undefined) out.push({ kind: quotedName ? 'name' : 'text', text: unescape(quoted.replace(/""/g, '"')) });
    else out.push(name ? { kind: 'name', text: name, word: true } : { kind: 'mark', text: all });
  }
  return out;
}

/** `#(cr)`, `#(lf)`, `#(tab)`, `#(#)` and `#(0020)` in a text or quoted name, several in one as `#(cr,lf)`. */
const unescape = (text: string) => text.replace(/#\(((?:cr|lf|tab|#|[0-9a-f]{4}|[0-9a-f]{8})(?:,(?:cr|lf|tab|#|[0-9a-f]{4}|[0-9a-f]{8}))*)\)/gi, (_, codes: string) =>
  codes.toLowerCase().split(',').map((code) => ESCAPES[code] ?? String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff))).join(''));
const ESCAPES: Record<string, string> = { cr: '\r', lf: '\n', tab: '\t', '#': '#' };

const isMark = (token: Token | undefined, text: string) => token?.kind === 'mark' && token.text === text;
const isWord = (token: Token | undefined, text: string) => token?.word === true && token.text === text;
const opens = (token: Token) => (token.kind === 'mark' && '([{'.includes(token.text)) || isWord(token, 'let');
const closes = (token: Token) => (token.kind === 'mark' && ')]}'.includes(token.text)) || isWord(token, 'in');

/** The words an expression can begin after; a bracket after any other name, or after a bracket, is a call's. */
const BEFORE_EXPRESSION = new Set(['in', 'each', 'then', 'else', 'if', 'and', 'or', 'not', 'is', 'as', 'meta', 'try', 'otherwise', 'catch', 'error']);
const isCalled = (token: Token | undefined) => token !== undefined
  && (token.kind === 'name' ? !(token.word && BEFORE_EXPRESSION.has(token.text)) : token.kind === 'mark' && ')]}'.includes(token.text));

/** Splits at each `mark`, a sign or a word, that is in no bracket and no inner let. */
function split(tokens: Token[], mark: string): Token[][] {
  const out: Token[][] = [];
  let depth = 0, start = 0;
  tokens.forEach((token, i) => {
    if (opens(token)) depth++;
    else if (closes(token)) depth--;
    else if (depth === 0 && (isMark(token, mark) || isWord(token, mark))) {
      out.push(tokens.slice(start, i));
      start = i + 1;
    }
  });
  return [...out, tokens.slice(start)];
}

/** The index after the bracket (or let ... in) that opens at `at`. */
function after(tokens: Token[], at: number): number {
  let depth = 0;
  for (let i = at; i < tokens.length; i++) {
    if (opens(tokens[i])) depth++;
    else if (closes(tokens[i]) && --depth === 0) return i + 1;
  }
  return tokens.length;
}

/** The words that end an expression, unless it has the word that calls for them. */
const ENDS: Record<string, string> = { then: 'if', else: 'then', otherwise: 'try', catch: 'try' };

/** The index after an expression that begins at `at`: it runs to a comma, to the end of the bracket it is in, or to the `else` of an `if` around it. */
function expressionEnd(tokens: Token[], at: number): number {
  const open: Record<string, number> = { if: 0, then: 0, try: 0 };
  let end = at;
  while (end < tokens.length && !closes(tokens[end]) && !isMark(tokens[end], ',')) {
    const { word, text } = tokens[end];
    if (word && Object.hasOwn(ENDS, text) && open[ENDS[text]]-- === 0) break;
    if (word && Object.hasOwn(open, text)) open[text]++;
    end = opens(tokens[end]) ? after(tokens, end) : end + 1;
  }
  return end;
}

/** Whether `{[Name="Jan"]}` begins at `at`. */
const isRecordPick = (tokens: Token[], at: number | undefined) => at !== undefined && isMark(tokens[at], '{') && isMark(tokens[at + 1], '[');
/** Whether `[name]` begins at `at`. */
const isColumn = (tokens: Token[], at: number | undefined, name: string) => at !== undefined && isMark(tokens[at], '[') && columnAt(tokens, at) === name;
/** The column that `[Sales Amount]` picks at `at`. */
const columnAt = (tokens: Token[], at: number) => tokens.slice(at + 1, after(tokens, at) - 1).map(({ text }) => text).join(' ');

/** The function `(a, optional b as text) as table => body` that opens at `at`: its parameters, and where the body begins. */
function functionAt(tokens: Token[], at: number): { parameters: string[]; body: number } | null {
  if (!isMark(tokens[at], '(')) return null;
  const close = after(tokens, at);
  let arrow = close;
  if (isWord(tokens[arrow], 'as')) while (tokens[++arrow]?.kind === 'name');
  if (!isMark(tokens[arrow], '=') || !isMark(tokens[arrow + 1], '>')) return null;
  const parameters = split(tokens.slice(at + 1, close - 1), ',')
    .map((each) => (isWord(each[0], 'optional') && each[1]?.kind === 'name' ? each[1] : each[0])?.text)
    .filter((name) => name !== undefined);
  return { parameters, body: arrow + 2 };
}

/** `name = value` as a pair, or null. */
function assignment(tokens: Token[]): [string, Token[]] | null {
  return tokens[0]?.kind === 'name' && isMark(tokens[1], '=') ? [tokens[0].text, tokens.slice(2)] : null;
}

/** `Folder Path = value` in a record, where a name can have several words, as a pair, or null. */
function field(tokens: Token[]): [string, Token[]] | null {
  const at = tokens.findIndex((token) => isMark(token, '='));
  return at > 0 ? [tokens.slice(0, at).map(({ text }) => text).join(' '), tokens.slice(at + 1)] : null;
}

/** The steps of a let expression, the parameters of a function or the queries of the workbook, and what is around them. */
interface Scope { steps: Map<string, Expression>; around: Scope | null }

/** Code, and where its names are looked up. */
interface Expression { tokens: Token[]; scope: Scope }

/** How many names and brackets an expression is followed through. */
const MAX_DEPTH = 32;
/** How many calls of the workbook's own functions are followed; one can call itself. */
const MAX_CALLS = 200;
/** How many joins, cells and other steps one text is followed through; code can name itself. */
const MAX_STEPS = 200;

const THIS_BOOK = { book: 'this' };
/** What an expression over the workbook's own cells gives: the workbook, one of its tables, a part of that, or a text. */
type Value = typeof THIS_BOOK | { entry: string } | CellTable | { row: Map<string, string | null> } | { column: (string | null)[] } | string;

/** Functions that give back the cells they are given. */
const SAME_CELLS = ['Table.Buffer'];
/** Types that leave a text as it is, and those that leave a whole number so. */
const KEEPS_TEXT = new Set(['type text', 'type nullable text', 'Text.Type', 'type any', 'Any.Type']);
const WHOLE_NUMBERS = new Set(['Int64.Type', 'type number', 'type nullable number', 'Number.Type']);
/** Functions that list the files of a folder. */
const FOLDERS = ['Folder.Files', 'Folder.Contents', 'SharePoint.Files', 'SharePoint.Contents'];

/** The brackets that follow a name, a call or an expression in brackets at the start, `Source{0}[Path]`: where each begins. */
function pickers(tokens: Token[], start: number): number[] {
  const out: number[] = [];
  let at = isMark(tokens[start], '(') ? after(tokens, start) : isMark(tokens[start + 1], '(') ? after(tokens, start + 1) : start + 1;
  while (isMark(tokens[at], '{') || isMark(tokens[at], '[')) {
    out.push(at);
    at = after(tokens, at);
  }
  return out;
}

function lookUp(name: string, scope: Scope | null): Expression | undefined {
  for (let at = scope; at; at = at.around) {
    const found = at.steps.get(name);
    if (found) return found;
  }
  return undefined;
}

/** What each query of a section reads, itself and through the queries it uses. */
export function queryReads(code: string, cells: CellTables = () => null): (name: string) => QueryReads | null {
  const queries: Scope = { steps: new Map(), around: null };
  for (const member of split(tokensOf(code), ';')) {
    const at = isMark(member[0], '[') ? after(member, 0) : 0; // a description
    const pair = assignment(member.slice(isWord(member[at], 'shared') ? at + 1 : at));
    if (pair) queries.steps.set(pair[0], { tokens: pair[1], scope: queries });
  }
  return (name) => {
    const query = queries.steps.get(name);
    return query ? readsOf(query, cells) : null;
  };
}

function readsOf(query: Expression, cells: CellTables): QueryReads {
  const local = new Set<string>();
  const files = new Map<string, FileRead>();
  const addFile = (read: FileRead) => files.set([read.file, read.kind, read.sheet ?? '', read.item].join('\u0000').toLowerCase(), read);

  // By the scope around it too: a function's let has other values in every call
  const lets = new Map<Scope, Map<Token, Scope>>();
  const calls = new Map<Scope, Map<Token, Expression>>();
  let called = 0;
  const kept = <T>(all: Map<Scope, Map<Token, T>>, scope: Scope) => all.get(scope) ?? all.set(scope, new Map()).get(scope)!;

  /** The steps of the let expression that opens at `at`. */
  function stepsAt({ tokens, scope }: Expression, at: number): Scope {
    const here = kept(lets, scope);
    let inner = here.get(tokens[at]);
    if (!inner) {
      here.set(tokens[at], (inner = { steps: new Map(), around: scope }));
      for (const step of split(tokens.slice(at + 1, after(tokens, at) - 1), ',')) {
        const pair = assignment(step);
        if (pair) inner.steps.set(pair[0], { tokens: pair[1], scope: inner });
      }
    }
    return inner;
  }

  /** What a call of one of the workbook's own functions at `at`, `fnPath("Ledger")`, works out: its body, with the arguments for its parameters. */
  function calledAt({ tokens, scope }: Expression, at: number): Expression | null {
    if (tokens[at]?.kind !== 'name' || !isMark(tokens[at + 1], '(')) return null;
    const known = kept(calls, scope).get(tokens[at]);
    if (known) return known;
    const named = lookUp(tokens[at].text, scope);
    if (!named || called++ >= MAX_CALLS) return null;
    const made = resolve(named);
    const func = functionAt(made.tokens, 0);
    if (!func) return null;
    const given = split(tokens.slice(at + 2, after(tokens, at + 1) - 1), ',');
    const body = {
      tokens: made.tokens.slice(func.body),
      scope: { steps: new Map(func.parameters.map((name, i) => [name, { tokens: given[i] ?? [], scope }])), around: made.scope },
    };
    kept(calls, scope).set(tokens[at], body);
    return body;
  }

  /** Follows a name or a call to what it stands for, and takes off brackets and `let ... in`. */
  function resolve(from: Expression): Expression {
    let { tokens, scope } = from;
    for (let i = 0; i < MAX_DEPTH; i++) {
      const named = tokens.length === 1 && tokens[0].kind === 'name' ? lookUp(tokens[0].text, scope) : undefined;
      if (named) ({ tokens, scope } = named);
      else if (isWord(tokens[0], 'let')) [scope, tokens] = [stepsAt({ tokens, scope }, 0), tokens.slice(after(tokens, 0))];
      else if (isMark(tokens[0], '(') && after(tokens, 0) === tokens.length) tokens = tokens.slice(1, -1);
      else {
        const body = isMark(tokens[1], '(') && after(tokens, 1) === tokens.length ? calledAt({ tokens, scope }, 0) : null;
        if (body) {
          ({ tokens, scope } = body);
          continue;
        }
        const [plain, ...meta] = split(tokens, 'meta');
        if (meta.length === 0) break;
        tokens = plain;
      }
    }
    return { tokens, scope };
  }

  /** The arguments, when the expression is one call of `name`. */
  function call(tokens: Token[], name: string): Token[][] | null {
    return isWord(tokens[0], name) && isMark(tokens[1], '(') && after(tokens, 1) === tokens.length ? split(tokens.slice(2, -1), ',') : null;
  }

  /** A text, typed, read from a cell or joined from others; null in place of each part that isn't known. `left` is how many more steps to follow. */
  function texts(from: Expression, left = { steps: MAX_STEPS }): (string | null)[] {
    const { tokens, scope } = resolve(from);
    const [same] = call(tokens, 'Text.From') ?? [];
    if (same) return left.steps-- <= 0 ? [null] : texts({ tokens: same, scope }, left);
    const branch = branchOf({ tokens, scope }, left);
    if (branch !== undefined) {
      const text = branch ? texts(branch.taken, left) : [null];
      return branch?.orElse && text.includes(null) ? [null] : text;
    }
    const terms = split(tokens, '&');
    if (terms.length < 2) {
      const value = valueOf({ tokens, scope }, left);
      return [typeof value === 'string' ? value : null];
    }
    if (left.steps-- <= 0) return [null];
    return terms.flatMap((term) => texts({ tokens: term, scope }, left));
  }

  /** The side an `if` takes, or what a `try` tries, which went well when all of it is known. Null when that can't be told, undefined for anything else. */
  function branchOf({ tokens, scope }: Expression, left: { steps: number }): { taken: Expression; orElse?: boolean } | null | undefined {
    if (!isWord(tokens[0], 'try') && !isWord(tokens[0], 'if')) return undefined;
    if (left.steps-- <= 0) return null;
    if (isWord(tokens[0], 'try')) {
      const end = expressionEnd(tokens, 1);
      return isWord(tokens[end], 'otherwise') ? { taken: { tokens: tokens.slice(1, end), scope }, orElse: true } : null;
    }
    const then = expressionEnd(tokens, 1);
    const otherwise = expressionEnd(tokens, then + 1);
    const holds = isWord(tokens[otherwise], 'else') ? truth({ tokens: tokens.slice(1, then), scope }, left) : null;
    return holds === null ? null : { taken: { tokens: holds ? tokens.slice(then + 1, otherwise) : tokens.slice(otherwise + 1), scope } };
  }

  /** What an expression over the workbook's own cells gives, such as `Excel.CurrentWorkbook(){[Name="Settings"]}[Content]{0}[Path]`. */
  function valueOf(from: Expression, left: { steps: number }): Value | null {
    const { tokens, scope } = resolve(from);
    if (tokens.length === 1) return tokens[0].kind === 'text' ? tokens[0].text : null;
    if (left.steps-- <= 0) return null;
    if (call(tokens, 'Excel.CurrentWorkbook')) return THIS_BOOK;
    for (const name of SAME_CELLS) {
      const [same] = call(tokens, name) ?? [];
      if (same) return valueOf({ tokens: same, scope }, left);
    }
    const [table, types] = call(tokens, 'Table.TransformColumnTypes') ?? [];
    if (types) {
      const from = valueOf({ tokens: table, scope }, left);
      return from !== null && typeof from !== 'string' && 'rows' in from ? converted(from, { tokens: types, scope }, left) : null;
    }
    const [rows, condition] = call(tokens, 'Table.SelectRows') ?? [];
    if (condition) {
      const from = valueOf({ tokens: rows, scope }, left);
      return from !== null && typeof from !== 'string' && 'rows' in from ? selected(from, { tokens: condition, scope }, left) : null;
    }
    const [record, name] = call(tokens, 'Record.Field') ?? [];
    if (name) {
      const row = valueOf({ tokens: record, scope }, left);
      const column = valueOf({ tokens: name, scope }, left);
      return row !== null && typeof row !== 'string' && 'row' in row && typeof column === 'string' ? row.row.get(column) ?? null : null;
    }
    const branch = branchOf({ tokens, scope }, left);
    if (branch !== undefined) return branch && valueOf(branch.taken, left);
    const at = pickers(tokens, 0).pop();
    if (at === undefined || after(tokens, at) !== tokens.length) return null;
    const source = valueOf({ tokens: tokens.slice(0, at), scope }, left);
    if (source === null || typeof source === 'string') return null;
    if (isMark(tokens[at], '[')) {
      const column = columnAt(tokens, at);
      if ('entry' in source) return column === 'Content' ? cells(source.entry) : null;
      if ('row' in source) return source.row.get(column) ?? null;
      if (!('rows' in source)) return null;
      const index = source.columns.indexOf(column);
      return index < 0 ? null : { column: source.rows.map((row) => row[index]) };
    }
    if (isRecordPick(tokens, at)) {
      const record = tokens.slice(at + 2, after(tokens, at + 1) - 1);
      const fields = fieldsOf(record, scope, left);
      if ('book' in source) {
        const entry = fields.get('Name');
        return entry ? { entry } : null;
      }
      // Without the value of every field it could be another row
      if (!('rows' in source) || fields.size !== split(record, ',').length) return null;
      if ([...fields.keys()].some((column) => source.blurred?.has(source.columns.indexOf(column)))) return null;
      const rows = source.rows.filter((each) => [...fields].every(([column, text]) => each[source.columns.indexOf(column)] === text));
      // M takes exactly one; two that read the same can be a number and a text
      return rows.length === 1 ? rowOf(source, rows[0]) : null;
    }
    const index = after(tokens, at) === at + 3 && tokens[at + 1].kind === 'mark' && /^\d+$/.test(tokens[at + 1].text) ? Number(tokens[at + 1].text) : -1;
    if (index < 0) return null;
    if ('column' in source) return source.column[index] ?? null;
    return 'rows' in source && source.rows[index] ? rowOf(source, source.rows[index]) : null;
  }

  /** Whether a condition holds: a table without rows, or two equal texts. Null when that isn't known. */
  function truth(from: Expression, left: { steps: number }): boolean | null {
    const { tokens, scope } = resolve(from);
    if (left.steps-- <= 0) return null;
    if (tokens.length === 1 && (isWord(tokens[0], 'true') || isWord(tokens[0], 'false'))) return tokens[0].text === 'true';
    if (isWord(tokens[0], 'not')) {
      const other = truth({ tokens: tokens.slice(1), scope }, left);
      return other === null ? null : !other;
    }
    const [table] = call(tokens, 'Table.IsEmpty') ?? [];
    if (table) {
      const value = valueOf({ tokens: table, scope }, left);
      return value !== null && typeof value !== 'string' && 'rows' in value && !value.doubted && !(value.more && value.rows.length === 0) ? value.rows.length === 0 : null;
    }
    const sides = split(tokens, '=').map((side) => ({ tokens: side, scope }));
    if (sides.length !== 2 || sides.some((side) => side.tokens.length === 0)) return null;
    const holds = sides.map((side) => truth(side, left));
    if (!holds.includes(null)) return holds[0] === holds[1];
    const [a, b] = sides.map((side) => texts(side, left));
    if (a.includes(null) || b.includes(null)) return null;
    if (a.join('') !== b.join('')) return false;
    // A cell that reads 2026 can hold the number, which isn't equal to the text
    return canBeNoText(a.join('')) && !sides.every((side) => resolve(side).tokens.length === 1) ? null : true;
  }

  /** The rows where columns hold the texts that `each [Name] = "Path" and [Use] = "Yes"` asks for. Null for any other condition. */
  function selected({ columns, rows, more, blurred, doubted: inDoubt }: CellTable, condition: Expression, left: { steps: number }): CellTable | null {
    const { tokens, scope } = resolve(condition);
    const func = functionAt(tokens, 0);
    const row = isWord(tokens[0], 'each') ? '_' : func?.parameters.length === 1 ? func.parameters[0] : null;
    if (row === null) return null;
    // The row hides a name of the same text outside
    const inside: Scope = { steps: new Map([[row, { tokens: [], scope }]]), around: scope };
    let asked = tokens.slice(func ? func.body : 1);
    while (isMark(asked[0], '(') && after(asked, 0) === asked.length) asked = asked.slice(1, -1);
    const wanted: [column: number, text: string][] = [];
    for (let term of split(asked, 'and')) {
      while (isMark(term[0], '(') && after(term, 0) === term.length) term = term.slice(1, -1);
      const sides = split(term, '=');
      const picks = sides.map((side) => {
        const at = side[0]?.kind === 'name' && side[0].text === row ? 1 : !func && isMark(side[0], '[') ? 0 : -1;
        return at >= 0 && isMark(side[at], '[') && after(side, at) === side.length ? columns.indexOf(columnAt(side, at)) : -1;
      });
      const column = picks.findIndex((pick) => pick >= 0);
      if (sides.length !== 2 || column < 0 || blurred?.has(picks[column])) return null;
      const text = texts({ tokens: sides[1 - column], scope: inside }, left);
      if (text.includes(null)) return null;
      wanted.push([picks[column], text.join('')]);
    }
    const found = rows.filter((each) => wanted.every(([column, text]) => each[column] === text));
    // Of two cells that read 2026, one can be a number, which M doesn't take for the text
    const doubted = found.length > 0 && wanted.some(([, text]) => canBeNoText(text));
    return doubted && (found.length > 1 || more) ? null : { columns, rows: found, more, blurred, doubted: doubted || inDoubt };
  }

  /** A table whose columns are given types, as `{{"Path", type text}, {"Year", Int64.Type}}`. Null when the code doesn't spell them out. */
  function converted({ columns, rows, more, blurred, doubted }: CellTable, types: Expression, left: { steps: number }): CellTable | null {
    const items = (from: Expression) => {
      const { tokens, scope } = resolve(from);
      return isMark(tokens[0], '{') && after(tokens, 0) === tokens.length ? split(tokens.slice(1, -1), ',').map((item) => ({ tokens: item, scope })) : null;
    };
    const list = items(types);
    if (!list) return null;
    const pairs = list.map(items);
    const asText = new Map<number, (text: string) => boolean>();
    // One column can stand without the outer braces
    for (const pair of pairs.every((each) => each === null) && list.length === 2 ? [list] : pairs) {
      const [name] = pair ? texts(pair[0], left) : [null];
      if (!pair || name === null) return null;
      const type = pair[1]?.tokens.map(({ text }) => text).join(' ');
      if (KEEPS_TEXT.has(type)) continue;
      // 001 becomes 1, and a date or an amount is written in another way
      asText.set(columns.indexOf(name), WHOLE_NUMBERS.has(type) ? (text) => /^(?:0|-?[1-9]\d{0,14})$/.test(text) : () => false);
    }
    const unknown = new Set(blurred);
    const typed = rows.map((row) => row.map((text, i) => {
      if (text === null || (asText.get(i)?.(text) ?? true)) return text;
      unknown.add(i);
      return null;
    }));
    return { columns, rows: typed, more, blurred: unknown, doubted };
  }

  /** The fields of `[Item="Sheet1", Kind="Sheet"]` whose text is known. */
  function fieldsOf(record: Token[], scope: Scope, left?: { steps: number }): Map<string, string> {
    return new Map(split(record, ',').flatMap((each) => {
      const pair = field(each);
      const value = pair ? texts({ tokens: pair[1], scope }, left) : [];
      return pair && !value.includes(null) ? [[pair[0], value.join('')] as const] : [];
    }));
  }

  /** The file an expression opens, and what it is given for that: a path or address, and options. */
  function fileOf(from: Expression, depth = 0): { target: LinkTarget; given: Expression[] } | null {
    const { tokens, scope } = resolve(from);
    const buffered = call(tokens, 'Binary.Buffer');
    if (buffered) return depth > MAX_DEPTH ? null : fileOf({ tokens: buffered[0], scope }, depth + 1);
    const at = pickers(tokens, 0);
    const record = at[at.length - 2];
    if (isColumn(tokens, at[at.length - 1], 'Content') && isRecordPick(tokens, record)) {
      return fileInFolder({ tokens: tokens.slice(0, record), scope }, tokens.slice(record + 2, after(tokens, record + 1) - 1), scope);
    }
    const path = call(tokens, 'File.Contents');
    const address = path ? null : call(tokens, 'Web.Contents');
    const given = (path ?? address ?? []).map((argument) => ({ tokens: argument, scope }));
    const target = given.length > 0 ? fileName(texts(given[0]), address !== null) : null;
    return target && { target, given };
  }

  /** The files of a folder, or of a folder in it. What the function that lists them is given, and whether it lists files alone, no folders. */
  function folderOf(from: Expression, depth = 0): { given: Expression[]; filesOnly: boolean } | null {
    const { tokens, scope } = resolve(from);
    const at = pickers(tokens, 0);
    // A folder in a folder: Source{[Name="Packs"]}[Content]
    if (at.length) {
      const outer = depth > MAX_DEPTH ? null : folderOf({ tokens: tokens.slice(0, at[0]), scope }, depth + 1);
      return outer && { given: [...outer.given, { tokens: tokens.slice(at[0]), scope }], filesOnly: false };
    }
    for (const name of FOLDERS) {
      const given = call(tokens, name);
      if (given) return { given: given.map((argument) => ({ tokens: argument, scope })), filesOnly: name.endsWith('.Files') };
    }
    return null;
  }

  /** The path of a folder, step by step to the one in it that `Source{[Name="Packs"]}[Content]` picks. */
  function folderPath(from: Expression, depth = 0): (string | null)[] | null {
    const { tokens, scope } = resolve(from);
    const at = pickers(tokens, 0);
    if (at.length === 0) {
      const path = FOLDERS.map((name) => call(tokens, name)?.[0]).find((each) => each !== undefined);
      return path ? texts({ tokens: path, scope }) : null;
    }
    const record = at[at.length - 2];
    if (depth > MAX_DEPTH || !isColumn(tokens, at[at.length - 1], 'Content') || !isRecordPick(tokens, record)) return null;
    const outer = folderPath({ tokens: tokens.slice(0, record), scope }, depth + 1);
    const name = fieldsOf(tokens.slice(record + 2, after(tokens, record + 1) - 1), scope).get('Name');
    // `Notes.docx` is a file: what is known is the folder it is in
    if (!outer || !name || /\.[a-z]\w{1,4}$/i.test(name)) return null;
    const last = outer[outer.length - 1];
    return [...outer.slice(0, -1), last === null ? null : last.replace(/[\\/]+$/, ''), isWeb(outer[0]) ? '/' : '\\', name];
  }

  /** The file that `{[Name="Jan.xlsx"]}` picks from a folder. */
  function fileInFolder(folder: Expression, record: Token[], scope: Scope): ReturnType<typeof fileOf> {
    const fields = fieldsOf(record, scope);
    const name = fields.get('Name');
    const listed = name ? folderOf(folder) : null;
    const given = name && listed && (listed.filesOnly || isDataFile(name)) ? listed.given : null;
    // The name can come from a cell too
    const named = split(record, ',').flatMap((each) => { const pair = field(each); return pair ? [{ tokens: pair[1], scope }] : []; });
    return name && given ? { target: { file: name, path: (fields.get('Folder Path') ?? '') + name }, given: [...given, ...named] } : null;
  }

  /** The workbook or database an expression opens: a file, or 'this' for the one the query is in. */
  function bookOf(from: Expression): ReturnType<typeof fileOf> | 'this' {
    const { tokens, scope } = resolve(from);
    if (call(tokens, 'Excel.CurrentWorkbook')) return 'this';
    const [file, ...options] = (call(tokens, 'Excel.Workbook') ?? call(tokens, 'Access.Database') ?? []).map((argument) => ({ tokens: argument, scope }));
    const opened = file && fileOf(file);
    return opened ? { target: opened.target, given: [...opened.given, ...options] } : null;
  }

  /** Follows what a file is opened with: its path and options can come from a cell or a file of their own. Once each: code can name itself. */
  function reach(expressions: Expression[]) {
    for (const each of expressions) {
      const [first] = each.tokens;
      const here = given.get(each.scope) ?? new Set();
      if (!first || here.has(first)) continue;
      given.set(each.scope, here.add(first));
      reached.add(each);
    }
  }

  /** Notes the part of a book, or the file of a folder, that `[Item="Sheet1",Kind="Sheet"]` picks, and says whether it could. */
  function pick(from: Expression, record: Token[]): boolean {
    const book = bookOf(from);
    if (!book) {
      const file = fileInFolder(from, record, from.scope);
      if (!file) return false;
      addFile({ ...file.target, kind: 'file', item: '' });
      reach(file.given);
      return true;
    }
    const fields = fieldsOf(record, from.scope);
    const item = fields.get('Item') ?? fields.get('Name');
    if (!item) return false;
    if (book === 'this') local.add(item);
    else {
      addFile({ ...book.target, ...partOf(book.target.file, item, fields.get('Kind')) });
      reach(book.given);
    }
    return true;
  }

  // Only what the result is made from: M never works out a step that nothing uses
  const reached = new Set([query]);
  const given = new Map<Scope, Set<Token>>();
  /** Whether braces after the expression at `start`, `{[Item="Sheet1"]}`, pick a part of a book or a file of a folder. */
  const picked = (tokens: Token[], start: number, scope: Scope) => pickers(tokens, start).some((at) => isRecordPick(tokens, at)
    && pick({ tokens: tokens.slice(start, at), scope }, tokens.slice(at + 2, after(tokens, at + 1) - 1)));
  /** Notes the folder that an expression at `start` names, as far into it as its brackets say, and gives the index after that. */
  function folderAt(tokens: Token[], start: number, scope: Scope): number | null {
    const ends = pickers(tokens, start).map((at) => after(tokens, at)).reverse();
    // The call itself is left when what follows picks no folder: Folder.Files("C:\\Packs")[Content]
    if (tokens[start].word && FOLDERS.includes(tokens[start].text) && isMark(tokens[start + 1], '(')) ends.push(after(tokens, start + 1));
    for (const end of ends) {
      const whole = { tokens: tokens.slice(start, end), scope };
      const folder = folderName(folderPath(whole) ?? [null]);
      if (!folder) continue;
      addFile({ ...folder, kind: 'file', item: '' });
      reach(folderOf(whole)!.given);
      return end;
    }
    return null;
  }
  function walk({ tokens, scope }: Expression) {
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const made = functionAt(tokens, i);
      if (made) {
        // What it is called with isn't followed, but hides a step of the same name
        const nothing = { tokens: [], scope };
        const end = expressionEnd(tokens, made.body);
        walk({ tokens: tokens.slice(made.body, end), scope: { steps: new Map(made.parameters.map((name) => [name, nothing])), around: scope } });
        i = end - 1;
        continue;
      }
      if (isMark(token, '[')) {
        // [Sales Amount] picks a column. In a record, [Region = 1, Sales Amount = 2], the fields know each other.
        const end = after(tokens, i);
        const fields = split(tokens.slice(i + 1, end - 1), ',').map((field) => [field, field.findIndex((each) => isMark(each, '='))] as const).filter(([, at]) => at > 0);
        const record: Scope = { steps: new Map(), around: scope };
        for (const [field, at] of fields) if (at === 1) record.steps.set(field[0].text, { tokens: field.slice(2), scope: record });
        for (const [field, at] of fields) walk({ tokens: field.slice(at + 1), scope: record });
        i = end - 1;
        continue;
      }
      // (Excel.CurrentWorkbook()){...}, but not the brackets of a call, which go with its name
      if (isMark(token, '(') && !isCalled(tokens[i - 1]) && picked(tokens, i, scope)) {
        i = after(tokens, i) - 1;
        continue;
      }
      if (token.kind !== 'name') continue;
      if (isWord(token, 'let')) {
        const inner = stepsAt({ tokens, scope }, i);
        const body = after(tokens, i);
        const end = expressionEnd(tokens, body);
        walk({ tokens: tokens.slice(body, end), scope: inner });
        i = end - 1;
        continue;
      }
      if (isWord(token, 'each')) {
        // A function of `_`, which hides a step of that name
        const end = expressionEnd(tokens, i + 1);
        walk({ tokens: tokens.slice(i + 1, end), scope: { steps: new Map([['_', { tokens: [], scope }]]), around: scope } });
        i = end - 1;
        continue;
      }
      const end = isMark(tokens[i + 1], '(') ? after(tokens, i + 1) : i + 1;
      if (picked(tokens, i, scope)) {
        i = end - 1; // only that part of it is read
        continue;
      }
      const folder = folderAt(tokens, i, scope);
      if (folder) {
        i = folder - 1;
        continue;
      }
      if (token.text === 'File.Contents' || token.text === 'Web.Contents') {
        const file = fileOf({ tokens: tokens.slice(i, end), scope });
        if (file) addFile({ ...file.target, kind: 'file', item: '' });
      }
      const named = calledAt({ tokens, scope }, i) ?? lookUp(token.text, scope);
      if (named) reached.add(named);
    }
  }
  for (const each of reached) walk(each);
  return { local: [...local], files: [...files.values()] };
}

/** Whether a cell that reads like this can hold a number, a date or TRUE. */
const canBeNoText = (text: string) => text !== '' && (!/\p{L}/u.test(text) || !Number.isNaN(Number(text)) || /^(?:true|false)$/i.test(text));

const rowOf = ({ columns }: CellTable, row: (string | null)[]) => ({ row: new Map(columns.map((column, i) => [column, row[i]])) });

function partOf(file: string, item: string, kind: string | undefined): Pick<FileRead, 'kind' | 'item' | 'sheet'> {
  if (kind === 'Table') return { kind: 'table', item };
  // A sheet's own name comes as Sheet1!Rates
  if (kind === 'DefinedName') {
    const bang = item.lastIndexOf('!');
    return { kind: 'name', item: item.slice(bang + 1), ...(bang > 0 ? { sheet: item.slice(0, bang).replace(/^'(.*)'$/, '$1').replace(/''/g, "'") } : {}) };
  }
  if (kind === undefined && !ACCESS_EXT_RE.test(file) && !item.endsWith('$')) return { kind: 'any', item };
  // In an .xls a sheet is called Sheet1$, or 'My Sheet$'
  const sheet = /\.xls$/i.test(file) ? item.replace(/^'(.*)'$/, '$1').replace(/\$$/, '') : item;
  return { kind: 'sheet', item: sheet };
}

/** Names of files that queries read, told from those of pages and folders. */
const isDataFile = (name: string) => EXCEL_EXT_RE.test(name) || ACCESS_EXT_RE.test(name) || /\.(?:csv|tsv|txt|json|xml|pdf|parquet)$/i.test(name);

const isWeb = (path: string | null) => /^https?:/i.test(path ?? '');

/** The folder or SharePoint site a path names, with a slash at its end. By its whole path where that is known: two places can each have a `Data`. */
function folderName(path: (string | null)[]): LinkTarget | null {
  const known = path.lastIndexOf(null) + 1;
  const end = path.slice(known).join('').replace(/[\\/]+$/, '');
  // The unknown part can be the start of its name: Region & "Packs"
  if (known > 0 && !/[\\/]/.test(end)) return null;
  const found = fileName([...path.slice(0, known), end], false);
  if (!found) return null;
  const web = isWeb(found.path);
  const place = web ? decodeUriSafe(found.path) : found.path;
  return { file: `${place}${web ? '/' : '\\'}`, path: place };
}

/** The file a path or web address ends in. Its folder need not be known, so one unknown part may come first. */
function fileName(path: (string | null)[], web: boolean): LinkTarget | null {
  const unknown = path.lastIndexOf(null);
  let end = path.slice(unknown + 1).join('');
  if (web) end = decodeUriSafe(end.replace(/[?#].*$/, ''));
  const name = end.split(/[\\/]/).pop()!.trim();
  // The rest of a name whose start isn't known is no name: Region & " sales.xlsx"
  if (unknown !== -1 && !/[\\/]/.test(end) && (unknown > 0 || !/^[\p{L}\p{N}]/u.test(end))) return null;
  // A web address is often no file at all
  if (web && !isDataFile(name)) return null;
  return name ? { file: name, path: unknown === -1 ? path.join('') : name } : null;
}
