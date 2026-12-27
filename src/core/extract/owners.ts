/**
 * Members that stand outside their type and name it, and blocks that extend a type: each is moved to where it belongs
 * (docs/query-conventions.md, 1.4).
 */
import { DefFlag, type LanguageSpec } from '../types.ts';
import { byPosition, MAX_DEPTH, type Declaration } from './declaration.ts';

/** What a name stands for in one place: all types and extension blocks that have it there, taken together. */
interface Place {
  outer: Place | null;
  depth: number;
  inner: Map<string, Place>;
  /** The first type in the text, or else the first extension block; nothing while the file has neither. */
  written?: Declaration;
  /** The container that was made up for the name. */
  madeUp?: Declaration;
}

const ORDER = { type: 0, ext: 1, member: 2 } as const;

/**
 * An owner is what the longest end of its path finds, looked for from the nearest declaration outwards. If nothing is
 * found, containers are made up as the language wants them. A declaration that names an owner is not found where it is
 * written, only where it was put; that is why types go first, and those with a short path before those with a long one.
 */
export function placeByOwner(kept: readonly Declaration[], roots: Declaration[], ownerPath: NonNullable<LanguageSpec['ownerPath']>): void {
  const waiting = new Set(kept.filter((declaration) => declaration.owner.length > 0));
  if (waiting.size === 0) return;
  const childrenOf = (parent: Declaration | null): Declaration[] => (parent ? parent.children : roots);
  for (const parent of new Set([...waiting].map((declaration) => declaration.parent))) takeOut(childrenOf(parent), waiting);

  const file: Place = { outer: null, depth: 0, inner: new Map() };
  const placeOf = new Map<Declaration, Place>();
  const enter = (place: Place, name: string): Place => {
    let inner = place.inner.get(name);
    if (!inner) place.inner.set(name, (inner = { outer: place, depth: place.depth + 1, inner: new Map() }));
    return inner;
  };
  /** Makes a type or an extension block known in the place, with all it holds. */
  const announce = (declaration: Declaration, place: Place): void => {
    if (declaration.kind === 'member') return;
    const own = enter(place, declaration.name);
    if (!own.written || (ORDER[declaration.kind] - ORDER[own.written.kind] || byPosition(declaration, own.written)) < 0) own.written = declaration;
    placeOf.set(declaration, own);
    for (const child of declaration.children) announce(child, own);
  };
  for (const declaration of roots) announce(declaration, file);

  const find = (path: readonly string[], home: Place): Place | undefined => {
    for (let from = 0; from < path.length; from++) {
      for (let start: Place | null = home; start; start = start.outer) {
        let place: Place | undefined = start;
        for (let i = from; place && i < path.length; i++) place = place.inner.get(path[i]!);
        if (place?.written) return place;
      }
    }
    return undefined;
  };
  const put = (declaration: Declaration, parent: Declaration | null, place: Place): void => {
    declaration.parent = parent;
    childrenOf(parent).push(declaration);
    announce(declaration, place);
  };

  const containers: Declaration[] = [];
  const makeUp = (declaration: Declaration, home: Place): [Declaration, Place] => {
    let [parent, place, path] = [declaration.parent, home, declaration.owner];
    if (ownerPath === 'last') path = path.slice(-1);
    else if (ownerPath === 'whole') path = [path.join('.')];
    else {
      const outermost = find(path.slice(0, 1), home);
      if (outermost) [parent, place, path] = [outermost.written!, outermost, path.slice(1)];
      path = path.slice(-Math.max(1, MAX_DEPTH - place.depth));
    }
    for (const name of path) {
      place = enter(place, name);
      if (!place.written && !place.madeUp) {
        place.madeUp = container(name, parent, declaration);
        containers.push(place.madeUp);
        childrenOf(parent).push(place.madeUp);
      }
      parent = place.written ?? place.madeUp!;
    }
    return [parent!, place];
  };

  const place = (declaration: Declaration): void => {
    if (!waiting.delete(declaration)) return;
    for (let around = declaration.parent; around; around = around.parent) place(around);
    const home = declaration.parent ? placeOf.get(declaration.parent)! : file;
    if (declaration.kind === 'ext') {
      const extended = find([...declaration.owner, declaration.name], home);
      if (extended) {
        declaration.name = extended.written!.name;
        put(declaration, extended.written!.parent, extended.outer!);
      } else {
        declaration.name = [...declaration.owner, declaration.name].join('.');
        put(declaration, declaration.parent, home);
      }
      return;
    }
    const found = find(declaration.owner, home);
    if (found) put(declaration, found.written!, found);
    else put(declaration, ...makeUp(declaration, home));
  };
  const inOrder = [...waiting].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.kind === 'member' ? 0 : a.owner.length - b.owner.length) || byPosition(a, b));
  for (const declaration of inOrder) place(declaration);

  // A container stands where its first member stands. The inner ones were made after the outer ones.
  for (const made of containers.reverse()) {
    const first = made.children.reduce((a, b) => (byPosition(b, a) < 0 ? b : a));
    [made.start, made.seq, made.l0, made.l1] = [first.start, first.seq, first.l0, first.l1];
  }
}

function takeOut(list: Declaration[], leaving: ReadonlySet<Declaration>): void {
  let kept = 0;
  for (const declaration of list) if (!leaving.has(declaration)) list[kept++] = declaration;
  list.length = kept;
}

function container(name: string, parent: Declaration | null, member: Declaration): Declaration {
  return {
    start: member.start, end: Infinity, seq: member.seq, kind: 'ext', tag: 'methods', name, parent, depth: member.depth, dropped: false,
    children: [], l0: member.l0, l1: member.l1, sig: '', doc: undefined, bases: [], owner: [], hasBody: false, bodiless: false,
    isStatic: false, flags: DefFlag.synthetic, index: member.index,
  };
}
