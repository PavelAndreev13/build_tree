#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { encodePath } from '../core/address.ts';
import { languageOf } from '../core/discover.ts';
import {
  emptyFacts, EngineNotConfiguredError, IndexLockedError, indexProject, type IndexOptions, type IndexReport, MAX_FILE_BYTES, readDump,
} from '../core/indexer.ts';
import { loadLanguages } from '../core/lang/registry.ts';
import { PRODUCT } from '../product.ts';
import { extractorFactory } from './wiring.ts';

const EXIT = { ok: 0, failed: 1, noEngine: 2, locked: 3 } as const;

const USAGE = `Usage:
  ${PRODUCT.name} index [path] [--full] [--json]   build or update the index of a project
  ${PRODUCT.name} debug facts <file>               print the facts extracted from one file as JSON
  ${PRODUCT.name} debug dump [path]                print the stored graph as JSON
`;

/** How many files with parse errors and unreadable paths, together, the readable summary names. */
const SHOWN_ERRORS = 10;

/** Column where the values of the summary start. */
const INDENT = ' '.repeat(10);

const REBUILT: Record<NonNullable<IndexReport['rebuilt']>, string> = {
  damaged: 'the stored index was damaged',
  'other-version': 'the stored index was written by another version',
};

export interface Io {
  /** Both take text as it should appear, line ends included. */
  out(text: string): void;
  err(text: string): void;
}

export interface Deps {
  createExtractor?: IndexOptions['createExtractor'];
}

class UsageError extends Error {}

/** Run one command and return its exit code. Never rejects: a failure is one line in `io.err`, wrong usage adds the usage text. */
export async function run(argv: string[], io: Io, deps: Deps = {}): Promise<number> {
  try {
    await dispatch(argv, io, deps);
    return EXIT.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`${PRODUCT.name}: ${message.replace(/\s*\n\s*/g, ' ')}\n`);
    if (error instanceof UsageError) io.err(USAGE);
    if (error instanceof EngineNotConfiguredError) return EXIT.noEngine;
    return error instanceof IndexLockedError ? EXIT.locked : EXIT.failed;
  }
}

