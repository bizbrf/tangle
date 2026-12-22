import type { Node } from '@xyflow/react';
import type { NodeData } from './graph';

const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// A number past any tab, not Infinity: Infinity - Infinity is NaN.
const tab = (n: Node<NodeData>) => n.data.tabIndex ?? Number.MAX_SAFE_INTEGER;

/**
 * The order people know their sheets in: by workbook name, then the order of
 * the tabs in Excel (Jan, Feb, Mar), with anything that has no tab (named
 * ranges, tables, files not loaded) after them by name, numbers in number
 * order. The id settles what is left, so the same graph always sorts the same.
 */
export function compareSheets(a: Node<NodeData>, b: Node<NodeData>): number {
  return byText.compare(a.data.workbookName, b.data.workbookName)
    || (a.data.workbookName < b.data.workbookName ? -1 : a.data.workbookName > b.data.workbookName ? 1 : 0)
    || tab(a) - tab(b)
    || byText.compare(a.data.label, b.data.label)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
