/**
 * Data contracts of the index core. No behavior here.
 *
 * Pipeline:  discover -> extract (per file, pure) -> link (whole repo) -> store (diff by address)
 *
 *   DiscoveredFile[]  --extract-->  FileFacts per file  --link-->  GraphSnapshot  --store-->  SQLite
 *
 * Extraction never looks outside one file. Linking never looks at source text, only at FileFacts.
 * The store and the address codec never import the parser.
 */

// ---------------------------------------------------------------------------------------------------------------
// Vocabulary

export type NodeKind = 'repo' | 'module' | 'dir' | 'file' | 'type' | 'ext' | 'member' | 'external';
/** Kinds a source declaration can have. */
export type DefKind = 'type' | 'ext' | 'member';
/** "contains" is not an edge: it is the parent link of a node. */
export type EdgeKind = 'imports' | 'inherits' | 'conforms' | 'extends' | 'uses' | 'calls' | 'depends';
/**
 * syntax    — read directly from the source text, no lookup involved
 * resolved  — the target was found by a deterministic rule of the language or ecosystem
 * heuristic — the target was guessed (shown with "~")
 * manifest  — declared in a package manifest
 */
export type Provenance = 'syntax' | 'resolved' | 'heuristic' | 'manifest';

/** Bits of ImportFact.flags and EdgeRecord.flags. */
export const EdgeFlag = {
  /** Erased at run time: `import type`, imports under TYPE_CHECKING. */
  typeOnly: 1,
  /** Executed later than module load: inside a function body. */
  lazy: 2,
  /** The file re-exports what it imports: `export ... from`. */
  reexport: 4,
  /** `import()` / `require()` call rather than a declaration. */
  dynamic: 8,
  /** Brings in every name of the target: `import *`, `#include`. */
  star: 16,
} as const;

