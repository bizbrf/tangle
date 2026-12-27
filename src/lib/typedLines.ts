// What is typed on each row and column of a sheet, as one number per line. Values aren't kept after parsing;
// this is enough to see that a row of labels stands somewhere else in a newer version.

import type * as XLSX from 'xlsx';
import type { TypedLines } from '../types';
import { rangeBox } from './cellGraph';

/** A sheet that reaches further is left out: its formatting often runs to the last row. */
const MAX_ROWS = 100_000;

function hash(text: string, seed: number): number {
  let h = seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  return Math.imul(h, 0x85ebca6b) >>> 0;
}

export function readTypedLines(sheet: XLSX.WorkSheet | undefined): TypedLines | undefined {
  const size = sheet?.['!ref'] ? rangeBox(sheet['!ref']) : null;
  if (!sheet || !size || size.r2 > MAX_ROWS) return undefined;
  // Text and numbers apart: labels tell lines apart, while the numbers beside them often change
  const text = { row: new Uint32Array(size.r2), col: new Uint32Array(size.c2) };
  const numbers = { row: new Uint32Array(size.r2), col: new Uint32Array(size.c2) };
  for (const address in sheet) {
    if (address[0] === '!') continue;
    const cell = sheet[address] as XLSX.CellObject;
    if (cell.f || cell.F || cell.v === undefined || cell.t === 'z') continue;
    const at = rangeBox(address);
    if (!at || at.r1 > size.r2 || at.c1 > size.c2) continue;
    const into = cell.t === 's' ? text : numbers;
    const value = String(cell.v);
    // Added up, so the order of cells doesn't matter; where on the line each stands does
    into.row[at.r1 - 1] += hash(value, at.c1);
    into.col[at.c1 - 1] += hash(value, at.r1);
  }
  const lines = (axis: 'row' | 'col') => text[axis].map((print, i) => print || numbers[axis][i]);
  return { row: lines('row'), col: lines('col') };
}
