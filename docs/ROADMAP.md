# Roadmap

`build_tree` builds a graph of a project's code. The goal is to move through this graph the way you move through folders: every node has one address, and one level is opened at a time. It is the same in a terminal, on the map in the browser and for an AI agent.

There are no dates here. The steps are listed in the order in which they are going to be done.

## What already exists

- `index` builds the graph and holds it in `.build_tree/index.db`. A repeat run parses only the changed files.
- `debug facts` prints what is extracted from one file, and `debug dump` prints the whole graph as JSON.
- Declarations, base types, imports and resolving the import target for TypeScript, TSX, JavaScript, Python and Go.
- Modules and dependencies from the manifests of npm and pnpm, Python, Go, Cargo, Gradle and SwiftPM.
- Descriptions of files, folders and modules from comments, README files and manifests.
- Every edge records its provenance: read in the code, found by the rules of the language, guessed or taken from a manifest.

## 1. Questions to the index and the MCP server

This is being built now.

| command | what it will do |
|---|---|
| `find <name>` | will find nodes: first an exact match, then the start of the name, then similar ones |
| `open [address]` | will show one frame: the parts of a node and the edges between them |
| `edges <from> [<to>]` | will show the lines of code from which the link is known, and its provenance |
| `agent-rules` | will print short rules for an AI agent |
| `mcp` | will start the MCP server with the same three questions |

File edges add up to folder edges and module edges, and you can see how many found links and how many guessed links are in each one. An answer is limited in length, and you can read the rest. What is guessed is marked with the sign `~`.

## 2. The other languages

- Declarations and imports for Java, Kotlin, Rust, C, C++, C#, Ruby, PHP, Swift and Objective-C.
- Resolving the import target for Rust, Java and Kotlin, C, C++ and Objective-C, Ruby, Swift.
- Path aliases from `tsconfig.json`.
- `uses` edges (one type mentions another) for Java. For Go they already exist. In these languages the files of one package see each other without an import, and without `uses` the links between them are not visible.

Check: on real projects the target is found for at least 95% of the imports of TypeScript, JavaScript and Python.

## 3. Live map

- `map` will open the map in the browser: the project tree on the left, a board with one frame on the right, at the bottom the description of what is selected, in the words of the code's author.
- The map rebuilds itself when files change. A green light runs along the tree to the folder where work is going on.
- The description has a scale: how much shorter the frame is than code search and than reading the files.
- The appearance is the same as in the system, light or dark. The language is Russian or English.
- `map --html` will save a snapshot that opens without network access.
- `install` will index the project and open the map, and `uninstall` will remove everything that `install` added.
- The map server listens only on `127.0.0.1` and runs while the terminal is open.

## 4. Accuracy

- Edges are compared with exact indexers, that is, with programs that understand types. This will show what share of the edges is correct and what share is missed.
- If at least 95% of the `uses` edges of a language are correct, they stop counting as a guess.
- A table is published: what the tool can do for each language and how accurately.

## 5. A benchmark that anyone can repeat

- It needs no language model and no API key.
- It counts bytes and moves: how many are needed to answer through `build_tree`, and how many through the best path with search and reading files. Losses are published together with gains.

## What will not exist before version 1.0

- A separate application for macOS: the map opens in the browser.
- A background process and automatic start at login.
- Xcode targets.
- Function calls on the map: they can only be guessed by name.
- `uses` edges for TypeScript and Python: there the links between files are visible from the imports.

## What is not decided yet

- The license.
- When the package will appear on npm. For now the tool is run from the source files.
- Linux and Windows: so far the tool has been run only on macOS.
- Which folders to count as modules if there is no manifest. Currently these are the top-level folders that contain code.
