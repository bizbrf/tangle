// Walks the binary parts of an .xlsb workbook: one record after another ([MS-XLSB] 2.1.4).

/** A sheet in the workbook's list of sheets, and the end of that list ([MS-XLSB] 2.3). */
export const BUNDLE_SHEET = 0x9c, END_BUNDLE_SHEETS = 0x90;

interface BinRecord { type: number; start: number; end: number; body: Uint8Array }

/** The records of a binary part: a type and a size, each in 7-bit groups, then the data. */
export function* records(data: Uint8Array): Generator<BinRecord> {
  for (let at = 0; at < data.length;) {
    const start = at;
    let type = data[at++];
    if (type & 0x80) type = (type & 0x7f) | ((data[at++] & 0x7f) << 7);
    let size = 0;
    for (let i = 0; i < 4; i++) {
      const byte = data[at++];
      size |= (byte & 0x7f) << (7 * i);
      if (!(byte & 0x80)) break;
    }
    const end = at + size;
    if (end > data.length) throw new Error('A record runs past the end of its part');
    yield { type, start, end, body: data.subarray(at, end) };
    at = end;
  }
}

export function wideString(view: DataView, at: number): { text: string; end: number } {
  const stored = view.getUint32(at, true);
  const length = stored === 0xffffffff ? 0 : stored; // no string at all
  const end = at + 4 + length * 2;
  let text = '';
  for (let i = at + 4; i < end; i += 2) text += String.fromCharCode(view.getUint16(i, true));
  return { text, end };
}
