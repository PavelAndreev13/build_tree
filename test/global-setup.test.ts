/** The test run of a clone in which the grammars have not been copied yet. */
import { expect, it } from 'vitest';
import { ToolCopy } from './indexer/tool-copy.ts';

it('a run ends at once with one line that says how to get the grammars when some are missing', async () => {
  const tool = new ToolCopy();
  tool.linkPackages();
  for (const file of ['vitest.config.ts', 'test/global-setup.ts', 'grammars/python.wasm']) tool.copy(file);
  tool.write('test/any.test.ts', "import { it } from 'vitest';\nit('was reached', () => console.log('reached'));\n");
  // Its caches would go into the linked packages.
  const options = ['--root', tool.root, '--configLoader', 'native', '--fsModuleCachePath', tool.path('cache')];
  const { code, out, err } = await tool.start(['run', ...options], 'node_modules/vitest/vitest.mjs');
  expect({ code, err }).toEqual({ code: 1, err: '14 of 15 grammars are missing, and the tests need them; copy them with: npm run grammars\n' });
  expect(out).not.toContain('reached');
});
