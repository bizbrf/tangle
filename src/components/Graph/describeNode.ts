// What a capsule on the graph says, drawn and read aloud.

import type { NodeData } from '../../lib/graph';
import { compactCount, nodeKind } from './constants';

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Title, the number shown at the right of the capsule, and the lines under it when it opens. */
export function describe(data: NodeData) {
  const kind = nodeKind(data);
  const links = `reads ${data.incomingCount} · feeds ${data.outgoingCount}`;
  switch (kind) {
    case 'table':
      return { title: data.tableName ?? data.label, badge: '', where: `Table in ${data.workbookName}`, meta: `${data.tableRef ?? ''} · ${links}` };
    case 'named-range':
      return { title: data.namedRangeName ?? data.label, badge: '', where: `Named range in ${data.workbookName}`, meta: `${data.namedRangeRef ?? ''} · ${links}` };
    case 'file':
      // No title above it says the whole name when files share an island
      return { title: data.shelf === undefined ? data.label : data.workbookName, badge: '', where: data.workbookName, meta: ['Not loaded', ...(data.outgoingCount > 0 ? [`feeds ${data.outgoingCount}`] : []), ...(data.incomingCount > 0 ? [`written by ${data.incomingCount}`] : [])].join(' · ') };
    case 'workbook':
      return { title: data.label, badge: String(data.sheetCount ?? ''), where: data.workbookName, meta: `${plural(data.sheetCount ?? 0, 'sheet')} · ${links}` };
    default: {
      if (data.access) {
        // A query can also write, so counted the way its details count them, not as reads and feeds
        return { title: data.sheetName, badge: '', where: data.workbookName, meta: `${plural(data.incomingCount, 'link')} in · ${data.outgoingCount} out` };
      }
      const formulas = data.workload?.totalFormulas ?? 0;
      return {
        title: data.sheetName,
        badge: formulas > 0 ? compactCount(formulas) : '',
        where: data.workbookName,
        meta: `${data.isExternal ? 'Not loaded' : formulas > 0 ? `${formulas.toLocaleString()} formula${formulas === 1 ? '' : 's'}` : 'No formulas'} · ${links}`,
      };
    }
  }
}

/** The same in one line, for a screen reader: `Inputs, Model.xlsx, 12 formulas, reads 2, feeds 5`. */
export function spokenLabel(data: NodeData): string {
  const { title, where, meta } = describe(data);
  return [title, where, ...meta.split(' · ')].filter(Boolean).join(', ');
}
