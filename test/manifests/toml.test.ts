import { describe, expect, it } from 'vitest';
import { parseToml } from '../../src/core/manifests/toml.ts';

describe('parseToml', () => {
  it('reads top-level keys and tables', () => {
    expect(parseToml('a = "1"\n[t]\nb = "2"\n[u.v]\nc = "3"\n')).toEqual({ a: '1', t: { b: '2' }, u: { v: { c: '3' } } });
  });

  it('reads quoted segments of a dotted table name as one segment each', () => {
    expect(parseToml(`[target.'cfg(target_os = "linux")'.dependencies]\nlibc = "0.2"\n[ a . "b.c" ]\n`)).toEqual({
      target: { 'cfg(target_os = "linux")': { dependencies: { libc: '0.2' } } },
      a: { 'b.c': {} },
    });
  });

  it('reads dotted and quoted keys', () => {
    expect(parseToml('serde.workspace = true\n"a b" . c = "d"\n')).toEqual({ serde: { workspace: true }, 'a b': { c: 'd' } });
  });

  it('decodes escapes in basic strings and keeps literal strings as written', () => {
    expect(parseToml(String.raw`a = "q\"\t\u0041\\"` + '\n' + String.raw`b = 'C:\n#x'`)).toEqual({ a: 'q"\tA\\', b: String.raw`C:\n#x` });
  });

  it('reads multi-line strings, so that their content is never taken for keys', () => {
    const text = 'a = """\nname = "no"\n[no]\n"""\nb = \'\'\'\nx\'\'\'\nc = """one \\\n    two"""\nd = """"q""""\n';
    expect(parseToml(text)).toEqual({ a: 'name = "no"\n[no]\n', b: 'x', c: 'one two', d: '"q"' });
  });

  it('reads arrays over several lines with comments and a trailing comma', () => {
    expect(parseToml('deps = [ # first\n  "a>=1", # ] not the end\n\n  "b[extra]",\n]\nempty = []\n')).toEqual({ deps: ['a>=1', 'b[extra]'], empty: [] });
  });

  it('reads inline tables, nested inside arrays too', () => {
    expect(parseToml('x = { version = "1", package = "real", features = ["a"] }\ny = [{ name = "n" }, {}]\n')).toEqual({
      x: { version: '1', package: 'real', features: ['a'] },
      y: [{ name: 'n' }, {}],
    });
  });

  it('reads booleans and numbers, and accepts dates without interpreting them', () => {
    expect(parseToml('a = true\nb = false\nc = 1_000\nd = -2.5e3\ne = 1979-05-27T07:32:00Z\nf = 1979-05-27 07:32:00\ng = 0xff\n')).toEqual({
      a: true, b: false, c: 1000, d: -2500, e: null, f: null, g: 255,
    });
  });

  it('collects arrays of tables and applies sub-tables to the last element', () => {
    expect(parseToml('[[bin]]\nname = "a"\n[[bin]]\nname = "b"\n[bin.extra]\nk = "v"\n')).toEqual({ bin: [{ name: 'a' }, { name: 'b', extra: { k: 'v' } }] });
  });

  it('accepts CRLF line ends and a byte order mark', () => {
    expect(parseToml('\uFEFF[t]\r\na = "1"\r\nb = [\r\n  "2",\r\n]\r\n')).toEqual({ t: { a: '1', b: ['2'] } });
  });

  it('treats __proto__ as an ordinary key', () => {
    const out = parseToml('[__proto__]\npolluted = "yes"\n');
    expect(Object.keys(out!)).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it.each([
    'a = ',
    'a = "open',
    'a = """open',
    'a = [ "x"',
    'a = { b = "1"',
    '[t',
    'just words',
    'a = bare',
    'a = "1" "2"',
    'a = "\\q"',
    'a = "1"\n[a]\n',
    `a = ${'['.repeat(100_000)}`,
  ])('returns null for text it cannot read: %s', (text) => {
    expect(parseToml(text)).toBeNull();
  });
});
