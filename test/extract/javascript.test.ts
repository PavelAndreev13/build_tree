/** What JavaScript has and TypeScript has not, on the shipped queries: CommonJS (docs/query-conventions.md, part 4). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { DefFlag, type Extractor, type FileFacts } from '../../src/core/types.ts';

let extractor: Extractor;
beforeAll(async () => {
  extractor = await createExtractor();
});
afterAll(() => extractor.dispose());

const parse = (...lines: string[]): Promise<FileFacts> => extractor.extract('javascript', `${lines.join('\n')}\n`);
/** `kind.tag sym l0-l1 | sig`, with a star for what is exported. */
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym}${d.flags & DefFlag.exported ? '*' : ''} ${d.l0}-${d.l1} | ${d.sig}`);

describe('CommonJS', () => {
  it('declares a function or a class by giving it to `exports`', async () => {
    const facts = await parse(
      '/** Shows one user. */', //                                 1
      'exports.show = async (req, res) => {', //                   2
      '  const user = find(req)', //                               3
      '}', //                                                      4
      'exports.list = function all(req) {}', //                    5
      'module.exports.Users = class U extends Base {', //          6
      '  first() {}', //                                           7
      '}', //                                                      8
      'exports.each = function* () {}', //                         9
      "exports.version = '1.0'", //                                10
      'other.show = function () {}', //                            11
      'if (test) { exports.reset = function () {} }', //           12
    );
    expect(outline(facts)).toEqual([
      'member.function show* 2-4 | exports.show = async (req, res)',
      'member.function list* 5-5 | exports.list = function all(req)',
      'type.class Users* 6-8 | module.exports.Users = class U extends Base',
      'member.method Users.first 7-7 | first()',
      'member.function each* 9-9 | exports.each = function* ()',
    ]);
    expect(facts.defs[0]!.doc).toBe('Shows one user.');
    expect(facts.defs[2]!.bases!.map((base) => base.name)).toEqual(['Base']);
  });

  it('takes `module.exports = …` for the default export', async () => {
    const named = await parse('module.exports = function create(options) {}');
    expect(outline(named)).toEqual(['member.function create* 1-1 | module.exports = function create(options)']);
    expect(named.exports).toEqual([{ name: 'default', local: 'create', line: 1 }]);

    const nameless = await parse('module.exports = class extends Base { run() {} }');
    expect(outline(nameless)).toEqual(['type.class default* 1-1 | module.exports = class extends Base', 'member.method default.run 1-1 | run()']);
    expect(nameless.defs[0]!.bases!.map((base) => base.name)).toEqual(['Base']);
    expect(nameless.exports).toEqual([]);

    expect(outline(await parse('module.exports = (a) => a'))).toEqual(['member.function default* 1-1 | module.exports = (a)']);
  });

  it('exports what is declared elsewhere in the file', async () => {
    const facts = await parse('class A {}', 'function b() {}', 'exports = module.exports = A', 'module.exports = { A, c: b, d() {}, e: 1 }', 'exports.f = b', 'module.exports.g = A', 'local.h = b');
    expect(facts.exports).toEqual([
      { name: 'default', local: 'A', line: 3 },
      { name: 'A', local: 'A', line: 4 },
      { name: 'c', local: 'b', line: 4 },
      { name: 'f', local: 'b', line: 5 },
      { name: 'g', local: 'A', line: 6 },
    ]);
    expect(facts.defs.map((d) => d.sym)).toEqual(['A', 'b']);
  });

  it('imports with a variable that holds nothing but `require(…)`', async () => {
    const facts = await parse("const fs = require('fs')", "const { join, resolve: absolute } = require('path')", "var debug = require('debug')('app'), a = require('a')");
    expect(facts.imports.map(({ spec, alias, names }) => [spec, alias, names])).toEqual([
      ['fs', 'fs', []],
      ['path', undefined, [{ name: 'join' }, { name: 'resolve', alias: 'absolute' }]],
      ['debug', undefined, []],
      ['a', 'a', []],
    ]);
    expect(facts.defs.map((d) => d.sig)).toEqual(['var debug']);
  });
});
