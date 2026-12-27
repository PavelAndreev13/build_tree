import { DefFlag, type BaseFact, type DefKind } from '../types.ts';
import { bySpan, type Span } from './spans.ts';

/**
 * Types nested deeper than this are treated as local, and no more containers than this are made up inside one another.
 * Real code stays far below it; without a limit a file of a hundred thousand nested namespaces would get symbol paths
 * of quadratic total size.
 */
export const MAX_DEPTH = 64;

/** One declaration as the file writes it, on its way from the matches of the query to a node. */
export interface Declaration extends Span {
  seq: number;
  kind: DefKind;
  tag: string;
  name: string;
  /** The declaration it is written in or, once the owners are found, the one it belongs to. Null: the file. */
  parent: Declaration | null;
  depth: number;
  dropped: boolean;
  children: Declaration[];
  l0: number;
  l1: number;
  /** In full: the facts carry a shortened copy, the overload suffix is a hash of this one. */
  sig: string;
  doc: string | undefined;
  bases: (BaseFact & { at: number })[];
  /** What the declaration says it belongs to, name by name from the outermost; empty when it says nothing. */
  owner: string[];
  hasBody: boolean;
  /** The query says that this is only a promise of a definition that stands elsewhere, or nowhere. */
  bodiless: boolean;
  /** A member of the type itself, not of an instance. */
  isStatic: boolean;
  /** DefFlag bits other than `bodiless`: a node has that one only when all its declarations do. */
  flags: number;
  /** Index of its node among the facts. */
  index: number;
}

/** Position in the text; of two declarations that start together the wider one comes first. */
export function byPosition(a: Declaration, b: Declaration): number {
  return bySpan(a, b) || a.seq - b.seq;
}

/** Whether it stands for an owner that the file does not have, and not for anything written. */
export function isMadeUp(declaration: Declaration): boolean {
  return (declaration.flags & DefFlag.synthetic) !== 0;
}
