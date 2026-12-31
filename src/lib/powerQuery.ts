// Power Query: which tables, sheets and files a workbook's queries read. Excel keeps the
// queries as M code in a zip inside a customXml part (MS-QDEFF), and connections.xml says
// which connection runs which one. Only what the code spells out is followed: a path typed
// in, or built from texts and parameters, not one read from a cell.

import * as XLSX from 'xlsx';
import type { LinkTarget } from '../types';
import { ACCESS_EXT_RE, EXCEL_EXT_RE } from './fileKinds';
import { attr, decodeUriSafe, type WorkbookParts } from './workbookParts';

/** What a query reads in another file: one of its sheets, tables or names, or the file as a whole. */
export interface FileRead extends LinkTarget {
  kind: 'sheet' | 'table' | 'name' | 'file';
  /** The sheet, table or name; empty for a whole file. */
  item: string;
}

export interface QueryReads {
  /** Tables and names of this workbook. */
  local: string[];
  files: FileRead[];
}

/** The workbook's queries by the id of the connection that loads them. */
export interface PowerQueries {
  byConnection(id: string): { name: string; reads: QueryReads } | null;
}

/** Null for a workbook without queries, or whose queries can't be read. */
export function readPowerQueries(parts: WorkbookParts): PowerQueries | null {
  const connections = parts.read('xl/connections.xml');
  if (!connections?.includes('Microsoft.Mashup')) return null;
  const nameOf = new Map<string, string>();
  for (const [, tag, body] of connections.matchAll(/<(?:\w+:)?connection(\s[^>]*)>([\s\S]*?)<\/(?:\w+:)?connection>/g)) {
    const db = /<(?:\w+:)?dbPr\s[^>]*>/.exec(body)?.[0];
    const source = (db && attr(db, 'connection')) ?? '';
    const location = /Microsoft\.Mashup/i.test(source) ? /(?:^|;)\s*Location=(?:"((?:[^"]|"")*)"|([^;]*))/i.exec(source) : null;
    const id = attr(tag, 'id');
    if (location && id) nameOf.set(id, location[1]?.replace(/""/g, '"') ?? location[2]);
  }
  const code = nameOf.size ? sectionCode(parts) : null;
  if (!code) return null;
  const readsOf = queryReads(code);
  return {
    byConnection(id) {
      const name = nameOf.get(id);
      const reads = name === undefined ? null : readsOf(name);
      return name !== undefined && reads ? { name, reads } : null;
    },
  };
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

interface Token { kind: 'text' | 'name' | 'mark'; text: string }

