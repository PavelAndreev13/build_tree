import type { ImportResolver } from '../../types.ts';
import { unresolved } from './unresolved.ts';

/** Placeholder until the rust resolver is written: every import stays unresolved. */
export const rustResolver: ImportResolver = {
  id: 'rust',
  prepare: () => null,
  link: (_from, imp) => unresolved(imp),
};
