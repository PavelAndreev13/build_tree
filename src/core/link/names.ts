/**
 * What a name written in a file refers to.
 *
 * A name splits into segments at ".", "::" and "\". The first segment is looked up in steps, and the first step that answers decides:
 *   1. the bodies around the reference, from the inside out; a namespace goes on in the files that steps 3 and 4 ask;
 *   2. the top level of the file: what it declares and what it imports by name;
 *   3. the scope of the language: files whose names are visible without an import;
 *   4. star imports, level by level; they come before a `global` scope, because an import tells which namesake is meant;
 *   5. for a name that begins with something unknown: what the ecosystem makes of it, or else its last segment alone, as a guess.
 * Every further segment is looked up inside what the segments before it led to.
 * Which answer counts when several places are asked, and how certain it is: outcomes.ts.
 */
import type { LanguageRegistry } from '../lang/registry.ts';
import type { DefFact, RepoView, Target } from '../types.ts';
import {
  certaintyOfPath, goesOnElsewhere, hasSuffix, indexNames, isExported, isNamedOwner, isNamespace, isPassedOn, isUsedInside, TOP_LEVEL, type FileGroup,
  type FileNames, type NameIndex, type PlacedBinding,
} from './name-index.ts';
import { answerOf, choose, declarationsFirst, firstOf, isAnswer, nearestTo, weaken, type Outcome } from './outcomes.ts';
import { levelsFrom, type Level } from './star-imports.ts';
import { targetOf, weakest, type ResolvedName } from './targets.ts';

export type { PlacedBinding } from './name-index.ts';
export type { ResolvedName } from './targets.ts';

/** Decides whether a declaration may be the answer. Containers passed on the way to a dotted name are not asked about. */
export type DeclarationFilter = (file: string, def: DefFact) => boolean;

export interface NameContext {
  /** Index of the innermost declaration whose body holds the name, or -1: for a base, the parent of the declaration that has it. */
  from: number;
  line: number;
  accept?: DeclarationFilter;
  /** The declaration whose base or extended type is looked up: never the answer, neither for a segment nor for the name. */
  self?: DefFact;
}

/**
 * Find what `name`, written in the file `file`, refers to; null when no rule finds it.
 * A separator in front makes the name absolute. A qualifier is a part of the name: `http.Client`.
 */
export type ResolveName = (file: string, name: string, at: NameContext) => ResolvedName | null;

/** What an ecosystem makes of a name written out in full. */
export type Locate = (file: string, name: string, line: number) => ResolvedName | null;

/** Build the name lookup of one linking run. `bindings` holds what every file imports, `locateFor` gives step 5 of a language. */
export function createNameResolver(
  repo: RepoView,
  registry: LanguageRegistry,
  bindings: ReadonlyMap<string, readonly PlacedBinding[]>,
  locateFor: (lang: string) => Locate | undefined = () => undefined,
): ResolveName {
  const index = indexNames(repo, registry, bindings);
  return (path, name, at) => {
    const file = index.files.get(path);
    if (!file) return null;
    const parts = name.split(/::|[.\\]/);
    const absolute = parts[0] === '';
    const query: Query = { index, file, segments: absolute ? parts.slice(1) : parts, absolute, at };

    const found = firstOf(steps(query));
    if (found !== 'unknown') return answerOf(found);
    const locate = locateFor(file.facts.lang);
    if (locate) {
      const located = locate(path, name, at.line);
      return located && mayMean(query, located.to, parts.length) ? located : null;
    }
    if (!file.lang?.looseNames || absolute || parts.length === 1) return null;
    return answerOf(weaken(firstOf(steps({ ...query, segments: parts.slice(-1) })), 'heuristic'));
  };
}

/** One name that is looked up. */
interface Query {
  index: NameIndex;
  /** The file that asks. */
  file: FileNames;
  segments: readonly string[];
  absolute: boolean;
  at: NameContext;
}

/** How far the name has been followed: the segment to look up next, and the bindings of other files used on the way. */
interface Cursor {
  next: number;
  hops: number;
}
const START: Cursor = { next: 0, hops: 0 };

/**
 * How many bindings of files other than the importing one, named and star together, are followed for one name.
 * Only hops made here count. A resolver that follows re-exports while it builds a binding keeps its own limit,
 * so a chain of re-exports longer than this one can still resolve: its bindings already point past the first files.
 */
const MAX_HOPS = 8;

// ---------------------------------------------------------------------------------------------------------------
// The steps

