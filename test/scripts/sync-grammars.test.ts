/** scripts/sync-grammars.mjs in a temporary project with the packages that are really installed. */
import { execFile } from 'node:child_process';
import {
  appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

interface Lock {
  runtime: { package: string; version: string };
  grammars: Record<string, Grammar>;
}

interface Grammar {
  package: string;
  version: string;
  license: string;
  file: string;
  sha256: string;
  licenseFile: string | null;
  upstream?: { project: string; license: string; licenseFile: string; licenseSha256: string };
}

const REAL = fileURLToPath(new URL('../../', import.meta.url));
const REAL_LOCK = readFileSync(join(REAL, 'grammars/grammars.lock.json'), 'utf8');
const locked = JSON.parse(REAL_LOCK) as Lock;
const count = Object.keys(locked.grammars).length;

/** The license texts that are in git, because no package has them. */
const KEPT = Object.values(locked.grammars).flatMap(({ upstream }) => (upstream ? [upstream.licenseFile] : []));

/** The files under `dir` that the script writes, with what would tell that they were written again. */
const written = (dir: string): Record<string, string> =>
  Object.fromEntries(
    (readdirSync(dir, { recursive: true }) as string[]).sort().map((path) => {
      const { ino, size, mtimeNs } = statSync(join(dir, path), { bigint: true });
      return [path, `${ino} ${size} ${mtimeNs}`];
    }),
  );

let before: Record<string, string>;
beforeAll(() => void (before = written(join(REAL, 'grammars'))));
// The script finds its project by its own place, so a mistake here could reach the real one.
afterAll(() => expect(written(join(REAL, 'grammars'))).toEqual(before));

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A project as a clone has it, with the packages installed. */
class Copy {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'sync-grammars-')));
  readonly grammars = join(this.root, 'grammars');
  readonly lock = join(this.grammars, 'grammars.lock.json');

  /** `lock` is the text of the lock file; without it there is none. */
  constructor(lock?: string) {
    created.push(this.root);
    for (const dir of ['scripts', 'grammars/licenses']) mkdirSync(join(this.root, dir), { recursive: true });
    for (const file of KEPT) copyFileSync(join(REAL, 'grammars', file), join(this.grammars, file));
    // A copy: through a symbolic link the script would work on the real project.
    copyFileSync(join(REAL, 'scripts/sync-grammars.mjs'), join(this.root, 'scripts/sync-grammars.mjs'));
    symlinkSync(join(REAL, 'node_modules'), join(this.root, 'node_modules'));
    if (lock !== undefined) writeFileSync(this.lock, lock);
  }

  run(...args: string[]): Promise<{ code: number | null; out: string; err: string }> {
    return new Promise((done) => {
      const child = execFile(process.execPath, [join(this.root, 'scripts/sync-grammars.mjs'), ...args], (_error, out, err) =>
        done({ code: child.exitCode, out, err }),
      );
    });
  }

  files(): string[] {
    return (readdirSync(this.grammars, { recursive: true }) as string[]).sort();
  }
}

/** What the grammars directory of a clone holds besides the lock file. */
const CLONED = ['licenses', ...KEPT].sort();
const UNTOUCHED = ['grammars.lock.json', ...CLONED];

/** All that it holds after copying. */
const COMPLETE = [
  ...UNTOUCHED,
  ...Object.values(locked.grammars).flatMap(({ file, licenseFile }) => (licenseFile === null ? [file] : [file, licenseFile])),
].sort();

/** The text of the real lock file after a change. */
function lockWith(change: (lock: Lock) => void): string {
  const lock = structuredClone(locked);
  change(lock);
  return `${JSON.stringify(lock, null, 2)}\n`;
}

const ok = (line: string) => ({ code: 0, out: `${line}\n`, err: '' });
const refused = (line: string) => ({ code: 1, out: '', err: `${line}\n` });

const LAST = 'nothing was copied; install the locked versions, or accept the installed ones with: npm run grammars -- --update';

