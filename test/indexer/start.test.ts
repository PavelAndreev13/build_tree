/** The command as a process of its own, in a copy of the tool, as a rule one from which parts are missing. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readDump } from '../../src/core/indexer.ts';
import { PRODUCT } from '../../src/product.ts';
import { failure, type Outcome } from './command.ts';
import { Project } from './project.ts';
import { ToolCopy } from './tool-copy.ts';

const FILES = { 'a.py': 'def f(): pass\n', 'notes.txt': 'x\n' };

/** What a command gives when the parser cannot be loaded. The cause is in words that are not ours. */
const parserFailure = {
  code: 1,
  out: '',
  err: expect.stringMatching(
    new RegExp(`^${PRODUCT.name}: cannot load the parser: \\S.*; install the dependencies of ${PRODUCT.name} with "npm install"\\n$`),
  ),
};

/** The commands that need the engine, one after the other. */
async function commands(tool: ToolCopy, project: Project): Promise<{ index: Outcome; facts: Outcome }> {
  return { index: await tool.start(['index', project.root]), facts: await tool.start(['debug', 'facts', project.path('a.py')]) };
}

/** Replace the parser library by one whose Parser has the members `parser`. */
function writeLibrary(tool: ToolCopy, parser: string): void {
  tool.write('node_modules/web-tree-sitter/package.json', '{"name":"web-tree-sitter","type":"module","exports":"./index.js"}');
  tool.write('node_modules/web-tree-sitter/index.js', `export class Parser { ${parser} }\nexport class Language {}\nexport class Query {}\n`);
}

describe('without the parser library', () => {
  it('fails with one line that says how to install it, and leaves no index', async () => {
    const project = new Project(FILES);
    const { index, facts } = await commands(new ToolCopy(), project);
    expect(index).toEqual(parserFailure);
    expect(index.err).toContain("Cannot find package 'web-tree-sitter'");
    expect(facts).toEqual(parserFailure);
    expect(readDump(project.root)).toBeNull();
  });

  it('fails the same way when the library is there but cannot start', async () => {
    const tool = new ToolCopy();
    for (const file of ['package.json', 'web-tree-sitter.js']) tool.copy(`node_modules/web-tree-sitter/${file}`);
    expect(await tool.start(['index', new Project(FILES).root])).toEqual(parserFailure);
  });

  it('names only the first line of the cause', async () => {
    const tool = new ToolCopy();
    writeLibrary(tool, "static async init() { throw new Error('no memory left\\n  at the library'); }");
    expect(await tool.start(['index', new Project(FILES).root])).toEqual(
      failure(`cannot load the parser: no memory left; install the dependencies of ${PRODUCT.name} with "npm install"`),
    );
  });

  it('works where nothing has to be parsed', async () => {
    const tool = new ToolCopy();
    const project = new Project(FILES);
    tool.linkPackages();
    tool.copy('grammars/python.wasm');
    expect(await tool.start(['index', project.root])).toMatchObject({ code: 0, out: expect.stringContaining('2 extracted'), err: '' });
    tool.unlinkPackages();
    expect(await tool.start(['index', project.root])).toMatchObject({ code: 0, out: expect.stringContaining('0 extracted, 2 reused'), err: '' });
    project.edit('notes.txt', 'y\n');
    expect(await tool.start(['index', project.root])).toMatchObject({ code: 0, out: expect.stringContaining('1 extracted, 1 reused'), err: '' });
  });

  it('never leaves a rejection unhandled when the extractor is disposed of', async () => {
    const tool = new ToolCopy();
    tool.write(
      'dispose.mjs',
      `import { createExtractor } from './src/core/extract/index.ts';
      const failed = await createExtractor();
      await failed.extract('python', '').catch(() => {});
      failed.dispose();
      const loading = await createExtractor();
      loading.extract('python', '').catch(() => {});
      loading.dispose();
      (await createExtractor()).dispose();
      setTimeout(() => console.log('still here'), 50);\n`,
    );
    expect(await tool.start([], 'dispose.mjs')).toEqual({ code: 0, out: 'still here\n', err: '' });
  });

  it('never leaves a rejection unhandled when the parser fails to free itself either, as after a crash', async () => {
    const tool = new ToolCopy();
    writeLibrary(tool, "static async init() {} delete() { throw new Error('memory access out of bounds'); }");
    tool.write(
      'dispose.mjs',
      `import { createExtractor } from './src/core/extract/index.ts';
      const extractor = await createExtractor();
      await extractor.extract('python', '').catch(({ message }) => console.log(message.slice(0, 21)));
      extractor.dispose();
      setTimeout(() => console.log('still here'), 50);\n`,
    );
    expect(await tool.start([], 'dispose.mjs')).toEqual({ code: 0, out: 'no grammar for python\nstill here\n', err: '' });
  });
});

