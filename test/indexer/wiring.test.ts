import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractorFactory } from '../../src/cli/wiring.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { Project } from './project.ts';

const MAIN = fileURLToPath(new URL('../../src/cli/main.ts', import.meta.url));

describe('command-line wiring', () => {
  it('gives the commands an engine that reads real source', async () => {
    const factory = extractorFactory();
    if (!factory) throw new Error('the command line has no extraction engine');
    const extractor = await factory(loadLanguages());
    try {
      const facts = await extractor.extract('python', 'import os\n\nclass Shape:\n    def area(self):\n        return 0\n');
      expect(facts.defs.map((def) => def.sym)).toEqual(['Shape', 'Shape.area']);
      expect(facts.imports.map((imp) => imp.spec)).toEqual(['os']);
    } finally {
      extractor.dispose();
    }
  });

  it('indexes a project from the command line with no engine passed in', () => {
    const project = new Project({
      'app/main.py': 'from .models import User\n\n\nclass Admin(User):\n    pass\n',
      'app/models.py': 'class User:\n    pass\n',
    });
    const result = spawnSync(process.execPath, [MAIN, 'index', project.root, '--json'], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.files).toMatchObject({ total: 2, extracted: 2 });
    expect(report.edges).toMatchObject({ imports: 1, inherits: 1 });
    expect(report.imports).toMatchObject({ resolved: 1, unresolved: 0 });
  });
});