/** Steps 1 to 4. Each is taken only when those before it have neither answered nor stopped the search. */
function* steps(query: Query): Generator<Outcome> {
  for (const body of bodiesAround(query)) {
    // Two declarations that only name their owner need not have the same one.
    yield weaken(inBody(query, body), isNamedOwner(body) ? 'heuristic' : 'resolved');
    if (!isNamespace(body)) continue;
    for (const outcome of inOtherFiles(query, body.sym)) yield weaken(outcome, certaintyOfPath(query.file, body.sym));
  }
  yield atTopLevel(query, query.file, START, 'itself');
  yield* inOtherFiles(query, TOP_LEVEL);
}

/** Step 1: the declarations whose bodies hold the reference, the innermost first. */
function bodiesAround({ file, absolute, at }: Query): DefFact[] {
  const { defs } = file.facts;
  const bodies: DefFact[] = [];
  if (absolute) return bodies;
  for (let index = at.from; index >= 0; index = defs[index]!.parent) bodies.push(defs[index]!);
  return file.lang?.nesting === 'own' ? bodies.slice(0, 1).filter(({ kind }) => kind === 'type') : bodies;
}

/** Step 1 in one body. Where the text runs from top to bottom, the body holds only what is made above the line of the reference. */
function inBody(query: Query, body: DefFact): Outcome {
  const { file, at } = query;
  const declarations = declarationsCalled(query, file, body.sym, START);
  return oneOf(query, file, file.lang?.order === 'text' ? declarations.filter((def) => madeAt(def) < at.line) : declarations, START);
}

/** The line at which a declaration is made when the text runs from top to bottom: where it ends. Of several parts the first one counts, and its lines are those of the declaration. */
const madeAt = (def: DefFact): number => def.l1;

/** Steps 3 and 4: what other files hold at their top level, or in the namespace of the same path. */
function* inOtherFiles(query: Query, container: string): Generator<Outcome> {
  const { index, file } = query;
  const inScope = (): Outcome => inGroup(query, index.scopes.get(file.path), container, START);
  const importsFirst = file.lang?.scope === 'global';
  if (!importsFirst) yield inScope();
  yield* inLevels(query, index.starLevels(file), container, START);
  if (importsFirst) yield inScope();
}

// ---------------------------------------------------------------------------------------------------------------
// Places that hold names. Each looks up the segment at the cursor and follows the rest of the name.

/** The declarations directly in one container of a file. */
function declaredIn(query: Query, file: FileNames, container: string, cursor: Cursor): Outcome {
  return oneOf(query, file, declarationsCalled(query, file, container, cursor), cursor);
}

/** Declarations of one container that are called by the same name. */
function oneOf(query: Query, file: FileNames, declarations: readonly DefFact[], cursor: Cursor): Outcome {
  const outcomes = declarations.map((def) => throughDeclaration(query, file, def, cursor));
  // The plain name means the declaration without a suffix; the others are its overloads and variants.
  const plain = outcomes[declarations.findIndex((def) => !hasSuffix(def))];
  return plain && isAnswer(plain) ? plain : choose(outcomes);
}

/** The declarations of another file in its part of a namespace, or at its top level. */
function declaredInPart(query: Query, file: FileNames, container: string, cursor: Cursor): Outcome {
  return weaken(declaredIn(query, file, container, cursor), certaintyOfPath(file, container));
}

/** Who looks at the top level of a file: the file itself, or the others, to whom it shows only a part. */
type Viewer = 'itself' | 'others';

/** The top level of a file: of its declarations and its imports those that the viewer gets to see. */
function atTopLevel(query: Query, file: FileNames, cursor: Cursor, viewer: Viewer): Outcome {
  const all = declarationsCalled(query, file, TOP_LEVEL, cursor);
  const declarations = viewer === 'others' && file.lang?.exportsOnly ? all.filter(isExported) : all;
  const imports = importsCalled(query, file, cursor, viewer === 'itself' ? isUsedInside : isPassedOn);
  if (imports.length === 0) return oneOf(query, file, declarations, cursor);
  const hops = cursor.hops + Number(file !== query.file);
  const imported: Rival[] = imports.map(({ binding, next }) => ({
    line: binding.line, made: binding.line, isLost: binding.partial === true, outcome: throughBinding(query, binding, { next, hops }),
  }));
  const declared: Rival[] = declarations.flatMap((def) => {
    const outcome = throughDeclaration(query, file, def, cursor);
    // One that cannot be meant is no rival. Beside an import a namespace is another meaning of the name, not a part of the thing that is imported.
    return outcome === 'unknown' ? [] : [{ line: def.l0, made: madeAt(def), isLost: false, outcome: outcome === 'open' ? 'passed' : outcome }];
  });
  // Imports alone: at run time the first one that works is the one that counts, so the lost ones come after the others.
  if (declared.length === 0) return choose([...inText(imported.filter(({ isLost }) => !isLost)), ...inText(imported.filter(({ isLost }) => isLost))]);
  const rivals = [...declared, ...imported];
  const readsOwnText = viewer === 'itself' && file === query.file && file.lang?.order === 'text';
  const latest = readsOwnText ? madeLastAbove(rivals, query.at.line) : 'unknown';
  return isAnswer(latest) ? latest : choose(inText(rivals), declarationsFirst);
}

