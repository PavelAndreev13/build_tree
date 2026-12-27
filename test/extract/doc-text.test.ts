/** What a comment or a documentation string says: the first paragraph, without the signs around it. */
import { describe, expect, it } from 'vitest';
import { commentDoc, type DocRules, stringDoc } from '../../src/core/extract/doc-text.ts';

const PLAIN: DocRules = { ignore: [], strip: [] };

/** The lines as one block comment that starts at row 0. */
const block = (lines: string[], rules = PLAIN) => commentDoc([{ text: lines.join('\n'), row: 0 }], rules);
/** The lines as a run of line comments that starts at row 0. */
const run = (lines: string[], rules = PLAIN) => commentDoc(lines.map((text, row) => ({ text, row })), rules);
const quoted = (lines: string[], rules = PLAIN) => stringDoc(lines.join('\n'), 0, rules);

describe('the signs of a comment', () => {
  it.each([
    ['/** A shop. */'], ['/* A shop. */'], ['/*! A shop. */'], ['/***** A shop. *****/'], ['// A shop.'], ['/// A shop.'], ['//! A shop.'],
    ['# A shop.'], ['## A shop.'], ['-- A shop.'], ['--- A shop.'], ['; A shop.'], ['% A shop.'], ['(* A shop. *)'], ['{-| A shop. -}'], ['<!-- A shop. -->'],
  ])('%s', (comment) => {
    expect(commentDoc([{ text: comment, row: 4 }], PLAIN)).toEqual({ doc: 'A shop.', line: 5 });
  });

  it('are gone from every line, and the lines are joined', () => {
    expect(block(['/**', ' * Sells things', ' *   to people.', ' */'])).toEqual({ doc: 'Sells things to people.', line: 2 });
    expect(block(['/* Sells things', '   to people. */'])).toEqual({ doc: 'Sells things to people.', line: 1 });
    expect(run(['/// Sells things', '/// to people.'])).toEqual({ doc: 'Sells things to people.', line: 1 });
    expect(block(['=begin rdoc', 'Sells things', '=end'])).toEqual({ doc: 'Sells things', line: 2 });
  });

  it('are not mistaken for text, and text is not mistaken for them', () => {
    expect(block(['/*!', '#1 shop in town', '*/'])?.doc).toBe('#1 shop in town');
    expect(run(['// *emphasis* stays'])?.doc).toBe('*emphasis* stays');
    expect(run(['// a // b'])?.doc).toBe('a // b');
  });
});

describe('a documentation string', () => {
  it('loses its quotes and its prefix', () => {
    expect(quoted(['"""A shop."""'])).toEqual({ doc: 'A shop.', line: 1 });
    expect(quoted(["r'''", '    Sells things', '    to people.', "    '''"])).toEqual({ doc: 'Sells things to people.', line: 2 });
    expect(quoted(['"A shop."'])?.doc).toBe('A shop.');
  });

  it('keeps what only looks like a sign of a comment', () => {
    expect(quoted(['"""// is a comment sign."""'])?.doc).toBe('// is a comment sign.');
  });
});

