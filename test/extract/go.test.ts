/**
 * Go functions and methods without a body, on the shipped queries. Such a declaration only promises code that is
 * written elsewhere, in assembly: docs/query-conventions.md, 1.1 (flags), and the Go inventory of part 4.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { DefFlag, type Extractor, type FileFacts } from '../../src/core/types.ts';

let extractor: Extractor;
beforeAll(async () => {
  extractor = await createExtractor();
});
afterAll(() => extractor.dispose());

const go = (lines: string[]): Promise<FileFacts> => extractor.extract('go', lines.join('\n'));
/** `kind.tag sym l0-l1 | sig` for every declaration, in output order. */
const outline = (facts: FileFacts) => facts.defs.map((d) => `${d.kind}.${d.tag} ${d.sym} ${d.l0}-${d.l1} | ${d.sig}`);
const flagNames = (flags: number): string[] => Object.entries(DefFlag).filter(([, bit]) => (flags & bit) !== 0).map(([name]) => name);
/** `sym: flags` for every declaration that has a flag. */
const flagged = (facts: FileFacts) => facts.defs.filter((d) => d.flags !== 0).map((d) => `${d.sym}: ${flagNames(d.flags).join(' ')}`);

describe('go functions without a body', () => {
  it('marks a function without a body as bodiless', async () => {
    const facts = await go([
      'package clock', //                1
      '', //                             2
      'func nanotime() int64', //        3
      '',
    ]);
    expect(flagged(facts)).toEqual(['nanotime: bodiless']);
  });

  it('does not mark a function with a body', async () => {
    const facts = await go([
      'package clock', //                                1
      '', //                                             2
      'func now() int64 { return nanotime() }', //       3
      '', //                                             4
      'func since(start int64) int64 {', //              5
      '\treturn now() - start', //                       6
      '}', //                                            7
      '',
    ]);
    expect(facts.defs.map((d) => d.sym)).toEqual(['now', 'since']);
    expect(flagged(facts)).toEqual([]);
  });

  it('does not mark a function with an empty body', async () => {
    const facts = await go([
      'package clock', //          1
      '', //                       2
      'func reset() {}', //        3
      '', //                       4
      'func flush() {', //         5
      '}', //                      6
      '',
    ]);
    expect(facts.defs.map((d) => d.sym)).toEqual(['reset', 'flush']);
    expect(flagged(facts)).toEqual([]);
  });

  it('marks a generic function without a body', async () => {
    const facts = await go([
      'package slices', //                                    1
      '', //                                                  2
      'func Max[T any](in []T) T', //                         3
      '', //                                                  4
      'func Min[T any](in []T) (out T) { return }', //        5
      '',
    ]);
    expect(facts.defs.map((d) => d.sym)).toEqual(['Max', 'Min']);
    expect(flagged(facts)).toEqual(['Max: bodiless']);
  });

  it('takes the definition for the node when another declaration of the name has no body', async () => {
    const facts = await go([
      'package mathx', //                   1
      '', //                                2
      'func add(a, b int) int', //          3
      '', //                                4
      'func add(a, b int) int {', //        5
      '\treturn a + b', //                  6
      '}', //                               7
      '',
    ]);
    expect(outline(facts)).toEqual(['member.function add 5-7 | func add(a, b int) int']);
    expect(facts.defs[0]!.parts).toEqual([{ l0: 3, l1: 3, sig: 'func add(a, b int) int' }]);
    expect(flagged(facts)).toEqual([]);
  });

  it('marks the node when no declaration of the name has a body', async () => {
    const facts = await go([
      'package mathx', //                 1
      '', //                              2
      'func add(a, b int) int', //        3
      '', //                              4
      'func add(a, b int) int', //        5
      '',
    ]);
    expect(outline(facts)).toEqual(['member.function add 3-3 | func add(a, b int) int']);
    expect(facts.defs[0]!.parts).toEqual([{ l0: 5, l1: 5, sig: 'func add(a, b int) int' }]);
    expect(flagged(facts)).toEqual(['add: bodiless']);
  });

  it('keeps the signature, the lines and the documentation of a function without a body', async () => {
    const facts = await go([
      'package clock', //                                    1
      '', //                                                 2
      '// nanotime reads the monotonic clock.', //           3
      '// The assembly keeps no state.', //                  4
      'func nanotime(', //                                   5
      '\tbase *int64, // where the count starts', //         6
      ') (now int64, ok bool)', //                           7
      '', //                                                 8
      'var epoch int64', //                                  9
      '',
    ]);
    expect(outline(facts)).toEqual([
      'member.function nanotime 5-7 | func nanotime(base *int64) (now int64, ok bool)',
      'member.var epoch 9-9 | var epoch int64',
    ]);
    expect(facts.defs[0]!.doc).toBe('nanotime reads the monotonic clock. The assembly keeps no state.');
  });

  it('reads the documentation of a function without a body past its compiler directive', async () => {
    const facts = await go([
      'package runtime', //                                           1
      '', //                                                          2
      '// memmove copies n bytes; the areas may overlap.', //         3
      '//', //                                                        4
      '//go:noescape', //                                             5
      'func memmove(to, from unsafe.Pointer, n uintptr)', //          6
      '',
    ]);
    expect(outline(facts)).toEqual(['member.function memmove 6-6 | func memmove(to, from unsafe.Pointer, n uintptr)']);
    expect(facts.defs[0]!.doc).toBe('memmove copies n bytes; the areas may overlap.');
  });

  it('reads a function without a body once', async () => {
    const facts = await go([
      'package clock', //                                  1
      '', //                                               2
      'func nanotime() int64', //                          3
      'func walltime() (sec int64, nsec int32)', //        4
      '',
    ]);
    expect(outline(facts)).toEqual([
      'member.function nanotime 3-3 | func nanotime() int64',
      'member.function walltime 4-4 | func walltime() (sec int64, nsec int32)',
    ]);
    expect(facts.defs.map((d) => d.parts)).toEqual([undefined, undefined]);
  });
});

