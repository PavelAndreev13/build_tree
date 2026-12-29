# Grammars

The tool parses source text with tree-sitter grammars. The grammars are kept here, one `.wasm` file per language, and the texts of their licenses are in the `licenses/` folder.

**There are no `.wasm` files in Git.** Together they take up about 31 MB, and each one is taken ready-made from an npm package. After cloning, run in the project root:

```sh
npm install
npm run grammars
```

The second command copies the grammars and the licenses here from `node_modules`; it needs no network access. `grammars.lock.json` records which package each file is taken from and what its checksum is. If other versions of the packages are installed, the command copies nothing and names the differences. What is already in the folder can be checked with the command `npm run grammars -- --check`.

| Language | Package and version | License | License text |
| --- | --- | --- | --- |
| TypeScript | tree-sitter-typescript 0.23.2 | MIT | [licenses/typescript.txt](licenses/typescript.txt) |
| TSX | tree-sitter-typescript 0.23.2 | MIT | [licenses/tsx.txt](licenses/tsx.txt) |
| JavaScript | tree-sitter-javascript 0.25.0 | MIT | [licenses/javascript.txt](licenses/javascript.txt) |
| Python | tree-sitter-python 0.25.0 | MIT | [licenses/python.txt](licenses/python.txt) |
| Go | tree-sitter-go 0.25.0 | MIT | [licenses/go.txt](licenses/go.txt) |
| Java | tree-sitter-java 0.23.5 | MIT | [licenses/java.txt](licenses/java.txt) |
| Kotlin | @tree-sitter-grammars/tree-sitter-kotlin 1.1.0 | MIT | [licenses/kotlin.txt](licenses/kotlin.txt) |
| Rust | tree-sitter-rust 0.24.0 | MIT | [licenses/rust.txt](licenses/rust.txt) |
| C | tree-sitter-c 0.24.1 | MIT | [licenses/c.txt](licenses/c.txt) |
| C++ | tree-sitter-cpp 0.23.4 | MIT | [licenses/cpp.txt](licenses/cpp.txt) |
| C# | tree-sitter-c-sharp 0.25.0 | MIT | [licenses/c_sharp.txt](licenses/c_sharp.txt) |
| Ruby | tree-sitter-ruby 0.23.1 | MIT | [licenses/ruby.txt](licenses/ruby.txt) |
| PHP | tree-sitter-php 0.24.2 | MIT | [licenses/php.txt](licenses/php.txt) |
| Swift | @lumis-sh/wasm-swift 0.26.7 | MIT | [licenses/swift.txt](licenses/swift.txt), [licenses/swift-upstream.txt](licenses/swift-upstream.txt) |
| Objective-C | tree-sitter-objc 3.0.2 | MIT | [licenses/objc.txt](licenses/objc.txt) |

**Why Swift has two texts.** The package `@lumis-sh/wasm-swift` only packages someone else's parser. The file `swift.txt` is the license of the packaging, and `swift-upstream.txt` is the license of the parser itself, the project [alex-pinkus/tree-sitter-swift](https://github.com/alex-pinkus/tree-sitter-swift). The package does not contain the second text, so this text is held in Git: `npm run grammars` checks that the file is in place and has not changed, but does not write it itself.

**Grammars based on other grammars.** The grammars of C++ and Objective-C extend the grammar of C, and those of TypeScript and TSX extend the grammar of JavaScript. The licenses of the base grammars are the same `c.txt` and `javascript.txt`.