/** One meaning of a name at the top level of a file: a declaration or an import. */
interface Rival {
  /** Where it stands. */
  line: number;
  /** Where it is made when the text runs from top to bottom: a declaration where it ends, an import where it stands. */
  made: number;
  /** An import whose name its file does not have: at run time it fails, so it makes nothing. */
  isLost: boolean;
  outcome: Outcome;
}
const inText = (rivals: Rival[]): Outcome[] => rivals.sort((a, b) => a.line - b.line).map(({ outcome }) => outcome);

/**
 * Where the text runs from top to bottom, a name that the file both declares and imports means, at the line of a reference,
 * the one that was made last above it. A guess: of two branches only one runs, and the body of a function is read later than it stands.
 * Unknown when none that holds the whole name is made above the line.
 */
function madeLastAbove(rivals: readonly Rival[], line: number): Outcome {
  const [last] = rivals.filter(({ isLost, made, outcome }) => !isLost && made < line && isAnswer(outcome)).sort((a, b) => b.made - a.made);
  return last ? weaken(last.outcome, 'heuristic') : 'unknown';
}

/** What a file shows to others, its star imports apart: the names it exports, then its declarations and the imports it passes on. */
function* shownBy(query: Query, file: FileNames, cursor: Cursor): Generator<Outcome> {
  const local = exportCalled(query, file, cursor);
  if (local !== undefined) {
    const found = atTopLevel({ ...query, segments: query.segments.with(cursor.next, local) }, file, cursor, 'itself');
    // The file does have the name, so a namesake behind its star imports is not meant, whatever the name leads to.
    yield found === 'unknown' ? 'stop' : found;
  }
  yield atTopLevel(query, file, cursor, 'others');
}

/** Files that are asked together: the nearest one that has the name is taken. */
function inGroup(query: Query, group: FileGroup | undefined, container: string, cursor: Cursor): Outcome {
  const holders = group?.holding(container, query.segments[cursor.next]!);
  if (!group || !holders) return 'unknown';
  const isWhole = cursor.next + 1 === query.segments.length;
  // A namespace never finds its own base inside itself, so when it is the one that asks, its files are asked one by one.
  const namespace = isWhole || holders.namespace === query.at.self?.sym ? undefined : holders.namespace;
  const outcomes = (namespace === undefined ? holders.files : holders.others).map((file) => declaredInPart(query, file, container, cursor));
  if (namespace !== undefined) {
    const inside = inGroup(query, group, namespace, { ...cursor, next: cursor.next + 1 });
    outcomes.push(inside === 'unknown' ? 'open' : inside);
  }
  return weaken(choose(outcomes, nearestTo(query.file.path)), group.prov);
}

/** Targets of imports and of the star imports behind them, level by level: a name that is nearer hides one that is farther. */
function* inLevels(query: Query, levels: Iterable<Level>, container: string, { next, hops }: Cursor): Generator<Outcome> {
  for (const { files, others } of levels) {
    if (hops > MAX_HOPS) return;
    const asked = [...filesToAsk(query, files, container, next), ...others];
    yield choose(asked.map(({ to, prov }) => weaken(inTarget(query, to, container, { next, hops }), prov)), nearestTo(query.file.path));
    hops++;
  }
}

/** Leaves out files that do not show the name. A few files are asked sooner than the table of all shown names is made. */
function filesToAsk({ index, segments }: Query, files: Level['files'], container: string, next: number): Iterable<ResolvedName> {
  if (files.size <= 8) return files.values();
  return index.showing(container, segments[next]!).flatMap(({ path }) => files.get(path) ?? []);
}

