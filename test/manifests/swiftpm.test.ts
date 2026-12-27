import { describe, expect, it } from 'vitest';
import { readSwiftPmModules } from '../../src/core/manifests/swiftpm.ts';
import type { FileFacts } from '../../src/core/types.ts';

const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function read(sources: Record<string, string>) {
  const files = new Map(Object.keys(sources).map((path) => [path, facts]));
  return readSwiftPmModules(files, (path) => sources[path] ?? null);
}

const manifest = (targets: string) => `// swift-tools-version:5.9
import PackageDescription
let package = Package(
  name: "Pkg",
  products: [.library(name: "Lib", targets: ["Lib"]), .executable(name: "tool", targets: ["Tool"])],
  dependencies: [.package(url: "https://github.com/apple/swift-log.git", from: "1.0.0")],
  targets: [
${targets}
  ]
)
`;

describe('readSwiftPmModules', () => {
  it('reads one module per target with its default root', () => {
    const out = read({
      'Package.swift': manifest(`
    .target(name: "Lib"),
    .executableTarget(name: "Tool", dependencies: ["Lib"]),
    .testTarget(name: "LibTests", dependencies: ["Lib"]),
    .macro(name: "Macros"),
    .binaryTarget(name: "Bin", path: "Bin.xcframework"),
    .plugin(name: "Plug", capability: .buildTool()),
    .systemLibrary(name: "CLib"),`),
    });
    expect(out).toEqual([
      { name: 'Lib', root: 'Sources/Lib', eco: 'swiftpm', manifest: 'Package.swift', deps: [] },
      { name: 'Tool', root: 'Sources/Tool', eco: 'swiftpm', manifest: 'Package.swift', deps: ['Lib'] },
      { name: 'LibTests', root: 'Tests/LibTests', eco: 'swiftpm', manifest: 'Package.swift', deps: ['Lib'] },
      { name: 'Macros', root: 'Sources/Macros', eco: 'swiftpm', manifest: 'Package.swift', deps: [] },
    ]);
  });

  it('takes no module from what other kinds of target refer to', () => {
    const out = read({
      'Package.swift': manifest(`
    .plugin(name: "P", capability: .buildTool(), dependencies: [.target(name: "Bin"), .target(name: "Gen")]),
    .binaryTarget(name: "Bin", path: "Bin.xcframework"),
    .executableTarget(name: "Gen")`),
    });
    expect(out.map((m) => [m.name, m.deps])).toEqual([['Gen', []]]);
  });

  it('resolves path against the package directory', () => {
    const out = read({
      'ios/Kit/Package.swift': manifest(`
    .target(name: "A", path: "."),
    .target(name: "B", path: "./src/b/"),
    .testTarget(name: "C", path: "../Shared"),
    .target(name: "D", path: "../../../outside"),
    .target(name: "E", path: "/abs"),
    .target(name: "F")`),
    });
    expect(out.map((m) => [m.name, m.root])).toEqual([
      ['A', 'ios/Kit'],
      ['B', 'ios/Kit/src/b'],
      ['C', 'ios/Shared'],
      ['F', 'ios/Kit/Sources/F'],
    ]);
  });

  it('collects dependencies of every form and keeps references apart from declarations', () => {
    const out = read({
      'Package.swift': manifest(`
    .target(
      name: "App",
      dependencies: [
        "Plain",
        .target(name: "Local", condition: .when(platforms: [.iOS])),
        .product(name: "Logging", package: "swift-log", moduleAliases: ["Old": "New"]),
        .byName(name: "Named"),
        .product(name: "Logging", package: "swift-log"),
        variable,
      ],
      resources: [.process("Resources")],
      swiftSettings: [.define("FLAG")]
    ),
    .target(name: "Local", path: "Local")`),
    });
    expect(out.map((m) => [m.name, m.root, m.deps])).toEqual([
      ['App', 'Sources/App', ['Local', 'Logging', 'Named', 'Plain']],
      ['Local', 'Local', []],
    ]);
  });

  it('counts parentheses and commas with strings and comments taken into account', () => {
    const out = read({
      'Package.swift': manifest(`
    // .target(name: "Line"),
    /* .target(name: "Block"), /* nested */ .target(name: "Still"), */
    .target(name: "A", cSettings: [.define("X", to: "), .target(name: \\"Fake\\")")], exclude: [#"a"), ("#, """
      )
      """]),
    .target(name: "B", cSettings: [.unsafeFlags(["-I\\(root + ")")", "//not a comment"])], dependencies: ["A"])`),
    });
    expect(out.map((m) => [m.name, m.deps])).toEqual([
      ['A', []],
      ['B', ['A']],
    ]);
  });

  it('does not take a name or a path that would need evaluation', () => {
    const out = read({
      'Package.swift': manifest(`
    .target(name: prefix + "A"),
    .target(name: "\\(prefix)B"),
    .target(name: "C", path: root),
    .target(path: "D"),
    .target(name: "E", dependencies: shared + ["F", .product(name: name, package: "p")])`),
    });
    expect(out.map((m) => [m.name, m.deps])).toEqual([['E', ['F']]]);
  });

  it('reads every Package.swift and no other file', () => {
    const out = read({
      'b/Package.swift': manifest('.target(name: "B")'),
      'a/Package.swift': manifest('.target(name: "A")'),
      'a/Package@swift-5.9.swift': manifest('.target(name: "No")'),
    });
    expect(out.map((m) => m.name)).toEqual(['A', 'B']);
  });

  it('keeps the targets before a truncation and does not throw', () => {
    const out = read({ 'Package.swift': 'targets: [.target(name: "A"), .target(name: "B", dependencies: [.target(name: "C")' });
    expect(out.map((m) => m.name)).toEqual(['A']);
    expect(read({ 'Package.swift': '"\\('.repeat(20_000) })).toEqual([]);
    expect(read({ 'Package.swift': ')]}.target)' })).toEqual([]);
    expect(readSwiftPmModules(new Map([['Package.swift', facts]]), () => null)).toEqual([]);
  });
});
