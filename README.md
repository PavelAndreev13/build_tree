# build_tree

**English** | [Русский](README.ru.md)

`build_tree` reads a project and builds a graph of its code. The nodes of the graph are modules, folders, files, types and their members. The edges are the links between them: what imports what, what inherits from what, and what depends on what according to a manifest. Every node has one address. Every edge records the line of code it comes from and how far you can trust it.

You can move through a graph like this the way you move through folders: open one level at a time, without reading all the code. Terminal commands and [a server for AI agents](#connecting-to-an-ai-agent-mcp) are being built for this; [a map in the browser](#map) is planned.

![The map: the project tree on the left, a board with folders and arrows between them on the right, the description of the open folder at the bottom](docs/images/en/map-folder.webp)

*This is how the map will look. The picture is a prototype snapshot made from the real index of this project; there is no `map` command yet.*

The tool sends nothing over the network and does not run the project's code. It writes only to the `.build_tree/` folder inside the project.

## What works today

| feature | status |
|---|---|
| Tree of folders and files for any project | works |
| Declarations, base types and imports: TypeScript, TSX, JavaScript, Python, Go | works |
| Resolving the import target for these languages | works, with [limitations](#limitations) |
| Modules and dependencies from the manifests of npm and pnpm, Python, Go, Cargo, Gradle and SwiftPM | works |
| Descriptions of files, folders and modules, in the code author's own words | works |
| Index update: only the changed files are processed | works |
| The `find`, `open` and `edges` commands and the MCP server | in progress, next in line |
| Java, Kotlin, Rust, C, C++, C#, Ruby, PHP, Swift, Objective-C | the files are visible; declarations and imports are in progress |
| Live map in the browser | planned |

The order of the work is described in the [roadmap](docs/ROADMAP.md) (in Russian).

## Installation

You need Git and Node.js 24 or newer. Tested on macOS with Node.js 24.13 and 26.13.

```bash
git clone https://github.com/PavelAndreev13/build_tree.git ~/build_tree
cd ~/build_tree
npm ci
npm run grammars
npm run grammars -- --check
```

- `npm ci` installs the dependencies, about 470 MB. Almost all of that is grammar sources and development tools. Package install scripts are turned off in `.npmrc`.
- `npm run grammars` copies 15 grammars from `node_modules` to `grammars/`. It does not need network access.
- The last command checks the copies against `grammars/grammars.lock.json`. If everything is in place, it prints `grammars ok: 15`.

There is nothing to build: Node.js runs TypeScript directly.

Almost all of the installed packages are no longer needed to run the tool. To free up the space, remove them:

```bash
npm prune --omit=dev
```

About 5 MB is left in `node_modules` and 30 MB in `grammars/`. `npm test` and `npm run grammars` need the packages again; `npm ci` brings them back.

To update the tool, run `git pull`, `npm ci` and `npm run grammars`. To remove it, delete the `~/build_tree` folder and the `.build_tree/` folders in your projects.

## First run

To avoid typing the full path, define an alias. All the commands below use it.

```bash
alias build_tree='node ~/build_tree/src/cli/main.ts'
```

Go to the root of your project and build the index:

```bash
cd ~/my-project
build_tree index
```

Here is the report for the sample project `demo`: eight files, TypeScript and Python.

```text
Indexed …/demo
Files:    8, listed by git
          parsed: typescript 4, python 2
          tree only: (no language) 2
          8 extracted, 0 reused, 0 removed
Nodes:    27 (file 8, member 7, dir 4, type 4, external 2, module 1, repo 1)
Edges:    11 (imports 8, conforms 1, depends 1, inherits 1)
Imports:  5 in the project, 2 external, 1 not found
Errors:   0 files with parse errors
Time:     320 ms (discover 84, read and extract 228, link 5, write 3)
```

| line | what it means |
|---|---|
| `Files` | how many files are in the index and where the list comes from: from Git or from walking the folder |
| `parsed` | files whose declarations and imports are read, by language |
| `tree only` | files for which the graph holds only the name and the line count |
| `extracted`, `reused`, `removed` | files processed in this run; unchanged files taken from the previous index; files gone since the previous run |
| `skipped` | binary files and files larger than 1 MiB; the line is omitted when there are none |
| `Nodes`, `Edges` | nodes and edges by kind |
| `Imports` | how many imports lead into the project, how many lead to external packages, and how many have a target that is not found |
| `Errors` | files with parse errors and files that could not be read. The index is built anyway |

The index is built for the folder you run the command from. A run from a subfolder builds a separate index for that subfolder only.

You can index a project right after cloning it: you do not need to build it or install its dependencies. To delete the index, delete the `.build_tree/` folder; `git status` does not show this folder.

### See the edges

Until the navigation commands exist, you can print the whole graph and pick out what you need:

```bash
build_tree debug dump | node -e '
const { edges } = JSON.parse(require("fs").readFileSync(0, "utf8"));
for (const e of edges) console.log(e.src, "->", e.dst ?? `? ${e.detail}`, e.kind, e.prov, `${e.file}:${e.line}`);
' | grep -- '-> src/core/session.ts::Session '
```

The output answers the question "what uses the `Session` class?":

```text
src/api/server.ts -> src/core/session.ts::Session imports resolved src/api/server.ts:2
src/core/index.ts -> src/core/session.ts::Session imports resolved src/core/index.ts:1
```

Each line shows where the edge starts, where it ends, the kind of edge, the provenance and the place in the code. `server.ts` says `import { Session } from '../core'`, but the edge leads to the class itself, not to the folder: the re-export is traced to the file where the class is declared.

## Commands

| command | what it does |
|---|---|
| `build_tree index [folder] [--full] [--json]` | builds or updates the index. `--full` reads all the files again; `--json` prints the report as JSON |
| `build_tree debug facts <file>` | prints as JSON what is extracted from one file. No index is needed |
| `build_tree debug dump [folder]` | prints the whole graph as JSON |
| `build_tree --help` | help |

Exit codes: `0` means success, `1` means an error or invalid arguments, and `3` means that another process is writing the index right now. An error is printed as one line on stderr:

| message | what to do |
|---|---|
| `not a directory: …` | pass an existing folder |
| `no index in …` | run `build_tree index` first |
| `another process is writing the index` | wait for the other run to end |
| `no grammar for …` | run `npm run grammars` in the tool's folder |
| `cannot load the parser: …` | run `npm ci` and `npm run grammars` in the tool's folder |
| `the index was written by another version …`, `the index in … is damaged …` | run `build_tree index`: it builds the index again |

## Connecting to an AI agent (MCP)

[MCP](https://modelcontextprotocol.io) is a protocol that an AI agent in an editor or in a terminal uses to call external tools.

> **Status.** There is no `mcp` command in this version yet; it is being built now. The setup below will work once the command exists; this section will be updated when the server appears in the repository.

**1. Install the tool** as described under [Installation](#installation), then build the index of your project with `build_tree index`.

**2. Add the server to the agent's settings.** Most MCP clients read an entry like this:

```json
{
  "mcpServers": {
    "build_tree": {
      "command": "node",
      "args": ["/full/path/to/build_tree/src/cli/main.ts", "mcp", "/full/path/to/project"]
    }
  }
}
```

Each client has its own settings file, often `.mcp.json` in the project root or `mcp.json` in the editor's settings folder. The paths must be full: the client does not expand `~`.

**3. Restart the agent** and check that the list of tools has three new ones:

| tool | what question it answers |
|---|---|
| `code_find` | where a name is declared |
| `code_open` | what is inside a folder, file or type and how these parts are linked |
| `code_edges` | which lines of code are behind an edge |

All three only read code and return text. The server runs on your machine, talks to the agent over standard input and output, and does not access the network.

Until the server exists, an agent with access to a terminal can run `build_tree index` and `build_tree debug dump` directly, as in the example [above](#see-the-edges).

## Addresses

| address | node |
|---|---|
| `.` | project root |
| `src/core` | folder |
| `src/core/session.ts` | file |
| `src/core/session.ts::Session` | type |
| `src/core/session.ts::Session.save` | member of a type |
| `src/api/server.ts::start` | top-level function |
| `@demo`, `@zod` | module of the project, external package |

An address is made up of a path and names. It has no line numbers, so an edit higher up in the file does not change the address. The same address works in a terminal, in a URL and in JSON. The full rules are in [docs/address-grammar.md](docs/address-grammar.md) (in Russian).

## Nodes and edges

Nodes: project (`repo`), module (`module`), folder (`dir`), file (`file`), type (`type`), member of a type or top-level declaration (`member`), members declared outside their type (`ext`), external package (`external`).

| edge | what it means |
|---|---|
| `imports` | a file imports a declaration, a file, a folder or a package |
| `inherits`, `conforms` | a type inherits from a base type; a type implements an interface |
| `extends` | members declared outside their type extend that type |
| `uses` | a declaration mentions a type; today only in Go and always as a guess |
| `depends` | the dependency is written in a manifest |

Every edge has a file, a line and a provenance:

| provenance | what it means |
|---|---|
| `syntax` | read straight from the code: the target is an external package or is not found |
| `resolved` | the target is found by the rules of the language |
| `heuristic` | a guess: several targets fit or the rule is not exact |
| `manifest` | written in a manifest |

An edge whose target is not found is still kept: it has no target, but it records the name as written in the code.

A **frame** is one level of the graph: the parts of a node and the edges between them. File edges are combined into folder edges, and you can see how many links are behind each folder edge. The `open` command, the MCP server and the map will show frames.

## How a project is walked

1. **The file list.** In a Git working tree, Git supplies the list: tracked files plus untracked files that `.gitignore` does not exclude. Without Git, the tool walks the folder itself; it understands only the root `.gitignore`, and only the simple rules in it.
2. **What is always left out:** `.git`, `node_modules`, `Pods`, `DerivedData`, `.build`, `dist`, `.build_tree` and symbolic links. In a Git working tree, nested repositories and submodules are left out too: index them separately. A file larger than 1 MiB gets a node but is not read.
3. **The language** is detected by the extension; for `.h`, by the content.
4. **From a file** the tool takes declarations with their line numbers, signatures and doc comments, as well as base types, imports and exports. Declarations inside a function body do not become nodes. A file with a syntax error is still read: whatever can be parsed is kept. The exact rules are in [docs/query-conventions.md](docs/query-conventions.md) (in Russian).
5. **Modules** are taken from manifests: `package.json`, `pnpm-workspace.yaml`, `pyproject.toml`, `setup.cfg`, `setup.py`, `go.mod`, `Cargo.toml`, `settings.gradle`, `Package.swift`. A manifest is read as text and is not run. If there are no manifests, the top-level folders that contain code count as modules.
6. **Links** are built at the end, once all the files have been read.

| language | extensions | what is read |
|---|---|---|
| TypeScript, TSX | `.ts` `.mts` `.cts`, `.tsx` | declarations, imports, import targets |
| JavaScript | `.js` `.mjs` `.cjs` `.jsx` | the same, along with `require` and `module.exports` |
| Python | `.py` `.pyi` | declarations, imports, import targets |
| Go | `.go` | the same, plus mentions of types |
| Java, Kotlin, Rust, C, C++, C#, Ruby, PHP, Swift, Objective-C | the usual extensions for each language | for now only the file name and the line count |

## How changes are detected

The index changes only when you run `build_tree index`. There is no background process.

- A file whose size and time have not changed is not read. If either has changed, the hash of the content decides whether the file is processed again.
- Edges are recomputed for the whole project on every run. So a new file at once becomes the target of an import that was waiting for it.
- A rename removes the old node and adds a new one, because the address is built from the path.
- The result is the same as after a full rebuild. But an edit that changed neither the size nor the time of a file is not detected; in that case, run `build_tree index --full`.
- Only one process writes the index at a time. An interrupted run leaves the previous index intact.

The file `src/api/routes.ts`, which an import in `server.ts` was waiting for, has been added to `demo`. On the next run, one file is processed and the target is found:

```text
          1 extracted, 8 reused, 0 removed
Imports:  6 in the project, 2 external, 0 not found
```

How long it takes on two open-source projects: for hono (561 files), the first run takes about 1.1 s and a repeat run with no changes takes 0.09 s; for httpx (125 files), 0.3 and 0.05 s. Measured on December 27, 2026, on one machine, not counting the startup time of Node.js.

## Map

There is no `map` command yet. The picture at the top of the page and the two below are taken from the prototype that the map will be modeled on.

- **On the left is the tree** of the project, **on the right the board** with the contents of the open folder. An arrow means that one card uses the other; the number on it is how many such links there are.
- **Clicking** a card opens it; clicking an arrow shows the lines of code behind it.
- **At the bottom is the description**: the code author's own words, what the node uses and what uses it.
- **Appearance and language** follow the system settings; you can change both.

![Mock-up: a green light runs along the tree to the cart folder, and its card has the label "changing"](docs/images/en/map-live.webp)

*A mock-up with a made-up project. While files in a folder are changing, a green light runs along the tree to that folder. The map does not know what is changing them: an agent, an editor or Git.*

![Dark appearance: the declarations in the file indexer.ts and their members](docs/images/en/map-file-dark.webp)

*Dark appearance, with a file open.*

## The token savings scale

In the description of a project, a folder or a file, the map will show a scale: the percentage by which the frame is shorter than what you would otherwise have to read. The prototype computed the numbers below on December 27, 2026, from the code of this project (431 files):

| what is open | frame | shorter than code search | shorter than reading the files in full |
|---|---|---|---|
| the whole project | ≈ 112 tokens | by 99.3% | by 99.9% |
| the folder `src/core` | ≈ 257 tokens | by 95% | by 99.7% |
| the file `src/core/indexer.ts` | ≈ 1.2k tokens | by 5% | by 79% |
| the file `src/core/address.ts` | ≈ 456 tokens | longer by 17% | by 85% |

Here, "code search" means the lines that a search for imports and declarations would return: for a folder, the list of files and their imports; for a file, its declarations and imports. Tokens are estimated as the number of characters divided by three.

This compares text sizes, not what an agent spends. Against code search, the gain for a folder is large: hundreds of import lines are combined into a few edges. For a single file there is almost no gain, and sometimes the frame is longer. In a trial measurement with 14 questions that each take one step, an agent given such frames did not spend fewer tokens than with ordinary search. Overview questions that take several steps have not been measured yet.

## Limitations

- **Environment.** Linux and Windows are not tested.
- **Path aliases** from `tsconfig.json` (`paths`, `baseUrl`) are not read, so an import that uses one is reported as not found.
- **Python.** A `.pyi` file does not become an import target. An import of a submodule that is not in the project leads to the package itself. The import resolver for Python is being rewritten now.
- **Modules.** A nested `package.json` that is not in `workspaces` does not become a module. `requirements.txt` and the optional dependencies from `pyproject.toml` are not read.
- **Files.** Text in UTF-16 counts as binary. The names of skipped files appear only in the `--json` report.
- **Xcode.** Xcode targets from `.xcodeproj` are not read; if there are no other manifests, folders become modules.
- **Function calls** are not part of the graph.

## Development

```bash
npm ci
npm run grammars
npm test
npm run typecheck
```

`npm run grammars` is needed once: without the grammars the tests do not pass.

```text
src/cli/         commands
src/core/        core: file list, extraction, links, store
queries/<id>/    language: language.json and .scm queries
grammars/        .wasm grammars, their licenses and checksums
scripts/         copying and checking the grammars
test/            tests; reference fixtures of the languages in test/fixtures/lang/<id>/
docs/            roadmap, rules, address grammar
```

A language is defined by data, not code: a `queries/<id>/` folder with settings and queries, plus reference fixtures in `test/fixtures/lang/<id>/`. Code is needed only for resolving the import target; it is in `src/core/link/resolvers/`. The rules for queries and reference fixtures are in [docs/query-conventions.md](docs/query-conventions.md) (in Russian).

## Documentation and license

- [Roadmap](docs/ROADMAP.md) (in Russian)
- [Address grammar](docs/address-grammar.md) (in Russian)
- [What is extracted from the code](docs/query-conventions.md) (in Russian)

The license is [MIT](LICENSE): you can use, change and distribute the code, including in closed-source and paid products. There is one condition: keep the license text and the copyright notice. The grammars are the work of other authors; their licenses are in `grammars/licenses/`.
