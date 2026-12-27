import type { Binding, ImportFact, ImportResolver, LinkedImport, Provenance, RepoView, Target } from '../../types.ts';
import { EdgeFlag } from '../../types.ts';
import { unresolved } from './unresolved.ts';

const INIT = '__init__.py';
/** Re-export hops followed before giving up. */
const MAX_HOPS = 8;

interface State {
  /** Directories that hold a .py file, directly or below. */
  pyDirs: ReadonlySet<string>;
  /** Source roots every file searches: the repository root, src/ and each directory above a topmost package. */
  roots: readonly string[];
}

interface Module {
  /** The module's source, or null for a directory without __init__.py. */
  file: string | null;
  /** The directory that holds the submodules, or null for a plain module. */
  pkg: string | null;
}

interface Found {
  to: Target;
  prov: Provenance;
}

interface Specifier {
  /** Number of leading dots; 0 for an absolute import. */
  level: number;
  parts: string[];
}

const join = (dir: string, rest: string): string => (dir && rest ? `${dir}/${rest}` : dir || rest);
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function parseSpec(spec: string): Specifier {
  const rest = spec.replace(/^\.+/, '');
  return { level: spec.length - rest.length, parts: rest.split('.').filter(Boolean) };
}

const targetOf = (m: Module): Target => (m.file !== null ? { t: 'file', path: m.file } : { t: 'dir', path: m.pkg ?? '' });
const resolved = (to: Target): Found => ({ to, prov: 'resolved' });
const external = (name: string): Found => ({ to: { t: 'module', name, eco: 'python' }, prov: 'syntax' });

/** The directory above the topmost package that holds the file; the file's own directory outside any package. */
function ownRoot(path: string, repo: RepoView): string {
  let dir = parentOf(path);
  while (dir && repo.files.has(join(dir, INIT))) dir = parentOf(dir);
  return dir;
}

function sharedSegments(root: string, path: string): number {
  if (!root) return 0;
  const a = root.split('/');
  const b = parentOf(path).split('/');
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
}

/** The root of the importing file, then the others, those of the same project first. */
function searchRoots(from: string, repo: RepoView, state: State): string[] {
  const own = ownRoot(from, repo);
  const others = state.roots.filter((r) => r !== own);
  others.sort((a, b) => sharedSegments(b, from) - sharedSegments(a, from));
  return [own, ...others];
}

function fileModule(base: string, parts: string[], repo: RepoView): Module | null {
  const path = join(base, parts.join('/'));
  if (parts.length && repo.files.has(`${path}.py`)) return { file: `${path}.py`, pkg: null };
  const init = join(path, INIT);
  return repo.files.has(init) ? { file: init, pkg: path } : null;
}

function dirModule(base: string, parts: string[], state: State): Module | null {
  const path = join(base, parts.join('/'));
  return state.pyDirs.has(path) ? { file: null, pkg: path } : null;
}

function findModule(from: string, spec: Specifier, repo: RepoView, state: State): Module | null {
  const { level, parts } = spec;
  if (level > 0) {
    let base = parentOf(from);
    for (let i = 1; i < level; i++) {
      if (!base) return null;
      base = parentOf(base);
    }
    return fileModule(base, parts, repo) ?? dirModule(base, parts, state);
  }
  if (!parts.length) return null;
  const roots = searchRoots(from, repo, state);
  // A bare directory must not shadow a real module of the same name that a later root holds.
  for (const root of roots) {
    const hit = fileModule(root, parts, repo);
    if (hit) return hit;
  }
  for (const root of roots) {
    const hit = dirModule(root, parts, state);
    if (hit) return hit;
  }
  return null;
}

interface WholeImport {
  found: Found;
  /** The local name the statement introduces. */
  binding: Binding | null;
  /** Without an alias, `a.b`, `a.b.c`: each longer dotted prefix of the specifier that is a module of the repository. */
  dotted: Binding[];
}

/** `import a.b.c [as x]`: the deepest module found, and what the statement binds. */
function moduleImport(from: string, imp: ImportFact, repo: RepoView, state: State): WholeImport | null {
  const { level, parts } = parseSpec(imp.spec);
  const top = parts[0];
  if (level > 0 || top === undefined) return null;
  let depth = parts.length;
  let deepest: Module | null = null;
  for (; depth > 0; depth--) {
    deepest = findModule(from, { level, parts: parts.slice(0, depth) }, repo, state);
    if (deepest) break;
  }
  const found = deepest ? resolved(targetOf(deepest)) : external(top);
  if (imp.alias !== undefined) {
    // An alias names the whole module, so a parent of a missing module must not stand in for it.
    const whole = !deepest || depth === parts.length;
    return { found, binding: whole ? { local: imp.alias, to: found.to } : null, dotted: [] };
  }
  const pkg = findModule(from, { level, parts: [top] }, repo, state);
  const dotted: Binding[] = [];
  for (let end = 2; end <= depth; end++) {
    const prefix = parts.slice(0, end);
    const m = findModule(from, { level, parts: prefix }, repo, state);
    if (m) dotted.push({ local: prefix.join('.'), to: targetOf(m) });
  }
  return { found, binding: { local: top, to: pkg ? targetOf(pkg) : external(top).to }, dotted };
}

