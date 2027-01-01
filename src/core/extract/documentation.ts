/** Which comment or string documents a declaration, and which the file (docs/query-conventions.md, 1.1). What it says: doc-text.ts. */
import type { Node } from '../parse/runtime.ts';
import { commentDoc, type CommentText, type DocText, isIgnored, lineSign, stringDoc } from './doc-text.ts';
import type { LanguagePack } from './pack.ts';
import { firstFrom, lastRow, type Span } from './spans.ts';
import type { ParsedSource } from './structure.ts';
import { isLineComment } from './text.ts';

export interface Comment extends Span {
  firstRow: number;
  /** Row of the last line the comment has text on. */
  lastRow: number;
  /** Code stands before it on its first line; an attribute that is not in the tree is code as well. */
  besideCode: boolean;
}

/** A place where a declaration begins: its first node, or an attribute in front of it that is not in the tree. */
export interface Start {
  at: number;
  /** 0-based. */
  row: number;
}

export interface Documentation {
  /** What the comment or string says that the query names. */
  of(node: Node): DocText | undefined;
  /** What the comment above the declaration says; `top` is the first node of the declaration. */
  above(top: Node): DocText | undefined;
  /** What the file says about itself; asked after `above` was asked for every declaration. */
  ofFile(file: FileParts): DocText | undefined;
}

export interface FileParts {
  /** The comment or string that the query names as the documentation of the file. */
  named: Node | undefined;
  /** What the file says it belongs to: the name in its package clause. */
  pkg: Node | undefined;
  /** Where the first declaration starts. */
  firstDeclaration: number;
}

const FILE_TAG = /^[@\\](?:module|file|fileoverview|packagedocumentation)\b/i;
/** Whose the file is, not what it is; an editor's stamp ("Created by …") tells no more. */
const NOT_ABOUT_THE_FILE = /copyright|licen[cs]e|SPDX-|^\W*created by\b/im;

/** The comments of a file in text order. */
export function readComments({ text, attributes, pack }: ParsedSource, nodes: readonly Node[]): Comment[] {
  const comments: Comment[] = [];
  for (const node of nodes) {
    if (!pack.comments.has(node.type)) continue;
    const start = node.startIndex;
    const before = comments.at(-1);
    // After another comment on the same line only the text in between is new.
    const sameLine = before !== undefined && before.lastRow === node.startPosition.row && before.end <= start;
    const from = sameLine ? before.end : start - node.startPosition.column;
    const attribute = attributes[firstFrom(attributes, start) - 1];
    comments.push({
      start,
      end: node.endIndex,
      firstRow: node.startPosition.row,
      lastRow: lastRow(node),
      besideCode: !isBlank(text, from, start) || (attribute !== undefined && attribute.end > from) || (sameLine && before.besideCode),
    });
  }
  return comments;
}

function isBlank(text: string, start: number, end: number): boolean {
  return text.slice(start, end).trim() === '';
}

