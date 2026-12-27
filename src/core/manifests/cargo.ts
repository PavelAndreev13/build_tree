import { posix } from 'node:path';
import type { Description, ModuleFact } from '../types.ts';
import { dirMatcher } from './glob.ts';
import { description, type ManifestReader } from './reader.ts';
import { isTable, lineOfKey, parseToml, type TomlTable, type TomlValue } from './toml.ts';

const DEPENDENCY_TABLES = ['dependencies', 'dev-dependencies', 'build-dependencies'];

interface Workspace {
  root: string;
  manifest: string;
  /** [workspace.package]: values that packages inherit with `workspace = true`. */
  common: TomlTable | undefined;
  excluded: ((dir: string) => boolean)[];
  /** Repo-relative directories that "members" names without a glob: cargo keeps these whatever "exclude" says. */
  listed: ReadonlySet<string>;
  /** [workspace.dependencies]: where a dependency inherited with `workspace = true` may be renamed. */
  shared: TomlTable | undefined;
}

/**
 * Every Cargo.toml that names a package, except those in a directory an enclosing workspace excludes without also
 * listing it literally in "members". A package whose own manifest has a [workspace] table (the usual cargo-fuzz layout)
 * is a workspace of its own to cargo, so no outer "exclude" hides it.
 */
export const readCargoModules: ManifestReader = (files, readText) => {
  const manifests: { dir: string; path: string; toml: TomlTable }[] = [];
  for (const path of files.keys()) {
    if (path !== 'Cargo.toml' && !path.endsWith('/Cargo.toml')) continue;
    const text = readText(path);
    const toml = text === null ? null : parseToml(text);
    if (toml) manifests.push({ dir: path.slice(0, Math.max(path.lastIndexOf('/'), 0)), path, toml });
  }

  const workspaces: Workspace[] = manifests.flatMap(({ dir, path, toml }) => {
    const workspace = toml['workspace'];
    if (!isTable(workspace)) return [];
    const exclude = Array.isArray(workspace['exclude']) ? workspace['exclude'] : [];
    const excluded = exclude.filter((entry) => typeof entry === 'string').map(dirMatcher);
    const members = Array.isArray(workspace['members']) ? workspace['members'] : [];
    const literal = members.filter((entry) => typeof entry === 'string').filter((entry) => !/[*?[]/.test(entry));
    const listed = new Set(literal.map((entry) => posix.join(dir, entry).replace(/\/$/, '')));
    const shared = isTable(workspace['dependencies']) ? workspace['dependencies'] : undefined;
    const common = isTable(workspace['package']) ? workspace['package'] : undefined;
    return [{ root: dir, manifest: path, common, excluded, listed, shared }];
  });

  const modules: ModuleFact[] = [];
  for (const { dir, path, toml } of manifests) {
    const about = isTable(toml['package']) ? toml['package'] : undefined;
    const name = about?.['name'];
    if (!isName(name)) continue;
    // Outermost first, so that the last one is the nearest.
    const enclosing = workspaces
      .filter((workspace) => workspace.root === '' || dir === workspace.root || dir.startsWith(`${workspace.root}/`))
      .sort((a, b) => a.root.length - b.root.length);
    if (!isTable(toml['workspace']) && enclosing.some((workspace) => isExcluded(dir, workspace))) continue;
    const nearest = enclosing.at(-1);
    modules.push({ name, root: dir, eco: 'cargo', manifest: path, deps: dependencies(toml, nearest?.shared), ...descriptionOf(about!, path, nearest) });
  }
  return modules;
};

/** A name becomes an address, which can hold neither an empty string nor an unpaired surrogate. */
const isName = (value: unknown): value is string => typeof value === 'string' && value !== '' && !/\p{Cs}/u.test(value);

/** An entry of `exclude` covers the directory it names and everything below it. */
function isExcluded(dir: string, workspace: Workspace): boolean {
  if (workspace.listed.has(dir)) return false;
  const below = dir === workspace.root ? [] : dir.slice(workspace.root === '' ? 0 : workspace.root.length + 1).split('/');
  return below.some((_, i) => workspace.excluded.some((matches) => matches(below.slice(0, i + 1).join('/'))));
}

function descriptionOf(about: TomlTable, manifest: string, workspace: Workspace | undefined): { doc?: Description } {
  const own = about['description'];
  if (!isTable(own)) return description(own, manifest, lineOfKey(about, 'description'));
  const common = own['workspace'] === true ? workspace?.common : undefined;
  return common ? description(common['description'], workspace!.manifest, lineOfKey(common, 'description')) : {};
}

function dependencies(toml: TomlTable, shared: TomlTable | undefined): string[] {
  const targets = isTable(toml['target']) ? Object.values(toml['target']).filter(isTable) : [];
  const names = [toml, ...targets].flatMap((scope) =>
    DEPENDENCY_TABLES.flatMap((key) => {
      const block = scope[key];
      return isTable(block) ? Object.entries(block).map(([alias, spec]) => packageName(alias, spec, shared)) : [];
    }),
  );
  return [...new Set(names.filter(isName))].sort();
}

/** The key is a local alias when the entry, or the workspace entry it inherits, says `package = "..."`. */
function packageName(alias: string, spec: TomlValue, shared: TomlTable | undefined): string {
  const source = isTable(spec) && spec['workspace'] === true ? shared?.[alias] : spec;
  const real = isTable(source) ? source['package'] : undefined;
  return isName(real) ? real : alias;
}
