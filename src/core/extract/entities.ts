/**
 * Declarations with one name in one place (docs/query-conventions.md, 1.2): which of them are one thing, which one
 * speaks for it, and which thing is called by the plain name. The others are called by the name and a suffix.
 */
import { createHash } from 'node:crypto';
import { DefFlag } from '../types.ts';
import { byPosition, isMadeUp, type Declaration } from './declaration.ts';

/** How a language uses names; the fields are those of language.json. */
export interface Naming {
  overloads: boolean;
  pairBodiless: boolean;
  apart: ReadonlySet<string>;
}

/** One thing, declared once or several times. */
export interface Entity {
  /** Gives the node its kind, tag, lines and signature. */
  main: Declaration;
  /** All of them in text order, `main` included. */
  declarations: readonly Declaration[];
  suffix: string | undefined;
}

const CALLABLE: ReadonlySet<string> = new Set(['function', 'method', 'constructor', 'destructor', 'operator', 'subscript', 'macro']);

const isCallable = ({ kind, tag }: Declaration): boolean => kind === 'member' && CALLABLE.has(tag);

/** What sort of thing it is. The lowest is called by the plain name: a type, then what an instance has, then what the type has. */
function rankOf(declaration: Declaration): number {
  if (declaration.kind !== 'member') return 0;
  return (isCallable(declaration) ? 1 : 2) + (declaration.isStatic ? 2 : 0);
}

/** The things that the declarations of one place are, in text order. */
export function entitiesOf(declarations: readonly Declaration[], naming: Naming): Entity[] {
  const entities: Entity[] = [];
  for (const namesakes of groupsOf([...declarations].sort(byPosition), (declaration) => declaration.name)) {
    if (namesakes.length === 1) {
      entities.push({ main: namesakes[0]!, declarations: namesakes, suffix: undefined });
      continue;
    }
    const sorts = groupsOf(namesakes, (one) => `${rankOf(one)} ${naming.apart.has(one.tag) ? one.tag : ''}`);
    const things = naming.overloads ? sorts.flatMap((sort) => overloadsOf(sort, naming.pairBodiless)) : withAccessors(sorts);
    const named = things.map((all): Entity => ({ main: mainOf(all), declarations: all, suffix: undefined })).sort(byMain);
    nameApart(named, naming);
    for (const entity of named) entities.push(entity);
  }
  return entities.sort(byMain);
}

const byMain = (a: Entity, b: Entity): number => byPosition(a.main, b.main);

function groupsOf<T>(items: readonly T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

/** The signature tells the declarations of one sort apart, but blocks that extend a type belong to it, or to each other. */
function overloadsOf(sort: readonly Declaration[], pairBodiless: boolean): Declaration[][] {
  const type = sort.find((one) => one.kind === 'type');
  const things = groupsOf(sort, (one) => (one.kind === 'ext' ? (type ? `type\n${type.sig}` : 'ext') : `${one.kind}\n${one.sig}`));
  if (!pairBodiless || things.length === 1) return things;
  // What only announces a definition belongs to it, if there is no more than one. A function that has neither a body
  // nor the mark (`= delete`) is complete: it waits for no definition and is none.
  const isComplete = (all: readonly Declaration[]): boolean => isCallable(all[0]!) && !all.some((one) => one.hasBody || one.bodiless);
  const open = things.filter((all) => !isComplete(all));
  if (open.filter((all) => !all.every((one) => one.bodiless)).length !== 1) return things;
  return [open.flat().sort(byPosition), ...things.filter(isComplete)];
}

/** Without overloads all declarations of one sort are one thing, and so are a property and the method that is its accessor. */
function withAccessors(sorts: readonly Declaration[][]): Declaration[][] {
  let things = [...sorts];
  for (const property of sorts) {
    if (isCallable(property[0]!) || !property.some((one) => one.flags & DefFlag.accessor)) continue;
    const methods = things.filter(([one]) => isCallable(one!) && one!.isStatic === property[0]!.isStatic);
    if (methods.length !== 1) continue;
    things = things.filter((thing) => thing !== property && thing !== methods[0]);
    things.push([...methods[0]!, ...property].sort(byPosition));
  }
  return things;
}

/** A type rather than a block that extends it; then the first with a body, else the first that is more than a promise. */
function mainOf(all: readonly Declaration[]): Declaration {
  const written = all.filter((one) => !isMadeUp(one));
  const types = written.filter((one) => one.kind === 'type');
  const from = types.length > 0 ? types : written.length > 0 ? written : all;
  return from.find((one) => one.hasBody && !one.bodiless) ?? from.find((one) => !one.bodiless) ?? from[0]!;
}

/** The only thing of the lowest rank keeps the plain name; tags with names of their own stand behind the others of their rank. */
function nameApart(named: Entity[], { apart }: Naming): void {
  if (named.length < 2) return;
  const place = ({ main }: Entity): number => 2 * rankOf(main) + (apart.has(main.tag) ? 1 : 0);
  const lowest = named.reduce((least, entity) => Math.min(least, place(entity)), Infinity);
  const first = named.filter((entity) => place(entity) === lowest);
  const others = first.length === 1 ? named.filter((entity) => entity !== first[0]) : named;

  // Two sorts may still share one signature; then the kind tells the later one apart.
  const hashed = new Set<string>();
  const hashes = others.map(({ main }) => {
    let input = main.sig;
    while (hashed.has(input)) input += `\n${main.kind}`;
    hashed.add(input);
    return createHash('sha256').update(input, 'utf8').digest('hex');
  });
  let digits = 4;
  while (digits < 64 && new Set(hashes.map((hash) => hash.slice(0, digits))).size < hashes.length) digits++;
  others.forEach((entity, i) => (entity.suffix = hashes[i]!.slice(0, digits)));
}
