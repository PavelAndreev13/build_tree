/** Which comment or string documents a declaration, and which the file (docs/query-conventions.md, 1.1). */
import { describe, expect, it } from 'vitest';
import type { FileFacts } from '../../src/core/types.ts';
import { throwaway } from './throwaway.ts';

const javascript = throwaway({
  grammar: 'javascript',
  structure: `
    (function_declaration name: (identifier) @name body: (_) @body) @def.member.function
    (export_statement declaration: (function_declaration name: (identifier) @name)) @def.member.function
  `,
  spec: {
    docComments: 'before',
    docIgnore: ['eslint-', 'TODO'],
    docStrip: ['\\{@link\\s+([^}]*)\\}', '^@fileoverview\\s+'],
    preamble: ['hash_bang_line'],
  },
});
const rust = throwaway({
  grammar: 'rust',
  structure: `
    (function_item name: (identifier) @name body: (_) @body) @def.member.function
    (mod_item name: (identifier) @name body: (_) @body) @def.type.module
    (source_file (line_comment (inner_doc_comment_marker)) @doc)
    (mod_item name: (identifier) @name body: (declaration_list . (line_comment (inner_doc_comment_marker)) @doc))
  `,
  spec: { comments: ['line_comment', 'block_comment'], docComments: 'before', docIgnore: ['//!'] },
});
const python = throwaway({
  grammar: 'python',
  structure: `
    (function_definition name: (identifier) @name body: (block) @body) @def.member.function
    (function_definition name: (identifier) @name body: (block . (expression_statement (string) @doc)))
    (module . (comment)* . (expression_statement (string) @doc))
  `,
});

const go = throwaway({
  grammar: 'go',
  structure: `
    (function_declaration name: (identifier) @name body: (_) @body) @def.member.function
    (package_clause (package_identifier) @package)
  `,
  spec: { docComments: 'before', docIgnore: ['//go:'] },
});

const docs = (facts: FileFacts) => Object.fromEntries(facts.defs.map((d) => [d.sym, d.doc]));
const ofFile = ({ doc, docLine }: FileFacts) => (doc === undefined && docLine === undefined ? null : [doc, docLine]);
const js = (...lines: string[]) => javascript(`${lines.join('\n')}\n`);

describe('documentation of a declaration', () => {
  it('is the comment directly above it, a block comment or a run of line comments', async () => {
    const facts = await js(
      '/** Doc of f. */', 'function f() {}', '',
      '/**', ' * First line of g', ' * goes on.', ' *', ' * More.', ' */', 'function g() {}', '',
      '// line one', '// line two', 'function h() {}', '',
      '/* above */', '// below', 'function i() {}', '',
      '// detached', '', 'function j() {}',
    );
    expect(docs(facts)).toEqual({ f: 'Doc of f.', g: 'First line of g goes on.', h: 'line one line two', i: 'below', j: undefined });
  });

  it('is never a comment to the right of code', async () => {
    const facts = await js('let a = 1; // trailing', 'function f() {}', 'let b = 1; // trailing', '// own', 'function g() {}', 'let c = 1; /* x */ /** y */', 'function h() {}');
    expect(docs(facts)).toEqual({ f: undefined, g: 'own', h: undefined });
  });

  it('is looked for as if ignored comments were not there', async () => {
    const facts = await js(
      '/** Doc of f. */', '// eslint-disable-next-line', '// TODO rename', 'function f() {}', '',
      '// one', '// eslint-disable-next-line', '// two', 'function g() {}', '',
      '// detached', '', '// eslint-disable-next-line', 'function h() {}', '',
      '// eslint-disable-next-line', 'function i() {}',
    );
    expect(docs(facts)).toEqual({ f: 'Doc of f.', g: 'one two', h: undefined, i: undefined });
  });

  it('is missing when the comment has only tags', async () => {
    expect(docs(await js('/** @deprecated Use {@link g}. */', 'function f() {}', '/** See {@link f}. */', 'function g() {}'))).toEqual({ f: undefined, g: 'See f.' });
  });

  it('is what the query names, before a comment', async () => {
    const facts = await python('def f():\n    """Sells things\n    to people.\n\n    More."""\ndef g():\n    x = 1\n    """No."""\n');
    expect(docs(facts)).toEqual({ f: 'Sells things to people.', g: undefined });
  });

  it('goes on below a comment that the query names, as long as line comments follow', async () => {
    const facts = await rust('mod m {\n    //! Sells things\n    //! to people.\n\n    // Not this.\n    fn f() {}\n}\n');
    expect(docs(facts)).toEqual({ m: 'Sells things to people.', 'm.f': 'Not this.' });
  });
});

