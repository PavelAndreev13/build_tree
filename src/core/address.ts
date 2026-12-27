/**
 * Address codec. One address names one node and is typed the same way in a shell, in a URL fragment and in JSON.
 *
 *   .                          the repository root
 *   src/auth/session.ts        a directory or a file: its repo-relative POSIX path
 *   src/a.ts::Session.refresh  a symbol: path, "::", then names joined with "."
 *   src/a.ts::f+a1b2           an overload: "+" and at least four lowercase hex digits
 *   @core, @@scope/pkg         a module or an external package: "@" and its name
 *   src/big/+rest              the card that stands for the collapsed rest of a directory
 *
 * Unescaped: Latin letters, digits, "/ . _ + @ -" and non-ASCII text. Everything else is %XX (UTF-8, uppercase hex).
 * Pure string code: no Node imports, so the web client can use it as is.
 */

export class AddressError extends Error {}

export interface SymbolSegment {
  /** The name as written in the source, not encoded. */
  name: string;
  /** Overload suffix without the plus sign: lowercase hex, at least four digits. */
  suffix?: string;
}

export type ParsedAddress =
  | { kind: 'root' }
  | { kind: 'path'; path: string }
  | { kind: 'rest'; path: string }
  | { kind: 'module'; name: string }
  | { kind: 'symbol'; path: string; segments: SymbolSegment[] };

export const SYMBOL_SEPARATOR = '::';
export const ROOT_ADDRESS = '.';
const REST_SEGMENT = '+rest';
const SUFFIX = /^[0-9a-f]{4,}$/;

/** ASCII characters that stay unescaped inside one path segment or a module name. */
const PATH_SAFE = /^[A-Za-z0-9._+@-]$/;
/** ASCII characters that stay unescaped inside one symbol name. "." "+" "/" are structure there, so they are not safe. */
const NAME_SAFE = /^[A-Za-z0-9_@-]$/;

/**
 * Non-ASCII characters that are escaped: spaces, line separators and invisible format characters.
 * The list is explicit, not a Unicode category, so that an address does not depend on the runtime's Unicode version.
 */
function isUnsafeNonAscii(cp: number): boolean {
  return (
    (cp >= 0x80 && cp <= 0xa0) ||
    cp === 0xad ||
    cp === 0x61c ||
    cp === 0x1680 ||
    cp === 0x180e ||
    (cp >= 0x2000 && cp <= 0x200f) ||
    (cp >= 0x2028 && cp <= 0x202f) ||
    (cp >= 0x205f && cp <= 0x206f) ||
    cp === 0x3000 ||
    cp === 0xfeff ||
    (cp >= 0xfff0 && cp <= 0xffff) ||
    (cp >= 0xe0000 && cp <= 0xe007f)
  );
}

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder('utf-8', { fatal: true });

function encodeText(text: string, safe: RegExp): string {
  if (/\p{Cs}/u.test(text)) throw new AddressError(`unpaired surrogate in ${JSON.stringify(text)}`);
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80 ? safe.test(ch) : !isUnsafeNonAscii(cp)) {
      out += ch;
    } else {
      for (const byte of utf8.encode(ch)) out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return out;
}

function decodeText(text: string, safe: RegExp, whole: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '%') {
      const bytes: number[] = [];
      while (text[i] === '%') {
        const hex = text.slice(i + 1, i + 3);
        if (!/^[0-9A-Fa-f]{2}$/.test(hex)) throw new AddressError(`bad escape in address ${JSON.stringify(whole)}`);
        bytes.push(parseInt(hex, 16));
        i += 3;
      }
      try {
        out += fromUtf8.decode(new Uint8Array(bytes));
      } catch {
        throw new AddressError(`escape is not valid UTF-8 in address ${JSON.stringify(whole)}`);
      }
      continue;
    }
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    if (cp < 0x80 ? !safe.test(ch) : isUnsafeNonAscii(cp) || (cp >= 0xd800 && cp <= 0xdfff)) {
      throw new AddressError(`character ${JSON.stringify(ch)} must be escaped in address ${JSON.stringify(whole)}`);
    }
    out += ch;
    i += ch.length;
  }
  return out;
}

function assertNormalizedPath(path: string, shown: string): void {
  if (path === '') return;
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..' || segment.includes('\0')) {
      throw new AddressError(`not a normalized repo-relative path: ${JSON.stringify(shown)}`);
    }
  }
}

/** Encode a repo-relative POSIX path. The empty path is the repository root. */
export function encodePath(path: string): string {
  if (path === '') return ROOT_ADDRESS;
  assertNormalizedPath(path, path);
  const encoded = path
    .split('/')
    .map((segment) => {
      const text = encodeText(segment, PATH_SAFE);
      return text.startsWith('+') ? '%2B' + text.slice(1) : text;
    })
    .join('/');
  if (encoded.startsWith('@')) return '%40' + encoded.slice(1);
  if (encoded.startsWith('-')) return '%2D' + encoded.slice(1);
  return encoded;
}

