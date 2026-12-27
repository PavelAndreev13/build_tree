/** The nodes of a file, from declarations that are all in their places. */
import { encodeSymbolPath } from '../address.ts';
import { DefFlag, type BaseFact, type DefFact, type Part } from '../types.ts';
import { isMadeUp, type Declaration } from './declaration.ts';
import { entitiesOf, type Entity, type Naming } from './entities.ts';
import { shortenSignature } from './signature.ts';

/**
 * Parents before their children, neighbours in text order. The children of all declarations of one thing are
 * neighbours. Every declaration learns the index of its node.
 */
export function defFactsOf(roots: readonly Declaration[], naming: Naming): DefFact[] {
  const facts: DefFact[] = [];
  const add = (neighbours: readonly Declaration[], parent: number): void => {
    for (const entity of entitiesOf(neighbours, naming)) {
      const own = encodeSymbolPath([{ name: entity.main.name, suffix: entity.suffix }]);
      const index = facts.push(toFact(entity, parent < 0 ? own : `${facts[parent]!.sym}.${own}`, parent)) - 1;
      for (const declaration of entity.declarations) declaration.index = index;
      add(entity.declarations.flatMap((declaration) => declaration.children), index);
    }
  };
  add(roots, -1);
  return facts;
}

/** A function in a type or an extension is a method; what is only a scope for names has functions. */
function tagOf({ kind, tag, parent }: Declaration): string {
  const inType = parent && parent.tag !== 'namespace' && parent.tag !== 'module';
  return inType && kind === 'member' && tag === 'function' ? 'method' : tag;
}

function toFact({ main, declarations }: Entity, sym: string, parent: number): DefFact {
  // A container that was made up is not written anywhere.
  const parts = declarations.filter((one) => one !== main && !isMadeUp(one));
  const all = isMadeUp(main) ? [main] : declarations.filter((one) => !isMadeUp(one));
  const bases = new Map<string, BaseFact>();
  for (const { name, rel, line } of all.flatMap((one) => one.bases).sort((a, b) => a.at - b.at)) {
    if (!bases.has(`${rel} ${name}`)) bases.set(`${rel} ${name}`, { name, rel, line });
  }
  // What stands above a block that extends a type describes the block.
  const doc = [main, ...parts].find((one) => one.doc !== undefined && one.kind === main.kind)?.doc;
  let flags = 0;
  for (const one of all) flags |= one.flags;
  if (all.every((one) => one.bodiless)) flags |= DefFlag.bodiless;

  const fact: DefFact = { kind: main.kind, tag: tagOf(main), name: main.name, sym, parent, l0: main.l0, l1: main.l1, sig: shortenSignature(main.sig), flags };
  if (doc !== undefined) fact.doc = doc;
  if (bases.size > 0) fact.bases = [...bases.values()];
  if (parts.length > 0) fact.parts = parts.map((one): Part => ({ l0: one.l0, l1: one.l1, sig: shortenSignature(one.sig) }));
  return fact;
}