describe('documentation of the file', () => {
  it('is what a pattern without a declaration names', async () => {
    expect(ofFile(await python('# coding\n"""Sells things\nto people."""\ndef f():\n    pass\n'))).toEqual(['Sells things to people.', 2]);
    expect(ofFile(await python('x = 1\n"""No."""\n'))).toBeNull();
    const facts = await rust('// Licence: MIT\n\n//! # The shop\n//!\n//! Sells things\n//! to people.\nfn f() {}\n');
    expect(ofFile(facts)).toEqual(['Sells things to people.', 5]);
    expect(docs(facts)).toEqual({ f: undefined });
  });

  it('is the head comment that something else than a declaration follows', async () => {
    expect(ofFile(await js('/** Sells things. */', "import './a.js';", 'function f() {}'))).toEqual(['Sells things.', 1]);
    expect(ofFile(await js('#!/usr/bin/env node', '// Sells things', '// to people.', '', 'function f() {}'))).toEqual(['Sells things to people.', 2]);
    expect(ofFile(await js('/** Sells things. */', '', '/** Doc of f. */', 'function f() {}'))).toEqual(['Sells things.', 1]);
    expect(ofFile(await js('/** Sells things. */'))).toEqual(['Sells things.', 1]);
  });

  it('is not the documentation of the first declaration', async () => {
    const facts = await js('/** Doc of f. */', 'export function f() {}');
    expect(ofFile(facts)).toBeNull();
    expect(docs(facts)).toEqual({ f: 'Doc of f.' });
  });

  it('is the comment of a declaration when it says that it speaks of the file', async () => {
    for (const tag of ['@module', '@fileoverview', '@file', '@packageDocumentation']) {
      const facts = await js('/**', ` * ${tag}`, ' * Sells things.', ' */', 'export function f() {}');
      expect(ofFile(facts), tag).toEqual(['Sells things.', 3]);
      expect(docs(facts), tag).toEqual({ f: undefined });
    }
    expect(ofFile(await js("import './a.js';", '/** @fileoverview Sells things. */', 'function f() {}'))).toEqual(['Sells things.', 2]);
  });

  it('is not a comment below the first code', async () => {
    expect(ofFile(await js("'use strict';", '', '/** Module dependencies. */', '', "import './a.js';", 'function f() {}'))).toBeNull();
    expect(ofFile(await js("import './a.js'; // side effects", '', '// ---- Types ----', '', 'function f() {}'))).toBeNull();
  });

  it('is not a licence, the stamp of an editor, or a comment to ignore; the next block is looked at', async () => {
    const heads = [
      ['/*', ' * Copyright 2026 Acme', ' * A shop.', ' */'], ['// Licensed under MIT.'], ['// SPDX-License-Identifier: MIT'], ['/* This file is free software', ' * under the license */'],
      ['//', '//  Shop.swift', '//  Acme', '//', '//  Created by Ann on 24.12.2026.', '//'], ['/* eslint-disable no-var */'], ['/** @see other */'], ['// -----'],
    ];
    for (const head of heads) {
      expect(ofFile(await js(...head, '', '// Sells things.', '', 'function f() {}')), head.join('|')).toEqual(['Sells things.', head.length + 2]);
      expect(ofFile(await js(...head, '', 'function f() {}')), head.join('|')).toBeNull();
    }
  });

  it('is a later comment only when it stands apart from the code or above the package clause', async () => {
    const licence = ['/* Licensed under MIT. */', ''];
    expect(ofFile(await js(...licence, '// The first import must be this one.', "import './a.js';"))).toBeNull();
    expect(ofFile(await js(...licence, '// Sells things.', '', "import './a.js';"))).toEqual(['Sells things.', 3]);
    expect(ofFile(await js('/* eslint-disable no-var */', '// Sells things.', "import './a.js';"))).toEqual(['Sells things.', 2]);
    expect(ofFile(await go('// Licence: MIT\n\n//go:build unix\n\n// Package shop sells things.\npackage shop\n'))).toEqual(['Package shop sells things.', 5]);
    expect(ofFile(await go('// Licence: MIT\n\n// Not this.\n\npackage shop\n\n// Nor this.\nfunc f() {}\n'))).toEqual(['Not this.', 3]);
  });

  it('is looked for only where the language documents by comments', async () => {
    expect(ofFile(await python('# Sells things.\n\nx = 1\n'))).toBeNull();
  });
});

describe('settings that cannot be used', () => {
  it('are refused with the place they stand at', async () => {
    const language = (spec: object) => throwaway({ grammar: 'javascript', structure: '', spec })('');
    await expect(language({ docStrip: ['('] })).rejects.toThrow(/language "t": .*language\.json: "docStrip" lists "\(", which is not a regular expression/);
    await expect(language({ preamble: ['nothing'] })).rejects.toThrow(/"preamble" lists "nothing", which is not a node type/);
  });
});
