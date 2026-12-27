import type { ImportResolver } from '../../types.ts';
import { unresolved } from './unresolved.ts';

/** Placeholder until the ruby resolver is written: every import stays unresolved. */
export const rubyResolver: ImportResolver = {
  id: 'ruby',
  prepare: () => null,
  link: (_from, imp) => unresolved(imp),
};
