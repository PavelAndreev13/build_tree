/**
 * Declarations of one file. A query says where a declaration is and what it is called; everything in part 1 of
 * docs/query-conventions.md that takes more than one node is decided here and in the modules this one calls: nesting,
 * local declarations, signatures and documentation, then owners and neighbours with one name.
 */
import type { Node } from '../parse/runtime.ts';
import { DefFlag, type DefFact } from '../types.ts';
import { MAX_DEPTH, type Declaration } from './declaration.ts';
import { defFactsOf } from './def-facts.ts';
import type { DocText } from './doc-text.ts';
import { readComments, readDocumentation, type Start } from './documentation.ts';
import { type Described, readMatches } from './matches.ts';
import { placeByOwner } from './owners.ts';
import type { LanguagePack } from './pack.ts';
import { signature, withoutSkipped } from './signature.ts';
import { bySpan, firstFrom, lastRow, type Span } from './spans.ts';
import { pathOf, stripped, typeName, wellFormed, withoutArguments } from './text.ts';

export interface ParsedSource {
  /** What names, signatures and documentation are cut out of. Node indices point into it, whatever the parser was given. */
  text: string;
  /** What the parser was given: blanks or a keyword stand there for words that would be an error to the grammar. */
  parsed: string;
  /** Attributes in front of declarations that are not in the tree, in text order. */
  attributes: readonly Span[];
  root: Node;
  pack: LanguagePack;
}

export interface Structure {
  defs: DefFact[];
  pkg: string | undefined;
  /** What the file says about itself. */
  doc: DocText | undefined;
  /** Where every declaration stands that became a node or a part of one, with the index of that node in `defs`. */
  scopes: (Span & { index: number })[];
  /** Where declarations name themselves, their owner and their base types: a type is not used there. Empty without uses.scm. */
  named: Span[];
}

const NEVER = -1;