describe('go methods without a body', () => {
  it('marks a method without a body as bodiless, and not its neighbour with a body', async () => {
    const facts = await go([
      'package server', //                    1
      '', //                                  2
      'type Server struct{}', //              3
      '', //                                  4
      'func (s *Server) Halt()', //           5
      '', //                                  6
      'func (s *Server) Stop() {}', //        7
      '',
    ]);
    expect(facts.defs.map((d) => d.sym)).toEqual(['Server', 'Server.Halt', 'Server.Stop']);
    expect(flagged(facts)).toEqual(['Server.Halt: bodiless']);
  });

  it('marks a method without a body whose type is not in the file, and not the container made for it', async () => {
    const facts = await go([
      'package cache', //                         1
      '', //                                      2
      'func (c *Cache[K, V]) Len() int', //       3
      '',
    ]);
    expect(flagged(facts)).toEqual(['Cache: synthetic', 'Cache.Len: bodiless']);
  });

  it('keeps the owner, the signature, the lines and the documentation of a method without a body', async () => {
    const facts = await go([
      'package server', //                             1
      '', //                                           2
      'type Server struct{}', //                       3
      '', //                                           4
      '// Halt stops the server at once.', //          5
      'func (s *Server) Halt(', //                     6
      '\tcode int,', //                                7
      ') error', //                                    8
      '',
    ]);
    expect(outline(facts)).toEqual([
      'type.struct Server 3-3 | type Server struct',
      'member.method Server.Halt 6-8 | func (s *Server) Halt(code int) error',
    ]);
    expect(facts.defs.map((d) => d.doc)).toEqual([undefined, 'Halt stops the server at once.']);
    expect(facts.defs.map((d) => d.parts)).toEqual([undefined, undefined]);
  });
});