/** The inside of one target. `container` is a namespace of the asking file that may go on there, or the top level. */
function inTarget(query: Query, to: Target, container: string, cursor: Cursor): Outcome {
  const { index, file } = query;
  switch (to.t) {
    case 'sym':
      return container === TOP_LEVEL ? declaredIn(query, index.files.get(to.file)!, to.sym, cursor) : 'unknown';
    case 'file': {
      const target = index.files.get(to.path)!;
      if (container === TOP_LEVEL) return firstOf(shownBy(query, target, cursor));
      return goesOnElsewhere(target, container) ? declaredInPart(query, target, container, cursor) : 'unknown';
    }
    case 'dir':
      return inGroup(query, index.directory(to.path, file.lang?.scope === 'module'), container, cursor);
    case 'module':
      return inGroup(query, index.contentsOf(to, file), container, cursor);
    case 'none':
      return 'unknown';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Following the rest of a name through one declaration or one import

function throughDeclaration(query: Query, file: FileNames, def: DefFact, { next, hops }: Cursor): Outcome {
  const to: Target = { t: 'sym', file: file.path, sym: def.sym };
  if (!mayMean(query, to, next + 1)) return 'unknown';
  if (next + 1 === query.segments.length) return { to, prov: 'resolved' };
  const inside = declaredIn(query, file, def.sym, { next: next + 1, hops });
  if (isAnswer(inside)) return inside;
  return isNamespace(def) && inside !== 'passed' ? 'open' : 'passed';
}

/** `cursor` stands behind the local name of the import. */
function throughBinding(query: Query, binding: PlacedBinding, cursor: Cursor): Outcome {
  const { to, prov } = targetOf(binding);
  if (to.t === 'none' || cursor.hops > MAX_HOPS || !mayMean(query, to, cursor.next)) return 'stop';
  // Two targets end the path whatever follows: a place that only should have the name, and an external package.
  if (binding.partial) return { to, prov: 'heuristic' };
  if (to.t === 'module' && query.index.isExternal(to, query.file)) return { to, prov: weakest(prov, 'syntax') };
  if (cursor.next === query.segments.length) return { to, prov };
  const inside = firstOf(inLevels(query, levelsFrom([{ to, prov }], query.index.files), TOP_LEVEL, cursor));
  return isAnswer(inside) ? inside : 'stop';
}

/** False for the declaration that asks. At the end of the name also for one that the caller does not accept. */
function mayMean({ index, segments, at }: Query, to: Target, next: number): boolean {
  if (to.t !== 'sym') return true;
  const def = index.files.get(to.file)!.bySym.get(to.sym)!;
  return def !== at.self && (next < segments.length || at.accept?.(to.file, def) !== false);
}

// ---------------------------------------------------------------------------------------------------------------
// What a file calls by a name

/** An absolute name begins outside of all packages: `\Countable` is nothing that a file with a package declares or imports. */
const isHidden = ({ absolute }: Query, { facts }: FileNames, { next }: Cursor): boolean => absolute && next === 0 && facts.pkg !== undefined;

function declarationsCalled(query: Query, file: FileNames, container: string, cursor: Cursor): readonly DefFact[] {
  if (isHidden(query, file, cursor)) return [];
  const declarations = file.declared.get(container)?.get(query.segments[cursor.next]!) ?? [];
  const namespace = file.lang?.exportsOnly ? file.bySym.get(container) : undefined;
  if (!namespace || !isNamespace(namespace)) return declarations;
  // A block of such a namespace keeps to itself what it does not export: only a reference in the same block finds that.
  return declarations.filter((def) => isExported(def) || (file === query.file && sharesBlock(namespace, def, query.at.line)));
}

/** Whether a line stands in the block of a namespace that holds a declaration. Both may be written in several places: `parts`. */
function sharesBlock(namespace: DefFact, def: DefFact, line: number): boolean {
  const block = [namespace, ...(namespace.parts ?? [])].find(({ l0, l1 }) => l0 <= line && line <= l1);
  return block !== undefined && [def, ...(def.parts ?? [])].some(({ l0 }) => block.l0 <= l0 && l0 <= block.l1);
}

/** What a file calls inside by the name that it exports. */
function exportCalled(query: Query, file: FileNames, cursor: Cursor): string | undefined {
  if (isHidden(query, file, cursor)) return undefined;
  return file.facts.exports.find(({ name }) => name === query.segments[cursor.next])?.local;
}

/** Imports whose local name begins the rest of the name, with the segment that follows it. The longest name wins: `a.b` before `a`. */
function importsCalled(query: Query, file: FileNames, cursor: Cursor, usable: (binding: PlacedBinding) => boolean): { binding: PlacedBinding; next: number }[] {
  if (isHidden(query, file, cursor)) return [];
  for (let next = query.segments.length; next > cursor.next; next--) {
    const found = file.imported.get(query.segments.slice(cursor.next, next).join('.'))?.filter(usable) ?? [];
    if (found.length > 0) return found.map((binding) => ({ binding, next }));
  }
  return [];
}