/** What `from <spec> import name` gets out of the module the specifier led to, or null when the name cannot be located. */
function member(from: string, spec: Specifier, m: Module, name: string, repo: RepoView, state: State, hops: number, seen: Set<string>): Found | null {
  if (m.pkg !== null) {
    let sub = fileModule(m.pkg, [name], repo) ?? dirModule(m.pkg, [name], state);
    // A directory without __init__.py may be split over several roots.
    if (!sub && m.file === null && spec.level === 0) {
      sub = findModule(from, { level: 0, parts: [...spec.parts, name] }, repo, state);
    }
    if (sub) return resolved(targetOf(sub));
  }
  if (m.file === null) return null;
  const defs = repo.files.get(m.file)?.defs.filter((d) => d.parent === -1 && d.name === name) ?? [];
  const def = defs[0];
  if (def) return { to: { t: 'sym', file: m.file, sym: def.sym }, prov: defs.length > 1 ? 'heuristic' : 'resolved' };
  return reexport(m.file, name, repo, state, hops, seen);
}

function fromName(from: string, spec: string, name: string, repo: RepoView, state: State, hops: number, seen: Set<string>): Found | null {
  const parsed = parseSpec(spec);
  const m = findModule(from, parsed, repo, state);
  if (m) return member(from, parsed, m, name, repo, state, hops, seen);
  const top = parsed.parts[0];
  return parsed.level === 0 && top !== undefined ? external(top) : null;
}

/** A name that `file` itself imports. The last statement wins, and explicit names win over star imports. */
function reexport(file: string, name: string, repo: RepoView, state: State, hops: number, seen: Set<string>): Found | null {
  const key = `${file}\0${name}`;
  if (hops >= MAX_HOPS || seen.has(key)) return null;
  seen.add(key);
  // An import inside a function binds nothing at module level.
  const imports = (repo.files.get(file)?.imports ?? []).filter((i) => !(i.flags & EdgeFlag.lazy)).reverse();
  for (const imp of imports) {
    if (imp.flags & EdgeFlag.star) continue;
    if (!imp.names.length) {
      const binding = moduleImport(file, imp, repo, state)?.binding;
      if (binding?.local === name) return { to: binding.to, prov: binding.to.t === 'module' ? 'syntax' : 'resolved' };
      continue;
    }
    for (const n of imp.names) {
      if ((n.alias ?? n.name) !== name) continue;
      const hit = fromName(file, imp.spec, n.name, repo, state, hops + 1, seen);
      if (hit) return hit;
    }
  }
  for (const imp of imports) {
    if (!(imp.flags & EdgeFlag.star)) continue;
    const spec = parseSpec(imp.spec);
    const m = findModule(file, spec, repo, state);
    const hit = m && member(file, spec, m, name, repo, state, hops + 1, seen);
    if (hit) return hit;
  }
  return null;
}

function prepare(repo: RepoView): State {
  const pyDirs = new Set<string>();
  const above = new Set<string>();
  for (const path of repo.files.keys()) {
    if (!path.endsWith('.py')) continue;
    for (let dir = parentOf(path); !pyDirs.has(dir); dir = parentOf(dir)) pyDirs.add(dir);
    // The directory of a loose script is a root for its neighbours only: elsewhere it would capture external names.
    if (repo.files.has(join(parentOf(path), INIT))) above.add(ownRoot(path, repo));
  }
  above.delete('');
  above.delete('src');
  return { pyDirs, roots: ['', 'src', ...[...above].sort()] };
}

function link(from: string, imp: ImportFact, repo: RepoView, state: State): LinkedImport {
  const { targets, bindings } = linkStatement(from, imp, repo, state);
  // What a function body imports is no name of the module, neither for the file itself nor for those who import from it.
  if (imp.flags & EdgeFlag.lazy) return { targets, bindings };
  return { targets, bindings: bindings.map((binding) => ({ ...binding, reach: 'both' })) };
}

function linkStatement(from: string, imp: ImportFact, repo: RepoView, state: State): LinkedImport {
  const star = (imp.flags & EdgeFlag.star) !== 0;
  if (!star && !imp.names.length) {
    const whole = moduleImport(from, imp, repo, state);
    if (!whole) return unresolved(imp);
    return { targets: [whole.found], bindings: whole.binding ? [whole.binding, ...whole.dotted] : [] };
  }

  const spec = parseSpec(imp.spec);
  const m = findModule(from, spec, repo, state);
  const top = spec.parts[0];
  const outside = !m && spec.level === 0 && top !== undefined ? external(top) : null;

  if (star) {
    if (m) return { targets: [resolved(targetOf(m))], bindings: [{ local: '*', to: targetOf(m) }] };
    return outside ? { targets: [outside], bindings: [] } : unresolved(imp);
  }

  const out: LinkedImport = { targets: [], bindings: [] };
  for (const n of imp.names) {
    const found = m ? (member(from, spec, m, n.name, repo, state, 0, new Set()) ?? resolved(targetOf(m))) : outside;
    if (!found) {
      out.targets.push(...unresolved(imp).targets);
      continue;
    }
    out.targets.push(found);
    out.bindings.push({ local: n.alias ?? n.name, to: found.to, ...(found.prov === 'heuristic' && { prov: found.prov }) });
  }
  return out;
}

export const pythonResolver: ImportResolver<State> = { id: 'python', prepare, link };
