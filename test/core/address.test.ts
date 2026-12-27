import { describe, expect, it } from 'vitest';
import {
  AddressError,
  decodeName,
  decodePath,
  encodeName,
  encodePath,
  encodeSymbolPath,
  moduleAddress,
  parentAddress,
  parseAddress,
  restAddress,
  symbolAddress,
} from '../../src/core/address.ts';

describe('encodePath', () => {
  it('keeps letters, digits, slash, dot, underscore, plus, at and minus as they are', () => {
    expect(encodePath('src/auth/session_v2.ts')).toBe('src/auth/session_v2.ts');
    expect(encodePath('Sources/App/Session+Logout.swift')).toBe('Sources/App/Session+Logout.swift');
    expect(encodePath('packages/@scope/a-b.ts')).toBe('packages/@scope/a-b.ts');
  });

  it('maps the empty path to the root address', () => {
    expect(encodePath('')).toBe('.');
  });

  it('percent-encodes characters a shell would interpret', () => {
    expect(encodePath('app/[id]/(group)/$x y&z.ts')).toBe('app/%5Bid%5D/%28group%29/%24x%20y%26z.ts');
    expect(encodePath('a#b:c%d')).toBe('a%23b%3Ac%25d');
  });

  it('encodes a leading at sign and a leading minus of the whole path', () => {
    expect(encodePath('@types/x.d.ts')).toBe('%40types/x.d.ts');
    expect(encodePath('-flag/a.ts')).toBe('%2Dflag/a.ts');
  });

  it('encodes a leading plus of any segment, because such segments are reserved for synthetic nodes', () => {
    expect(encodePath('src/+page.svelte')).toBe('src/%2Bpage.svelte');
    expect(encodePath('+layout.ts')).toBe('%2Blayout.ts');
  });

  it('keeps non-ASCII letters and emoji readable', () => {
    expect(encodePath('док/файл🙂.py')).toBe('док/файл🙂.py');
  });

  it('encodes non-ASCII separators and invisible format characters', () => {
    expect(encodePath('a\u00a0b\u200e.ts')).toBe('a%C2%A0b%E2%80%8E.ts');
  });

  it('rejects paths that are not normalized repo-relative POSIX paths', () => {
    for (const bad of ['/abs', 'a//b', 'a/../b', './a', 'a/', '.', '..', 'a/.']) {
      expect(() => encodePath(bad), bad).toThrow(AddressError);
    }
  });
});

describe('decodePath', () => {
  it('is the inverse of encodePath', () => {
    for (const path of ['', 'src/a.ts', 'app/[id]/(g)/$x y&z.ts', '@types/x.d.ts', '-f/a', 'src/+page.svelte', 'док/файл🙂.py', 'a\u00a0b.ts', 'a%b#c:d']) {
      expect(decodePath(encodePath(path)), path).toBe(path);
    }
  });

  it('accepts lowercase hex digits', () => {
    expect(decodePath('a%5bid%5d')).toBe('a[id]');
  });

  it('rejects malformed escapes, unescaped unsafe characters and symbol addresses', () => {
    for (const bad of ['a%2', 'a%zz', 'a b', 'a#b', '%FF', 'a.ts::B', '']) {
      expect(() => decodePath(bad), bad).toThrow(AddressError);
    }
  });
});

describe('encodeName', () => {
  it('keeps identifier characters and non-ASCII letters', () => {
    expect(encodeName('refresh_token2')).toBe('refresh_token2');
    expect(encodeName('имя')).toBe('имя');
  });

  it('encodes every character that has a meaning in a symbol path or in a shell', () => {
    expect(encodeName('$scope')).toBe('%24scope');
    expect(encodeName('#priv')).toBe('%23priv');
    expect(encodeName('operator+')).toBe('operator%2B');
    expect(encodeName('a.b')).toBe('a%2Eb');
    expect(encodeName('a/b')).toBe('a%2Fb');
    expect(encodeName('==')).toBe('%3D%3D');
    expect(encodeName('bar:baz:')).toBe('bar%3Abaz%3A');
  });

  it('round-trips through decodeName', () => {
    for (const name of ['refresh', '$scope', '#priv', 'operator+', 'a.b', '<=>', '[]', 'имя', 'bar:baz:']) {
      expect(decodeName(encodeName(name)), name).toBe(name);
    }
  });

  it('rejects an empty name', () => {
    expect(() => encodeName('')).toThrow(AddressError);
  });
});