describe('a warning of Node', () => {
  afterEach(() => void vi.unstubAllEnvs());

  it('is printed, except that SQLite is experimental: the user can do nothing about that', async () => {
    const tool = new ToolCopy();
    tool.write(
      'warn.mjs',
      `import { registerHooks } from 'node:module';
      // Not every version of Node warns of node:sqlite when it is loaded. Any other warning may come at the same moment.
      registerHooks({
        load(url, context, next) {
          if (url === 'node:sqlite') {
            process.emitWarning('SQLite is an experimental feature', 'ExperimentalWarning');
            process.emitWarning('meanwhile', 'ExperimentalWarning');
          }
          return next(url, context);
        },
      });
      process.emitWarning('before', 'ExperimentalWarning');
      await import('./src/cli/main.ts');
      process.emitWarning('after', 'ExperimentalWarning');\n`,
    );
    // Whoever runs the tests may have set these for their own Node. Each one would keep the warnings from stderr.
    vi.stubEnv('NODE_OPTIONS', '--no-warnings');
    vi.stubEnv('NODE_NO_WARNINGS', '1');
    vi.stubEnv('NODE_REDIRECT_WARNINGS', tool.path('warnings.txt'));
    const { code, out, err } = await tool.start([], 'warn.mjs');
    expect({ code, out }).toEqual({ code: 0, out: '' });
    expect(err.match(/\w*Warning: .*/g)).toEqual(['ExperimentalWarning: before', 'ExperimentalWarning: meanwhile', 'ExperimentalWarning: after']);
  });
});

describe('after the build', () => {
  it('gives the same as from the sources, and nothing on stderr', async () => {
    const tool = new ToolCopy();
    tool.linkPackages();
    for (const file of ['tsconfig.json', 'tsconfig.build.json', 'grammars/python.wasm']) tool.copy(file);
    const compiled = await tool.start(['-p', tool.path('tsconfig.build.json')], 'node_modules/typescript/bin/tsc');
    expect(compiled).toEqual({ code: 0, out: '', err: '' });

    const project = new Project(FILES);
    const main = 'dist/cli/main.js';
    expect(await tool.start(['index', project.root], main)).toMatchObject({ code: 0, out: expect.stringContaining('2 extracted'), err: '' });
    for (const argv of [['debug', 'dump', project.root], ['debug', 'facts', project.path('a.py')], ['--help']]) {
      const built = await tool.start(argv, main);
      expect(built).toEqual({ code: 0, out: expect.stringMatching(/\S/), err: '' });
      expect(built).toEqual(await tool.start(argv));
    }
  });
});

describe('with a language that cannot be loaded', () => {
  function toolWith(prepare: (tool: ToolCopy) => void): ToolCopy {
    const tool = new ToolCopy();
    tool.linkPackages();
    prepare(tool);
    return tool;
  }

  it('fails with one line that names the missing grammar', async () => {
    const tool = toolWith(() => {});
    const missing = failure(`no grammar for python: ${tool.path('grammars/python.wasm')} is missing; copy the grammars with "npm run grammars"`);
    expect(await commands(tool, new Project(FILES))).toEqual({ index: missing, facts: missing });
  });

  it('fails with one line that names the file and the line of an invalid query', async () => {
    const tool = toolWith((copy) => {
      copy.copy('grammars/python.wasm');
      copy.write('queries/python/structure.scm', '\n(no_such_node) @name\n');
    });
    expect(await tool.start(['index', new Project(FILES).root])).toEqual(
      failure(`language "python": ${tool.path('queries/python/structure.scm')}:2: Bad node name 'no_such_node'`),
    );
  });

  it('fails with one line and prints nothing else when the .wasm file is valid but holds no grammar', async () => {
    const tool = toolWith((copy) => copy.copy('node_modules/web-tree-sitter/web-tree-sitter.wasm', 'grammars/python.wasm'));
    const { code, out, err } = await tool.start(['index', new Project(FILES).root]);
    expect({ code, out }).toEqual({ code: 1, out: '' });
    expect(err.replace(tool.path('grammars/python.wasm'), '<file>')).toMatch(
      new RegExp(`^${PRODUCT.name}: cannot load the grammar of python from <file>: \\S.*; copy the grammars again with "npm run grammars"\\n$`),
    );
  });
});
