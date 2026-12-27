/** What the matches of structure.scm say, gathered by the declaration they speak of (docs/query-conventions.md, part 2). */
import type { Node } from '../parse/runtime.ts';
import type { DefKind } from '../types.ts';
import type { ParsedSource } from './structure.ts';

const NEVER = -1;

/** One declaration as the matches describe it, before any rule is applied. */
export interface Described {
  seq: number;
  /** The pieces of the name in text order; none when the query gives the name itself. */
  name: readonly Node[];
  /** The widest node captured as `@def`. */
  def: Node | null;
  kind: DefKind;
  tag: string;
  kindAt: number;
  /** The widest node captured as `@statement`. */
  statement: Node | null;
  /** Where the signature ends: the earliest node captured as `@body` or `@sigend`. */
  body: Node | null;
  bodyAt: number;
  /** There is a `@body`, not just an end of the signature. */
  hasBody: boolean;
  owner: Node | null;
  ownerAt: number;
  doc: Node | null;
  docAt: number;
  setName: string | undefined;
  setNameAt: number;
  bases: Map<number, { node: Node; conforms: boolean }>;
  exported: boolean;
  accessor: boolean;
  bodiless: boolean;
  isStatic: boolean;
  /** Visible outside the blocks it stands in. */
  hoisted: boolean;
}

export interface Matches {
  described: Described[];
  /** Nodes that are not visible from outside, with all they hold. */
  local: Node[];
  /** Nodes from which only what is hoisted can be seen. */
  blocks: Node[];
  pkg: Node | undefined;
  fileDoc: Node | undefined;
}

const byStart = (a: Node, b: Node): number => a.startIndex - b.startIndex;
const width = (node: Node): number => node.endIndex - node.startIndex;
const wider = (node: Node | undefined, than: Node | null | undefined): node is Node => node !== undefined && (!than || width(node) > width(than));

/** Matches belong to one declaration when they capture the same `@name` node, or the same `@def` node if they have no name. */
export function readMatches({ root, pack }: ParsedSource): Matches {
  const { query, roles, sets } = pack.structure;
  const byKey = new Map<number, Described>();
  const local: Node[] = [];
  const blocks: Node[] = [];
  let pkg: Node | undefined;
  let fileDoc: Node | undefined;

  for (const match of query.matches(root)) {
    const at = match.patternIndex;
    const names: Node[] = [];
    let def: Node | undefined;
    let kind: DefKind = 'member';
    let tag = '';
    let statement: Node | undefined;
    let body: Node | undefined;
    let hasBody = false;
    let owner: Node | undefined;
    let doc: Node | undefined;
    let bases: { node: Node; conforms: boolean }[] | undefined;

    for (const { name: capture, node } of match.captures) {
      const role = roles.get(capture);
      if (!role) continue;
      switch (role.is) {
        case 'def':
          if (wider(node, def)) [def, kind, tag] = [node, role.kind, role.tag];
          break;
        case 'name':
          names.push(node);
          break;
        case 'local':
          local.push(node);
          break;
        case 'block':
          blocks.push(node);
          break;
        case 'statement':
          if (wider(node, statement)) statement = node;
          break;
        case 'body':
        case 'sigend':
          hasBody ||= role.is === 'body';
          if (!body || node.startIndex < body.startIndex) body = node;
          break;
        case 'owner':
          owner ??= node;
          break;
        case 'doc':
          doc ??= node;
          break;
        case 'base':
        case 'conforms':
          (bases ??= []).push({ node, conforms: role.is === 'conforms' });
          break;
        case 'package':
          if (!pkg || node.startIndex < pkg.startIndex) pkg = node;
          break;
        case 'helper':
          break;
      }
    }
    if (names.length > 1) names.sort(byStart);

    const key = names[0] ?? def;
    if (!key) {
      // Documentation of nothing in particular is that of the file.
      if (doc && (!fileDoc || doc.startIndex < fileDoc.startIndex)) fileDoc = doc;
      continue;
    }
    let item = byKey.get(key.id);
    if (!item) {
      item = {
        seq: byKey.size, name: names, def: null, kind: 'member', tag: '', kindAt: NEVER, statement: null,
        body: null, bodyAt: NEVER, hasBody: false, owner: null, ownerAt: NEVER, doc: null, docAt: NEVER, setName: undefined, setNameAt: NEVER,
        bases: new Map(), exported: false, accessor: false, bodiless: false, isStatic: false, hoisted: false,
      };
      byKey.set(key.id, item);
    }
    if (names.length > item.name.length) item.name = names;
    // Of the other single-valued things the pattern that stands lower in the file has the last word.
    if (def) {
      if (wider(def, item.def)) item.def = def;
      if (at >= item.kindAt) [item.kind, item.tag, item.kindAt] = [kind, tag, at];
    }
    if (wider(statement, item.statement)) item.statement = statement;
    if (body && (at > item.bodyAt || (at === item.bodyAt && body.startIndex < item.body!.startIndex))) [item.body, item.bodyAt] = [body, at];
    item.hasBody ||= hasBody;
    if (owner && at >= item.ownerAt) [item.owner, item.ownerAt] = [owner, at];
    if (doc && at >= item.docAt) [item.doc, item.docAt] = [doc, at];
    for (const base of bases ?? []) {
      const seen = item.bases.get(base.node.id);
      if (!seen || base.conforms) item.bases.set(base.node.id, base);
    }
    const set = sets[at]!;
    if (set.name !== undefined && at >= item.setNameAt) [item.setName, item.setNameAt] = [set.name, at];
    item.exported ||= set.exported;
    item.accessor ||= set.accessor;
    item.bodiless ||= set.bodiless;
    item.isStatic ||= set.static;
    item.hoisted ||= set.hoisted;
  }
  return { described: [...byKey.values()], local, blocks, pkg, fileDoc };
}
