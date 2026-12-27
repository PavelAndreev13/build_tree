import { describe, expect, it } from 'vitest';
import { readmeDescription } from '../../src/core/link/readme.ts';

const read = (...lines: string[]): { doc: string; line: number } | null => readmeDescription(lines.join('\n'));

describe('the first paragraph that describes something', () => {
  it('is the text under the title, joined into one line, with the line it starts at', () => {
    expect(read('# Shop', '', 'Orders and payments', 'of a small shop.', '', 'More.')).toEqual({ doc: 'Orders and payments of a small shop.', line: 3 });
  });

  it('is null when there is no such paragraph', () => {
    expect(read('# Shop')).toBeNull();
    expect(read('')).toBeNull();
    expect(read('# Shop', '', '```sh', 'npm install', '```')).toBeNull();
  });

  it('reads lines that end with \\r\\n, and a byte order mark', () => {
    expect(readmeDescription('\uFEFF# Shop\r\n\r\nSells\r\nthings.\r\n')).toEqual({ doc: 'Sells things.', line: 3 });
  });

  it('is at most 500 characters long and is then cut between two words', () => {
    const { doc } = read(Array.from({ length: 200 }, () => 'word').join(' '))!;
    expect(doc.length).toBeLessThanOrEqual(500);
    expect(doc).toMatch(/^(word )+word…$/);
  });
});

describe('what is not a paragraph', () => {
  it.each([
    ['a title underlined with equals signs', ['Shop', '====', '']],
    ['a title underlined with minus signs', ['Shop', '----', '']],
    ['a reStructuredText title with a line above and below', ['~~~~', 'Shop', '~~~~', '']],
    ['a heading without a blank line after it', ['## About']],
    ['a rule', ['***', '']],
    ['fenced code', ['```js', "import shop from 'shop'", '', 'shop()', '```', '']],
    ['code fenced with tildes that holds a shorter fence', ['~~~~', '~~~', 'text', '~~~~', '']],
    ['a list', ['- fast', '  and small', '- typed', '']],
    ['a numbered list', ['1. install', '2. run', '']],
    ['a table', ['| a | b |', '|---|---|', '| one | two |', '']],
    ['a table without outer bars', ['a | b', '--- | ---', 'one | two', '']],
    ['a definition of a link', ['[docs]: https://example.com', '']],
    ['a note of GitHub', ['> [!NOTE]', '> Version 2 is out.', '']],
    ['a note of GitHub in its older form', ['> **Note**', '> Version 2 is out.', '']],
    ['a warning of GitHub in its older form, on one line', ['> **Warning** Version 1 is not supported.', '']],
    ['a command', ['> `npm install --save shop`', '']],
    ['front matter', ['---', 'title: Shop', '---', '']],
    ['an HTML comment over several lines', ['<!-- generated', '', 'by a tool -->', '']],
    ['an HTML heading', ['<h1 align="center">', '  Shop', '</h1>', '']],
    ['an HTML table', ['<table>', '<tr><td>One</td></tr>', '', '<tr><td>Two</td></tr>', '</table>', '']],
    ['a collapsed section', ['<details><summary>Contents</summary>', '', 'Long text.', '', '</details>', '']],
    ['a directive of reStructuredText', ['.. image:: shop.png', '   :alt: Shop', '', '   more of it', '']],
    ['a target of reStructuredText', ['.. _shop: https://example.com', '']],
  ])('%s', (_what, lines) => {
    expect(read(...lines, 'Sells things.')).toEqual({ doc: 'Sells things.', line: lines.length + 1 });
  });

  it('front matter only at the very top', () => {
    expect(read('# Shop', '', 'Sells things.', '', '---', 'x', '---')?.doc).toBe('Sells things.');
  });

  it('but a paragraph that begins with code does describe', () => {
    expect(read('`shop` sells things.')?.doc).toBe('shop sells things.');
    expect(read('> **Notes** of a small shop.')?.doc).toBe('Notes of a small shop.');
  });

  it('a paragraph ends where a list or a fence begins without a blank line', () => {
    expect(read('Sells things:', '- books', '- pens')?.doc).toBe('Sells things:');
    expect(read('Sells things like this', '```', 'x', '```')?.doc).toBe('Sells things like this');
  });
});

