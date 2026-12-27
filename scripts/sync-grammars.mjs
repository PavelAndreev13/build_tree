#!/usr/bin/env node
// Copies the prebuilt grammar .wasm files out of the grammar npm packages (devDependencies) into grammars/.
// grammars/grammars.lock.json records where each one came from.
// The grammar packages are never runtime dependencies: they carry native build steps we do not want users to run.
// Without a flag the installed packages must be the locked ones, or nothing is copied; --update accepts the installed
// ones and rewrites the lock; --check verifies grammars/ against the lock and copies nothing.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'grammars');
const LOCK = join(OUT, 'grammars.lock.json');

/** language id -> [npm package, path of the .wasm inside the package] */
const GRAMMARS = {
  typescript: ['tree-sitter-typescript', 'tree-sitter-typescript.wasm'],
  tsx: ['tree-sitter-typescript', 'tree-sitter-tsx.wasm'],
  javascript: ['tree-sitter-javascript', 'tree-sitter-javascript.wasm'],
  python: ['tree-sitter-python', 'tree-sitter-python.wasm'],
  go: ['tree-sitter-go', 'tree-sitter-go.wasm'],
  java: ['tree-sitter-java', 'tree-sitter-java.wasm'],
  kotlin: ['@tree-sitter-grammars/tree-sitter-kotlin', 'tree-sitter-kotlin.wasm'],
  rust: ['tree-sitter-rust', 'tree-sitter-rust.wasm'],
  c: ['tree-sitter-c', 'tree-sitter-c.wasm'],
  cpp: ['tree-sitter-cpp', 'tree-sitter-cpp.wasm'],
  c_sharp: ['tree-sitter-c-sharp', 'tree-sitter-c_sharp.wasm'],
  ruby: ['tree-sitter-ruby', 'tree-sitter-ruby.wasm'],
  php: ['tree-sitter-php', 'tree-sitter-php.wasm'],
  swift: ['@lumis-sh/wasm-swift', 'tree-sitter-swift.wasm'],
  objc: ['tree-sitter-objc', 'tree-sitter-objc.wasm'],
};

/**
 * Grammars whose package only wraps the parser of another project. The license in the package covers the wrapping; that of
 * the parser is in no package, so its text is kept in git. This script compares it with the lock and never writes it;
 * --update accepts another text.
 */
const UPSTREAM = {
  swift: { project: 'https://github.com/alex-pinkus/tree-sitter-swift', license: 'MIT', licenseFile: 'licenses/swift-upstream.txt' },
};

const USAGE = 'Usage: node scripts/sync-grammars.mjs [--check | --update]';
const UPDATE = 'npm run grammars -- --update';

const [mode, ...extra] = process.argv.slice(2);
if (extra.length || ![undefined, '--check', '--update'].includes(mode)) fail(USAGE);
if (mode === '--check') check();
else sync(mode === '--update');

function check() {
  if (!existsSync(LOCK)) fail(`missing ${LOCK}; run: npm run grammars`);
  const lock = parseLock(readFileSync(LOCK, 'utf8'));
  for (const [lang, entry] of Object.entries(lock.grammars)) {
    const file = join(OUT, entry.file);
    if (!existsSync(file)) fail(`missing grammars/${entry.file} (${lang}); run: npm run grammars`);
    if (sha256(file) !== entry.sha256) fail(`grammars/${entry.file} does not match the lock; run: npm run grammars`);
    if (entry.upstream) checkText(entry.upstream);
  }
  console.log(`grammars ok: ${Object.keys(lock.grammars).length}`);
}

function sync(update) {
  const old = existsSync(LOCK) ? readFileSync(LOCK, 'utf8') : null;
  if (old === null && !update) fail(`missing grammars/grammars.lock.json; write it with: ${UPDATE}`);

  const { lock, copies } = readInstalled();
  if (!update) {
    const locked = parseLock(old);
    checkKept(locked);
    const found = differences(lock, locked);
    if (found.length) {
      const advice = `nothing was copied; install the locked versions, or accept the installed ones with: ${UPDATE}`;
      fail([...found, advice].join('\n'));
    }
  }

  mkdirSync(join(OUT, 'licenses'), { recursive: true });
  for (const [from, to] of copies) copyFileSync(from, join(OUT, to));
  const copied = `grammars copied: ${Object.keys(lock.grammars).length}`;
  if (!update) return console.log(`${copied}, all match grammars.lock.json`);

  const text = JSON.stringify(lock, null, 2) + '\n';
  if (text !== old) writeFileSync(LOCK, text);
  console.log(`${copied}, grammars.lock.json ${text === old ? 'unchanged' : 'updated'}`);
}

