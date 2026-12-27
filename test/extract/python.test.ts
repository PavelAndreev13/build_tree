/** The Python inventory of docs/query-conventions.md, part 4, on the shipped queries. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { DefFlag, EdgeFlag, type Extractor, type FileFacts } from '../../src/core/types.ts';

let extractor: Extractor;
beforeAll(async () => {
  extractor = await createExtractor();
});
afterAll(() => extractor.dispose());

const python = (lines: string[]): Promise<FileFacts> => extractor.extract('python', lines.join('\n'));
/** `kind.tag sym l0-l1 | sig` for every declaration, in output order. */
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1} | ${d.sig}`);

describe('python structure', () => {
  it('reads classes, functions and methods', async () => {
    const facts = await python([
      'class A(B, metaclass=M):', //                               1
      '    def m(self):', //                                       2
      '        pass', //                                           3
      '', //                                                       4
      '    @staticmethod', //                                      5
      '    def s():', //                                           6
      '        pass', //                                           7
      '', //                                                       8
      '    @classmethod', //                                       9
      '    def c(cls): ...', //                                    10
      '', //                                                       11
      'async def fetch(url: str,', //                              12
      '                timeout: float = 1.0) -> bytes:', //        13
      '    return b""', //                                         14
      '', //                                                       15
      'def plain():', //                                           16
      '    pass', //                                               17
      '',
    ]);
    expect(outline(facts)).toEqual([
      'type.class A 1-10 | class A(B, metaclass=M)',
      'member.method A.m 2-3 | def m(self)',
      'member.method A.s 5-7 | def s()',
      'member.method A.c 9-10 | def c(cls)',
      'member.function fetch 12-14 | async def fetch(url: str, timeout: float = 1.0) -> bytes',
      'member.function plain 16-17 | def plain()',
    ]);
    expect(facts.defs[0]!.bases).toEqual([{ name: 'B', rel: 'inherits', line: 1 }]);
    expect(facts.errors).toBe(0);
    expect(facts.loc).toBe(17);
  });

  it('reads module variables and class fields, and only a plain name on the left', async () => {
    const facts = await python([
      'X = 1', //                   1
      'Y: int = 2', //              2
      'Z: int', //                  3
      'a.b = 3', //                 4
      'q[0] = 4', //                5
      'p, r = 1, 2', //             6
      'X += 1', //                  7
      '', //                        8
      'class C:', //                9
      '    field = 1', //           10
      '    typed: int = 2', //      11
      '    bare: str', //           12
      '    def m(self):', //        13
      '        self.y = 1', //      14
      '        local = 2', //       15
      '',
    ]);
    expect(outline(facts)).toEqual([
      'member.var X 1-1 | X',
      'member.var Y 2-2 | Y: int',
      'member.var Z 3-3 | Z: int',
      'type.class C 9-15 | class C',
      'member.field C.field 10-10 | field',
      'member.field C.typed 11-11 | typed: int',
      'member.field C.bare 12-12 | bare: str',
      'member.method C.m 13-15 | def m(self)',
    ]);
  });

  it('reads every plain name of a chained assignment, each with its own range', async () => {
    const facts = await python([
      'OK = SUCCESS = 0', //              1
      'a.b = C = D = (', //               2
      '    1,', //                        3
      ')', //                             4
      'class Exit:', //                   5
      '    clean = normal = OK', //       6
      '    if FLAG:', //                  7
      '        x = y = 1', //             8
      '',
    ]);
    expect(outline(facts)).toEqual([
      'member.var OK 1-1 | OK',
      'member.var SUCCESS 1-1 | SUCCESS',
      'member.var C 2-2 | C',
      'member.var D 2-4 | D',
      'type.class Exit 5-8 | class Exit',
      'member.field Exit.clean 6-6 | clean',
      'member.field Exit.normal 6-6 | normal',
      'member.field Exit.x 8-8 | x',
      'member.field Exit.y 8-8 | y',
    ]);
  });

  it('keeps definitions inside if, try and with at module and class level', async () => {
    const facts = await python([
      'try:', //                                        1
      '    import fast', //                             2
      'except ImportError:', //                         3
      '    fast = None', //                             4
      'if DEBUG:', //                                   5
      '    def log(msg): print(msg)', //                6
      'else:', //                                       7
      '    def log(msg): pass', //                      8
      'with open("x") as fh:', //                       9
      '    DATA = fh.read()', //                        10
      'class K:', //                                    11
      '    if TYPE_CHECKING:', //                       12
      '        def typed(self) -> int: ...', //         13
      '    if FLAG:', //                                14
      '        level = 1', //                           15
      '    else:', //                                   16
      '        level = 2', //                           17
      '',
    ]);
    expect(outline(facts)).toEqual([
      'member.var fast 4-4 | fast',
      'member.function log 6-6 | def log(msg)',
      'member.var DATA 10-10 | DATA',
      'type.class K 11-17 | class K',
      'member.method K.typed 13-13 | def typed(self) -> int',
      'member.field K.level 15-15 | level',
    ]);
    expect(facts.defs[1]!.parts).toEqual([{ l0: 8, l1: 8, sig: 'def log(msg)' }]);
    expect(facts.defs[5]!.parts).toEqual([{ l0: 17, l1: 17, sig: 'level' }]);
  });

  it('reads property accessors as one member.property', async () => {
    const facts = await python([
      'class Shape:', //                              1
      '    @property', //                             2
      '    def area(self) -> float:', //              3
      '        """Area of the shape."""', //          4
      '        return 1.0', //                        5
      '', //                                          6
      '    @area.setter', //                          7
      '    def area(self, value):', //                8
      '        pass', //                              9
      '',
    ]);
    expect(outline(facts)).toEqual(['type.class Shape 1-9 | class Shape', 'member.property Shape.area 2-5 | def area(self) -> float']);
    expect(facts.defs[1]).toMatchObject({ doc: 'Area of the shape.', parts: [{ l0: 7, l1: 9, sig: 'def area(self, value)' }] });
    expect(facts.defs[1]!.flags & DefFlag.accessor).toBe(DefFlag.accessor);
  });

  it('marks a function under @overload as bodiless', async () => {
    const facts = await python([
      'import typing', //                              1
      'from typing import overload', //                2
      'class P:', //                                   3
      '    @overload', //                              4
      '    def f(self, a: int) -> int: ...', //        5
      '    @typing.overload', //                       6
      '    def f(self, a: str) -> str: ...', //        7
      '    def g(self): ...', //                       8
      '',
    ]);
    expect(facts.defs.map((d) => d.sym)).toEqual(['P', 'P.f', 'P.g']);
    expect(facts.defs.map((d) => (d.flags & DefFlag.bodiless) !== 0)).toEqual([false, true, false]);
  });

  it('takes the documentation from the docstring, not from comments', async () => {
    const facts = await python([
      '# not documentation', //         1
      'class A:', //                    2
      '    """Doc of A."""', //         3
      '', //                            4
      '    # not documentation', //     5
      '    def m(self):', //            6
      '        r"""Raw doc."""', //     7
      '',
    ]);
    expect(facts.defs.map((d) => d.doc)).toEqual(['Doc of A.', 'Raw doc.']);
  });
});

describe('python imports', () => {
  it('reads every import form of the inventory', async () => {
    const facts = await python([
      'from __future__ import annotations', //     1
      'import a.b.c as d', //                      2
      'from ..pkg.mod import y', //                3
      'from .. import z', //                       4
      'from x import (', //                        5
      '    one,', //                               6
      '    two as three,', //                      7
      ')', //                                      8
      'import m, n as o', //                       9
      '',
    ]);
    expect(facts.imports).toEqual([
      { line: 1, spec: '__future__', names: [{ name: 'annotations' }], flags: 0 },
      { line: 2, spec: 'a.b.c', alias: 'd', names: [], flags: 0 },
      { line: 3, spec: '..pkg.mod', names: [{ name: 'y' }], flags: 0 },
      { line: 4, spec: '..', names: [{ name: 'z' }], flags: 0 },
      { line: 5, spec: 'x', names: [{ name: 'one' }, { name: 'two', alias: 'three' }], flags: 0 },
      { line: 9, spec: 'm', names: [], flags: 0 },
      { line: 9, spec: 'n', alias: 'o', names: [], flags: 0 },
    ]);
    expect(facts.exports).toEqual([]);
  });

  it('combines lazy and type-only when an import is under both', async () => {
    const facts = await python([
      'class A:', //                               1
      '    import in_class', //                    2
      '    def m(self):', //                       3
      '        if TYPE_CHECKING:', //              4
      '            from .t import T', //           5
      '        import late', //                    6
      '',
    ]);
    expect(facts.imports.map((i) => `${i.line} ${i.spec} ${i.flags}`)).toEqual([
      '2 in_class 0',
      `5 .t ${EdgeFlag.lazy | EdgeFlag.typeOnly}`,
      `6 late ${EdgeFlag.lazy}`,
    ]);
  });
});
