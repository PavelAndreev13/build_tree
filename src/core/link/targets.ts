/** What names and imports lead to, and how certain that is. */
import type { Binding, Provenance, Target } from '../types.ts';

/** A target together with how certain it is. */
export interface ResolvedName {
  to: Target;
  prov: Provenance;
}

/** What a binding leads to. One that does not say how certain it is claims to be right. */
export const targetOf = ({ to, prov = 'resolved' }: Binding): ResolvedName => ({ to, prov });

const RANK: Record<Provenance, number> = { manifest: 0, resolved: 1, syntax: 2, heuristic: 3 };

export const isSurer = (a: Provenance, b: Provenance): boolean => RANK[a] < RANK[b];

/** How certain something is that was found by way of both. */
export const weakest = (a: Provenance, b: Provenance): Provenance => (isSurer(a, b) ? b : a);

/** Equal for equal targets only. */
export function keyOf(to: Target): string {
  if (to.t === 'sym') return `sym\0${to.file}\0${to.sym}`;
  if (to.t === 'module') return `module\0${to.eco}\0${to.name}`;
  return `${to.t}\0${pathOf(to)}`;
}

/** Where a target lies; '' for what lies outside of the repository. */
export function pathOf(to: Target): string {
  if (to.t === 'sym') return to.file;
  if (to.t === 'file') return to.path;
  return to.t === 'dir' ? `${to.path}/` : '';
}
