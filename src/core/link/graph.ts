import { AddressError, encodePath, moduleAddress, ROOT_ADDRESS, symbolAddress } from '../address.ts';
import type { Description, EdgeRecord, GraphSnapshot, ModuleFact, NodeRecord, RepoView, Target } from '../types.ts';
import { compare, dirOf } from './common.ts';
import { fileDescription, type Descriptions } from './descriptions.ts';
import { indexModules } from './modules.ts';
import { isSurer } from './targets.ts';

/** The graph of a repository while it is built. It begins with a node for everything the repository contains. */
export interface Graph {
  /** The target itself, or the nearest thing that has a node: a missing symbol becomes its file, anything else 'none'. */
  settle(target: Target): Target;
  addressOfFile(path: string): string;
  /** Address of a settled target as the file `from` means it; null for 'none'. */
  addressOf(target: Target, from: string): string | null;
  /** Whether two addresses are the same, or one of the things contains the other. */
  areNested(a: string, b: string): boolean;
  /**
   * Record an edge to a settled target; `from` is the file that shows it. Of two edges that differ only in provenance the surer one stays.
   * An external package gets its node here, when the first edge points at it.
   */
  addEdge(from: string, target: Target, edge: Omit<EdgeRecord, 'dst' | 'file'>): void;
  snapshot(): GraphSnapshot;
}

