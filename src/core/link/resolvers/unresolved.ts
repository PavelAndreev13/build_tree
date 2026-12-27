import type { ImportFact, LinkedImport } from '../../types.ts';

/**
 * The answer of a resolver that knows nothing about this import: one unresolved target that keeps the specifier as evidence.
 * The names it introduces are bound all the same: nobody knows what they mean, and no namesake may be taken for them.
 */
export function unresolved(imp: ImportFact): LinkedImport {
  const locals = imp.names.map(({ name, alias }) => alias ?? name);
  if (imp.alias !== undefined) locals.push(imp.alias);
  return {
    targets: [{ to: { t: 'none' }, prov: 'syntax', detail: imp.spec }],
    // '*' as a binding would mean every name of the target.
    bindings: locals.filter((local) => local !== '*').map((local) => ({ local, to: { t: 'none' } })),
  };
}
