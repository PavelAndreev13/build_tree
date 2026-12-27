import type { Node } from '../parse/runtime.ts';

/** A piece of the parsed text, in UTF-16 units: [start, end). */
export interface Span {
  start: number;
  end: number;
}

/** Wider spans first among those that start together, so that an outer span always comes before what it holds. */
export function bySpan(a: Span, b: Span): number {
  return a.start - b.start || b.end - a.end;
}

/** Index of the first span that starts at `from` or later. The spans are sorted by start. */
export function firstFrom(spans: readonly Span[], from: number): number {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (spans[middle]!.start < from) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Row of the last line the node has text on: a node may end at column zero of the line after it. */
export function lastRow(node: Node): number {
  const end = node.endPosition;
  return end.column === 0 && end.row > node.startPosition.row ? end.row - 1 : end.row;
}

/**
 * For every item, the innermost container that covers it, if any.
 * The containers come from one syntax tree, so any two of them are nested or apart; that is what makes one pass enough.
 */
export function innermost<C extends Span>(containers: readonly C[], items: readonly Span[]): (C | undefined)[] {
  const outer = [...containers].sort(bySpan);
  const order = items.map((_, index) => index).sort((a, b) => bySpan(items[a]!, items[b]!));
  const found = new Array<C | undefined>(items.length);
  const open: C[] = [];
  let next = 0;
  for (const index of order) {
    const item = items[index]!;
    for (; next < outer.length && outer[next]!.start <= item.start; next++) {
      const container = outer[next]!;
      while (open.length > 0 && open[open.length - 1]!.end < container.end) open.pop();
      open.push(container);
    }
    while (open.length > 0 && open[open.length - 1]!.end < item.end) open.pop();
    found[index] = open[open.length - 1];
  }
  return found;
}
