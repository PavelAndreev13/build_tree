/** Runs with the real engine and the languages of a temporary package root, one of which cannot be loaded. */
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { indexProject, readDump } from '../../src/core/indexer.ts';
import { EngineLoadError } from '../../src/core/types.ts';
import { FUNCTIONS, packageRoot } from '../extract/package-root.ts';
import { addresses, Project, stored } from './project.ts';

const languages = vi.hoisted(() => ({ root: '' }));
vi.mock('../../src/core/paths.ts', () => ({
  get PACKAGE_ROOT() {
    return languages.root;
  },
}));

const index = (project: Project, full = false) => indexProject(project.root, { createExtractor, full });

const everything = (project: Project) => ({ dump: project.dump(), ...stored(project) });

/** Files of the healthy language come before and after the one that cannot be extracted. */
const FILES = {
  'a.good': 'def a(): pass\n',
  'b.bad': 'package b\n\nfunc b() {}\n',
  'c.good': 'def c(): pass\n',
};
const COMPLETE = ['.', 'a.good', 'a.good::a', 'b.bad', 'b.bad::b', 'c.good', 'c.good::c'];

const GRAMMAR = 'grammars/go.wasm';
const QUERY = 'queries/bad/structure.scm';

describe.each<{ cause: string; broken: string; damage: (file: string) => void; message: (file: string) => string }>([
  {
    cause: 'has no grammar file',
    broken: GRAMMAR,
    damage: (file) => rmSync(file),
    message: (file) => `no grammar for bad: ${file} is missing; copy the grammars with "npm run grammars"`,
  },
  {
    cause: 'has a damaged grammar file',
    broken: GRAMMAR,
    damage: (file) => writeFileSync(file, readFileSync(file).subarray(0, 1000)),
    message: (file) => `cannot load the grammar of bad from ${file}: `,
  },
  {
    cause: 'has an invalid query',
    broken: QUERY,
    damage: (file) => appendFileSync(file, '\n(no_such_node) @name\n'),
    message: (file) => `language "bad": ${file}:2: Bad node name 'no_such_node'`,
  },
])('a run in which a language $cause', ({ broken, damage, message }) => {
  /** Two languages, and the way to break the second and to mend it. */
  function setUp(): { fail: (project: Project, full?: boolean) => Promise<void>; mend: () => void; breakIt: () => void } {
    languages.root = packageRoot({
      good: { grammar: 'python', structure: FUNCTIONS },
      bad: { grammar: 'go', structure: '(function_declaration name: (identifier) @name body: (block) @body) @def.member.function' },
    });
    const file = join(languages.root, broken);
    const intact = readFileSync(file);
    return {
      breakIt: () => damage(file),
      mend: () => writeFileSync(file, intact),
      async fail(project, full) {
        const error = await index(project, full).catch((reason: unknown) => reason);
        expect(error).toMatchObject({ message: expect.stringContaining(message(file)) });
        expect(error).toBeInstanceOf(EngineLoadError);
      },
    };
  }

  it('fails and keeps the rows, the facts and the graph of the index; the next one after the repair completes it', async () => {
    const { breakIt, fail, mend } = setUp();
    const project = new Project({ ...FILES, 'gone.good': '' });
    await index(project);
    const before = everything(project);
    expect(addresses(before.dump)).toEqual([...COMPLETE, 'gone.good']);

    breakIt();
    project.edit('a.good', 'def first(): pass\n');
    project.edit('b.bad', 'package b\n\nfunc second() {}\n');
    project.edit('c.good', 'def third(): pass\n');
    project.remove('gone.good');
    await fail(project);
    expect(everything(project)).toEqual(before);
    await fail(project, true);
    expect(everything(project)).toEqual(before);

    mend();
    expect((await index(project)).files).toMatchObject({ total: 3, extracted: 3, removed: 1 });
    const after = everything(project);
    expect(addresses(after.dump)).toEqual(['.', 'a.good', 'a.good::first', 'b.bad', 'b.bad::second', 'c.good', 'c.good::third']);
    await index(project, true);
    expect(everything(project)).toEqual(after);
  });

  it('leaves a project without an index when it is the first one; the next one after the repair is complete', async () => {
    const { breakIt, fail, mend } = setUp();
    const project = new Project(FILES);
    breakIt();
    await fail(project);
    expect(readDump(project.root)).toBeNull();
    mend();
    await index(project);
    expect(addresses(project.dump())).toEqual(COMPLETE);
  });
});

describe('a language without its grammar file', () => {
  it('does not disturb a run that extracts no file of it', async () => {
    languages.root = packageRoot({ good: { grammar: 'python', structure: FUNCTIONS }, bad: { grammar: 'go', structure: FUNCTIONS.replace('definition', 'declaration') } });
    const project = new Project({ 'a.good': FILES['a.good'], 'c.good': FILES['c.good'] });
    await index(project);
    project.write('b.bad', FILES['b.bad']);
    await index(project);
    const before = everything(project);
    rmSync(join(languages.root, GRAMMAR));

    expect((await index(project)).files).toMatchObject({ extracted: 0, reused: 3 });
    expect(everything(project)).toEqual(before);
    project.edit('a.good', 'def again(): pass\n');
    expect((await index(project)).files).toMatchObject({ extracted: 1, reused: 2 });
    expect(addresses(project.dump())).toEqual(['.', 'a.good', 'a.good::again', 'b.bad', 'b.bad::b', 'c.good', 'c.good::c']);
  });
});
