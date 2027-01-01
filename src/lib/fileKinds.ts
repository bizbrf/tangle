// What kind of file a name is, without loading a reader. The page imports these;
// the readers themselves (SheetJS, mdb-reader) load only with the parser.

// Workbooks, then templates and add-ins, which hold the same parts
export const EXCEL_EXTENSIONS = ['.xlsx', '.xls', '.xlsm', '.xlsb', '.xltx', '.xltm', '.xlam', '.xlt', '.xla'];
export const EXCEL_EXT_RE = /\.(xlsx|xls|xlsm|xlsb|xltx|xltm|xlam|xlt|xla)$/i;
/** The binary format from before Excel 2007: a workbook, a template or an add-in. */
export const OLD_EXCEL_EXT_RE = /\.(xls|xlt|xla)$/i;
export const ACCESS_EXTENSIONS = ['.accdb', '.mdb'] as const;
export const ACCESS_EXT_RE = /\.(accdb|mdb)$/i;

export function isAccessFile(name: string): boolean {
  return ACCESS_EXT_RE.test(name);
}

/** Every extension Tangle can open: Excel workbooks and Access databases. */
export const SUPPORTED_EXTENSIONS: readonly string[] = [...EXCEL_EXTENSIONS, ...ACCESS_EXTENSIONS];

export function isSupportedFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * The owner file Excel keeps next to a workbook while it is open
 * (`~$Budget.xlsx`). It holds a user name, not a workbook.
 */
export function isLockFile(name: string): boolean {
  const base = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
  return base.startsWith('~$');
}

/** A file whose bytes aren't the workbook or database its extension promises. */
export class UnreadableFileError extends Error {
  readonly fileName: string;
  readonly reason: string;
  constructor(fileName: string, reason: string) {
    super(`${fileName} ${reason}`);
    this.name = 'UnreadableFileError';
    this.fileName = fileName;
    this.reason = reason;
  }
}

/** A file that only opens with its password, which Tangle doesn't ask for. */
export const lockedFile = (fileName: string) => new UnreadableFileError(
  fileName,
  `needs a password to open. Save a copy without one in ${isAccessFile(fileName) ? 'Access' : 'Excel'} and add that.`,
);

/** Whether a query reads a whole folder, named with a slash at its end as no file is: `C:\Packs\`. */
export const isFolder = (name: string): boolean => /[\\/]$/.test(name);

/** The file name at the end of a Windows or Unix path. */
export function baseName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path;
}
