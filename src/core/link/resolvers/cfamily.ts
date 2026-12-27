import type { ImportResolver } from '../../types.ts';
import { unresolved } from './unresolved.ts';

/** Placeholder until the cfamily resolver is written: every import stays unresolved. */
export const cfamilyResolver: ImportResolver = {
  id: 'cfamily',
  prepare: () => null,
  link: (_from, imp) => unresolved(imp),
};
