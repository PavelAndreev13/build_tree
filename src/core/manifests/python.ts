import type { ModuleFact } from '../types.ts';
import { description, type ManifestReader } from './reader.ts';
import { isTable, lineOfKey, parseToml, type TomlTable } from './toml.ts';

/** What one manifest says: the name and the description it gives, if any, and the dependencies it declares. */
interface Declared {
  name?: string | undefined;
  about?: { text: unknown; line: number } | undefined;
  deps: string[];
}

/** In order of preference for the name and the description of a directory's module. */
const MANIFESTS: readonly [string, (text: string) => Declared][] = [
  ['pyproject.toml', readPyproject],
  ['setup.cfg', readSetupCfg],
  ['setup.py', readSetupPy],
];

/** One module per directory that has a manifest with a name; its dependencies are those of all manifests there. */
export const readPythonModules: ManifestReader = (files, readText) => {
  const dirs = new Set<string>();
  for (const path of files.keys()) {
    const slash = path.lastIndexOf('/');
    if (MANIFESTS.some(([file]) => file === path.slice(slash + 1))) dirs.add(path.slice(0, Math.max(slash, 0)));
  }

  const modules: ModuleFact[] = [];
  for (const root of dirs) {
    let named: { name: string; manifest: string } | undefined;
    let about: Pick<ModuleFact, 'doc'> = {};
    const deps = new Set<string>();
    for (const [file, parse] of MANIFESTS) {
      const manifest = root === '' ? file : `${root}/${file}`;
      const text = files.has(manifest) ? readText(manifest) : null;
      if (text === null) continue;
      const declared = parse(text.replace(/^\uFEFF/, ''));
      for (const dep of declared.deps) deps.add(dep);
      if (!named && isName(declared.name)) named = { name: declared.name, manifest };
      if (!about.doc && declared.about) about = description(declared.about.text, manifest, declared.about.line);
    }
    if (named) modules.push({ name: named.name, root, eco: 'python', manifest: named.manifest, deps: [...deps].sort(), ...about });
  }
  return modules;
};

/** A name becomes an address, which can hold neither an empty string nor an unpaired surrogate. */
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '' && !/\p{Cs}/u.test(value);

