// A small SQL reader: which tables a statement reads or changes. For Access queries, and for
// the statements Excel sends to a database. Excel writes names as `name`.

const KEYWORDS = new Set([
  'where', 'group', 'order', 'having', 'union', 'inner', 'left', 'right', 'outer', 'join', 'on',
  'as', 'in', 'select', 'from', 'pivot', 'transform', 'with', 'into', 'values', 'set', 'full', 'cross',
]);

/** `bracketed`: written as [name] or `name`, so never a keyword. */
type Token = { text: string; kind: 'ident' | 'string' | 'punct'; bracketed?: boolean };

function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  // Comments (-- line, /* block */) are matched so they can be dropped; inside strings and [names] they are text.
  const re = /\[([^\]]*)\]|"((?:[^"]|"")*)"|'((?:[^']|'')*)'|`([^`]*)`|(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|([A-Za-z0-9_$#@\u00C0-\uFFFF]+)|(\S)/g;
  for (const m of sql.matchAll(re)) {
    if (m[5] !== undefined) continue;
    if (m[1] !== undefined || m[4] !== undefined) tokens.push({ text: m[1] ?? m[4], kind: 'ident', bracketed: true });
    else if (m[2] !== undefined) tokens.push({ text: m[2].replace(/""/g, '"'), kind: 'string' });
    else if (m[3] !== undefined) tokens.push({ text: m[3].replace(/''/g, "'"), kind: 'string' });
    else if (m[6] !== undefined) tokens.push({ text: m[6], kind: 'ident' });
    else tokens.push({ text: m[7], kind: 'punct' });
  }
  return tokens;
}

/** A keyword-comparable form of an unbracketed name; '' for anything else. */
const lower = (t: Token | undefined) => (t && t.kind === 'ident' && !t.bracketed ? t.text.toLowerCase() : '');
const isPath = (s: string) => /[\\/:]|\.(accdb|mdb|xlsx?|xlsm|xlsb|xltx|xltm|xlam|xlt|xla)$/i.test(s);

/**
 * The tables and queries a SQL statement reads, from its FROM and JOIN
 * clauses and EXEC: `FROM a, b`, `FROM (a INNER JOIN b ON ...)`,
 * `FROM [C:\x.accdb].t`, `FROM t IN 'C:\x.accdb'`, `EXEC dbo.proc`.
 */
export function sqlSources(sql: string): Array<{ name: string; path: string | null; clause: string }> {
  const tokens = tokenize(sql);
  const out: Array<{ name: string; path: string | null; clause: string }> = [];
  let i = 0;
  let depth = 0;
  // Paren depth of each FROM list still open: a comma at that depth starts another source.
  const fromDepths: number[] = [];
  const FROM_END = new Set(['where', 'group', 'having', 'order', 'union', 'pivot', 'select']);

  const readName = (): { name: string; path: string | null } | null => {
    while (tokens[i]?.text === '(') { i++; depth++; }
    const first = tokens[i];
    if (!first || first.kind !== 'ident' || lower(first) === 'select') return null;
    const parts = [first.text];
    i++;
    while (tokens[i]?.text === '.' && tokens[i + 1]?.kind === 'ident') {
      parts.push(tokens[i + 1].text);
      i += 2;
    }
    let path: string | null = null;
    if (parts.length > 1 && isPath(parts[0])) path = parts.shift() ?? null;
    if (lower(tokens[i]) === 'in' && tokens[i + 1]?.kind === 'string') {
      path = tokens[i + 1].text || null;
      i += 2;
    }
    // Optional alias: AS x, or a bare name that is not a keyword
    if (lower(tokens[i]) === 'as') i += 2;
    else if (tokens[i]?.kind === 'ident' && (tokens[i].bracketed || !KEYWORDS.has(lower(tokens[i])))) i++;
    return { name: parts.join('.'), path };
  };

  const read = (clause: string) => {
    const source = readName();
    if (source) out.push({ ...source, clause });
  };

  while (i < tokens.length) {
    const tok = tokens[i];
    const word = lower(tok);
    const open = fromDepths.length > 0 && fromDepths[fromDepths.length - 1] === depth;
    if (tok.text === '(' && tok.kind === 'punct') {
      depth++;
      i++;
    } else if (tok.text === ')' && tok.kind === 'punct') {
      while (fromDepths.length && fromDepths[fromDepths.length - 1] >= depth) fromDepths.pop();
      depth--;
      i++;
    } else if (word === 'from' || word === 'join') {
      if (word === 'from') {
        while (fromDepths.length && fromDepths[fromDepths.length - 1] >= depth) fromDepths.pop();
        fromDepths.push(depth);
      }
      i++;
      read(word.toUpperCase());
    } else if (open && tok.text === ',' && tok.kind === 'punct') {
      i++;
      read('FROM');
    } else if (open && FROM_END.has(word)) {
      fromDepths.pop();
      i++;
    } else if (word === 'exec' || word === 'execute') {
      i++;
      const proc = readName();
      if (proc) out.push({ ...proc, clause: 'EXEC' });
    } else {
      i++;
    }
  }
  return out;
}

/** Tables a data-definition statement changes: CREATE/ALTER/DROP TABLE t, CREATE INDEX i ON t. */
export function ddlTargets(sql: string): string[] {
  const tokens = tokenize(sql);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const w = lower(tokens[i]);
    if ((w === 'table') && ['create', 'alter', 'drop'].includes(lower(tokens[i - 1]))) {
      if (tokens[i + 1]?.kind === 'ident') out.push(tokens[i + 1].text);
    } else if (w === 'on' && tokens[i + 1]?.kind === 'ident' && tokens.slice(0, i).some((t) => lower(t) === 'index')) {
      out.push(tokens[i + 1].text);
    }
  }
  return out;
}