describe('without a flag', () => {
  it('copies the grammars and their licenses when the packages are the locked ones, and does not touch the lock file', async () => {
    const copy = new Copy(REAL_LOCK);
    const lock = written(copy.grammars)['grammars.lock.json'];
    expect(await copy.run()).toEqual(ok(`grammars copied: ${count}, all match grammars.lock.json`));
    expect(copy.files()).toEqual(COMPLETE);
    expect(written(copy.grammars)['grammars.lock.json']).toBe(lock);
    expect(await copy.run('--check')).toEqual(ok(`grammars ok: ${count}`));
  });

  it('compares what the lock file says, not how it is written', async () => {
    const copy = new Copy(JSON.stringify(locked));
    expect(await copy.run()).toEqual(ok(`grammars copied: ${count}, all match grammars.lock.json`));
    expect(readFileSync(copy.lock, 'utf8')).toBe(JSON.stringify(locked));
  });

  const { go, java, python, kotlin } = locked.grammars;
  const runtime = locked.runtime.version;

  it.each<[string, string, (lock: Lock) => void]>([
    [
      'the version of a package',
      `go: ${go!.package}@${go!.version} does not match grammars.lock.json (${go!.package}@0.0.1)`,
      // The file of another version is another file.
      ({ grammars }) => Object.assign(grammars['go']!, { version: '0.0.1', sha256: '0'.repeat(64) }),
    ],
    [
      'the content of a grammar',
      `java: ${java!.package}@${java!.version} does not match grammars.lock.json (${java!.package}@${java!.version})`,
      ({ grammars }) => void (grammars['java']!.sha256 = '0'.repeat(64)),
    ],
    [
      'the package of a grammar',
      `python: ${python!.package}@${python!.version} does not match grammars.lock.json (other-python@${python!.version})`,
      ({ grammars }) => void (grammars['python']!.package = 'other-python'),
    ],
    ['a language that is not locked', 'kotlin: not in grammars.lock.json', ({ grammars }) => void delete grammars['kotlin']],
    ['a language that is only locked', 'cobol: in grammars.lock.json, but not in this script', ({ grammars }) => void (grammars['cobol'] = kotlin!)],
    ['the version of the parser', `web-tree-sitter@${runtime} does not match grammars.lock.json (0.0.1)`, (lock) => void (lock.runtime.version = '0.0.1')],
  ])('copies nothing and names the difference in %s', async (_case, line, change) => {
    const text = lockWith(change);
    const copy = new Copy(text);
    expect(await copy.run()).toEqual(refused(`${line}\n${LAST}`));
    expect(copy.files()).toEqual(UNTOUCHED);
    expect(readFileSync(copy.lock, 'utf8')).toBe(text);
  });

  it('names every difference, each in a line, and leaves the files that are there alone', async () => {
    const copy = new Copy(
      lockWith((lock) => {
        lock.runtime.version = '0.0.1';
        lock.grammars['go']!.version = '0.0.1';
        lock.grammars['java']!.version = '0.0.2';
        delete lock.grammars['kotlin'];
        lock.grammars['cobol'] = kotlin!;
      }),
    );
    writeFileSync(join(copy.grammars, 'go.wasm'), 'old');
    const files = written(copy.grammars);
    const { code, out, err } = await copy.run();
    expect({ code, out }).toEqual({ code: 1, out: '' });
    const lines = err.split('\n');
    expect(lines.splice(-2)).toEqual([LAST, '']);
    expect(lines.sort()).toEqual([
      'cobol: in grammars.lock.json, but not in this script',
      `go: ${go!.package}@${go!.version} does not match grammars.lock.json (${go!.package}@0.0.1)`,
      `java: ${java!.package}@${java!.version} does not match grammars.lock.json (${java!.package}@0.0.2)`,
      'kotlin: not in grammars.lock.json',
      `web-tree-sitter@${runtime} does not match grammars.lock.json (0.0.1)`,
    ]);
    expect(written(copy.grammars)).toEqual(files);
  });

  it('copies nothing without a lock file and says how to write it', async () => {
    const copy = new Copy();
    expect(await copy.run()).toEqual(refused('missing grammars/grammars.lock.json; write it with: npm run grammars -- --update'));
    expect(copy.files()).toEqual(CLONED);
  });
});

