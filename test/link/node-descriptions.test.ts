import { describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { linkRepo } from '../../src/core/link/link.ts';
import type { FileFacts, ModuleFact, NodeRecord, RepoView } from '../../src/core/types.ts';
import { file, fake, orders, repoOf } from './facts.ts';

const registry = loadLanguages();

function nodesOf(files: Record<string, FileFacts>, texts: Record<string, string> = {}, modules: ModuleFact[] = []): Map<string, NodeRecord> {
  const all = { ...files, ...Object.fromEntries(Object.keys(texts).map((path) => [path, file('')])) };
  const repo: RepoView = { ...repoOf(all, modules), readText: (path) => texts[path] ?? null };
  return new Map(linkRepo(repo, registry, fake({})).nodes.map((node) => [node.addr, node]));
}
const about = (node: NodeRecord | undefined) => node && [node.doc, node.docFile, node.docLine];
const nothing = ['', null, null];

describe('the description of a node', () => {
  it('of a file is its own, with the line; that of a declaration stands right at it', () => {
    const nodes = nodesOf({ 'src/a.py': file('python', ['type A'], { doc: 'About a.', docLine: 2 }), 'src/b.py': file('python') });
    expect(about(nodes.get('src/a.py'))).toEqual(['About a.', null, 2]);
    expect(about(nodes.get('src/b.py'))).toEqual(nothing);
    const declared = file('python', ['type A']);
    declared.defs[0]!.doc = 'An A.';
    expect(about(nodesOf({ 'src/a.py': declared }).get('src/a.py::A'))).toEqual(['An A.', null, null]);
  });

  it('of a file that says nothing is that of the declaration it is named after', () => {
    const documented = (docs: Record<string, string>, extra: Partial<FileFacts> = {}): FileFacts => {
      const facts = file('swift', Object.keys(docs), extra);
      for (const [i, doc] of Object.values(docs).entries()) if (doc !== '') facts.defs[i]!.doc = doc;
      return facts;
    };
    const nodes = nodesOf({
      'Shop.swift': documented({ 'type Till': 'A till.', 'type Till.Shop': 'Not this.', 'member shop': 'Nor this.', 'type Shop': 'A shop.' }),
      'lib/http_client.rb': documented({ 'module Net': 'The net.', 'class Net.HTTPClient': 'Talks.' }),
      'src/use-cart.ts': documented({ 'type Options': 'Options.', 'member useCart': 'Fills a cart.' }),
      'src/shop.service.ts': documented({ 'class ShopService': 'Serves.' }),
      'src/request.ts': documented({ 'class HonoRequest': 'A request.', 'member HonoRequest.request': 'Not this.' }),
      'src/Own.swift': documented({ 'type Own': 'Not this.' }, { doc: 'About itself.', docLine: 1 }),
      'src/Bare.swift': documented({ 'type Bare': '', 'type Other': 'Other.' }),
      'src/+.swift': documented({ 'type +': 'An operator.' }),
    });
    expect(about(nodes.get('Shop.swift'))).toEqual(['A shop.', null, 104]);
    expect(about(nodes.get('lib/http_client.rb'))).toEqual(['Talks.', null, 102]);
    expect(about(nodes.get('src/use-cart.ts'))).toEqual(['Fills a cart.', null, 102]);
    expect(about(nodes.get('src/shop.service.ts'))).toEqual(['Serves.', null, 101]);
    expect(about(nodes.get('src/Own.swift'))).toEqual(['About itself.', null, 1]);
    for (const path of ['src/request.ts', 'src/Bare.swift', 'src/%2B.swift']) expect(about(nodes.get(path)), path).toEqual(nothing);
  });

  it('of a directory and of the project names the file that holds it, by its address', () => {
    const nodes = nodesOf({ 'my src/__init__.py': file('python', [], { doc: 'Sells things.', docLine: 1 }), 'lib/x.py': file('python') }, { 'README.md': '# Shop\n\nA shop.\n' });
    expect(about(nodes.get('my%20src'))).toEqual(['Sells things.', 'my%20src/__init__.py', 1]);
    expect(about(nodes.get('.'))).toEqual(['A shop.', 'README.md', 3]);
    expect(about(nodes.get('lib'))).toEqual(nothing);
  });

  it('of a module comes from its manifest first; an external package has none', () => {
    const shop: ModuleFact = {
      name: 'shop', root: 'shop', eco: 'npm', manifest: 'shop/package.json', deps: ['react'], doc: { text: 'A shop.', file: 'shop/package.json', line: 4 },
    };
    const nodes = nodesOf({}, { 'shop/package.json': '{}', 'shop/README.md': 'Read me.' }, [shop, { ...shop, name: 'till', root: 'till', deps: [] }]);
    expect(about(nodes.get('@shop'))).toEqual(['A shop.', 'shop/package.json', 4]);
    expect(about(nodes.get('shop'))).toEqual(['A shop.', 'shop/package.json', 4]);
    expect(about(nodes.get('@react'))).toEqual(nothing);
  });

  it('does not depend on the order of files and modules', () => {
    const files: [string, FileFacts][] = ['index.ts', 'index.js', 'index.tsx', 'other.ts'].map((name) => [`a/${name}`, file('typescript', [], { doc: `In ${name}.`, docLine: 1 })]);
    const modules = ['c', 'a', 'b'].map((name): ModuleFact => ({
      name, root: 'a', eco: 'npm', manifest: '', deps: [], ...(name === 'a' ? {} : { doc: { text: `By ${name}.`, file: 'a/other.ts', line: 1 } }),
    }));
    for (const order of orders) {
      const nodes = nodesOf(Object.fromEntries(order(files)), {}, order(modules));
      expect(['a', '@a', '@b', '@c'].map((addr) => nodes.get(addr)!.doc)).toEqual(['By b.', 'By b.', 'By b.', 'By c.']);
    }
  });
});