/** Decode the address of a directory or a file back to its repo-relative POSIX path. */
export function decodePath(addr: string): string {
  if (addr === ROOT_ADDRESS) return '';
  if (addr === '' || addr.startsWith('@') || addr.startsWith('-') || addr.includes(SYMBOL_SEPARATOR)) {
    throw new AddressError(`not a path address: ${JSON.stringify(addr)}`);
  }
  const segments = addr.split('/').map((segment) => {
    if (segment.startsWith('+')) throw new AddressError(`not a path address: ${JSON.stringify(addr)}`);
    const text = decodeText(segment, PATH_SAFE, addr);
    if (text.includes('/')) throw new AddressError(`escaped slash in address ${JSON.stringify(addr)}`);
    return text;
  });
  const path = segments.join('/');
  assertNormalizedPath(path, addr);
  return path;
}

/** Encode one symbol name, for example a type name or a method name. */
export function encodeName(name: string): string {
  if (name === '') throw new AddressError('empty symbol name');
  return encodeText(name, NAME_SAFE);
}

/** Decode one symbol name. */
export function decodeName(segment: string): string {
  if (segment === '') throw new AddressError('empty symbol name');
  return decodeText(segment, NAME_SAFE, segment);
}

/** Build the part of a symbol address that follows "::". */
export function encodeSymbolPath(segments: readonly SymbolSegment[]): string {
  if (segments.length === 0) throw new AddressError('empty symbol path');
  return segments
    .map(({ name, suffix }) => {
      if (suffix === undefined) return encodeName(name);
      if (!SUFFIX.test(suffix)) throw new AddressError(`bad overload suffix ${JSON.stringify(suffix)}`);
      return `${encodeName(name)}+${suffix}`;
    })
    .join('.');
}

/** Join the address of a file with an encoded symbol path. */
export function symbolAddress(pathAddr: string, sym: string): string {
  return `${pathAddr}${SYMBOL_SEPARATOR}${sym}`;
}

/** Address of a module or of an external package. */
export function moduleAddress(name: string): string {
  if (name === '') throw new AddressError('empty module name');
  return '@' + name.split('/').map((part) => encodeText(part, PATH_SAFE)).join('/');
}

/** Address of the card that stands for the collapsed rest of a directory. */
export function restAddress(dirPath: string): string {
  return dirPath === '' ? REST_SEGMENT : `${encodePath(dirPath)}/${REST_SEGMENT}`;
}

/** Parse any address. Throws AddressError when the text is not an address. */
export function parseAddress(addr: string): ParsedAddress {
  if (addr === '') throw new AddressError('empty address');
  if (addr === ROOT_ADDRESS) return { kind: 'root' };

  if (addr.startsWith('@')) {
    const raw = addr.slice(1);
    if (raw === '' || raw.includes(SYMBOL_SEPARATOR)) throw new AddressError(`bad module address ${JSON.stringify(addr)}`);
    const name = raw.split('/').map((part) => decodeText(part, PATH_SAFE, addr)).join('/');
    return { kind: 'module', name };
  }

  const at = addr.indexOf(SYMBOL_SEPARATOR);
  if (at >= 0) {
    const pathAddr = addr.slice(0, at);
    const sym = addr.slice(at + SYMBOL_SEPARATOR.length);
    if (pathAddr === '' || pathAddr === ROOT_ADDRESS || sym === '' || sym.includes(':')) {
      throw new AddressError(`bad symbol address ${JSON.stringify(addr)}`);
    }
    const segments = sym.split('.').map((part): SymbolSegment => {
      const plus = part.indexOf('+');
      if (plus < 0) return { name: decodeName(part) };
      const suffix = part.slice(plus + 1);
      if (!SUFFIX.test(suffix)) throw new AddressError(`bad overload suffix in address ${JSON.stringify(addr)}`);
      return { name: decodeName(part.slice(0, plus)), suffix };
    });
    return { kind: 'symbol', path: decodePath(pathAddr), segments };
  }

  const slash = addr.lastIndexOf('/');
  const last = addr.slice(slash + 1);
  if (last.startsWith('+')) {
    if (last !== REST_SEGMENT) throw new AddressError(`unknown synthetic segment in address ${JSON.stringify(addr)}`);
    return { kind: 'rest', path: slash < 0 ? '' : decodePath(addr.slice(0, slash)) };
  }
  return { kind: 'path', path: decodePath(addr) };
}

/** Address of the containing node, or null for the root. */
export function parentAddress(addr: string): string | null {
  const parsed = parseAddress(addr);
  switch (parsed.kind) {
    case 'root':
      return null;
    case 'module':
      return ROOT_ADDRESS;
    case 'rest':
      return encodePath(parsed.path);
    case 'path': {
      const slash = parsed.path.lastIndexOf('/');
      return slash < 0 ? ROOT_ADDRESS : encodePath(parsed.path.slice(0, slash));
    }
    case 'symbol': {
      const file = encodePath(parsed.path);
      return parsed.segments.length > 1 ? symbolAddress(file, encodeSymbolPath(parsed.segments.slice(0, -1))) : file;
    }
  }
}
