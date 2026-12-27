import { describe, expect, it } from 'vitest';
import { dirMatcher } from '../../src/core/manifests/glob.ts';

const DIRS = ['', 'a', 'packages', 'packages/x', 'packages/x/test', 'packages/y-app', 'packages/.hidden', 'apps/web'];
const match = (pattern: string): string[] => DIRS.filter(dirMatcher(pattern));

describe('dirMatcher', () => {
  it('matches a literal directory only', () => {
    expect(match('packages/x')).toEqual(['packages/x']);
  });

  it('ignores a leading "./" and a trailing "/"', () => {
    expect(match('./packages/x/')).toEqual(['packages/x']);
    expect(match('.')).toEqual(['']);
  });

  it('matches one level with "*"', () => {
    expect(match('packages/*')).toEqual(['packages/x', 'packages/y-app']);
    expect(match('*/web')).toEqual(['apps/web']);
  });

  it('matches "*" inside a segment', () => {
    expect(match('packages/*-app')).toEqual(['packages/y-app']);
    expect(match('a*')).toEqual(['a']);
  });

  it('matches any depth, including none, with "**"', () => {
    expect(match('packages/**')).toEqual(['packages', 'packages/x', 'packages/x/test', 'packages/y-app']);
    expect(match('**/test')).toEqual(['packages/x/test']);
    expect(match('packages/**/test')).toEqual(['packages/x/test']);
  });

  it('matches one character with "?"', () => {
    expect(match('packages/?')).toEqual(['packages/x']);
    expect(match('?')).toEqual(['a']);
  });

  it('lets a wildcard reach a hidden directory only when the segment starts with a dot', () => {
    expect(match('packages/.*')).toEqual(['packages/.hidden']);
  });

  it('reads every other character literally', () => {
    expect(['a+b', 'aab'].filter(dirMatcher('a+b'))).toEqual(['a+b']);
    expect(['(x)', 'x'].filter(dirMatcher('(x)'))).toEqual(['(x)']);
  });

  it('stays fast on a pattern with many wildcards', () => {
    const name = 'a'.repeat(5_000);
    expect(dirMatcher(`${'*a'.repeat(30)}*b`)(name)).toBe(false);
    expect(dirMatcher(`${'**/a/'.repeat(30)}b`)(Array<string>(500).fill('a').join('/'))).toBe(false);
  });

  it('expands brace alternatives, which may hold "/" and nest', () => {
    expect(match('packages/{x,y-app}')).toEqual(['packages/x', 'packages/y-app']);
    expect(match('{apps,packages}/*')).toEqual(['packages/x', 'packages/y-app', 'apps/web']);
    expect(match('{apps/web,a}')).toEqual(['a', 'apps/web']);
    expect(match('{apps/{web,admin},packages/{x,x/{test,docs}}}')).toEqual(['packages/x', 'packages/x/test', 'apps/web']);
    expect(match('packages/x{,/test}')).toEqual(['packages/x', 'packages/x/test']);
  });

  it('reads braces without a comma, and unpaired ones, literally', () => {
    expect(['{a}', 'a'].filter(dirMatcher('{a}'))).toEqual(['{a}']);
    expect(['{a,b', 'a', 'b'].filter(dirMatcher('{a,b'))).toEqual(['{a,b']);
    expect(['a}', 'a'].filter(dirMatcher('a}'))).toEqual(['a}']);
    expect(['{x}-a', '{x}-b', 'x-a'].filter(dirMatcher('{x}-{a,b}'))).toEqual(['{x}-a', '{x}-b']);
  });

  it('stays fast on braces that would expand without end', () => {
    expect(dirMatcher('{a,b}'.repeat(40))('a'.repeat(40))).toBe(false);
    expect(dirMatcher(`{${'a,'.repeat(100_000)}b}`)('a')).toBe(false);
    expect(dirMatcher('{'.repeat(100_000))('a')).toBe(false);
  });
});