async function dispatch(argv: string[], io: Io, deps: Deps): Promise<void> {
  const { values, positionals } = parse(argv);
  if (values.help) return io.out(USAGE);

  const [command, ...rest] = positionals;
  if (command === 'index') {
    const [path = '.', ...extra] = rest;
    if (extra.length) throw new UsageError(`unexpected argument: ${extra[0]}`);
    const report = await indexProject(path, { full: values.full ?? false, createExtractor: engine(deps) });
    return io.out(values.json ? toJson(report) : summary(report));
  }
  if (values.full || values.json) throw new UsageError('--full and --json belong to the index command');
  if (command !== 'debug') throw new UsageError(command === undefined ? 'no command given' : `unknown command: ${command}`);

  const [what, path, ...extra] = rest;
  if (extra.length) throw new UsageError(`unexpected argument: ${extra[0]}`);
  if (what === 'facts') {
    if (path === undefined) throw new UsageError('debug facts needs a file');
    return io.out(await facts(path, engine(deps)));
  }
  if (what === 'dump') {
    const root = resolve(path ?? '.');
    const dump = readDump(root);
    if (!dump) throw new Error(`no index in ${root}; build it with "${PRODUCT.name} index"`);
    return io.out(toJson(dump));
  }
  throw new UsageError(what === undefined ? 'debug needs a subcommand' : `unknown debug subcommand: ${what}`);
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: { full: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function engine(deps: Deps): NonNullable<IndexOptions['createExtractor']> {
  const factory = deps.createExtractor ?? extractorFactory();
  if (!factory) throw new EngineNotConfiguredError();
  return factory;
}

const toJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

async function facts(path: string, createExtractor: NonNullable<IndexOptions['createExtractor']>): Promise<string> {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) throw new Error(`no such file: ${resolve(path)}`);
  if (!stat.isFile()) throw new Error(`not a file: ${resolve(path)}`);

  const registry = loadLanguages();
  const lang = languageOf(path, stat.size, registry);
  if (stat.size > MAX_FILE_BYTES) return toJson(emptyFacts(lang, 'too-large'));
  const source = readFileSync(path, 'utf8');
  const extractor = await createExtractor(registry);
  try {
    return toJson(await extractor.extract(lang, source));
  } finally {
    extractor.dispose();
  }
}

function summary(report: IndexReport): string {
  const { imports, ms } = report;
  const lines = [
    `Indexed ${report.root}`,
    ...(report.rebuilt ? [`Rebuilt:  ${REBUILT[report.rebuilt]}`] : []),
    ...fileLines(report),
    `Nodes:    ${counted(report.nodes)}`,
    `Edges:    ${counted(report.edges)}`,
    `Imports:  ${imports.internal} in the project, ${imports.external} external, ${imports.unresolved} not found`,
    ...errorLines(report),
    `Time:     ${ms.total} ms (discover ${ms.discover}, read and extract ${ms.extract}, link ${ms.link}, write ${ms.write})`,
  ];
  return `${lines.join('\n')}\n`;
}

function fileLines({ files, skipped }: IndexReport): string[] {
  const languages = Object.entries(files.byLanguage);
  const isTreeOnly = ([lang]: [string, number]): boolean => lang === '' || files.treeOnly.includes(lang);
  const parsed = languages.filter((entry) => !isTreeOnly(entry));
  const treeOnly = languages.filter(isTreeOnly);
  const unparsed = [
    ...(skipped.binary.length ? [`${skipped.binary.length} binary`] : []),
    ...(skipped.tooLarge.length ? [`${skipped.tooLarge.length} too large`] : []),
  ];
  return [
    `Files:    ${files.total}, ${lister(files)}`,
    ...(parsed.length ? [`${INDENT}parsed: ${byCount(parsed)}`] : []),
    ...(treeOnly.length ? [`${INDENT}tree only: ${byCount(treeOnly)}`] : []),
    `${INDENT}${files.extracted} extracted, ${files.reused} reused, ${files.removed} removed`,
    ...(unparsed.length ? [`${INDENT}skipped: ${unparsed.join(', ')}`] : []),
  ];
}

function lister({ source, gitError }: IndexReport['files']): string {
  if (source === 'git') return 'listed by git';
  return `listed by walking the folder${gitError === undefined ? '' : ` because git failed: ${gitError}`}`;
}

function errorLines({ parseErrors, skipped: { unreadable } }: IndexReport): string[] {
  const listed = [
    ...parseErrors.map((file) => `${shown(file.path)}: ${file.note ?? file.errors}`),
    ...unreadable.map((path) => `${shown(path)}: unreadable`),
  ];
  const count = `${parseErrors.length} ${parseErrors.length === 1 ? 'file' : 'files'} with parse errors`;
  return [
    `Errors:   ${count}${unreadable.length ? `, ${unreadable.length} unreadable` : ''}`,
    ...listed.slice(0, SHOWN_ERRORS).map((line) => `${INDENT}${line}`),
    ...(listed.length > SHOWN_ERRORS ? [`${INDENT}and ${listed.length - SHOWN_ERRORS} more`] : []),
  ];
}

/** As an address, because a file name may hold line breaks or terminal control characters. A directory keeps its "/". */
function shown(path: string): string {
  return path.endsWith('/') ? `${encodePath(path.slice(0, -1))}/` : encodePath(path);
}

/** The largest number first. */
function byCount(counts: [string, number][]): string {
  return counts
    .toSorted(([, a], [, b]) => b - a)
    .map(([key, count]) => `${key || '(no language)'} ${count}`)
    .join(', ');
}

function counted(counts: Record<string, number>): string {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return total ? `${total} (${byCount(Object.entries(counts))})` : '0';
}

/** npm starts the command through a symbolic link; import.meta.main does not exist in Node 24.0. */
function isMain(): boolean {
  const started = process.argv[1];
  return started !== undefined && existsSync(started) && realpathSync(started) === fileURLToPath(import.meta.url);
}

if (isMain()) {
  // The reader of a pipe may leave early, as `head` does.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
  });
  // Not process.exit(): it would cut off output that is still on its way into a pipe.
  process.exitCode = await run(process.argv.slice(2), {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
  });
}