export function readStructure(source: ParsedSource): Structure {
  const { text, parsed, attributes, root, pack } = source;
  const { described, local, blocks, pkg, fileDoc } = readMatches(source);
  const nameOf = (nodes: readonly Node[]): string => stripped(wellFormed(nodes.map((node) => text.slice(node.startIndex, node.endIndex)).join('')), pack.nameStrip).trim();

  // What signatures leave out, and the comments documentation is looked up in. Both in text order.
  const cut = pack.skipped.length > 0 ? root.descendantsOfType([...pack.skipped]).filter((node) => node !== null) : [];
  const skipped = cut.map((node): Span => ({ start: node.startIndex, end: node.endIndex }));
  const comments = readComments(source, cut);

  /** The first node of the declaration: the node itself or the first attribute that stands above it as a sibling. */
  const topOf = (def: Node): Node => {
    let top = def;
    if (pack.attributes.size === 0) return top;
    for (let above = def.previousSibling; above; above = above.previousSibling) {
      if (pack.attributes.has(above.type)) top = above;
      else if (!pack.comments.has(above.type)) break;
    }
    return top;
  };

  const isMasked = parsed !== text;
  /** Where a node begins: a word in front of it that only the parser was not given is a modifier and belongs to it. */
  const beginOf = (node: Node): Start => {
    let at = node.startIndex;
    if (isMasked) {
      let end = at;
      for (; end > 0 && isSpace(parsed, end - 1); end--) if (!isSpace(text, end - 1)) at = end - 1;
      // It may be the rest of a macro that the parser was given a keyword for, and the keyword is no part of the node.
      const word = startOfWord(parsed, end);
      if (parsed.slice(word, end) !== text.slice(word, end)) at = node.startIndex;
    }
    return { at, row: node.startPosition.row - breaksIn(text.slice(at, node.startIndex)) };
  };

  /**
   * Where the declaration with the first node `top` begins: at the node, and at every attribute in front of it that is
   * not in the tree, the nearest first. Comments may stand between them, but no empty line and no code.
   */
  const startsOf = (top: Node): Start[] => {
    let { at, row } = beginOf(top);
    const starts = [{ at, row }];
    let attribute = firstFrom(attributes, at) - 1;
    let comment = attribute < 0 ? NEVER : firstFrom(comments, at) - 1;
    while (attribute >= 0) {
      const isComment = comment >= 0 && comments[comment]!.start > attributes[attribute]!.start;
      const above: Span = isComment ? comments[comment]! : attributes[attribute]!;
      const between = text.slice(above.end, at);
      if (between.trim() !== '' || breaksIn(between) > 1) break;
      row -= breaksIn(text.slice(above.start, at));
      at = above.start;
      if (isComment) comment--;
      else {
        starts.push({ at, row });
        attribute--;
      }
    }
    return starts;
  };
  const documentation = readDocumentation(source, comments, startsOf);

  // --- nesting -------------------------------------------------------------------------------------------------
  // Local is what a `@local` node holds, itself included, what a block holds unless it is hoisted, and what lies in
  // the body of a member. A declaration in the header of a member (a property the constructor declares in its
  // parameters) is a neighbour of the member. Of two declarations with equal spans none holds the other. A scope around
  // the body of a declaration is its value (`const A = class { … }`): what lies there is up to the declaration.

  interface Entry extends Span {
    seq: number;
    /** Null for a scope that is no declaration. */
    declaration: Declaration | null;
    isBlock: boolean;
    /** Where the body of the declaration starts, or Infinity. */
    body: number;
    /** Of a block: the scope that what is hoisted in it belongs to. */
    beyond?: Entry | undefined;
  }
  const scopeOf = (node: Node, isBlock: boolean): Entry => ({ start: node.startIndex, end: node.endIndex, seq: NEVER, declaration: null, isBlock, body: Infinity });
  const entries = [...local.map((node) => scopeOf(node, false)), ...blocks.map((node) => scopeOf(node, true))];
  const statements = readStatements(described, text, skipped, beginOf);
  const itemOf = new Map<Declaration, Described>();
  const hidden = new Set(local.map((node) => node.id));
  for (const item of described) {
    // Its statement may be wider than the declaration, so that the scope alone would not hold it.
    if (!item.def || hidden.has(item.def.id)) continue;
    const statement = item.statement && statements.get(item.statement.id);
    const range = statement?.isDeclaration ? statement.node : item.def;
    const name = item.setName ?? nameOf(item.name);
    if (name === '') continue;
    const declaration: Declaration = {
      start: range.startIndex, end: range.endIndex, seq: item.seq, kind: item.kind, tag: item.tag, name,
      parent: null, depth: 0, dropped: false, children: [], l0: 0, l1: 0, sig: '', doc: undefined, bases: [], owner: [],
      hasBody: item.hasBody, bodiless: item.bodiless, isStatic: item.isStatic, flags: 0, index: NEVER,
    };
    itemOf.set(declaration, item);
    const body = item.body && item.body.startIndex >= declaration.start ? item.body.startIndex : Infinity;
    entries.push({ start: declaration.start, end: declaration.end, seq: item.seq, declaration, isBlock: false, body });
  }
  entries.sort((a, b) => bySpan(a, b) || a.seq - b.seq);

  const kept: Declaration[] = [];
  const roots: Declaration[] = [];
  const open: Entry[] = [];
  for (const entry of entries) {
    while (open.length > 0) {
      const outer = open[open.length - 1]!;
      if (outer.end >= entry.end && (outer.declaration === null || outer.start < entry.start || outer.end > entry.end)) break;
      open.pop();
    }
    const declaration = entry.declaration;
    if (!declaration) {
      const body = open.at(-1)?.body ?? Infinity;
      if (entry.start <= body && body < entry.end) continue;
    } else {
      const item = itemOf.get(declaration)!;
      const inner = open.at(-1);
      const outer = item.hoisted && inner?.isBlock ? inner.beyond : inner;
      const around = outer?.declaration;
      const inHeader = around?.kind === 'member' && entry.start < outer!.body;
      const parent = (inHeader ? around.parent : around) ?? null;
      if (outer && (!around || around.dropped || (around.kind === 'member' && !inHeader) || (parent && parent.depth >= MAX_DEPTH))) {
        declaration.dropped = true;
      } else {
        declaration.parent = parent;
        declaration.depth = parent ? parent.depth + 1 : 0;
        describe(declaration, item, entry.body);
        kept.push(declaration);
        (parent ? parent.children : roots).push(declaration);
      }
    }
    if (entry.isBlock) entry.beyond = open.at(-1)?.isBlock ? open.at(-1)!.beyond : open.at(-1);
    open.push(entry);
  }

  function describe(declaration: Declaration, item: Described, body: number): void {
    const statement = item.statement ? statements.get(item.statement.id) : undefined;
    const range = statement?.isDeclaration ? statement.node : item.def!;
    const top = topOf(range);
    declaration.l0 = startsOf(top).at(-1)!.row + 1;
    declaration.l1 = lastRow(range) + 1;
    // What stands in front of one of several names is in the lead of each.
    const start = statement?.lead ? declaration.start : beginOf(range).at;
    declaration.sig = signature(
      text, skipped, start, Math.min(body, declaration.end), item.name.at(-1)?.endIndex ?? NEVER, statement?.lead, item.tag === 'macro',
    );
    declaration.doc = docOf(item, top, statement)?.doc;
    declaration.flags = (item.exported ? DefFlag.exported : 0) | (item.accessor ? DefFlag.accessor : 0);
    nameOwner(declaration, item);
    for (const { node, conforms } of item.bases.values()) {
      const name = typeName(nameOf([node]));
      if (name !== '') declaration.bases.push({ name, rel: conforms ? 'conforms' : 'inherits', line: node.startPosition.row + 1, at: node.startIndex });
    }
  }

  function nameOwner(declaration: Declaration, item: Described): void {
    let path: string[] = [];
    if (item.owner) {
      // A capture that holds the name too, like `A::B::f` in C++, tells the owner by what stands before the name.
      const name = item.name[0];
      const end = name && name.startIndex >= item.owner.startIndex && name.endIndex <= item.owner.endIndex ? name.startIndex : item.owner.endIndex;
      path = pathOf(stripped(wellFormed(text.slice(item.owner.startIndex, end)), pack.nameStrip));
    } else if (declaration.kind === 'ext') {
      path = pathOf(declaration.name);
      declaration.name = path.pop() ?? declaration.name;
    }
    declaration.owner = path.slice(-MAX_DEPTH);
  }

  function docOf(item: Described, top: Node, statement: Statement | undefined): DocText | undefined {
    const named = item.doc && documentation.of(item.doc);
    if (named || !pack.docBefore) return named ?? undefined;
    const above = documentation.above(top);
    if (above || !statement || statement.isDeclaration || top.startPosition.row !== statement.firstRow) return above;
    if (statement.doc === undefined) statement.doc = documentation.above(topOf(statement.node)) ?? null;
    return statement.doc ?? undefined;
  }

  const doc = documentation.ofFile({ named: fileDoc, pkg, firstDeclaration: kept[0]?.start ?? Infinity });

  placeByOwner(kept, roots, pack.ownerPath);
  const defs = defFactsOf(roots, pack.naming);
  const scopes = kept.map(({ start, end, index }) => ({ start, end, index }));

  // A local declaration is no node: only its own name is taken out, whatever else it mentions its holder uses.
  const naming = pack.uses ? [
    ...described.flatMap(({ name }) => name),
    ...kept.map((declaration) => itemOf.get(declaration)!).flatMap(({ owner, bases }) => [...(owner ? [owner] : []), ...[...bases.values()].map(({ node }) => node)]),
  ] : [];
  const named = naming.map((node): Span => ({ start: node.startIndex, end: node.startIndex + withoutArguments(text.slice(node.startIndex, node.endIndex)).length }));
  return { defs, pkg: pkg ? nameOf([pkg]) || undefined : undefined, doc, scopes, named };
}