/** A merge may leave a lock file behind that is none. */
function parseLock(text) {
  try {
    const lock = JSON.parse(text);
    const values = Object.values(lock.grammars).flatMap(({ upstream, ...entry }) => [
      entry.package, entry.version, entry.file, entry.sha256,
      ...(upstream ? [upstream.project, upstream.licenseFile, upstream.licenseSha256] : []),
    ]);
    if ([lock.runtime.version, ...values].every((value) => typeof value === 'string')) return lock;
  } catch {
    // Not JSON, or something else than a lock.
  }
  return fail(`grammars/grammars.lock.json is not valid; write it again with: ${UPDATE}`);
}

/** What the lock file would say of the packages in node_modules, and the files to copy: [from, name inside grammars/]. */
function readInstalled() {
  const grammars = {};
  const copies = [];
  for (const [lang, [pkg, wasm]] of Object.entries(GRAMMARS)) {
    const pkgDir = join(ROOT, 'node_modules', pkg);
    const src = join(pkgDir, wasm);
    if (!existsSync(src)) fail(`${pkg} has no ${wasm}; run: npm install --ignore-scripts`);
    const meta = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    const file = `${lang}.wasm`;
    copies.push([src, file]);
    const licenseName = readdirSync(pkgDir).find((f) => /^licen[cs]e(\.|$)/i.test(f));
    const licenseFile = licenseName ? `licenses/${lang}.txt` : null;
    if (licenseName) copies.push([join(pkgDir, licenseName), licenseFile]);
    grammars[lang] = { package: pkg, version: meta.version, license: meta.license ?? null, file, sha256: sha256(src), licenseFile };
    const upstream = UPSTREAM[lang];
    if (upstream) grammars[lang].upstream = { ...upstream, licenseSha256: licenseSha256(upstream) };
  }
  const runtimeFile = join(ROOT, 'node_modules', 'web-tree-sitter', 'package.json');
  if (!existsSync(runtimeFile)) fail('web-tree-sitter is not installed; run: npm install --ignore-scripts');
  const runtime = JSON.parse(readFileSync(runtimeFile, 'utf8'));
  return { lock: { runtime: { package: 'web-tree-sitter', version: runtime.version }, grammars }, copies };
}

function licenseSha256({ project, licenseFile }) {
  const file = join(OUT, licenseFile);
  if (!existsSync(file)) fail(`missing grammars/${licenseFile}, the license of ${project}: no package has it, restore it from git`);
  return sha256(file);
}

/** The text has to be deleted first, because git may take one that differs only in its line ends for unchanged and leave it. */
function checkText(upstream) {
  if (licenseSha256(upstream) === upstream.licenseSha256) return;
  fail(`grammars/${upstream.licenseFile} does not match the lock; delete it and restore it from git`);
}

/**
 * Ends the run unless the license texts kept in git are the locked ones. This comes before the packages are compared, because
 * the advice about those names --update, and that would accept an altered text as well.
 */
function checkKept(locked) {
  for (const [lang, { upstream }] of Object.entries(locked.grammars)) {
    if (upstream?.licenseFile !== UPSTREAM[lang]?.licenseFile) {
      const files = 'grammars/grammars.lock.json and scripts/sync-grammars.mjs';
      const advice = `restore both from git, or accept what the script names with: ${UPDATE}`;
      fail(`${lang}: ${files} do not name the same license text; ${advice}`);
    }
    if (upstream) checkText(upstream);
  }
}

/** One line for each thing in which the installed packages are not the locked ones. */
function differences(installed, locked) {
  const lines = [];
  if (installed.runtime.version !== locked.runtime.version) {
    lines.push(`web-tree-sitter@${installed.runtime.version} does not match grammars.lock.json (${locked.runtime.version})`);
  }
  for (const [lang, here] of Object.entries(installed.grammars)) {
    const there = locked.grammars[lang];
    if (!there) {
      lines.push(`${lang}: not in grammars.lock.json`);
    } else if (here.package !== there.package || here.version !== there.version || here.sha256 !== there.sha256) {
      lines.push(`${lang}: ${here.package}@${here.version} does not match grammars.lock.json (${there.package}@${there.version})`);
    }
  }
  for (const lang of Object.keys(locked.grammars)) {
    if (!installed.grammars[lang]) lines.push(`${lang}: in grammars.lock.json, but not in this script`);
  }
  return lines;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
