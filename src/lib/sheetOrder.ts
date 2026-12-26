import type { Node } from '@xyflow/react';
import type { NodeData } from './graph';

const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Names as people sort them: numbers in number order (Region 2 before Region 10), any case. Names equal that way still sort one way. */
export function compareNames(a: string, b: string): number {
  return byText.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

// A number past any tab, not Infinity: Infinity - Infinity is NaN.
const tab = (n: Node<NodeData>) => n.data.tabIndex ?? Number.MAX_SAFE_INTEGER;

/**
 * The order people know their sheets in: by workbook name, then the order of
 * the tabs in Excel (Jan, Feb, Mar), with anything that has no tab (named
 * ranges, tables, files not loaded) after them by name, numbers in number
 * order. The id settles what is left, so the same graph always sorts the same.
 */
export function compareSheets(a: Node<NodeData>, b: Node<NodeData>): number {
  return compareNames(a.data.workbookName, b.data.workbookName)
    || tab(a) - tab(b)
    || byText.compare(a.data.label, b.data.label)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
