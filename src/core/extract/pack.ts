/**
 * A language as the engine uses it: the grammar, the compiled queries of queries/<id>/ and what language.json says.
 * Everything a query file can get wrong is reported here, once, with the language and the file in the message;
 * nothing is checked again while files are extracted.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { STRUCTURE_FILE, type LanguageRegistry } from '../lang/registry.ts';
import { capturesOf, isCrash, type Language, type ParseRuntime, type Query } from '../parse/runtime.ts';
import { EdgeFlag, EngineLoadError, type DefKind, type LanguageSpec } from '../types.ts';
import type { DocRules } from './doc-text.ts';
import type { Naming } from './entities.ts';

export type StructureRole =
  | { is: 'def'; kind: DefKind; tag: string }
  | { is: 'name' | 'statement' | 'local' | 'block' | 'body' | 'sigend' | 'owner' | 'base' | 'conforms' | 'doc' | 'package' | 'helper' };

/** What the `#set!` directives of one structure pattern say. */
export interface StructureSets {
  name?: string;
  exported: boolean;
  accessor: boolean;
  bodiless: boolean;
  static: boolean;
  hoisted: boolean;
}

export type ImportsRole = 'import' | 'spec' | 'alias' | 'binding' | 'name' | 'lazy' | 'typeonly' | 'export' | 'helper';

/** What the `#set!` directives of one imports pattern say. */
export interface ImportsSets {
  /** EdgeFlag bits; `typeOnly` belongs to the binding when the pattern captures one. */
  flags: number;
  /** The specifier of this pattern is an expression: its quotes are part of it. */
  verbatim: boolean;
  form?: string;
  name?: string;
  alias?: string;
}

export type UsesRole = 'ref' | 'qual' | 'helper';

export interface CompiledQuery<Role, Sets> {
  query: Query;
  /** Role of every capture name of the query. */
  roles: ReadonlyMap<string, Role>;
  /** By pattern index. */
  sets: readonly Sets[];
}

export interface LanguagePack {
  id: string;
  language: Language;
  comments: ReadonlySet<string>;
  attributes: ReadonlySet<string>;
  /** Node types that are cut out of signatures: comments and `sigSkip`. */
  skipped: readonly string[];
  docBefore: boolean;
  docRules: DocRules;
  /** What is no part of a name although it is written with it. */
  nameStrip: readonly RegExp[];
  naming: Naming;
  ownerPath: NonNullable<LanguageSpec['ownerPath']>;
  preamble: ReadonlySet<string>;
  structure: CompiledQuery<StructureRole, StructureSets>;
  imports: CompiledQuery<ImportsRole, ImportsSets> | null;
  uses: CompiledQuery<UsesRole, null> | null;
}

const IMPORTS_FILE = 'imports.scm';
const USES_FILE = 'uses.scm';

const DEF_CAPTURE = /^def\.(type|ext|member)\.([a-z]+)$/;
const STRUCTURE_CAPTURES = ['name', 'statement', 'local', 'body', 'sigend', 'owner', 'doc', 'package'] as const;
const IMPORTS_CAPTURES = ['import', 'spec', 'alias', 'binding', 'name', 'lazy', 'typeonly', 'export'] as const;
const IMPORT_FLAGS: Record<string, number> = {
  typeOnly: EdgeFlag.typeOnly,
  lazy: EdgeFlag.lazy,
  reexport: EdgeFlag.reexport,
  dynamic: EdgeFlag.dynamic,
  star: EdgeFlag.star,
};

/** Rejects with an EngineLoadError when the grammar, the queries or the language.json of the language cannot be used. */
export async function loadPack(runtime: ParseRuntime, registry: LanguageRegistry, id: string): Promise<LanguagePack> {
  const spec = registry.languages.get(id);
  if (!spec) throw new Error(`unknown language "${id}"`);
  const grammar = registry.grammarPath(id);
  const language = await loadGrammar(runtime, id, grammar);
  try {
    return readPack(runtime, language, spec, registry.queryDir(id));
  } catch (error) {
    if (isCrash(error)) throw unusableGrammar(id, grammar, error);
    throw new EngineLoadError((error as Error).message, { cause: error });
  }
}

async function loadGrammar(runtime: ParseRuntime, id: string, path: string): Promise<Language> {
  try {
    return await runtime.loadLanguage(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new EngineLoadError(`no grammar for ${id}: ${path} is missing; copy the grammars with "npm run grammars"`, { cause: error });
    }
    throw unusableGrammar(id, path, error);
  }
}

function unusableGrammar(id: string, path: string, cause: unknown): EngineLoadError {
  return loadError(`cannot load the grammar of ${id} from ${path}`, cause, 'copy the grammars again with "npm run grammars"');
}

