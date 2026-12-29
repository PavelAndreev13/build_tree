# Address grammar

Every node (a folder, a file, a type, a member, a module) has one address. It is written the same way in a terminal, in a URL fragment and in JSON, so it can be copied from any place to any other without quotes or escaping.

Code: `src/core/address.ts`. Tests: `test/core/address.test.ts`.

## Forms

| address | node |
|---|---|
| `.` | repository root |
| `src/auth` | folder: the path from the root with `/` as the separator |
| `src/auth/session.ts` | file |
| `src/auth/session.ts::Session` | type in a file |
| `src/auth/session.ts::Session.refresh` | member of a type |
| `src/auth/session.ts::parse+a1b2` | one of the overloads of `parse` |
| `@core` | module of the repository or external package with the name `core` |
| `@@hono/node-server` | module with the name `@hono/node-server` |
| `@core+cargo` | module or package that has a namesake in another ecosystem |
| `src/big/+rest` | "rest" card in a large folder |

```
address  = "." | module | path | path "::" symbol | [ path "/" ] "+rest"
module   = "@" module-name
path     = segment { "/" segment }
symbol   = name [ "+" suffix ] { "." name [ "+" suffix ] }
suffix   = four or more lowercase hexadecimal digits
```

## Which characters are written as is

**In a path and in a module name:** Latin letters, digits, `/ . _ + @ -` and non-ASCII text (Cyrillic, ideographs, emoji).

**In a symbol name:** Latin letters, digits, `_ @ -` and non-ASCII text. The characters `.`, `/` and `+` are encoded here, because in the symbol part they serve as separators.

Everything else is written as `%XX`: UTF-8 bytes, uppercase hexadecimal digits. During parsing, digits in either letter case are accepted.

| what | how it is written | why |
|---|---|---|
| space, `[ ] ( ) $ & # : %` and other ASCII characters | `%20`, `%5B`, … | the shell, a URL or the address itself gives them a meaning |
| `@` as the first character of a path | `%40` | an address with `@` at the start is a module |
| `-` as the first character of a path | `%2D` | otherwise the command takes the address for a flag |
| `+` as the first character of a path segment | `%2B` | such segments are reserved for synthetic nodes (`+rest`) |
| non-breaking space, line separators, invisible direction and format characters | `%C2%A0`, `%E2%80%8E`, … | two different addresses must not look the same |
| `#` in the name of a JavaScript private field | `%23` | in zsh with `EXTENDED_GLOB` the hash sign breaks the command |

The list of encoded non-ASCII characters is given explicitly, not by a Unicode category: an address must not depend on the Unicode version of the runtime.

## Properties

- **Reversibility.** `decodePath(encodePath(p)) === p` for any normalized path.
- **Unambiguity.** `::` occurs in an address at most once: a colon in paths and names is always encoded.
- **Normal form of a path.** A path is given from the root, without a leading or trailing `/`, without empty segments, without `.` and `..`. An encoded `/` (`%2F`) inside a segment is an error.
- **Strict parsing.** A character that must be encoded is not accepted without encoding: a typo gives an error, not a different node. Extra encoding (`%61` instead of `a`) is accepted, so addresses can be compared as strings only in the form in which the tool outputs them.
- **The parent** is computed from the address itself (`parentAddress`): member → type → file → folder → `.`. A module and a "rest" card are each in their own container.

## Overloads

Only declarations that still share one name under one parent after merging get a suffix. The suffix is the first digits of the SHA-256 of the full signature; there are no sequence numbers, so an address does not change when one more overload is added higher up in the file. The merging rules (a getter with a setter, overload signatures with the definition, extension blocks) are in `docs/query-conventions.md`, section 1.2.

## Modules and packages

The name of a module is taken from a manifest, and the name of an external package from an import or a manifest. The character `/` stays in the name: `@github.com/go-chi/chi`, `@net/http`. A module of the project and an external package are not distinguished by address; the difference is visible from the node kind (`module` or `external`).

Two modules cannot share one address. The first in the order of the root folders gets the name unchanged, the others get `name+ecosystem` (`npm`, `python`, `go`, `cargo`, `gradle`, `swiftpm`), and if that is taken too, `name+ecosystem+folder`.

## When an address changes

| change | address |
|---|---|
| a body is edited, lines are added above, the file is formatted | the previous one |
| a file or a folder is renamed or moved | a new one for everything inside |
| a type is renamed | a new one for the type and for its members |
| the signature of a declaration with a suffix is changed | a new suffix |
| a sole declaration gets a namesake | a suffix may appear |
| the project is copied or opened on another machine | the previous one: the path is counted from the project root |

For the index, a rename is the deletion of the old node and the appearance of a new one.

## Where it has been tested

Without quotes in bash, sh and zsh, including with `EXTENDED_GLOB` and `KSH_GLOB`: 220 addresses with brackets, `$`, spaces, Cyrillic, `C#` and operators. PowerShell, cmd and fish have not been tested.

## What is not an address

- `~` occurs only in the output and means "guessed".
- An edge is given by two addresses (`edges <from> <to>`), not by the notation `A->B`: the shell would take `>` for a redirection.
- A position in a file is a line number in the output, not a part of the address.