const TOKEN_RE = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(#?)"((?:[^"]|"")*)"|(#?[\p{L}_][\p{L}\p{M}\p{N}_.]*)|\d[\w.]*|\S/gu;

function tokensOf(code: string): Token[] {
  const out: Token[] = [];
  for (const [all, quotedName, quoted, name] of code.matchAll(TOKEN_RE)) {
    if (all.startsWith('//') || all.startsWith('/*')) continue;
    if (quoted !== undefined) out.push({ kind: quotedName ? 'name' : 'text', text: quoted.replace(/""/g, '"') });
    else out.push(name ? { kind: 'name', text: name } : { kind: 'mark', text: all });
  }
  return out;
}

const isMark = (token: Token | undefined, text: string) => token?.kind === 'mark' && token.text === text;
const isWord = (token: Token | undefined, text: string) => token?.kind === 'name' && token.text === text;
const opens = (token: Token) => (token.kind === 'mark' && '([{'.includes(token.text)) || isWord(token, 'let');
const closes = (token: Token) => (token.kind === 'mark' && ')]}'.includes(token.text)) || isWord(token, 'in');

/** Splits at each `mark`, a sign or a word, that is in no bracket and no inner let. */
function split(tokens: Token[], mark: string): Token[][] {
  const out: Token[][] = [];
  let depth = 0, start = 0;
  tokens.forEach((token, i) => {
    if (opens(token)) depth++;
    else if (closes(token)) depth--;
    else if (depth === 0 && token.kind !== 'text' && token.text === mark) {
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

/** `name = value` as a pair, or null. */
function assignment(tokens: Token[]): [string, Token[]] | null {
  return tokens[0]?.kind === 'name' && isMark(tokens[1], '=') ? [tokens[0].text, tokens.slice(2)] : null;
}

interface Query {
  tokens: Token[];
  /** The steps of its let expressions, by name. */
  steps: Map<string, Token[]>;
}

/** An expression and the query it stands in, whose steps its names mean first. */
interface Expression { tokens: Token[]; query: Query }

/** How many names and brackets an expression is followed through. */
const MAX_DEPTH = 32;
/** How many joins of texts one text is followed through; code can name itself. */
const MAX_JOINS = 100;

/** What each query of a section reads, itself and through the queries it uses. */
export function queryReads(code: string): (name: string) => QueryReads | null {
  const queries = new Map<string, Query>();
  for (const member of split(tokensOf(code), ';')) {
    const at = isMark(member[0], '[') ? after(member, 0) : 0; // a description
    const pair = isWord(member[at], 'shared') ? assignment(member.slice(at + 1)) : assignment(member.slice(at));
    if (pair) queries.set(pair[0], { tokens: pair[1], steps: stepsOf(pair[1]) });
  }
  const own = new Map<string, ReturnType<typeof readsOf>>();
  return (name) => {
    if (!queries.has(name)) return null;
    const reached = new Set([name]);
    const local = new Set<string>();
    const files = new Map<string, FileRead>();
    for (const each of reached) {
      let reads = own.get(each);
      if (!reads) own.set(each, (reads = readsOf(queries.get(each)!, queries)));
      reads.local.forEach((item) => local.add(item));
      for (const read of reads.files) files.set([read.file.toLowerCase(), read.kind, read.item.toLowerCase()].join('\u0000'), read);
      reads.uses.forEach((used) => reached.add(used));
    }
    // The file itself only where no part of it is named
    const inside = new Set([...files.values()].filter((r) => r.kind !== 'file').map((r) => r.file.toLowerCase()));
    return { local: [...local], files: [...files.values()].filter((r) => r.kind !== 'file' || !inside.has(r.file.toLowerCase())) };
  };
}

function stepsOf(tokens: Token[]): Map<string, Token[]> {
  const steps = new Map<string, Token[]>();
  tokens.forEach((token, i) => {
    if (!isWord(token, 'let')) return;
    for (const step of split(tokens.slice(i + 1, after(tokens, i) - 1), ',')) {
      const pair = assignment(step);
      if (pair && !steps.has(pair[0])) steps.set(...pair);
    }
  });
  return steps;
}

function readsOf(query: Query, queries: Map<string, Query>): QueryReads & { uses: Set<string> } {
  const { tokens, steps } = query;
  const local: string[] = [], files: FileRead[] = [], uses = new Set<string>();

  /** Follows a name to what it stands for, and takes off brackets and `let ... in`. */
  function resolve(from: Expression): Expression {
    let { tokens: at, query: of } = from;
    for (let i = 0; i < MAX_DEPTH; i++) {
      if (isWord(at[0], 'let')) at = at.slice(after(at, 0));
      at = split(at, 'meta')[0];
      if (isWord(at[0], 'let')) continue;
      if (isMark(at[0], '(') && after(at, 0) === at.length) at = at.slice(1, -1);
      else if (at.length === 1 && at[0].kind === 'name') {
        const step = of.steps.get(at[0].text), other = queries.get(at[0].text);
        if (step) at = step;
        else if (other) [at, of] = [other.tokens, other];
        else break;
      } else break;
    }
    return { tokens: at, query: of };
  }

  /** The arguments, when the expression is one call of `name`. */
  function call(at: Token[], name: string): Token[][] | null {
    return isWord(at[0], name) && isMark(at[1], '(') && after(at, 1) === at.length ? split(at.slice(2, -1), ',') : null;
  }

  /** A text, typed or joined from others; null in place of each part that isn't known. `left` is how many more joins to follow. */
  function texts(from: Expression, left = { joins: MAX_JOINS }): (string | null)[] {
    const { tokens: at, query: of } = resolve(from);
    if (at.length === 1 && at[0].kind === 'text') return [at[0].text];
    const terms = split(at, '&');
    if (terms.length < 2 || left.joins-- <= 0) return [null];
    return terms.flatMap((term) => texts({ tokens: term, query: of }, left));
  }

  function fileOf(from: Expression, depth = 0): LinkTarget | null {
    const { tokens: at, query: of } = resolve(from);
    const buffered = call(at, 'Binary.Buffer');
    if (buffered) return depth > MAX_DEPTH ? null : fileOf({ tokens: buffered[0], query: of }, depth + 1);
    const path = call(at, 'File.Contents');
    const address = path ? null : call(at, 'Web.Contents');
    const argument = (path ?? address)?.[0];
    return argument ? fileName(texts({ tokens: argument, query: of }), address !== null) : null;
  }

  /** The workbook or database an expression opens: a file, or 'this' for the one the query is in. */
  function bookOf(from: Expression): LinkTarget | 'this' | null {
    const { tokens: at, query: of } = resolve(from);
    if (call(at, 'Excel.CurrentWorkbook')) return 'this';
    const argument = (call(at, 'Excel.Workbook') ?? call(at, 'Access.Database'))?.[0];
    return argument ? fileOf({ tokens: argument, query: of }) : null;
  }

  const openAt: number[] = [];
  /** Where the call that ends at a closing bracket starts. */
  const callAt = new Map<number, number>();
  tokens.forEach((token, i) => {
    if (isMark(token, '(')) openAt.push(i);
    else if (isMark(token, ')')) callAt.set(i, Math.max((openAt.pop() ?? 0) - 1, 0));

    // Source{[Item="Sheet1",Kind="Sheet"]}
    if (isMark(token, '{') && isMark(tokens[i + 1], '[') && i > 0) {
      const base = tokens.slice(callAt.get(i - 1) ?? i - 1, i);
      const book = bookOf({ tokens: base, query });
      if (book === null) return;
      const fields = new Map(split(tokens.slice(i + 2, after(tokens, i + 1) - 1), ',').flatMap((field) => {
        const pair = assignment(field);
        const value = pair ? texts({ tokens: pair[1], query }) : [];
        return pair && !value.includes(null) ? [[pair[0], value.join('')] as const] : [];
      }));
      const item = fields.get('Item') ?? fields.get('Name');
      if (!item) return;
      if (book === 'this') local.push(item);
      else files.push({ ...book, ...partOf(book.file, item, fields.get('Kind')) });
    }
    if (token.kind !== 'name') return;
    if ((token.text === 'File.Contents' || token.text === 'Web.Contents') && isMark(tokens[i + 1], '(')) {
      const file = fileOf({ tokens: tokens.slice(i, after(tokens, i + 1)), query });
      if (file) files.push({ ...file, kind: 'file', item: '' });
    }
    // [Sales] is a column
    if (queries.has(token.text) && !steps.has(token.text) && !isMark(tokens[i - 1], '[') && !isMark(tokens[i + 1], '=')) uses.add(token.text);
  });
  return { local, files, uses };
}

function partOf(file: string, item: string, kind: string | undefined): Pick<FileRead, 'kind' | 'item'> {
  if (kind === 'Table') return { kind: 'table', item };
  // A sheet's own name comes as Sheet1!Rates
  if (kind === 'DefinedName') return { kind: 'name', item: item.slice(item.lastIndexOf('!') + 1) };
  // In an .xls a sheet is called Sheet1$, or 'My Sheet$'
  const sheet = /\.xls$/i.test(file) ? item.replace(/^'(.*)'$/, '$1').replace(/\$$/, '') : item;
  return { kind: 'sheet', item: sheet };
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
  if (web && !EXCEL_EXT_RE.test(name) && !ACCESS_EXT_RE.test(name) && !/\.(?:csv|txt)$/i.test(name)) return null;
  return name ? { file: name, path: unknown === -1 ? path.join('') : name } : null;
}