/** What failed, the first line of why, and what to do about it. */
export function loadError(what: string, cause: unknown, remedy: string): EngineLoadError {
  const why = cause instanceof Error ? cause.message : String(cause);
  return new EngineLoadError(`${what}: ${why.split('\n')[0]}; ${remedy}`, { cause });
}

function readPack(runtime: ParseRuntime, language: Language, spec: LanguageSpec, dir: string): LanguagePack {
  const { id } = spec;
  const specFile = join(dirname(dir), id, 'language.json');
  const nodeTypes = (field: 'comments' | 'attributes' | 'sigSkip' | 'preamble'): string[] => {
    const types = spec[field] ?? [];
    for (const type of types) {
      if (language.idForNodeType(type, true) === null && language.idForNodeType(type, false) === null) {
        throw new Error(`language "${id}": ${specFile}: "${field}" lists "${type}", which is not a node type of ${spec.grammar}`);
      }
    }
    return types;
  };
  const comments = nodeTypes('comments');
  const attributes = nodeTypes('attributes');
  const sigSkip = nodeTypes('sigSkip');
  const preamble = nodeTypes('preamble');
  const expressions = (field: 'docStrip' | 'nameStrip'): RegExp[] =>
    (spec[field] ?? []).map((source) => {
      try {
        return new RegExp(source, 'gu');
      } catch {
        throw new Error(`language "${id}": ${specFile}: "${field}" lists "${source}", which is not a regular expression`);
      }
    });
  const docStrip = expressions('docStrip');
  const nameStrip = expressions('nameStrip');

  const structure = compile(runtime, language, id, join(dir, STRUCTURE_FILE), structureRole, structureSets, structureProblem);
  if (!structure) throw new Error(`language "${id}": ${join(dir, STRUCTURE_FILE)} is missing`);
  const problem = namingProblem(spec, new Set([...structure.roles.values()].flatMap((role) => (role.is === 'def' ? [role.tag] : []))));
  if (problem) throw new Error(`language "${id}": ${specFile}: ${problem}`);

  return {
    id,
    language,
    comments: new Set(comments),
    attributes: new Set(attributes),
    skipped: [...new Set([...comments, ...sigSkip])],
    docBefore: spec.docComments === 'before',
    docRules: { ignore: spec.docIgnore ?? [], strip: docStrip },
    nameStrip,
    naming: { overloads: spec.overloads, pairBodiless: spec.pairBodiless ?? false, apart: new Set(spec.apart) },
    ownerPath: spec.ownerPath ?? 'last',
    preamble: new Set(preamble),
    structure,
    imports: compile(runtime, language, id, join(dir, IMPORTS_FILE), importsRole, importsSets),
    uses: compile(runtime, language, id, join(dir, USES_FILE), usesRole, usesSets),
  };
}

/** Without these settings, or with others that nothing reads, the author of a language would believe in rules that do not act. */
function namingProblem({ overloads, pairBodiless, apart, ownerPath }: LanguageSpec, tags: ReadonlySet<string>): string | undefined {
  if (typeof overloads !== 'boolean') return '"overloads" is missing: may one name stand for several things that only their signatures tell apart?';
  if (overloads && typeof pairBodiless !== 'boolean') return '"pairBodiless" is missing: does a declaration without a body belong to the only definition of its name?';
  if (!overloads && pairBodiless !== undefined) return '"pairBodiless" is read only where "overloads" is true';
  const unknown = apart?.find((tag) => !tags.has(tag));
  if (unknown !== undefined) return `"apart" lists "${unknown}", which is not a tag of ${STRUCTURE_FILE}`;
  if (ownerPath !== undefined && !['last', 'whole', 'nested'].includes(ownerPath)) return `"ownerPath" is "${ownerPath}", not "last", "whole" or "nested"`;
  return undefined;
}

function structureRole(capture: string): StructureRole | undefined {
  if (capture.startsWith('_')) return { is: 'helper' };
  const def = DEF_CAPTURE.exec(capture);
  if (def) return { is: 'def', kind: def[1] as DefKind, tag: def[2]! };
  if (capture === 'base') return { is: 'base' };
  if (capture === 'base.conforms') return { is: 'conforms' };
  if (capture === 'local.block') return { is: 'block' };
  return (STRUCTURE_CAPTURES as readonly string[]).includes(capture) ? { is: capture as (typeof STRUCTURE_CAPTURES)[number] } : undefined;
}

function importsRole(capture: string): ImportsRole | undefined {
  if (capture.startsWith('_')) return 'helper';
  return (IMPORTS_CAPTURES as readonly string[]).includes(capture) ? (capture as ImportsRole) : undefined;
}