describe('symbol addresses', () => {
  it('joins encoded segments with dots and appends overload suffixes', () => {
    expect(encodeSymbolPath([{ name: 'Session' }, { name: 'refresh', suffix: 'a1b2' }])).toBe('Session.refresh+a1b2');
    expect(encodeSymbolPath([{ name: 'Vec' }, { name: '+' }])).toBe('Vec.%2B');
  });

  it('separates the file from the symbol path with a double colon', () => {
    expect(symbolAddress('src/auth/session.ts', 'Session.refresh')).toBe('src/auth/session.ts::Session.refresh');
  });

  it('rejects a suffix that is not lowercase hex of at least four digits', () => {
    for (const suffix of ['a1b', 'A1B2', 'xyz1', '']) {
      expect(() => encodeSymbolPath([{ name: 'f', suffix }]), suffix).toThrow(AddressError);
    }
  });
});

describe('moduleAddress', () => {
  it('prefixes the module name with an at sign', () => {
    expect(moduleAddress('core')).toBe('@core');
    expect(moduleAddress('@hono/node-server')).toBe('@@hono/node-server');
    expect(moduleAddress('github.com/acme/kit')).toBe('@github.com/acme/kit');
  });

  it('encodes unsafe characters of the name', () => {
    expect(moduleAddress('my module')).toBe('@my%20module');
  });
});

describe('parseAddress', () => {
  it('parses the root', () => {
    expect(parseAddress('.')).toEqual({ kind: 'root' });
  });

  it('parses a path', () => {
    expect(parseAddress('app/%5Bid%5D/page.tsx')).toEqual({ kind: 'path', path: 'app/[id]/page.tsx' });
  });

  it('parses a module', () => {
    expect(parseAddress('@core')).toEqual({ kind: 'module', name: 'core' });
    expect(parseAddress('@@hono/node-server')).toEqual({ kind: 'module', name: '@hono/node-server' });
  });

  it('parses a symbol with its segments and suffixes', () => {
    expect(parseAddress('src/a.ts::Session.refresh+a1b2')).toEqual({
      kind: 'symbol',
      path: 'src/a.ts',
      segments: [{ name: 'Session' }, { name: 'refresh', suffix: 'a1b2' }],
    });
    expect(parseAddress('v.swift::Vec.%2B+0f3c9')).toEqual({
      kind: 'symbol',
      path: 'v.swift',
      segments: [{ name: 'Vec' }, { name: '+', suffix: '0f3c9' }],
    });
  });

  it('parses the card that stands for the collapsed rest of a directory', () => {
    expect(parseAddress('src/big/+rest')).toEqual({ kind: 'rest', path: 'src/big' });
    expect(parseAddress('+rest')).toEqual({ kind: 'rest', path: '' });
    expect(restAddress('src/big')).toBe('src/big/+rest');
    expect(restAddress('')).toBe('+rest');
  });

  it('rejects malformed addresses', () => {
    for (const bad of ['', 'a::', '::x', 'a::b::c', 'a::b..c', 'a::.b', '-x', 'a b', 'a#b', '@', 'a/+unknown', 'a::b+', 'a::b+XYZ1', './a', 'a//b']) {
      expect(() => parseAddress(bad), bad).toThrow(AddressError);
    }
  });
});

describe('parentAddress', () => {
  it('walks from a member up to the root', () => {
    expect(parentAddress('src/a.ts::Session.refresh+a1b2')).toBe('src/a.ts::Session');
    expect(parentAddress('src/a.ts::Session')).toBe('src/a.ts');
    expect(parentAddress('src/a.ts')).toBe('src');
    expect(parentAddress('src')).toBe('.');
    expect(parentAddress('.')).toBeNull();
  });

  it('puts modules and rest cards under their container', () => {
    expect(parentAddress('@core')).toBe('.');
    expect(parentAddress('src/big/+rest')).toBe('src/big');
    expect(parentAddress('+rest')).toBe('.');
  });
});