describe('rows of badges and of links', () => {
  it.each([
    ['badges', '[![Build](https://img.shields.io/a.svg)](https://ci.example.com) ![npm](b.svg)'],
    ['badges by reference', '[![Build][build-badge]][build]'],
    ['badges in HTML', '<a href="https://ci.example.com"><img alt="Build" src="a.svg"></a>'],
    ['badges in reStructuredText', '|build| |coverage|'],
    ['links to the documentation', '[Documentation](https://a.example) · [Examples](https://b.example) | [Chat](https://c.example)'],
    ['a list of languages with the present one plain', 'English | [Русский](README.ru.md) | [中文](README.zh.md)'],
    ['links in HTML', '<p align="center"><a href="a">Docs</a> • <a href="b">Site</a></p>'],
  ])('%s describe nothing', (_what, line) => {
    expect(read('# Shop', '', line, '', 'Sells things.')).toEqual({ doc: 'Sells things.', line: 5 });
  });

  it('a sentence with links does', () => {
    expect(read('[Shop](https://example.com) is a [small][s] shop.', '', '[s]: https://example.com/s')?.doc).toBe('Shop is a small shop.');
    expect(read('[Shop] sells things.', '', '[shop]: https://example.com')?.doc).toBe('Shop sells things.');
    expect(read('[Shop](https://example.com)是一个很小的商店。')?.doc).toBe('Shop是一个很小的商店。');
  });

  it('badges at the beginning of a sentence go away', () => {
    expect(read('![Logo](a.png) Sells things.')?.doc).toBe('Sells things.');
  });
});

describe('the text of a paragraph', () => {
  it.each([
    ['emphasis', 'Shop - _**sells things**_ - is *small* and __fast__, ~~not~~ big.', 'Shop - sells things - is small and fast, not big.'],
    ['underscores and stars inside words', 'Uses snake_case_names and 2*3*4.', 'Uses snake_case_names and 2*3*4.'],
    ['code, whose signs stay', 'Wraps `Array<T>` and ``a `b` c`` for `__init__`.', 'Wraps Array<T> and a `b` c for __init__.'],
    ['HTML tags and line breaks', 'A <strong>small</strong> shop<br/>that sells.', 'A small shop that sells.'],
    ['a comparison, which is no tag', 'Works when a < b and b > c.', 'Works when a < b and b > c.'],
    ['entities', 'Shop&nbsp;&amp; Co &mdash; &lt;fast&gt; &#39;n&#x27; small', "Shop & Co — <fast> 'n' small"],
    ['escaped signs', 'Costs 5\\* and \\_nothing\\_ else.', 'Costs 5* and _nothing_ else.'],
    ['an address in angle brackets', 'Sells at <https://example.com> only.', 'Sells at https://example.com only.'],
    ['short names of emoji', ':rocket: Sells things :tada:', 'Sells things'],
    ['a role of reStructuredText', 'See :ref:`the shop <shop>` and `Python <https://python.org>`_ and ``code``.', 'See the shop and Python and code.'],
    ['a quotation', '> Sells things.', 'Sells things.'],
  ])('%s', (_what, source, doc) => {
    expect(read(source)?.doc).toBe(doc);
  });

  it('of an HTML block ends with its element', () => {
    expect(read('<div align="center">', '  <img src="logo.svg">', '  <p><strong>Shop</strong> <em>- sells things.</em></p>', '  <p>Read the <a href="d">documentation</a>.</p>', '</div>')).toEqual({ doc: 'Shop - sells things.', line: 3 });
  });
});

describe('a README of any size', () => {
  it('finds the definition of a link far below the paragraph', () => {
    const filler = 'A line of text.\n\n'.repeat(20_000);
    expect(readmeDescription(`# Shop\n\n[A small][s] shop of pens.\n\n${filler}[s]: https://example.com\n`)?.doc).toBe('A small shop of pens.');
  });

  it('is read in a moment, also when it is made to be slow', () => {
    const started = performance.now();
    for (const piece of ['**a ', '_a ', '`a', '<h1>', ':a', '[a](', '`a <']) readmeDescription(piece.repeat(60_000 / piece.length));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