describe('--update', () => {
  it('accepts the installed packages: copies the grammars and writes the lock file', async () => {
    const copy = new Copy(lockWith((lock) => void (lock.runtime.version = lock.grammars['go']!.version = '0.0.1')));
    expect(await copy.run('--update')).toEqual(ok(`grammars copied: ${count}, grammars.lock.json updated`));
    expect(copy.files()).toEqual(COMPLETE);
    expect(readFileSync(copy.lock, 'utf8')).toBe(REAL_LOCK);
    expect(await copy.run('--update')).toEqual(ok(`grammars copied: ${count}, grammars.lock.json unchanged`));
    expect(readFileSync(copy.lock, 'utf8')).toBe(REAL_LOCK);
  });

  it('writes a lock file where there is none', async () => {
    const copy = new Copy();
    expect(await copy.run('--update')).toEqual(ok(`grammars copied: ${count}, grammars.lock.json updated`));
    expect(readFileSync(copy.lock, 'utf8')).toBe(REAL_LOCK);
  });
});

describe('--check', () => {
  it('compares the grammars directory with the lock file and copies nothing', async () => {
    const copy = new Copy(lockWith((lock) => void (lock.grammars = { go: lock.grammars['go']!, java: lock.grammars['java']! })));
    expect(await copy.run('--check')).toEqual(refused('missing grammars/go.wasm (go); run: npm run grammars'));
    for (const file of ['go.wasm', 'java.wasm']) copyFileSync(join(REAL, 'grammars', file), join(copy.grammars, file));
    expect(await copy.run('--check')).toEqual(ok('grammars ok: 2'));
    appendFileSync(join(copy.grammars, 'java.wasm'), 'x');
    expect(await copy.run('--check')).toEqual(refused('grammars/java.wasm does not match the lock; run: npm run grammars'));
    expect(copy.files()).toEqual(['go.wasm', 'java.wasm', ...UNTOUCHED].sort());
  });

  it('fails without a lock file', async () => {
    const copy = new Copy();
    expect(await copy.run('--check')).toEqual(refused(`missing ${copy.lock}; run: npm run grammars`));
  });
});

describe('the license of a parser that its package only wraps', () => {
  const swift = locked.grammars['swift']!;
  const { project, licenseFile } = swift.upstream!;
  const altered = refused(`grammars/${licenseFile} does not match the lock; delete it and restore it from git`);

  it('is never written', async () => {
    const copy = new Copy(REAL_LOCK);
    const text = written(copy.grammars)[licenseFile];
    expect(await copy.run()).toMatchObject({ code: 0 });
    expect(await copy.run('--update')).toMatchObject({ code: 0 });
    expect(written(copy.grammars)[licenseFile]).toBe(text);
  });

  it('is missed whatever the script is asked for, and nothing is written without it', async () => {
    const copy = new Copy(lockWith((lock) => void (lock.grammars = { swift })));
    copyFileSync(join(REAL, 'grammars', swift.file), join(copy.grammars, swift.file));
    rmSync(join(copy.grammars, licenseFile));
    const files = written(copy.grammars);
    const missing = refused(`missing grammars/${licenseFile}, the license of ${project}: no package has it, restore it from git`);
    for (const args of [[], ['--check'], ['--update']]) expect(await copy.run(...args)).toEqual(missing);
    expect(written(copy.grammars)).toEqual(files);
  });

  it('is compared with the lock file, and another text is accepted by --update only', async () => {
    const copy = new Copy(REAL_LOCK);
    const change = () => appendFileSync(join(copy.grammars, licenseFile), 'x');
    change();
    expect(await copy.run()).toEqual(altered);
    expect(copy.files()).toEqual(UNTOUCHED);
    expect(readFileSync(copy.lock, 'utf8')).toBe(REAL_LOCK);
    expect(await copy.run('--update')).toEqual(ok(`grammars copied: ${count}, grammars.lock.json updated`));
    expect(await copy.run('--check')).toEqual(ok(`grammars ok: ${count}`));
    change();
    expect(await copy.run('--check')).toEqual(altered);
  });

  it('has to be restored before --update is advised for a package, because --update would accept the other text too', async () => {
    const copy = new Copy(lockWith(({ grammars }) => void (grammars['go']!.version = '0.0.1')));
    appendFileSync(join(copy.grammars, licenseFile), 'x');
    expect(await copy.run()).toEqual(altered);
    copyFileSync(join(REAL, 'grammars', licenseFile), join(copy.grammars, licenseFile));
    expect(await copy.run()).toMatchObject({ code: 1, err: expect.stringContaining(LAST) });
  });

  it.each<[string, string, (lock: Lock) => void]>([
    ['the lock file does not name it', 'swift', ({ grammars }) => void delete grammars['swift']!.upstream],
    ['only the lock file names it', 'go', ({ grammars }) => void (grammars['go']!.upstream = swift.upstream!)],
  ])('is not taken for a difference of the packages when %s', async (_case, lang, change) => {
    const text = lockWith(change);
    const copy = new Copy(text);
    expect(await copy.run()).toEqual(
      refused(
        `${lang}: grammars/grammars.lock.json and scripts/sync-grammars.mjs do not name the same license text; ` +
          'restore both from git, or accept what the script names with: npm run grammars -- --update',
      ),
    );
    expect(copy.files()).toEqual(UNTOUCHED);
    expect(readFileSync(copy.lock, 'utf8')).toBe(text);
  });
});