/** Bits of DefFact.flags. */
export const DefFlag = {
  /** Visible outside the file according to the language (best effort; unset means unknown). */
  exported: 1,
  /** A property accessor: getter, setter, deleter. */
  accessor: 2,
  /** A declaration without a body: prototype, overload signature, abstract or interface method. */
  bodiless: 4,
  /** Not written in the source: the container made for members that name their owner (Go receivers, `Foo::bar`). */
  synthetic: 8,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Facts: what one file says, independent of every other file

/** Bump when the meaning or shape of FileFacts changes: every file is then extracted again. */
export const FACTS_VERSION = 2;

/** One more place where the same node is declared: an overload signature, the setter of a property, another `impl` block. */
export interface Part {
  l0: number;
  l1: number;
  sig: string;
}

/** A base type exactly as the source names it, for example `Base`, `abc.ABC`, `Comparable<T>`. */
export interface BaseFact {
  name: string;
  rel: 'inherits' | 'conforms';
  line: number;
}

export interface DefFact {
  kind: DefKind;
  /** Finer label from the query: class, interface, function, method, field, ... (see docs/query-conventions.md). */
  tag: string;
  /** Name as written in the source. */
  name: string;
  /** Encoded symbol path inside the file, ready to follow "::" in an address: `Session.refresh+a1b2`. */
  sym: string;
  /** Index of the containing declaration in FileFacts.defs, or -1 when the file itself is the container. */
  parent: number;
  /** First and last line, 1-based, inclusive. */
  l0: number;
  l1: number;
  /** One-line signature; '' for synthetic containers. */
  sig: string;
  /** First paragraph of the documentation, if any. */
  doc?: string;
  bases?: BaseFact[];
  parts?: Part[];
  /** DefFlag bits. */
  flags: number;
}

/** One name bound by an import: `name` is what the target calls it, `alias` what this file calls it. */
export interface ImportName {
  /** Name in the target; 'default' for a default import, '*' for the whole module as a namespace. */
  name: string;
  alias?: string;
  typeOnly?: boolean;
}

export interface ImportFact {
  line: number;
  /** Module specifier as written, without quotes or angle brackets: `./a`, `..pkg.mod`, `fmt`, `crate::a::{B, c}`. */
  spec: string;
  /** Local name given to the module as a whole: `import numpy as np`, Go `import j "encoding/json"`. */
  alias?: string;
  names: ImportName[];
  /** EdgeFlag bits. */
  flags: number;
  /** Free label a query may attach, for example 'system' for `#include <x.h>` or 'mod' for Rust `mod x;`. */
  form?: string;
}

/** The file exports `name`, and it refers to the local top-level name `local`: `export { a as b }`, `export default a`. */
export interface ExportFact {
  name: string;
  local: string;
  line: number;
}

/** A reference to a type by name, kept only for languages that have a uses.scm. */
export interface RefFact {
  name: string;
  /** Qualifier written before the name: the package alias in Go `http.Client`. */
  qual?: string;
  line: number;
  /** Index of the innermost declaration that contains the reference, or -1. */
  from: number;
}

export interface FileFacts {
  v: number;
  /** Language id, or '' when no language claims the file. */
  lang: string;
  /** Number of lines. */
  loc: number;
  /** Number of ERROR and MISSING nodes in the syntax tree; 1 when the engine failed on the file. */
  errors: number;
  /** Why nothing was extracted, if nothing was: 'binary', 'too-large', 'parse-failed', 'extract-failed'. */
  note?: string;
  /** Package, namespace or module the file declares for itself: Java `package a.b;`, Go `package x`. */
  pkg?: string;
  /** What the file says about itself: the first paragraph of its head comment or docstring. */
  doc?: string;
  /** Line where that paragraph starts; present exactly when `doc` is. */
  docLine?: number;
  /** In document order; a parent always comes before its children. */
  defs: DefFact[];
  imports: ImportFact[];
  exports: ExportFact[];
  refs: RefFact[];
}

// ---------------------------------------------------------------------------------------------------------------
// Languages

/** Contents of queries/<id>/language.json. A language is data plus .scm files; it registers by existing. */
export interface LanguageSpec {
  id: string;
  /** Display name. */
  name: string;
  /** Lowercase file extensions with the dot. An extension may be listed by one language only ('.h' is sniffed). */
  extensions: string[];
  /**
   * Names of the files whose description is also that of their directory, the best first: `__init__.py`, `index.*`.
   * `*` stands for any characters but a dot.
   */
  entry?: string[];
  /** File name inside grammars/. */
  grammar: string;
  /** Directory under queries/ that holds the .scm files; defaults to the id (tsx reuses typescript). */
  queries?: string;
  /** Node types of comments. */
  comments: string[];
  /** Sibling node types that belong to the declaration that follows them and extend its range upward (Rust `attribute_item`). */
  attributes?: string[];
  /** Node types cut out of signatures in addition to comments: decorators, annotations, attributes. */
  sigSkip?: string[];
  /** 'before': the comment block directly above a declaration is its documentation. */
  docComments: 'before' | 'none';
  /** Beginnings of comments that document nothing and are passed over: with their sign (`#--`) or as their first words (`TODO`). */
  docIgnore?: string[];
  /** Regular expressions; what one matches in documentation is replaced by its first group, or by nothing: `\\{@link ([^}]*)\\}`. */
  docStrip?: string[];
  /**
   * Regular expressions with the meaning of `docStrip`, for what is written with a name and is no part of it: the
   * backticks of Kotlin, the `r#` of Rust. Applied to every name, and to import specifiers that are not expressions.
   */
  nameStrip?: string[];
  /**
   * Whether one name may stand for several things of one sort in one place, told apart by their signatures (Java, Kotlin,
   * C#, C++, Swift). Elsewhere all declarations of a name are one thing: branches of a condition, a class that is opened again.
   */
  overloads: boolean;
  /** Given with `overloads: true` and only then: whether declarations that are marked `bodiless` belong to the only definition of their name. */
  pairBodiless?: boolean;
  /** Tags that have names of their own: a protocol of Objective-C and a class of the same name are two things. */
  apart?: string[];
  /**
   * What is made up when a declaration names an owner `A::B` that the file does not have: a container with the last name (the
   * default: what stands before it may be namespaces), one with the whole path as its name, or one for every name.
   */
  ownerPath?: 'last' | 'whole' | 'nested';
  /** Node types that may stand above the comment that describes the file: `<?php`, a line with the interpreter. */
  preamble?: string[];
  /** Id of the import resolver, or '' when imports of this language stay unresolved. */
  resolver: string;
  /**
   * Which files see each other's top-level names without an import. 'file': none. 'dir': those of one directory that declare
   * the same `pkg`. 'package': those with the same `pkg` inside one module. 'module': those of one module. 'global': every file
   * of the repository; asked only after the star imports, because an import tells which namesake is meant.
   */
  scope: 'file' | 'dir' | 'package' | 'module' | 'global';
  /** Ecosystem of the modules that bound the scopes 'package' and 'module' (ModuleFact.eco). Modules of the ecosystem 'folder' always do. */
  ecosystem?: string;
  /** 'own': a base written in the body of a type sees the names of that body, but not those of the bodies around it (Python). Absent: all of them. */
  nesting?: 'own';
  /** Names may begin with namespaces that are not nodes (C++, C#): when the first segment is unknown, the last one is looked up alone, as a guess. */
  looseNames?: boolean;
  /** 'text': the top level of a file and the body of a type run from top to bottom (Python), so a base means what is made above its line. Absent: the order of the text says nothing. */
  order?: 'text';
  /** Files and the blocks of a namespace show to others only what is marked `exported` (JavaScript, TypeScript). Absent: everything. */
  exportsOnly?: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Discovery and extraction

export interface DiscoveredFile {
  /** Repo-relative POSIX path. */
  path: string;
  size: number;
  mtimeNs: bigint;
  /** Language id or ''. */
  lang: string;
}

/**
 * The parser, a grammar or the queries of a language cannot be loaded, so no file of that language can be extracted.
 * A run that meets this writes no index.
 */
export class EngineLoadError extends Error {}

export interface Extractor {
  /**
   * Facts of one file. Pure: the same language and text always give the same facts.
   * Never throws on bad source; a file that cannot be parsed yields facts with a note.
   * Rejects with an EngineLoadError when the language itself cannot be loaded.
   */
  extract(lang: string, source: string): Promise<FileFacts>;
  /** Changes whenever the grammar, the queries, the language.json or the engine change for this language. */
  version(lang: string): string;
  /** Free the parser and every loaded grammar. */
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------------------------
// Linking: facts of the whole repository -> nodes and edges

/** Words of the author and the place they stand at. */
export interface Description {
  text: string;
  /** Repo-relative path. */
  file: string;
  /** 1-based. */
  line: number;
}

export interface ModuleFact {
  name: string;
  /** Repo-relative directory, '' for the repository root. */
  root: string;
  /** The ecosystem whose manifest declares the module; 'folder': a directory that stands in for a module because no manifest declares any. */
  eco: 'npm' | 'python' | 'go' | 'cargo' | 'gradle' | 'swiftpm' | 'folder';
  /** Repo-relative path of the manifest that declares the module, '' for 'folder'. */
  manifest: string;
  /** Names of declared dependencies, as the manifest writes them. */
  deps: string[];
  /** What a manifest of the module says about it. */
  doc?: Description;
}

export type Target =
  /** A declaration: `file` is a repo-relative path, `sym` a DefFact.sym of that file. */
  | { t: 'sym'; file: string; sym: string }
  | { t: 'file'; path: string }
  /** A directory, for languages whose import unit is a package directory (Go). '' is the root. */
  | { t: 'dir'; path: string }
  /**
   * A module of this repository or an external package, under the name its ecosystem gives it.
   * It is a module of the repository only when one with this name and this ecosystem is declared; without `eco` it is external.
   */
  | { t: 'module'; name: string; eco?: string }
  /** Could not be resolved. */
  | { t: 'none' };

export interface LinkedTarget {
  to: Target;
  prov: Provenance;
  /** Extra EdgeFlag bits for this edge, added to the import's own flags. */
  flags?: number;
  /** Shown as evidence when the target is 'none': the specifier or name that was not found. */
  detail?: string;
}

/** A name an import introduces, for resolving base types and references later. */
export interface Binding {
  /** '*' means every name of the target. May have dots where the language writes them: Python's `import a.b`. */
  local: string;
  to: Target;
  /** How certain `to` is: an edge found through the binding is never more certain. Absent: 'resolved', for an external package 'syntax'. */
  prov?: Provenance;
  /**
   * Who can use the name: the file itself, only files that look into it (`export … from`), or both (Python, `pub use`, `#include`).
   * Absent: the file itself, and nobody when the import is lazy, because the name then belongs to a function body.
   */
  reach?: 'file' | 'importers' | 'both';
  /** The name was not found in `to`, which is only the place that should have it. A longer name is not looked up inside it. */
  partial?: true;
}

export interface LinkedImport {
  /** One entry per edge this import statement produces. */
  targets: LinkedTarget[];
  bindings: Binding[];
}

/** Read-only view of the repository that resolvers and the linker work from. */
export interface RepoView {
  /** Every discovered file by repo-relative path, including files of no language. */
  readonly files: ReadonlyMap<string, FileFacts>;
  /** Every directory that holds a discovered file, directly or below; '' is the root. */
  readonly dirs: ReadonlySet<string>;
  readonly modules: readonly ModuleFact[];
  /** Text of a discovered file (tsconfig.json, go.mod, ...), or null when it is not one. */
  readText(path: string): string | null;
}

/** Import resolution rules of one ecosystem. */
export interface ImportResolver<State = unknown> {
  readonly id: string;
  /** Build whatever lookup tables the resolver needs, once per linking run. */
  prepare(repo: RepoView): State;
  /** Resolve one import of the file `from`. Must not throw; what cannot be resolved is a target of kind 'none'. */
  link(from: string, imp: ImportFact, repo: RepoView, state: State): LinkedImport;
  /**
   * What a name written out in full means when its first segment is neither declared nor imported: `crate::store::Store`,
   * `java.util.List`. null: the name means nothing to the ecosystem, and nothing else is tried. Absent: the language has no such names.
   */
  locate?(from: string, name: string, line: number, repo: RepoView, state: State): LinkedTarget | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Graph: what the store holds

export interface NodeRecord {
  addr: string;
  /** Address of the containing node; null only for the root. */
  parent: string | null;
  kind: NodeKind;
  /** '' when the kind needs no finer label. */
  tag: string;
  name: string;
  sig: string;
  /** What the author says about it; '' when there is nothing. */
  doc: string;
  /** Address of the file that holds the description; null when it stands in the node's own file, or there is none. */
  docFile: string | null;
  /** Line of the description; null when there is none, and for a declaration, whose documentation stands right at it. */
  docLine: number | null;
  l0: number | null;
  l1: number | null;
  /** Lines of a file; null for everything else. */
  loc: number | null;
  parts: Part[] | null;
}

export interface EdgeRecord {
  /** Address of the source node. */
  src: string;
  /** Address of the target node, or null when the target was not resolved. */
  dst: string | null;
  kind: EdgeKind;
  prov: Provenance;
  /** Address of the file that holds the evidence. */
  file: string;
  line: number;
  /** EdgeFlag bits. */
  flags: number;
  /** '' or, for an unresolved target, the specifier or name as written. */
  detail: string;
}

export interface GraphSnapshot {
  nodes: NodeRecord[];
  edges: EdgeRecord[];
  modules: ModuleFact[];
}

// ---------------------------------------------------------------------------------------------------------------
// Store

export interface FileRow {
  path: string;
  size: number;
  mtimeNs: bigint;
  /** Content hash. */
  hash: string;
  lang: string;
  /**
   * Extractor.version(lang) that produced the stored facts; '' for files of no language. The facts are reused as
   * long as it stays the same, so a file that the engine failed on is stored with a version that no extractor has.
   */
  ver: string;
}

export interface ApplyStats {
  nodesAdded: number;
  nodesChanged: number;
  nodesRemoved: number;
  edgesAdded: number;
  edgesRemoved: number;
}

/** Canonical dump for tests and comparisons: sorted, addresses instead of row ids. */
export interface GraphDump {
  nodes: NodeRecord[];
  edges: EdgeRecord[];
}

/** The writing side of the index. One process at a time holds it (see src/core/lock.ts). */
export interface IndexStore {
  /** Rows of the files table by path. */
  fileRows(): Map<string, FileRow>;
  /** Insert or replace a file with its facts. */
  putFile(row: FileRow, facts: FileFacts): void;
  /** The file's content is unchanged but its size or time is not: update the row, keep the facts. */
  touchFile(path: string, size: number, mtimeNs: bigint): void;
  removeFile(path: string): void;
  /** Facts of every stored file by path. */
  allFacts(): Map<string, FileFacts>;
  /**
   * Make the stored graph equal to `graph`. Nodes are matched by address and keep their row id;
   * rows that did not change are not written.
   */
  applyGraph(graph: GraphSnapshot): ApplyStats;
  dump(): GraphDump;
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
  /** Run `fn` in one transaction. */
  transaction<T>(fn: () => T): T;
  close(): void;
}