describe('the first paragraph', () => {
  it('ends before an empty line, an ornament, and before every structured part', () => {
    const rest = [
      '', '-----', '@param x', '\\param x', ':param x: the x', ':returns: it', '- item', '* item', '+ item', '1. item', '2) item', '# Heading', '```',
      '~~~', 'Args:', 'Returns:', '<p>', '<p>More.', '<ul>', '<pre>',
    ];
    for (const line of rest) {
      expect(quoted(['"""Sells things', 'to people.', line, 'and more', '"""']), line).toEqual({ doc: 'Sells things to people.', line: 1 });
    }
  });

  it('goes on over lines that only resemble a structured part', () => {
    for (const line of ['-1 is an error.', 'a - b', '*all* of them', '#1 in town', '1.5 times', 'user@host', 'e.g.: this one', '<b>now</b>', ':-) it is']) {
      expect(quoted(['"""Sells things', line, '"""'])?.doc, line).toBe(`Sells things ${line}`);
    }
  });

  it('starts below ornaments, headings and tags that stand alone', () => {
    expect(block(['/**', ' * ------', ' * @module', ' * A shop.', ' */'])).toEqual({ doc: 'A shop.', line: 4 });
    expect(run(['//! # The shop', '//!', '//! Sells things.'])).toEqual({ doc: 'Sells things.', line: 3 });
    expect(block(['/**', ' * <p>', ' * A shop.', ' */'])?.doc).toBe('A shop.');
    expect(block(['/** <p>A shop. */'])?.doc).toBe('A shop.');
  });

  it('starts below the name of a file that stands alone', () => {
    expect(run(['// main.m', '// Starts the shop.'])?.doc).toBe('Starts the shop.');
    expect(run(['// main.m starts the shop.'])?.doc).toBe('main.m starts the shop.');
  });

  it('starts below a link that stands alone', () => {
    expect(run(['// https://example.com/issues/1'])).toBeUndefined();
    expect(run(['// https://example.com/shop', '// Sells things, see', '// https://example.com/till', '// too.'])?.doc).toBe('Sells things, see https://example.com/till too.');
  });

  it('is missing when the text begins with a tag, a list, code or a label, or says nothing', () => {
    for (const lines of [
      ['@see Shop'], ['@deprecated Use Store.', '', 'A shop.'], ['\\return the shop'], [':param x: the x'], ['- one', '- two'], ['```', 'shop()', '```'],
      ['Args:', '  x: the x'], [''], ['-----'], ['@internal'],
    ]) {
      expect(quoted(['"""', ...lines, '"""']), lines.join('|')).toBeUndefined();
    }
  });

  it('is one line of at most 500 characters', () => {
    const doc = quoted(['"""', ...Array.from({ length: 200 }, () => 'some words'), '"""'])!.doc;
    expect(doc.length).toBeLessThanOrEqual(500);
    expect(doc).toMatch(/^some words some words.*(some|words)…$/);
  });
});

describe('the settings of a language', () => {
  it('ignore: a line comment that begins with a mark is not there, with its sign or without', () => {
    const rules: DocRules = { ignore: ['TODO', 'rubocop:', '#--'], strip: [] };
    expect(run(['# Sells things', '# rubocop:disable Metrics', '# to people.', '#--', '# TODO: more'], rules)?.doc).toBe('Sells things to people.');
    expect(run(['# rubocop:disable Metrics'], rules)).toBeUndefined();
    expect(run(['# Todos of a shop.'], rules)?.doc).toBe('Todos of a shop.');
  });

  it('ignore: a block comment is not there when its first words are a mark', () => {
    const rules: DocRules = { ignore: ['{@inheritDoc}', '/*-'], strip: [] };
    expect(block(['/**', ' * {@inheritDoc}', ' *', ' * More.', ' */'], rules)).toBeUndefined();
    expect(block(['/*-', ' * A shop.', ' */'], rules)).toBeUndefined();
    expect(block(['/**', ' * A shop.', ' * {@inheritDoc}', ' */'], rules)?.doc).toBe('A shop. {@inheritDoc}');
  });

  it('strip: what an expression matches goes away, its first group stays', () => {
    const rules: DocRules = { ignore: [], strip: [/\{@(?:link|code)\s+([^}]*)\}/g, /<see cref="([^"]*)"\s*\/>/g, /<\/?\w+[^>]*>/g, /^[@\\]brief\s+/g] };
    expect(block(['/** Opens a {@link Shop} with {@code open()}. */'], rules)?.doc).toBe('Opens a Shop with open().');
    expect(run(['/// <summary>', '/// Opens a <see cref="Shop"/>.', '/// </summary>', '/// <param name="x">The x.</param>'], rules)).toEqual({ doc: 'Opens a Shop.', line: 2 });
    expect(block(['/** @brief Opens a shop. */'], rules)?.doc).toBe('Opens a shop.');
  });

  it('strip: also what runs over the end of a line', () => {
    const rules: DocRules = { ignore: [], strip: [/\{@link\s+([^}]*)\}/g] };
    expect(block(['/**', ' * Opens a {@link', ' * Shop}, quickly.', ' */'], rules)?.doc).toBe('Opens a Shop, quickly.');
  });
});