describe('what the script cannot work with', () => {
  it.each<[string, string]>([
    ['the marks of a merge conflict', `<<<<<<< HEAD\n${REAL_LOCK}=======\n${REAL_LOCK}>>>>>>> other\n`],
    ['nothing of what belongs there', '{}\n'],
    ['a grammar without a file', lockWith(({ grammars }) => void delete (grammars['go'] as { file?: string }).file)],
    ['a license without a file', lockWith(({ grammars }) => void delete (grammars['swift']!.upstream as { licenseFile?: string }).licenseFile)],
  ])('is a lock file with %s: it says so in a line, and --update writes a new one', async (_case, text) => {
    const copy = new Copy(text);
    const invalid = refused('grammars/grammars.lock.json is not valid; write it again with: npm run grammars -- --update');
    expect(await copy.run()).toEqual(invalid);
    expect(await copy.run('--check')).toEqual(invalid);
    expect(copy.files()).toEqual(UNTOUCHED);
    expect(await copy.run('--update')).toEqual(ok(`grammars copied: ${count}, grammars.lock.json updated`));
    expect(readFileSync(copy.lock, 'utf8')).toBe(REAL_LOCK);
  });

  it('is a node_modules without the parser: it says so in a line and copies nothing', async () => {
    const copy = new Copy(REAL_LOCK);
    const modules = join(copy.root, 'node_modules');
    unlinkSync(modules);
    mkdirSync(modules);
    for (const name of readdirSync(join(REAL, 'node_modules'))) {
      if (name !== 'web-tree-sitter') symlinkSync(join(REAL, 'node_modules', name), join(modules, name));
    }
    expect(await copy.run()).toEqual(refused('web-tree-sitter is not installed; run: npm install --ignore-scripts'));
    expect(copy.files()).toEqual(UNTOUCHED);
  });
});

describe('an unknown argument', () => {
  it.each(['--updat', '-u', 'go'])('ends with the usage and does nothing: %s', async (argument) => {
    const copy = new Copy(REAL_LOCK);
    const { code, out, err } = await copy.run(argument);
    expect({ code, out }).toEqual({ code: 1, out: '' });
    expect(err).toMatch(/^Usage: node scripts\/sync-grammars\.mjs .*--/m);
    expect(err).toContain('--check');
    expect(err).toContain('--update');
    expect(copy.files()).toEqual(UNTOUCHED);
  });

  it('is not made good by a known one', async () => {
    const copy = new Copy();
    expect(await copy.run('--update', '--nope')).toMatchObject({ code: 1, out: '', err: expect.stringContaining('Usage:') });
    expect(copy.files()).toEqual(CLONED);
  });
});

describe('grammars/README.md', () => {
  it('has the package, the version, the license and the texts of the license of every grammar as the lock file has them', () => {
    const table = readFileSync(join(REAL, 'grammars/README.md'), 'utf8').split('\n').filter((line) => line.startsWith('|'));
    const nameOf = (lang: string) => (JSON.parse(readFileSync(join(REAL, 'queries', lang, 'language.json'), 'utf8')) as { name: string }).name;
    expect(table.slice(2)).toEqual(
      Object.entries(locked.grammars).map(([lang, { package: name, version, license, licenseFile, upstream }]) => {
        const texts = [licenseFile, ...(upstream ? [upstream.licenseFile] : [])].map((file) => `[${file}](${file})`);
        return `| ${nameOf(lang)} | ${name} ${version} | ${license} | ${texts.join(', ')} |`;
      }),
    );
  });
});