export function createGraph(repo: RepoView, descriptions: Descriptions): Graph {
  const nodes = new Map<string, NodeRecord>();
  const edges = new Map<string, EdgeRecord>();
  const modules = indexModules(repo.modules);
  /** Modules that have a node. */
  const recorded: ModuleFact[] = [];
  /** Addresses of files and directories by path: a path that is not here has no node. */
  const fileAddr = new Map<string, string>();
  const dirAddr = new Map<string, string>([['', ROOT_ADDRESS]]);

  function addNode(node: Pick<NodeRecord, 'addr' | 'parent' | 'kind' | 'name'> & Partial<NodeRecord>): void {
    nodes.set(node.addr, { tag: '', sig: '', doc: '', docFile: null, docLine: null, l0: null, l1: null, loc: null, parts: null, ...node });
  }

  function addDir(path: string): string {
    const known = dirAddr.get(path);
    if (known !== undefined) return known;
    const parent = addDir(dirOf(path));
    const addr = encodePath(path);
    dirAddr.set(path, addr);
    addNode({ addr, parent, kind: 'dir', name: baseName(path), ...described(descriptions.ofDirectory(path)) });
    return addr;
  }

  addNode({ addr: ROOT_ADDRESS, parent: null, kind: 'repo', name: '.', ...described(descriptions.ofDirectory('')) });
  for (const dir of repo.dirs) addDir(dir);
  for (const [path, facts] of repo.files) {
    const { lang, loc, defs } = facts;
    const file = encodePath(path);
    fileAddr.set(path, file);
    addNode({ addr: file, parent: addDir(dirOf(path)), kind: 'file', tag: lang, name: baseName(path), loc, ...fileDescription(path, facts) });
    for (const { sym, parent, kind, tag, name, sig, doc = '', l0, l1, parts } of defs) {
      const holder = defs[parent];
      addNode({
        addr: symbolAddress(file, sym), parent: holder ? symbolAddress(file, holder.sym) : file,
        kind, tag, name, sig, doc, l0, l1, parts: parts?.length ? parts : null,
      });
    }
  }
  for (const module of [...repo.modules].sort(compareModules)) {
    const addr = moduleAddressOrNull(module.name);
    // One name is one address, so of several modules with the same name only the first gets a node.
    if (addr === null || nodes.has(addr)) continue;
    recorded.push(module);
    addNode({ addr, parent: ROOT_ADDRESS, kind: 'module', tag: module.eco, name: module.name, ...described(descriptions.ofModule(module)) });
  }

  function settle(target: Target): Target {
    switch (target.t) {
      case 'sym': {
        const file = fileAddr.get(target.file);
        if (file === undefined) return { t: 'none' };
        return nodes.has(symbolAddress(file, target.sym)) ? target : { t: 'file', path: target.file };
      }
      case 'file':
        return fileAddr.has(target.path) ? target : { t: 'none' };
      case 'dir':
        return dirAddr.has(target.path) ? target : { t: 'none' };
      case 'module':
        return moduleAddressOrNull(target.name) === null ? { t: 'none' } : target;
      case 'none':
        return target;
    }
  }

  /** Where an edge to a settled target ends, and whether that is one of several modules that the name may mean. */
  function endOf(target: Target, from: string): { dst: string | null; isGuess: boolean } {
    const sure = (dst: string | null) => ({ dst, isGuess: false });
    switch (target.t) {
      case 'sym':
        return sure(symbolAddress(fileAddr.get(target.file)!, target.sym));
      case 'file':
        return sure(fileAddr.get(target.path)!);
      case 'dir':
        return sure(dirAddr.get(target.path)!);
      case 'module': {
        const own = modules.named(target.name, target.eco, from);
        return own ? { dst: moduleAddress(own.module.name), isGuess: own.isGuess } : sure(externalAddress(target.name, target.eco));
      }
      case 'none':
        return sure(null);
    }
  }

  /** An external package must not become the module of the repository that happens to have its name. */
  function externalAddress(name: string, eco = 'external'): string {
    const addr = moduleAddress(name);
    return nodes.get(addr)?.kind === 'module' ? moduleAddress(`${name}+${eco}`) : addr;
  }

  function contains(container: string, addr: string): boolean {
    for (let at: string | null | undefined = addr; at; at = nodes.get(at)?.parent) if (at === container) return true;
    return false;
  }

  return {
    settle,
    addressOfFile: (path) => fileAddr.get(path)!,
    addressOf: (target, from) => endOf(target, from).dst,
    areNested: (a, b) => contains(a, b) || contains(b, a),

    addEdge(from, target, { prov, ...edge }) {
      const { dst, isGuess } = endOf(target, from);
      if (target.t === 'module' && !nodes.has(dst!)) addNode({ addr: dst!, parent: ROOT_ADDRESS, kind: 'external', name: target.name });
      const added: EdgeRecord = { ...edge, prov: isGuess ? 'heuristic' : prov, dst, file: fileAddr.get(from)! };
      const key = [added.src, added.kind, dst ?? '', added.file, added.line, added.flags, added.detail].join('\0');
      const known = edges.get(key);
      if (!known || isSurer(added.prov, known.prov)) edges.set(key, added);
    },

    snapshot: () => ({
      nodes: [...nodes.values()].sort((a, b) => compare(a.addr, b.addr)),
      edges: [...edges.values()].sort(compareEdges),
      modules: recorded,
    }),
  };
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const described = (found: Description | null): Partial<NodeRecord> => (found ? { doc: found.text, docFile: encodePath(found.file), docLine: found.line } : {});

/** Names come from manifests and source text, so a name no address can hold is possible; it yields null. */
export function moduleAddressOrNull(name: string): string | null {
  try {
    return moduleAddress(name);
  } catch (error) {
    if (error instanceof AddressError) return null;
    throw error;
  }
}

const compareModules = (a: ModuleFact, b: ModuleFact): number =>
  compare(a.name, b.name) || compare(a.root, b.root) || compare(a.manifest, b.manifest) || compare(a.eco, b.eco);

/** A null target sorts first, as NULL does in SQLite. */
function compareEdges(a: EdgeRecord, b: EdgeRecord): number {
  return (
    compare(a.src, b.src) ||
    compare(a.kind, b.kind) ||
    (a.dst === null || b.dst === null ? Number(b.dst === null) - Number(a.dst === null) : compare(a.dst, b.dst)) ||
    compare(a.file, b.file) ||
    compare(a.line, b.line) ||
    compare(a.flags, b.flags) ||
    compare(a.detail, b.detail)
  );
}
