// What a workbook's data connections read (connections.xml): the Power Query behind one, a table
// or an SQL statement in an Access database or another workbook, or a text file. Servers aren't
// files, so a connection to one is left out.

import { ACCESS_EXT_RE, EXCEL_EXT_RE, baseName } from './fileKinds';
import { readPowerQueries, type CellTables, type FileRead, type QueryReads } from './powerQuery';
import { sqlSources } from './sql';
import { attr, type WorkbookParts } from './workbookParts';

export interface Connection {
  /** What it is, for the details of a link. */
  label: string;
  reads: QueryReads;
}

/** The workbook's connections by their id. Tables and PivotTables name the one that fills them. */
export type Connections = ReadonlyMap<string, Connection>;

/** Values of `commandType`. */
const SQL = '2', TABLE = '3';

export function readConnections(parts: WorkbookParts, cells?: CellTables): Connections {
  const out = new Map<string, Connection>();
  const xml = parts.read('xl/connections.xml');
  if (!xml) return out;
  const queries = xml.includes('Microsoft.Mashup') ? readPowerQueries(parts, cells) : null;
  for (const [, tag, body = ''] of xml.matchAll(/<(?:\w+:)?connection(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?connection>)/g)) {
    const id = attr(tag, 'id');
    if (!id) continue;
    const db = /<(?:\w+:)?dbPr\s[^>]*>/.exec(body)?.[0] ?? '';
    const source = attr(db, 'connection') ?? '';
    if (/Microsoft\.Mashup/i.test(source)) {
      const name = property(source, 'Location');
      const reads = name ? queries?.(name) : null;
      if (reads) out.set(id, { label: `Power Query “${name}”`, reads });
      continue;
    }
    const text = attr(/<(?:\w+:)?textPr\s[^>]*>/.exec(body)?.[0] ?? '', 'sourceFile');
    const files = text ? [wholeFile(text)] : databaseReads(source, unescape(attr(db, 'command') ?? ''), attr(db, 'commandType') ?? SQL);
    if (files.length) out.set(id, { label: `Connection “${attr(tag, 'name') ?? id}”`, reads: { local: [], files } });
  }
  return out;
}

/** One property of a connection string: `Data Source=C:\\a.accdb;`, its value perhaps in quotes. */
function property(source: string, name: string): string | undefined {
  const found = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"((?:[^"]|"")*)"|'((?:[^']|'')*)'|([^;]*))`, 'i').exec(source);
  return found?.[1]?.replace(/""/g, '"') ?? found?.[2]?.replace(/''/g, "'") ?? found?.[3]?.trim();
}

/** Excel writes a line break in an attribute as _x000d_. */
const unescape = (text: string) => text.replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

const isFile = (path: string | null | undefined): path is string => !!path && (ACCESS_EXT_RE.test(path) || EXCEL_EXT_RE.test(path));

const wholeFile = (path: string): FileRead => ({ file: baseName(path), path, kind: 'file', item: '' });

/** The file a path in SQL names. MS Query leaves out the extension: it is the connection's own file, or one of its kind. */
function fileIn(path: string, main: string | undefined): string | null {
  if (isFile(path)) return path;
  const extension = /\.\w+$/.exec(main ?? '')?.[0];
  if (!main || !extension) return null;
  if (`${baseName(path)}${extension}`.toLowerCase() === baseName(main).toLowerCase()) return main;
  return /[;=]|\.\w{1,5}$/.test(path) ? null : path + extension; // null: another kind of source
}

/** What a command reads through OLE DB (`Data Source`) or ODBC (`DBQ`), when that opens a file. */
function databaseReads(source: string, command: string, type: string): FileRead[] {
  const main = property(source, 'Data Source') || property(source, 'DBQ');
  const named = type === TABLE ? [{ name: command.trim(), path: null }] : type === SQL ? sqlSources(command) : [];
  const reads = named.flatMap(({ name, path }): FileRead[] => {
    const file = path ? fileIn(path, main) : main;
    return name && isFile(file) ? [{ file: baseName(file), path: file, ...tableIn(file, name) }] : [];
  });
  if (reads.length) return [...new Map(reads.map((read) => [`${read.path}|${read.kind}|${read.item}`.toLowerCase(), read])).values()];
  return isFile(main) ? [wholeFile(main)] : [];
}

/** A table of a database. In a workbook, `Sheet1$` is a sheet, `Sheet1$A1:C9` a part of it and anything else a name. */
function tableIn(file: string, name: string): Pick<FileRead, 'kind' | 'item'> {
  if (ACCESS_EXT_RE.test(file)) return { kind: 'sheet', item: name.replace(/^\[(.*)\]$/, '$1') };
  const plain = name.replace(/^\[(.*)\]$/, '$1').replace(/^'(.*)'$/, '$1').replace(/''/g, "'");
  const sheet = /^(.+)\$(?:[A-Z]{1,3}\d+(?::[A-Z]{1,3}\d+)?)?$/i.exec(plain);
  return sheet ? { kind: 'sheet', item: sheet[1] } : { kind: 'name', item: plain };
}