/** The project name of a requirement: what precedes the version, extras, marker or URL. */
function requirementNames(requirements: readonly unknown[]): string[] {
  return requirements.flatMap((requirement) => {
    if (typeof requirement !== 'string') return [];
    const name = requirement.trim().split(/[<>=!~;[\s(@#]/, 1)[0];
    return isName(name) ? [name] : [];
  });
}

function readPyproject(text: string): Declared {
  const toml = parseToml(text);
  const project = isTable(toml?.['project']) ? toml['project'] : undefined;
  const tool = isTable(toml?.['tool']) ? toml['tool'] : undefined;
  const poetry = isTable(tool?.['poetry']) ? tool['poetry'] : undefined;
  const listed = project?.['dependencies'];
  const groups = isTable(poetry?.['group']) ? Object.values(poetry['group']).filter(isTable) : [];
  const deps = requirementNames(Array.isArray(listed) ? listed : []);
  // "dev-dependencies" is what Poetry had before dependency groups.
  for (const keyed of [...[poetry, ...groups].map((scope) => scope?.['dependencies']), poetry?.['dev-dependencies']]) {
    if (isTable(keyed)) deps.push(...Object.keys(keyed).filter((key) => key !== 'python' && isName(key)));
  }
  const name = [project?.['name'], poetry?.['name']].find(isName);
  const describing = [project, poetry].find((scope): scope is TomlTable => scope?.['description'] !== undefined);
  const about = describing && { text: describing['description'], line: lineOfKey(describing, 'description') };
  return { name, about, deps };
}

/** `name`, `description` of [metadata], `install_requires` of [options]; "attr:" and "file:" values need code or another file. */
function readSetupCfg(text: string): Declared {
  const values = iniValues(text);
  const literal = (key: string): string | undefined => {
    const value = values.get(key)?.lines.join('\n').trim();
    return value === undefined || /^(attr|file):/.test(value) ? undefined : value;
  };
  const requires = literal('options.install_requires') ?? '';
  return {
    name: literal('metadata.name'),
    about: { text: literal('metadata.description'), line: values.get('metadata.description')?.at ?? 1 },
    // As setuptools reads it: one requirement per line, or ";" between them when the value is a single line.
    deps: requirementNames(requires.split(requires.includes('\n') ? '\n' : ';')),
  };
}

/** Values of an INI file by "section.key" with the line of the key. Deeper indented lines continue the value above them. */
function iniValues(text: string): Map<string, { lines: string[]; at: number }> {
  const values = new Map<string, { lines: string[]; at: number }>();
  let section = '';
  let current: string[] | undefined;
  let keyIndent = 0;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const indent = line.length - line.trimStart().length;
    if (current && indent > keyIndent) {
      current.push(trimmed);
      continue;
    }
    current = undefined;
    const header = /^\[([^\]]+)\]/.exec(trimmed);
    if (header) {
      section = header[1]!;
      continue;
    }
    const pair = /^([^=:]+)[=:](.*)$/.exec(trimmed);
    if (!pair) continue;
    current = [pair[2]!.trim()];
    keyIndent = indent;
    values.set(`${section}.${pair[1]!.trim().toLowerCase().replaceAll('-', '_')}`, { lines: current, at: i + 1 });
  }
  return values;
}

/** A Python comment, or a string literal in any of its quotings. */
const PY_COMMENT_OR_STRING = /#[^\n]*|("""|''')(?:\\[\s\S]|[^\\])*?\1|(["'])(?:\\.|(?!\2)[^\\\n])*\2/g;

/**
 * Only literals written as arguments of setup() itself, `name="..."` and `description="..."`: the file is never run, and
 * a name deeper in the call (`Extension(name=...)`) is not the project's.
 */
function readSetupPy(text: string): Declared {
  const strings: { text: string; offset: number }[] = [];
  // Comments go and strings become "§<index>", so that brackets and "setup(" inside them cannot mislead the scan.
  const code = text.replaceAll('§', ' ').replace(PY_COMMENT_OR_STRING, (token: string, _triple, _quote, offset: number) => {
    if (token.startsWith('#')) return '';
    const quotes = token.startsWith(token[0]!.repeat(3)) ? 3 : 1;
    return `§${strings.push({ text: token.slice(quotes, -quotes), offset }) - 1}`;
  });
  for (const call of code.matchAll(/\bsetup\s*\((?<!\bdef\s+setup\s*\()/g)) {
    const args = topLevel(code, call.index + call[0].length);
    const literal = (key: string) => strings[Number(new RegExp(String.raw`(?:^|,)\s*${key}\s*=\s*[rRuU]?§(\d+)\s*(?=,|$)`).exec(args)?.[1])];
    const name = literal('name');
    if (!name) continue;
    const words = literal('description');
    const about = words && { text: unescaped(words.text), line: text.slice(0, words.offset).split('\n').length };
    return { name: name.text, about, deps: [] };
  }
  return { deps: [] };
}

/** The value of a string literal, as far as the escapes go that ordinary text needs. */
const unescaped = (literal: string): string => literal.replace(/\\(?:\r?\n|([\s\S]))/g, (_all, sign?: string) => (sign === 'n' || sign === 't' ? ' ' : (sign ?? '')));

/** The text of a call from just after its "(" to the matching ")", without the content of nested brackets. */
function topLevel(code: string, from: number): string {
  let depth = 0;
  let out = '';
  for (let at = from; at < code.length; at++) {
    const ch = code[at]!;
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) {
      if (depth === 0) return out;
      depth--;
    } else if (depth === 0) out += ch;
  }
  return '';
}
