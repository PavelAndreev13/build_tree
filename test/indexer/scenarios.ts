import { describe, expect, it } from 'vitest';
import { indexProject } from '../../src/core/indexer.ts';
import type { GraphDump } from '../../src/core/types.ts';
import { type ExtractorFactory, spyOn } from './fake-extractor.ts';
import { addresses, arrows, type Files, Project } from './project.ts';

interface Scenario {
  title: string;
  files: Files;
  /** What must hold before the change: without it a passing scenario could mean that nothing was indexed. */
  before(dump: GraphDump): void;
  change(project: Project): void;
  after(dump: GraphDump): void;
  /** How many files the incremental run extracts. */
  extracted: number;
}

/** Sources are valid TypeScript and Python, and only addresses and edges are asserted: any correct engine passes. */
const SCENARIOS: Scenario[] = [
  {
    title: 'a file is edited',
    files: {
      'src/a.ts': "import { b } from './b';\nexport const a = 1;\n",
      'src/b.ts': 'export const b = 1;\nexport const other = 1;\n',
      'README.md': '# Title\n\nText.\n',
    },
    before: (dump) => expect(arrows(dump)).toEqual(['src/a.ts -> src/b.ts::b']),
    change: (p) => p.edit('src/a.ts', "import { other } from './b';\nexport function added() {}\n"),
    after(dump) {
      expect(arrows(dump)).toEqual(['src/a.ts -> src/b.ts::other']);
      expect(addresses(dump)).toContain('src/a.ts::added');
      expect(addresses(dump)).not.toContain('src/a.ts::a');
    },
    extracted: 1,
  },
  {
    title: 'a file that others import is deleted',
    files: {
      'src/a.ts': "import { Base } from './base';\nexport class A extends Base {}\n",
      'src/base.ts': 'export class Base {}\n',
      'src/index.ts': "export { Base } from './base';\n",
    },
    before(dump) {
      expect(arrows(dump)).toEqual(['src/a.ts -> src/base.ts::Base', 'src/index.ts -> src/base.ts::Base']);
      expect(arrows(dump, 'inherits')).toEqual(['src/a.ts::A -> src/base.ts::Base']);
    },
    change: (p) => p.remove('src/base.ts'),
    after(dump) {
      expect(arrows(dump)).toEqual(['src/a.ts -> ? ./base', 'src/index.ts -> ? ./base']);
      expect(addresses(dump).filter((addr) => addr.startsWith('src/base.ts'))).toEqual([]);
    },
    extracted: 0,
  },
  {
    title: 'a file is added that closes a dangling import',
    files: { 'src/a.ts': "import { late } from './late';\nexport const a = 1;\n" },
    before: (dump) => expect(arrows(dump)).toEqual(['src/a.ts -> ? ./late']),
    change: (p) => p.write('src/late.ts', 'export const late = 1;\n'),
    after: (dump) => expect(arrows(dump)).toEqual(['src/a.ts -> src/late.ts::late']),
    extracted: 1,
  },
  {
    title: 'index.ts is added to a directory',
    files: {
      'src/a.ts': "import { x } from './lib';\nexport const a = 1;\n",
      'src/lib/x.ts': 'export const x = 1;\n',
    },
    before: (dump) => expect(arrows(dump)).toEqual(['src/a.ts -> ? ./lib']),
    change: (p) => p.write('src/lib/index.ts', "export { x } from './x';\n"),
    after: (dump) =>
      expect(arrows(dump)).toEqual(['src/a.ts -> src/lib/x.ts::x', 'src/lib/index.ts -> src/lib/x.ts::x']),
    extracted: 1,
  },
  {
    title: '__init__.py is added to a directory',
    files: {
      'main.py': 'from pkg import helper\n',
      'pkg/impl.py': 'def helper():\n    pass\n',
      'README.md': '# Title\n',
    },
    before: (dump) => expect(arrows(dump)).toEqual(['main.py -> pkg']),
    change: (p) => p.write('pkg/__init__.py', 'from .impl import helper\n'),
    after: (dump) =>
      expect(arrows(dump)).toEqual(['main.py -> pkg/impl.py::helper', 'pkg/__init__.py -> pkg/impl.py::helper']),
    extracted: 1,
  },
  {
    title: 'an imported symbol is renamed',
    files: {
      'app.py': 'from lib import old\nimport lib\n',
      'lib.py': 'def old():\n    pass\n',
    },
    before: (dump) => expect(arrows(dump)).toEqual(['app.py -> lib.py', 'app.py -> lib.py::old']),
    change: (p) => p.edit('lib.py', 'def renamed():\n    pass\n'),
    after(dump) {
      expect(arrows(dump)).toEqual(['app.py -> lib.py', 'app.py -> lib.py']);
      expect(addresses(dump)).toContain('lib.py::renamed');
      expect(addresses(dump)).not.toContain('lib.py::old');
    },
    extracted: 1,
  },
  {
    title: 'a directory is renamed',
    files: {
      'src/a.ts': "import { x } from './old/x';\nimport { y } from './new/y';\nexport const a = 1;\n",
      'src/old/x.ts': "import { y } from './y';\nexport const x = 1;\n",
      'src/old/y.ts': 'export const y = 1;\n',
    },
    before: (dump) =>
      expect(arrows(dump)).toEqual([
        'src/a.ts -> ? ./new/y',
        'src/a.ts -> src/old/x.ts::x',
        'src/old/x.ts -> src/old/y.ts::y',
      ]),
    change: (p) => p.move('src/old', 'src/new'),
    after(dump) {
      expect(arrows(dump)).toEqual([
        'src/a.ts -> ? ./old/x',
        'src/a.ts -> src/new/y.ts::y',
        'src/new/x.ts -> src/new/y.ts::y',
      ]);
      expect(addresses(dump).filter((addr) => addr.startsWith('src/old'))).toEqual([]);
    },
    extracted: 2,
  },
  {
    title: 'only the time of a file changes',
    files: {
      'src/a.ts': "import { b } from './b';\nexport const a = 1;\n",
      'src/b.ts': 'export const b = 1;\n',
    },
    before: (dump) => expect(arrows(dump)).toEqual(['src/a.ts -> src/b.ts::b']),
    change: (p) => p.touch('src/b.ts'),
    after: (dump) => expect(arrows(dump)).toEqual(['src/a.ts -> src/b.ts::b']),
    extracted: 0,
  },
];

/** The incremental scenarios of the indexer, for any extraction engine. */
export function describeScenarios(engine: string, createExtractor: ExtractorFactory): void {
  describe(`incremental runs equal a full rebuild (${engine})`, () => {
    it.each(SCENARIOS)('$title', async ({ files, before, change, after, extracted }) => {
      const project = new Project(files);
      await indexProject(project.root, { createExtractor });
      before(project.dump());

      change(project);
      const spy = spyOn(createExtractor);
      const report = await indexProject(project.root, { createExtractor: spy.factory });
      const incremental = project.dump();
      after(incremental);
      expect(spy.calls).toHaveLength(extracted);
      expect(report.files.extracted).toBe(extracted);

      const rebuilt = await indexProject(project.root, { createExtractor, full: true });
      expect(rebuilt.files.extracted).toBe(rebuilt.files.total);
      expect(project.dump()).toEqual(incremental);

      project.remove(project.stateDir.slice(project.root.length + 1));
      await indexProject(project.root, { createExtractor });
      expect(project.dump()).toEqual(incremental);
    });
  });
}
