import { expect, it } from 'vitest';
import { indexProject } from '../../src/core/indexer.ts';
import { createFakeExtractor as createExtractor } from './fake-extractor.ts';
import { Project } from './project.ts';

it('a changed README or manifest changes exactly the nodes that show it', async () => {
  const project = new Project({
    'package.json': '{ "name": "shop", "workspaces": ["till"] }',
    'README.md': '# Shop\n\nA shop.\n',
    'src/a.ts': 'export const a = 1;\n',
    'till/package.json': '{ "name": "till",\n  "description": "Takes money." }',
    'till/README.md': 'Not shown.\n',
  });
  const shown = (): Record<string, [string, string | null, number | null]> =>
    Object.fromEntries(project.dump().nodes.filter((node) => node.doc !== '').map((node) => [node.addr, [node.doc, node.docFile, node.docLine]]));

  await indexProject(project.root, { createExtractor });
  const till = ['Takes money.', 'till/package.json', 2];
  expect(shown()).toEqual({ '.': ['A shop.', 'README.md', 3], '@shop': ['A shop.', 'README.md', 3], till, '@till': till });

  project.edit('README.md', '# Shop\n\nA better shop.\n');
  expect((await indexProject(project.root, { createExtractor })).changes).toMatchObject({ nodesAdded: 0, nodesChanged: 2, nodesRemoved: 0 });
  expect(shown()['@shop']).toEqual(['A better shop.', 'README.md', 3]);

  project.edit('till/package.json', '{ "name": "till",\n  "description": "Gives change." }');
  expect((await indexProject(project.root, { createExtractor })).changes).toMatchObject({ nodesAdded: 0, nodesChanged: 2, nodesRemoved: 0 });
  expect(shown()['till']).toEqual(['Gives change.', 'till/package.json', 2]);

  project.edit('till/README.md', 'Still not shown.\n');
  expect((await indexProject(project.root, { createExtractor })).changes).toMatchObject({ nodesChanged: 0 });
});