/** `startsOf` tells where a declaration or the code of the file begins, the nearest place first. */
export function readDocumentation(source: ParsedSource, comments: readonly Comment[], startsOf: (top: Node) => Start[]): Documentation {
  const { text, root, pack } = source;
  const rules = pack.docRules;
  /** Comments that `above` gave to a declaration. */
  const taken = new Set<Comment>();

  const textOf = ({ start, end, firstRow }: Comment): CommentText => ({ text: text.slice(start, end), row: firstRow });
  const isLine = ({ start, end }: Comment): boolean => isLineComment(text.slice(start, end));
  /** Whether `below` continues the block that ends with `above`. */
  const touches = (above: Comment, below: Comment): boolean =>
    below.firstRow - above.lastRow === 1 && !below.besideCode && isLine(below) && isBlank(text, above.end, below.start);

  /** The block that begins with a comment: itself, and after a line comment the line comments directly below. */
  const blockFrom = (first: number, joins: (comment: Comment) => boolean = () => true): Comment[] => {
    const block = [comments[first]!];
    if (!isLine(block[0]!)) return block;
    for (let i = first + 1; i < comments.length && touches(comments[i - 1]!, comments[i]!) && joins(comments[i]!); i++) block.push(comments[i]!);
    return block;
  };

  const speaksOfTheFile = (block: readonly Comment[]): boolean =>
    block.some(({ start, end }) => text.slice(start, end).split('\n').some((line) => FILE_TAG.test(line.replace(/^[^@\\\w]*/, ''))));

  const directlyAbove = ({ at, row }: Start): DocText | undefined => {
    const block: Comment[] = [];
    for (let i = firstFrom(comments, at) - 1; i >= 0; i--) {
      const comment = comments[i]!;
      const distance = row - comment.lastRow;
      if (comment.end > at || distance > 1 || (distance === 1 && comment.besideCode) || !isBlank(text, comment.end, at)) break;
      const line = isLine(comment);
      // An ignored comment is not there: what stands above it is as near as if the line were missing.
      if (!isIgnored(text.slice(comment.start, comment.end), rules)) {
        if (block.length > 0 && !line) break;
        block.unshift(comment);
        if (!line) break;
      }
      at = comment.start;
      row = comment.firstRow;
    }
    if (block.length === 0 || speaksOfTheFile(block)) return undefined;
    for (const comment of block) taken.add(comment);
    return commentDoc(block.map(textOf), rules);
  };

  return {
    of(node) {
      const from = node.startIndex;
      if (!pack.comments.has(node.type)) return stringDoc(text.slice(from, node.endIndex), node.startPosition.row, rules);
      // Only comments with the same sign belong together: below the `//!` of a Rust file stands the `///` of its first function.
      const signOf = (comment: Comment): string => lineSign(text.slice(comment.start, comment.end));
      const first = firstFrom(comments, from);
      const sign = signOf(comments[first]!);
      // The query knows better than the settings what documents what.
      return commentDoc(blockFrom(first, (comment) => signOf(comment) === sign).map(textOf), { ignore: [], strip: rules.strip });
    },

    above(top) {
      const starts = startsOf(top);
      let doc = directlyAbove(starts.at(-1)!);
      // Nothing above the attributes: then the comment between them and the declaration speaks of it, the nearest one.
      for (let i = 0; !doc && i < starts.length - 1; i++) doc = directlyAbove(starts[i]!);
      return doc;
    },

    ofFile({ named, pkg, firstDeclaration }) {
      const own = named && this.of(named);
      if (own || !pack.docBefore) return own;
      const code = firstCode(root, pack);
      const start = code && startsOf(code).at(-1)!;
      const isPackage = code !== null && pkg !== undefined && code.startIndex <= pkg.startIndex && pkg.endIndex <= code.endIndex;
      /** Whether the block can describe the file although it does not say so; `isFirst`: nothing but ignored comments stands above it. */
      const isHead = (block: readonly Comment[], isFirst: boolean): boolean => {
        if (block.some((comment) => taken.has(comment))) return false;
        if (start === null) return true;
        // A later comment right above code speaks of that code: "Disable bogus warnings." above an #if.
        return block[0]!.end <= start.at && (isFirst || isPackage || start.row - block.at(-1)!.lastRow > 1);
      };
      let isFirst = true;
      for (let i = 0; i < comments.length && comments[i]!.start < firstDeclaration; ) {
        const block = blockFrom(i);
        i += block.length;
        if (block.every(({ start, end }) => isIgnored(text.slice(start, end), rules))) continue;
        const describes = !block[0]!.besideCode && (isHead(block, isFirst) || speaksOfTheFile(block));
        isFirst = false;
        if (!describes || NOT_ABOUT_THE_FILE.test(text.slice(block[0]!.start, block.at(-1)!.end))) continue;
        const doc = commentDoc(block.map(textOf), rules);
        if (doc) return doc;
      }
      return undefined;
    },
  };
}

/** The first node that is neither a comment nor something that stands before the head comment (`<?php`, `#!`). */
function firstCode(root: Node, pack: LanguagePack): Node | null {
  const cursor = root.walk();
  try {
    if (!cursor.gotoFirstChild()) return null;
    do {
      if (!pack.comments.has(cursor.nodeType) && !pack.preamble.has(cursor.nodeType)) return cursor.currentNode;
    } while (cursor.gotoNextSibling());
    return null;
  } finally {
    cursor.delete();
  }
}
