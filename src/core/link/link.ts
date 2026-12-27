import { symbolAddress } from '../address.ts';
import type { LanguageRegistry } from '../lang/registry.ts';
import { EdgeFlag } from '../types.ts';
import type { Binding, FileFacts, GraphSnapshot, ImportFact, ImportResolver, LinkedImport, ModuleFact, Provenance, RepoView } from '../types.ts';
import { compare } from './common.ts';
import { createDescriptions } from './descriptions.ts';
import { createGraph, moduleAddressOrNull, type Graph } from './graph.ts';
import { createNameResolver, type Locate, type PlacedBinding, type ResolvedName, type ResolveName } from './names.ts';
import { RESOLVERS } from './resolvers/index.ts';
import { unresolved } from './resolvers/unresolved.ts';

/**
 * Build the graph of the whole repository from the facts of its files.
 * Pure: equal arguments give an equal snapshot, whatever order the maps and lists of `repo` are in.
 * Every address in an edge is the address of a node of the same snapshot.
 */
export function linkRepo(
  repo: RepoView,
  registry: LanguageRegistry,
  resolvers: Readonly<Record<string, ImportResolver>> = RESOLVERS,
): GraphSnapshot {
  const graph = createGraph(repo, createDescriptions(repo, registry));
  const ecosystemOf = prepareResolvers(repo, registry, resolvers, graph);
  const files = [...repo.files].sort(([a], [b]) => compare(a, b));

  // The imports of all files come first: a name may lead through what another file imports.
  const bindings = new Map(files.map(([path, facts]) => [path, linkImports(graph, ecosystemOf(facts.lang), path, facts)]));

  const resolveName = createNameResolver(repo, registry, bindings, (lang) => ecosystemOf(lang).locate);
  for (const [path, facts] of files) linkNames(graph, resolveName, path, facts);
  for (const module of repo.modules) if (repo.files.has(module.manifest)) linkDependencies(graph, module);
  return graph.snapshot();
}

/** What the linker asks the resolver of a language. */
interface Ecosystem {
  link(from: string, imp: ImportFact): LinkedImport;
  locate?: Locate;
}

/** Gives every language its resolver, which is prepared when it is needed for the first time. */
function prepareResolvers(
  repo: RepoView,
  registry: LanguageRegistry,
  resolvers: Readonly<Record<string, ImportResolver>>,
  graph: Graph,
): (lang: string) => Ecosystem {
  const prepared = new Map<string, Ecosystem>();

  function prepare(id: string): Ecosystem {
    const resolver = Object.hasOwn(resolvers, id) ? resolvers[id] : undefined;
    if (!resolver) return { link: (_from, imp) => unresolved(imp) };
    const state = resolver.prepare(repo);
    const link: Ecosystem['link'] = (from, imp) => resolver.link(from, imp, repo, state);
    if (!resolver.locate) return { link };
    return {
      link,
      locate(from, name, line) {
        const found = resolver.locate!(from, name, line, repo, state);
        const to = found && graph.settle(found.to);
        return to && to.t !== 'none' ? { to, prov: found.prov } : null;
      },
    };
  }

  return (lang) => {
    const id = registry.languages.get(lang)?.resolver ?? '';
    let ecosystem = prepared.get(id);
    if (!ecosystem) prepared.set(id, (ecosystem = prepare(id)));
    return ecosystem;
  };
}

/** Add the edges of what a file imports. Returns the names that its imports bind in it, with targets that exist. */
function linkImports(graph: Graph, { link }: Ecosystem, path: string, { imports }: FileFacts): PlacedBinding[] {
  const src = graph.addressOfFile(path);
  return imports.flatMap((imp) => {
    const { targets, bindings } = link(path, imp);
    for (const target of targets) {
      const to = graph.settle(target.to);
      if (to.t === 'file' && to.path === path) continue;
      const isLost = to.t === 'none';
      graph.addEdge(path, to, {
        src,
        kind: 'imports',
        prov: isLost && target.to.t !== 'none' ? 'syntax' : target.prov,
        line: imp.line,
        flags: imp.flags | (target.flags ?? 0),
        detail: target.detail || (isLost ? imp.spec : ''),
      });
    }
    // An import inside a function body binds names of that function and not of the file, unless the resolver knows better.
    const lasting = imp.flags & EdgeFlag.lazy ? bindings.filter(({ reach }) => reach !== undefined) : bindings;
    return lasting.map((binding) => ({ ...settleBinding(graph, binding), line: imp.line }));
  });
}

/** Of a symbol that does not exist only the file is left, the place that should have had it. */
function settleBinding(graph: Graph, binding: Binding): Binding {
  const to = graph.settle(binding.to);
  return binding.to.t === 'sym' && to.t === 'file' ? { ...binding, to, partial: true } : { ...binding, to };
}

/** Add the edges of the names that a file uses: base types, extended types and references. */
function linkNames(graph: Graph, resolveName: ResolveName, path: string, { defs, refs }: FileFacts): void {
  const file = graph.addressOfFile(path);
  for (const def of defs) {
    const src = symbolAddress(file, def.sym);
    for (const { name, rel, line } of def.bases ?? []) {
      // `class Client(Client)` extends the imported namesake: a declaration is never its own base.
      const found = resolveName(path, name, { from: def.parent, line, self: def });
      const edge = { src, kind: rel, line, flags: 0 };
      if (found) graph.addEdge(path, found.to, { ...edge, prov: certaintyOf(found), detail: '' });
      else graph.addEdge(path, { t: 'none' }, { ...edge, prov: 'syntax', detail: name });
    }
    if (def.kind === 'ext') {
      const found = resolveName(path, def.name, { from: def.parent, line: def.l0, accept: (_file, { kind }) => kind === 'type', self: def });
      // A package may answer to the name too, but only a type can be extended.
      if (!found || found.to.t === 'module') continue;
      graph.addEdge(path, found.to, { src, kind: 'extends', prov: certaintyOf(found), line: def.l0, flags: 0, detail: '' });
    }
  }
  for (const { name, qual, from, line } of refs) {
    const found = resolveName(path, qual === undefined ? name : `${qual}.${name}`, { from, line });
    if (!found) continue;
    const holder = defs[from];
    const src = holder ? symbolAddress(file, holder.sym) : file;
    if (graph.areNested(src, graph.addressOf(found.to, path)!)) continue;
    graph.addEdge(path, found.to, { src, kind: 'uses', prov: 'heuristic', line, flags: 0, detail: '' });
  }
}

/** No type is a file or a directory: that is only the place where the type must be. */
const certaintyOf = ({ to, prov }: ResolvedName): Provenance => (to.t === 'file' || to.t === 'dir' ? 'heuristic' : prov);

/** Add the edges of the dependencies that the manifest of a module declares. The manifest is their only evidence. */
function linkDependencies(graph: Graph, { name, eco, manifest, deps }: ModuleFact): void {
  const src = moduleAddressOrNull(name);
  if (src === null) return;
  for (const dep of deps) {
    const to = graph.settle({ t: 'module', name: dep, eco });
    if (to.t !== 'none') graph.addEdge(manifest, to, { src, kind: 'depends', prov: 'manifest', line: 0, flags: 0, detail: '' });
  }
}
