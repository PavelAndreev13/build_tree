/**
 * Reader for the part of TOML that manifests use: tables, arrays of tables, dotted and quoted keys, the four string
 * forms, arrays, inline tables, booleans, numbers and comments. Dates are accepted but not interpreted.
 */

/** null stands for a date or time. */
export type TomlValue = string | number | boolean | null | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

/** null when the text is not something this reader understands. */
export function parseToml(text: string): TomlTable | null {
  try {
    return new Reader(text).document();
  } catch {
    return null;
  }
}

/** Lines of the keys of every table that parseToml has made. */
const LINES = new WeakMap<TomlTable, Map<string, number>>();

/** Line where a key of a table stands; of a table that parseToml has made. */
export function lineOfKey(table: TomlTable, key: string): number {
  return LINES.get(table)?.get(key) ?? 1;
}

export function isTable(value: TomlValue | undefined): value is TomlTable {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Keys come from the file: without a prototype, "__proto__" and "constructor" are ordinary keys.
const table = (): TomlTable => Object.create(null) as TomlTable;

const BLANK = /[ \t]*/y;
const BLANK_LINES = /(?:[ \t\r\n]|#[^\n]*)*/y;
const LINE_END = /[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/y;
const BARE_KEY = /[A-Za-z0-9_-]+/y;
/** A date may hold one space, between the day and the time. */
const BARE_VALUE = /\d{4}-\d\d-\d\d \d\d:[0-9:.+Zz-]*|[A-Za-z0-9_+.:-]+/y;
const NUMBER = /^(?:[+-]?(?:\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|inf|nan)|0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+)$/;
const DATE_OR_TIME = /^(?:\d{4}-\d\d-\d\d(?:[Tt ][0-9:.+Zz-]*)?|\d\d:\d\d[0-9:.]*)$/;
const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };

class Reader {
  private readonly text: string;
  private pos = 0;
  /** How far lines were counted, and the line there. */
  private counted = 0;
  private lines = 1;

  constructor(text: string) {
    this.text = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  document(): TomlTable {
    const root = table();
    let current = root;
    for (;;) {
      this.match(BLANK_LINES);
      if (this.pos >= this.text.length) return root;
      if (this.eat('[[')) {
        const path = this.key();
        this.expect(']]');
        const last = path.pop()!;
        const parent = this.descend(root, path);
        const list = (parent[last] ??= []);
        if (!Array.isArray(list)) this.fail();
        current = table();
        list.push(current);
      } else if (this.eat('[')) {
        const path = this.key();
        this.expect(']');
        current = this.descend(root, path);
      } else {
        this.pair(current);
      }
      if (this.match(LINE_END) === null) this.fail();
    }
  }

  /** The table at `path`, creating what is missing. A step through an array of tables goes to its last element. */
  private descend(from: TomlTable, path: readonly string[]): TomlTable {
    let at = from;
    for (const part of path) {
      let next = (at[part] ??= table());
      if (Array.isArray(next)) next = next.at(-1)!;
      if (!isTable(next)) this.fail();
      at = next;
    }
    return at;
  }

  private pair(into: TomlTable): void {
    const line = this.line();
    const path = this.key();
    this.expect('=');
    this.match(BLANK);
    const last = path.pop()!;
    const owner = this.descend(into, path);
    owner[last] = this.value();
    const known = LINES.get(owner);
    if (known) known.set(last, line);
    else LINES.set(owner, new Map([[last, line]]));
  }

  /** The line at the present position. Reading only moves forward, so every character is looked at once. */
  private line(): number {
    for (; this.counted < this.pos; this.counted++) if (this.text[this.counted] === '\n') this.lines++;
    return this.lines;
  }

  private key(): string[] {
    const parts: string[] = [];
    do {
      this.match(BLANK);
      const quote = this.text[this.pos];
      const part = quote === '"' || quote === "'" ? this.string(quote) : this.match(BARE_KEY);
      if (part === null) this.fail();
      parts.push(part);
      this.match(BLANK);
    } while (this.eat('.'));
    return parts;
  }

  private value(): TomlValue {
    const first = this.text[this.pos];
    if (first === '"' || first === "'") {
      return this.text.startsWith(first.repeat(3), this.pos) ? this.multiline(first) : this.string(first);
    }
    if (this.eat('[')) {
      const list: TomlValue[] = [];
      this.items(']', () => list.push(this.value()));
      return list;
    }
    if (this.eat('{')) {
      const inline = table();
      this.items('}', () => this.pair(inline));
      return inline;
    }
    const bare = this.match(BARE_VALUE);
    if (bare === null) this.fail();
    if (bare === 'true' || bare === 'false') return bare === 'true';
    if (DATE_OR_TIME.test(bare)) return null;
    if (NUMBER.test(bare)) return Number(bare.replaceAll('_', ''));
    return this.fail();
  }

  private items(close: string, item: () => void): void {
    for (;;) {
      this.match(BLANK_LINES);
      if (this.eat(close)) return;
      item();
      this.match(BLANK_LINES);
      if (this.eat(close)) return;
      this.expect(',');
    }
  }

  private string(quote: string): string {
    this.pos++;
    let out = '';
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === undefined || ch === '\n') this.fail();
      this.pos++;
      if (ch === quote) return out;
      out += ch === '\\' && quote === '"' ? this.escape() : ch;
    }
  }

  private multiline(quote: string): string {
    const close = quote.repeat(3);
    this.pos += 3;
    this.match(/\r?\n/y);
    let out = '';
    for (;;) {
      if (this.text.startsWith(close, this.pos)) {
        // Up to two more quotes before the closing three belong to the string.
        let extra = 0;
        while (extra < 2 && this.text[this.pos + 3 + extra] === quote) extra++;
        this.pos += 3 + extra;
        return out + quote.repeat(extra);
      }
      const ch = this.text[this.pos];
      if (ch === undefined) this.fail();
      this.pos++;
      if (ch !== '\\' || quote !== '"') out += ch;
      else if (this.match(/[ \t]*\r?\n[ \t\r\n]*/y) === null) out += this.escape();
    }
  }

  /** The character named by the escape that starts after a backslash. */
  private escape(): string {
    const hex = this.match(/x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}/y);
    if (hex !== null) return String.fromCodePoint(parseInt(hex.slice(1), 16));
    const known = ESCAPES[this.text[this.pos++] ?? ''];
    return known ?? this.fail();
  }

  private match(pattern: RegExp): string | null {
    pattern.lastIndex = this.pos;
    const found = pattern.exec(this.text);
    if (found === null) return null;
    this.pos = pattern.lastIndex;
    return found[0];
  }

  private eat(token: string): boolean {
    if (!this.text.startsWith(token, this.pos)) return false;
    this.pos += token.length;
    return true;
  }

  private expect(token: string): void {
    if (!this.eat(token)) this.fail();
  }

  private fail(): never {
    throw new SyntaxError(`unreadable TOML at offset ${this.pos}`);
  }
}