function usesRole(capture: string): UsesRole | undefined {
  if (capture.startsWith('_')) return 'helper';
  return capture === 'ref' || capture === 'qual' ? capture : undefined;
}

/** A directive that names something must carry the name. */
function value(key: string, given: string | null): string {
  if (given === null) throw new Error(`(#set! ${key}) needs a value`);
  return given;
}

function structureSets(properties: Record<string, string | null>): StructureSets {
  const sets: StructureSets = { exported: false, accessor: false, bodiless: false, static: false, hoisted: false };
  for (const [key, given] of Object.entries(properties)) {
    if (key === 'name') sets.name = value(key, given);
    else if (key === 'exported' || key === 'accessor' || key === 'bodiless' || key === 'static' || key === 'hoisted') sets[key] = true;
    else throw new Error(`unknown directive (#set! ${key})`);
  }
  return sets;
}

/** A forgotten name would hide the declaration without a word. */
function structureProblem(captured: readonly { role: StructureRole; always: boolean }[], sets: StructureSets): string | undefined {
  const declares = captured.some(({ role }) => role.is === 'def');
  const isNamed = sets.name !== undefined || captured.some(({ role, always }) => role.is === 'name' && always);
  return declares && !isNamed ? 'a pattern with @def needs @name or (#set! name …)' : undefined;
}

function importsSets(properties: Record<string, string | null>): ImportsSets {
  const sets: ImportsSets = { flags: 0, verbatim: false };
  for (const [key, given] of Object.entries(properties)) {
    const flag = IMPORT_FLAGS[key];
    if (flag !== undefined) sets.flags |= flag;
    else if (key === 'verbatim') sets.verbatim = true;
    else if (key === 'form' || key === 'name' || key === 'alias') sets[key] = value(key, given);
    else throw new Error(`unknown directive (#set! ${key})`);
  }
  return sets;
}

function usesSets(properties: Record<string, string | null>): null {
  for (const key of Object.keys(properties)) throw new Error(`unknown directive (#set! ${key})`);
  return null;
}

/** Null when the file does not exist. */
function compile<Role, Sets>(
  runtime: ParseRuntime,
  language: Language,
  id: string,
  file: string,
  roleOf: (capture: string) => Role | undefined,
  setsOf: (properties: Record<string, string | null>) => Sets,
  problemOf: (captured: readonly { role: Role; always: boolean }[], sets: Sets) => string | undefined = () => undefined,
): CompiledQuery<Role, Sets> | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const fail = (problem: string, offset?: number): never => {
    const line = offset === undefined ? '' : `:${text.slice(0, offset).split('\n').length}`;
    throw new Error(`language "${id}": ${file}${line}: ${problem}`);
  };

  let query: Query;
  try {
    query = runtime.compile(language, text);
  } catch (error) {
    if (isCrash(error)) throw error;
    const offset = (error as { index?: unknown }).index;
    return fail(error instanceof Error ? error.message : String(error), typeof offset === 'number' ? offset : undefined);
  }

  const roles = new Map<string, Role>();
  for (const capture of query.captureNames) {
    const role = roleOf(capture);
    if (role === undefined) fail(`unknown capture @${capture}`, captureOffset(text, capture));
    else roles.set(capture, role);
  }

  const sets: Sets[] = [];
  for (let pattern = 0; pattern < query.patternCount(); pattern++) {
    const offset = query.startIndexForPattern(pattern);
    // A parenthesized directive that follows a pattern instead of standing inside it is compiled as a pattern of its own.
    if (/^\(\s*#/.test(text.slice(offset))) fail('a predicate or directive stands outside the parentheses of its pattern', offset);
    const unsupported = query.predicates[pattern]?.[0];
    if (unsupported) fail(`unsupported predicate #${unsupported.operator}`, offset);
    for (const properties of [query.assertedProperties[pattern], query.refutedProperties[pattern]]) {
      if (properties && Object.keys(properties).length > 0) fail('unsupported predicate #is? or #is-not?', offset);
    }
    try {
      sets.push(setsOf(query.setProperties[pattern] ?? {}));
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error), offset);
    }
    const captured = capturesOf(query, pattern).map(({ name, always }) => ({ role: roles.get(name)!, always }));
    const problem = problemOf(captured, sets.at(-1)!);
    if (problem) fail(problem, offset);
  }
  return { query, roles, sets };
}

function captureOffset(text: string, capture: string): number | undefined {
  const needle = `@${capture}`;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    if (!/[\w.-]/.test(text.charAt(at + needle.length))) return at;
  }
  return undefined;
}