function breaksIn(text: string): number {
  return text.split('\n').length - 1;
}

function isSpace(text: string, at: number): boolean {
  return text.charCodeAt(at) <= 0x20;
}

/** Where the word starts that ends at `end`: there as well when it is no word. */
function startOfWord(text: string, end: number): number {
  let start = end;
  while (start > 0 && /\w/.test(text[start - 1]!)) start--;
  return start;
}

// --- statements that declare several names -------------------------------------------------------------------------

interface Statement {
  node: Node;
  /** It declares one name and nothing else, so it is the declaration of that name. */
  isDeclaration: boolean;
  /** Row of the first of its names. */
  firstRow: number;
  /** What stands before the first of its names, for the signature of each; '' for a statement of one name. */
  lead: string;
  /** The comment above it, once a name has asked for it: there may be thousands of names. Null when there is none. */
  doc?: DocText | null;
}

/**
 * The statements by the id of their node. A statement may define a type in front of its names, as C has it:
 * `static struct a { … } x, y;`. Then it is not the declaration of `x` even if there is no `y`, and what stands
 * before `x` is told without the body of the type: `static struct a`.
 */
function readStatements(described: readonly Described[], text: string, skipped: readonly Span[], beginOf: (node: Node) => Start): Map<number, Statement> {
  const items = new Map<number, Described[]>();
  for (const item of described) {
    if (!item.statement || !item.def) continue;
    const together = items.get(item.statement.id);
    if (together) together.push(item);
    else items.set(item.statement.id, [item]);
  }
  const statements = new Map<number, Statement>();
  if (items.size === 0) return statements;

  const others = described.filter((item) => item.def && !item.statement).sort((a, b) => a.def!.startIndex - b.def!.startIndex);
  const starts = others.map(({ def }): Span => ({ start: def!.startIndex, end: def!.endIndex }));
  for (const [id, together] of items) {
    const node = together[0]!.statement!;
    const first = together.reduce((a, b) => (b.def!.startIndex < a.def!.startIndex ? b : a)).def!;
    const bodies: Span[] = [];
    let definesMore = together.length > 1;
    for (let i = firstFrom(starts, node.startIndex); i < others.length && starts[i]!.end <= first.startIndex; i++) {
      definesMore = true;
      const { body } = others[i]!;
      if (body) bodies.push({ start: body.startIndex, end: body.endIndex });
    }
    let lead = '';
    if (definesMore) {
      const cuts = bodies.length > 0 ? [...skipped.slice(firstFrom(skipped, node.startIndex), firstFrom(skipped, first.startIndex)), ...bodies].sort(bySpan) : skipped;
      lead = withoutSkipped(text, cuts, beginOf(node).at, first.startIndex);
    }
    statements.set(id, { node, isDeclaration: !definesMore, firstRow: first.startPosition.row, lead });
  }
  return statements;
}
