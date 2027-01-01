# What is extracted from a file and how to express it in queries

`build_tree` reads every source file separately and records facts about it: what is declared in the file, what it imports, what it says about itself. This document defines what the facts must be and how the queries of a language obtain them.

| part | about | for whom |
|---|---|---|
| 1. Fact specification | what one source file must give | everyone |
| 2. Queries and language settings | the full list of captures, directives and settings; hooks; errors at load time | the engine author and the query author |
| 3. Reference fixtures | how to write the expected facts | the author of reference fixtures |
| 4. Inventory | which constructs of TypeScript, JavaScript, Python and Go become nodes | the authors of these languages |

The inventories of the other languages will appear together with their queries. If an inventory says otherwise, this document prevails.

The data types are described in `src/core/types.ts`: `FileFacts`, `DefFact`, `ImportFact`, `ExportFact`, `RefFact`. Extraction sees only one file. The links between files are built by the linker, and it takes the finished facts and does not read the source files. Therefore there are no rules here about where an import or a base type leads. The descriptions of folders and modules are composed by the linker too; this document does not deal with them.

**Terms.** In every section they mean the same thing:

| term | meaning |
|---|---|
| declaration | a place in the source text where the file introduces a name |
| node | one entry in `defs`. A node comes from one declaration or from several (1.2). A node of the syntax tree is named "tree node" here |
| entity | the declarations from which one node comes |
| primary declaration | the declaration of the entity from which the node takes its kind, tag, name, lines and signature |
| container | the node inside which a declaration lies, or the file itself |
| position | the start of a declaration in the text. Of two declarations with the same start, the longer one stands earlier; with the same range, the one whose name is written earlier |
| header and body | the signature is taken from the header and ends before the body. The body is the block of a function or a type, the value of a variable and everything that is named as a body in 1.1 |
| character | a Unicode code point. All length limits are counted in characters |

## 1. Fact specification

### 1.1. Declarations (`defs`)

#### Kind and tag

**Kind (`kind`):**
- `type` is a named type or a named scope with members: a class, struct, interface, protocol, trait, enum, union, record, type alias, object and also a namespace that is itself a scope (`namespace` in TypeScript, `mod m { … }` in Rust, `module` in Ruby).
- `ext` is a block that adds members to a type declared elsewhere: `extension`, `impl`, a category and `@implementation` in Objective-C. The container that the engine creates for members that name their owner themselves (1.4) belongs here too.
- `member` is a function, method, constructor, property, field, constant, variable, enum case, macro.

**The tag (`tag`)** refines the kind. The group to which a tag belongs is needed in 1.2.

| kind | group | tags |
|---|---|---|
| `type` | types | `class struct interface protocol trait enum union record alias namespace module object annotation actor concept delegate` |
| `ext` | types | `extension impl category implementation methods` |
| `member` | callables | `function method constructor destructor operator subscript macro` |
| `member` | values | `property field const var case event` |

A new tag may be introduced if none fits. It is written in lowercase Latin letters. A new tag of kind `member` counts as a value until it is added to the list of callables in `src/core/extract/entities.ts`. The tag `methods` is set only by the engine.

#### What does not become a node

1. **Anything local.** Everything declared in the body of a member: nested functions, classes, variables. A value is a body too; therefore the content of a lambda assigned to a property is local.
2. **Anything unnamed.** Functions and classes without a name, object literals, initializer blocks (`static { … }`, `init { … }`) and everything declared in them. The exceptions are an unnamed default declaration (below, "Name") and a function or a class that serves as the value of a name (below, "Function values and class values").
3. **The content of a block with its own scope**: `if`, `for`, `while`, `switch`, `try`, a bare `{ … }`. The blocks of TypeScript, JavaScript, Java, Kotlin, Swift and C# have such a scope. The exception is `var` in TypeScript and JavaScript: the language hoists it out of the block, and it belongs to the container in which the block stands.
4. **Parameters**, including generic parameters. The exception is a parameter that the language makes a member of the type (below).
5. **Declarations that destructure a value**: `const { a, b } = f()`, `let (a, b) = pair`, `auto [a, b] = f()`, `HOST, PORT = 'a', 1`.
6. **Names that an import introduces**: `import fs from 'fs'`, `import numpy as np`, and in JavaScript and TypeScript also `const fs = require('fs')`. If a variable gets not the module itself but a part of it or the result of a call (`require('d').d`, `require('e')()`), it is an ordinary declaration.
7. **Members without a name in the text**: computed names (`[Symbol.iterator]() {}`), call and index signatures of TypeScript, `_` in Go, Rust and Swift, the bit field `unsigned : 3;`.
8. **Namespaces that continue in other files**: `namespace` in C++, C# and PHP, `declare module '…'` and `declare global` in TypeScript. Their content lies directly in the file.
9. **Forward declarations and settings**: `class X;` and `template <…> class X;` in C++, `struct foo;` in C, C++ and Objective-C, `@class X;`, `@protocol P;`, `infix operator` and `precedencegroup` in Swift. A type named inside another declaration (`struct node *next;`) gives no node either. The alias of an opaque type `typedef struct foo foo;` is a node. `class A;` in C# is a full declaration and a node too.
10. **Everything produced by macros, decorators, library calls and assignments to foreign objects**: `LIST_HEAD(head);`, `TEST(suite, name) { … }`, `has_many :orders`, `Foo.prototype.bar = function () { … }`. There are no declarations with these names in the text.
11. **Names nested deeper than 64 levels.** This is protection against files created by a machine.

**Blocks without a scope of their own are transparent.** Their content belongs to the container in which the block stands: `if`, `for`, `while`, `try`, `with` in Python; `if`, `case`, `begin`, `do … end`, `class << self` in Ruby; any top-level block in PHP; `#if` and other preprocessor directives in all languages; `extern "C" { … }` in C, C++, Objective-C and Rust.

**Members of unnamed types.** For unnamed `struct`, `union` and `enum` in C, C++ and Objective-C the content gets the container of the enclosing declaration: a field of an unnamed `union { … };` inside a struct is a field of that struct, a constant of an unnamed `enum { … };` is a member of the enclosing type or of the file. If an unnamed struct serves as the type of a field or a variable (`struct { int x; } pos;`, the same in Go), there is one node, `pos`, and the fields of the struct do not become nodes. The named fields of an enum case in Rust (`Rect { min: Point }`) do not become nodes either.

**Scripts.** Functions, variables and types written directly in the file are nodes of the file: a Python module, a Java file without a class, top-level statements in C#, `.kts` in Kotlin, `main.swift`. Top-level assignments in PHP and Ruby (`$config = […]`, `servers = []`) are not declarations; constants and global variables of Ruby (`LIMIT = 10`, `$debug = false`) are declarations.

#### A parameter that declares a member

A parameter that the language makes a member of the type is a node of that type. Its range is the parameter itself with its attributes and modifiers, without the comma. The default value is the body.

| language | parameter | tag |
|---|---|---|
| TypeScript, TSX | constructor parameter with `public`, `protected`, `private`, `override` or `readonly` | `field` |
| PHP | parameter of `__construct` with an access modifier or `readonly` | `field` |
| Kotlin | `val` and `var` of the primary constructor | `property` |
| Java | record component | `property` |
| C# | positional parameter of a record (`record`, `record struct`) | `property` |

In the header of the type itself and of the constructor these parameters stay as written.

#### Function values and class values

In TypeScript, TSX and JavaScript a name to which a function is assigned names the function. `const f = () => …` is `member.function`, the field `handler = () => …` of a class is `member.method`. The body of such a declaration is the body of the function; therefore the signature contains the parameters: `const f = (a: number): string`. A variable to which a class is assigned is `type.class` with the members of that class.

In JavaScript an assignment to `exports` is read the same way: `exports.show = async (req, res) => { … }` and `module.exports.show = …` declare the function `show` with the signature `exports.show = async (req, res)`. `module.exports = class Foo { … }` declares the class `Foo`, and without a name, `default`.

In the other languages a lambda is an ordinary value: `val f = { … }` in Kotlin stays a property, `const auto f = [](…) { … };` in C++ stays a constant.

#### Name (`name`)

The name is recorded as in the source text, with the following refinements.

- **Notation that is not part of the name is stripped**: backticks in Swift and Kotlin, `@` in C#, `r#` in Rust, `$` for a PHP property (it is accessed without the sign: `$this->count`), the colon of a Ruby symbol (`attr_reader :id` gives `id`), the quotes for a name given as a string (`define('X', 1)` gives `X`). In the signature all of this stays.
- **A sign that is written at every access is part of the name**: `#priv` in JavaScript and TypeScript, `@registry`, `@@count`, `$debug` in Ruby.
- **An operator is named by its sign**: `+`, `==`, `[]`. A conversion operator is named by the type: `operator bool()` in C++ is `bool`, `implicit operator decimal(…)` in C# is `decimal`.
- **A name of several parts** is concatenated in text order: the Objective-C selector `setObject:forKey:`, the finalizer `~A`.
- **An unnamed default declaration** is named `default`: `export default function () {}`, `export default class {}` and `module.exports = function () {}` in TypeScript and JavaScript, `return new class … { … };` at file level in PHP.

#### Nesting (`parent`)

`parent` is the index of the container in `defs`, `-1` for the file. The container is the nearest enclosing declaration of kind `type` or `ext`. If a declaration names its owner itself, the container is the owner (1.4).

A member is never a container. A declaration in the body of a member is local, and a declaration in its header is a sibling of that member. For `constructor(private db: Db)` in TypeScript the field `db` is a member of the class, not of the constructor; for the field `struct inner { … } g;` in C the struct `inner` lies next to the field `g`, not in it.

#### Lines (`l0`, `l1`)

Lines are counted from one, both bounds are included. The range covers the whole declaration:
- with the decorators, annotations, attributes and modifiers before it (`@decorator`, `#[derive]`, `export`, `public`, `template<…>`), including when they stand on lines of their own;
- up to the last line on which the declaration has text;
- without the comments before the declaration.

A comment between attributes is part of the range: the range begins with the first of the attributes.

**A statement with one name and a statement with several.** A statement is everything written from the first modifier to the terminating sign: `export const a = 1;`, `static int x, *y;`, `typedef struct a { … } a_t;`.
- If a statement introduces one name and nothing else, the range of the declaration is the whole statement.
- If it introduces several names or defines a type before the name, the range of each name is its own declarator together with the value, and the range of the type is from its first word (`struct`) to the closing brace.
- In a group `type ( … )`, `const ( … )`, `var ( … )` in Go the range of a name is its own specification.

#### Signature (`sig`)

The signature is the header of a declaration in one line. It ends before the body, and if there is no body, at the end of the declaration.

| declaration | the body begins with |
|---|---|
| function, method, constructor | a block; an expression after `=>` or `=`; an initializer list after `:` (C++, C#); a call `this(…)` or `super(…)` after `:` (Kotlin) |
| type, extension | the opening brace; in Python, the colon |
| `@implementation` in Objective-C | `{`, the first member or `@end` |
| `@interface`, `@protocol`, category in Objective-C | there is no body, but the signature ends before `{`, the first member, `@optional`, `@required` or `@end` |
| variable, constant, field, property, enum case, alias, macro | the value |
| property, indexer or event that has code | these braces or an expression after `=>`: `{ get { … } }`, `{ get => …; }`, `=> _count` |

**The value** is what stands after `=`. In several languages it is written without this sign, and the rule is the same: the arguments and braces of an enum constant (`ERROR(30) { … }` in Java and Kotlin), `{1}` and `(v)` after the name in C++, `by …` and the `get`, `set` blocks for a Kotlin property, the second argument of `define('X', 1)` in PHP, the text of a macro after the name and the parameters.

**Not a value but part of the header:**
- the associated values of an enum case: `Number(u32)` in Rust, `running(progress: Double)` in Swift;
- the type on the right in Go: `type Celsius float64`, `type ID = string`. Both notations define a type; therefore both stay whole;
- an accessor list without code: `public int X { get; set; }` in C#, `var x: Int { get }` in a Swift protocol, `public string $mime { get; }` in PHP;
- the width of a bit field, the size of an array, `= 0`, `= default` and `= delete` in a C++ class, `default 10` for a Java annotation element;
- the default values of parameters.

**How the line is assembled.** The steps are carried out in order:

1. The text from the start of the range to the body is taken. For a name from a statement with several names, it is the text of the statement from its start to the declarator of the first name and then its own declarator. The bodies of types that themselves become nodes are skipped in the process.
2. Comments, decorators, attributes and annotations are cut out together with their arguments, wherever in the header they stand. A piece that is cut out counts as a newline.
3. Every whitespace run with a newline becomes one newline, every other one becomes one space. In the definition of a macro the backslash before a newline belongs to the run.
4. A comma that a newline separates from a closing bracket `)`, `]`, `>` or `}` is deleted.
5. A newline after `(`, `[`, `<` and before `)`, `]`, `>`, `,`, `;` is deleted.
6. Every remaining newline becomes one space. The spaces written by the author inside a line stay: `{ a, b }`.
7. From the end `{`, `:`, `=`, `;`, `,`, `=>` and spaces are removed, however many there are. The end of the name is not touched in the process: the operator `=` stays whole.
8. A signature longer than 240 characters is truncated to 239 and gets `…`. The suffix of 1.2 is computed from the untruncated one.

| source | signature |
|---|---|
| `export const x: T = make()` | `export const x: T` |
| `def fetch(` ⏎ `url: str,` ⏎ `timeout: float = 5.0,` ⏎ `) -> bytes:` | `def fetch(url: str, timeout: float = 5.0) -> bytes` |
| `f(@Attr x: Int)` | `f(x: Int)` |
| `fn f<T>()` ⏎ `where` ⏎ `T: Clone,` ⏎ `{` | `fn f<T>() where T: Clone` |
| `static int x, *y[3], z = 1;` | `static int x`; `static int *y[3]`; `static int z` |
| `export const MIN = 1, MAX: number = 2` | `export const MIN`; `export const MAX: number` |
| `attr_reader :id, :name` | `attr_reader :id`; `attr_reader :name` |
| `case a, b(Int)` in Swift | `case a`; `case b(Int)` |
| `var x, y: Double` in Swift | `var x`; `var y: Double` |
| `typedef struct a { int n; } a_t;` | `struct a`; `typedef struct a a_t` |
| `static struct a { int n; } x;` | `struct a`; `static struct a x` |
| `typedef struct { int n; } a_t;` | one node `a_t` with the signature `typedef struct` |
| `enum { A, B } mode;` | `A`; `B`; `enum { A, B } mode` |

The sign ⏎ denotes a newline. When a type is written after several names, as in the last Swift example, only the name next to which it stands gets it. The exception is Go: for `X, Y float64` the range and the signature of both names are the whole line, because in Go the type always stands after the names.

#### Flags (`flags`)

| flag | meaning | set by |
|---|---|---|
| `exported` | by the rules of the language the name is visible outside the file | query |
| `accessor` | the declaration is a way of accessing a property: a getter, setter, deleter, `@property` in Objective-C, `attr_reader` and the like in Ruby | query |
| `bodiless` | this is only a promise: the definition stands elsewhere or must appear there | query |
| `synthetic` | the node is not in the text, it is created by the engine (1.4) | engine |

**`exported`** is what declarations under `export` get in TypeScript, TSX and JavaScript, and in JavaScript also functions and classes assigned to `exports`; in Java and Kotlin, all that have no `private`; in Swift, all that have no `private` and `fileprivate`; in C# and Rust, by the visibility rules of the language. The exact condition is stated in the inventory of the language. In the other languages the flag is not set. The absence of the flag means "unknown", not "hidden". The linker reads the flag only in languages with the `exportsOnly` setting (2.5): there it is exact, because everything that a file shows to others is written in the file itself.

**`accessor`** is needed where one property is written as several declarations. A property of C#, Kotlin, Swift and PHP is one declaration together with its `get` and `set`, and it has no flag.

**`bodiless`** is what the following get:
- a function prototype and an `extern` variable without a value;
- a static field in a C++ class written without a value and without the word `inline` (`static int total;`): its definition `int Counter::total = 0;` stands outside the class;
- an overload signature (TypeScript, `@overload` in Python) and `declare function`;
- an abstract member and a requirement of an interface, protocol or trait: a method, constructor, property, indexer, event, operator, associated type, constant;
- a member whose code is outside the source files: `native` in Java, `external` in Kotlin, `extern` in C#, a function without a body in Go, everything in an `extern "C" { … }` block in Rust;
- `expect` in Kotlin and the declaring half of a `partial` member in C#;
- a Java annotation element, a method of `@interface` and `@protocol` in Objective-C, an `alias` of a method in Ruby;
- an alias that repeats the name of its struct: `typedef struct Node { … } Node;` in C, C++ and Objective-C.

Declarations to which there is nothing to add do not get the flag: a field and a property without a value (`x: int`, `double x;`, `lateinit var x: T`, `@property` in `@interface`), a type without braces, `= default` and `= delete` in a C++ class. The static C++ field from the list above is an exception: the definition outside the class gives it a value. A property of a TypeScript interface does not get it either: an interface describes the shape of the data, and a value with such a field does not require another declaration.

#### Documentation (`doc`)

**Where it is taken from.** There are two sources, and the first takes precedence:
1. the text that the query names as the documentation of the declaration: a docstring inside the body in Python, `//!` and `/*! … */` inside `mod m { … }` in Rust;
2. the comment above the declaration, in all languages except Python.

**The comment above a declaration** is one block comment or several line comments that stand on adjacent lines. It documents the declaration if all of the following hold:
- it stands on the line directly above the first line of the range, that is, above the attributes and decorators, or on the same line before the declaration. A blank line between them breaks the link;
- on its first line there is no code before it: `let a = 1 // bytes` does not document the next line;
- none of its lines begins with a file tag (below, "File description").

A comment that begins with one of the `docIgnore` markers (2.5) does not count: it is skipped as if it were not there, and what stands above it ends up closer to the declaration. In a group of line comments every line is checked separately.

A comment belongs to the declaration with which the line below it begins. The other declarations of the same line do not get it. If this is a statement with several names, every name that stands on the same line as the first gets the comment; a comment that stands directly above the name itself takes precedence.

**What is taken from it** is the first paragraph in one line:

1. The comment delimiters are stripped: the opening and closing delimiters of a block, the asterisks along the left margin, for a line comment one delimiter at the start of the line (`//`, `///`, `//!`, `#`, `--`, `;`, `%`). For a docstring the quotes and a prefix of up to three letters (`r"""`) are stripped.
2. The `docStrip` expressions (2.5) are applied to every line: what is found is replaced by the first group of the expression or by nothing.
3. Lines that stand before the description and are not the description are skipped: without letters or digits; a heading (`# …`, `= …`, `<h1>…`); a lone tag (`@module`, `\internal`, `<summary>`); a lone file name; a lone link.
4. The paragraph begins with the first remaining line; `<p>` at its start is stripped. If this line itself belongs to a structural part (the next step), there is no description.
5. The paragraph ends before a line that contains no letters or digits, serves as a heading or begins a structural part: a tag with text (`@param …`, `\return …`, `:param x:`), a list item (`- `, `* `, `+ `, `1. `, `1) `), a code block with three backticks, a label of one word with a colon (`Args:`), an HTML tag `p`, `ul`, `ol`, `li`, `dl`, `dt`, `dd`, `pre`, `table`, `h1`–`h6`, `blockquote`, `div`, `hr`, `br`.
6. The lines are joined with a space, whitespace runs are collapsed, `docStrip` is applied once more to the whole paragraph.
7. A paragraph longer than 500 characters is truncated at the last space so that together with `…` it is at most 500.

| comment | `doc` |
|---|---|
| `/** Opens a session.` ⏎ ` * Reuses a live one.` ⏎ ` *` ⏎ ` * Details. */` | `Opens a session. Reuses a live one.` |
| `/** @see Session */`, `// ---------` | none |
| `/// <summary>` ⏎ `/// Reads <see cref="T:App.Report"/>.` ⏎ `/// </summary>` in C# | `Reads App.Report.` |

#### File description (`doc`, `docLine`)

A file can describe itself. The text is taken from a comment by the same rules as for a declaration, with the same limit. `docLine` is the line on which the paragraph begins. Both fields are present or both are absent.

**The source**, in order:
1. The text that the query names as the documentation of the file: the docstring of a Python module, `//!` and `/*! … */` at the start of a Rust file. A line comment is taken together with the comments with the same delimiter that follow directly below it.
2. In all languages except Python, the first qualifying comment above the first declaration. Comments are scanned from top to bottom; a group of adjacent line comments counts as one. Comments with `docIgnore` markers are skipped.

**A comment qualifies** if there is no code before it on its line and one of the two holds:
- one of its lines begins with a file tag: `@module`, `@file`, `@fileoverview`, `@packageDocumentation`, `\file`, in uppercase or lowercase letters;
- it does not document a declaration, stands above all the code of the file, and at the same time it is the first comment of the file (those skipped by `docIgnore` do not count), or a blank line separates it from the code, or the code below it is a `package` statement, or there is no code in the file.

Comments do not count as code, and neither does what by the design of the language stands above the first comment: `<?php`, the `#!` line at the start of the file (the `preamble` setting).

**A qualifying comment is skipped** if it is not about the content of the file: it contains `copyright`, `licence`, `license` or `SPDX-` or one of its lines begins with the words `Created by`. Then the next one is scanned. The same applies if there turns out to be no description in the comment.

For a file without a description of its own the linker shows the documentation of the top-level declaration named like the file: `Shop.swift` and `struct Shop`.

### 1.2. Declarations with the same name

A file often writes the same thing several times: a prototype and a definition, overload signatures and an implementation, the branches of `#if`, a class and its extensions. The procedure below turns the declarations of a file into nodes. It decides which declarations make up one entity, which of them is the primary one and whose name stays without a suffix. The steps are carried out in order, and none returns to a previous one, except the move to the children in step 11.

**Side.** A member belongs either to the instance or to the type itself. The following count as members of the type itself: `static` and `class` in Swift, `static` in TypeScript, TSX and JavaScript, class methods and class properties in Objective-C (`+`, `@property (class)`), `def self.f` and the content of `class << self` in Ruby. In these languages a type and its instance may each have a member with the same name. In the other languages the type and the instance have one namespace; therefore all members count as members of the instance. Types and `ext` blocks have no side.

**Language settings** (2.5):

| language | `overloads` | `pairBodiless` | `apart` |
|---|---|---|---|
| Java, Kotlin, C# | `true` | `false` | |
| C++, Swift | `true` | `true` | |
| Objective-C | `false` | | `protocol` |
| Rust | `false` | | `macro` |
| C, Go, JavaScript, TypeScript, TSX, PHP, Python, Ruby | `false` | | |

`overloads` answers the question whether several different things of one group may bear one name. `pairBodiless` answers the question whether a declaration without a body belongs to the only definition with this name. `apart` lists the tags that have a namespace of their own in the language.

#### Procedure

**Step 1. Container.** Each declaration gets a container according to 1.1 and 1.4. This is done first for the whole file, and only then are the names compared.

**Step 2. Tag.** A declaration of kind `member` with the tag `function` whose container is of kind `type` or `ext` gets the tag `method`. If the tag of the container is `namespace` or `module`, it stays `function`. What is looked at is the block in which the declaration stands or to which it is attached according to 1.4, not the node that results after the merging. Other tags do not change; in a `module` of Ruby the tag `method` is set by the query itself, because classes get these methods.

**Step 3. Set.** Containers are processed from the outside in, beginning with the file. The declarations of one container with the same name form a set. Letter case matters. A set of one declaration is a finished entity with a name without a suffix, and steps 10–12 are carried out for it immediately.

**Step 4. Split.** The set is split into parts. Declarations of one group (types, callables, values) and of one side lie in one part. Declarations with a tag from `apart` lie separately from the other declarations of their group, and each such tag has a part of its own.

**Step 5. Merging within a part.**

- With `overloads: false` the whole part is one entity.
- With `overloads: true` three rules are carried out in order:
  - a) all `ext` blocks join the declaration of kind `type` that is the first by position; if there is none in the part, they make up one entity among themselves;
  - b) the other declarations with the same full signature make up one entity;
  - c) with `pairBodiless: true` all entities of the part are selected, except the complete ones. A complete entity is a callable none of whose declarations has a body or the `bodiless` flag: `= default` and `= delete` in a C++ class. If exactly one of the selected entities has a declaration without the `bodiless` flag, all the selected entities make up one entity. The parameters are not compared in the process.

**Step 6. Property and method.** It is carried out only with `overloads: false`. An entity of values in which at least one declaration has the `accessor` flag joins the entity of callables of the same side, if there is exactly one such entity in the set.

**Step 7. Primary declaration.** If the entity has declarations of kind `type`, only they are considered. Containers created by the engine are considered only if there is nothing else. The primary declaration is the first by position among those that have a body and do not have the `bodiless` flag. If there are none, it is the first without the `bodiless` flag. If there are none of those either, it is the first.

**Step 8. Name without a suffix.** If one entity is left in the set, its name stays without a suffix, and step 9 is skipped. Otherwise the entities are ordered by their primary declarations:

1. a type or an `ext` block;
2. a callable of the instance;
3. a value of the instance;
4. a callable of the type itself;
5. a value of the type itself.

Within one item of this list, the entities whose primary declaration has a tag from `apart` stand after the others. Entities of one item that relate to `apart` in the same way are equal in this order. If one entity turns out to be first, its name stays without a suffix, and all the others get a suffix. If several equal entities turn out to be first, all entities of the set get a suffix. The function and the macro `trace` in Rust stand in one item of the list, but the macro comes after the function; therefore the function keeps the name. Two methods `size` in Java are equal; therefore both get a suffix, and with them the field `size` too, if there is one.

**Step 9. Suffix.** The suffix is the sign `+` and the first four hexadecimal digits of the SHA-256 of the full signature of the primary declaration (UTF-8, lowercase digits). The entities are gone through by the position of their primary declarations. If such a text has already been hashed for this set, a newline and the node kind are appended to it, as many times as needed for it to differ. If the digits of two entities are equal, all suffixes of the set are lengthened by one digit until they become different.

**Step 10. Facts of the node.**

| field | taken from |
|---|---|
| `kind`, `tag`, `name`, `l0`, `l1`, `sig` | the primary declaration |
| `parts` | the other declarations in text order, each with `l0`, `l1` and `sig`. Containers created by the engine are not recorded |
| `doc` | the primary declaration; if it has no documentation, the first declaration of the same kind in `parts` that has it. The comment above `extension` describes the block, not the type; therefore the kind must be the same |
| `bases` | the base types of all declarations in text order. A name repeated with the same `rel` is recorded once |
| `exported`, `accessor` | present if at least one declaration has it |
| `bodiless` | present if all declarations have it |
| `synthetic` | present if the node consists only of containers created by the engine |

**Step 11. Children.** The children of all declarations of the entity become children of the node. Together they go through the steps from the third on. Therefore the declaration of a method in `@interface` and its definition in `@implementation` are compared with each other.

**Step 12. Order and `sym`.** Nodes are recorded depth-first: a parent before its children, siblings by the position of their primary declarations. A container created by the engine stands where its first member begins. `sym` is the path from the file: dot-separated names, each encoded by `encodeName` from `src/core/address.ts` (`docs/address-grammar.md`), the suffix appended to its name: `Session.refresh+a1b2`.

#### Examples

Numbers denote lines, square brackets hold `parts`, the sign `+…` is the suffix.

| source | nodes |
|---|---|
| C: `int f(int);` on line 1, the definition of `f` on 3–5 | `f` 3–5 [1] |
| C, Python: `f` is defined on 2–4 and on 6–8 in two branches of a condition, the headers are different | `f` 2–4 [6–8] |
| Java: `int size(int a)` and `int size(String s)` | `size+…`, `size+…` |
| Java: field `name` and method `name()` | method `name`, field `name+…` |
| TypeScript: `type User = …` and `const User = …` | alias `User`, constant `User+…` |
| TypeScript: two signatures of `parse` on lines 1 and 2, the implementation on 3–6 | `parse` 3–6 [1, 2] |
| C++: `void f(int);` and the only definition `void f(int count) { … }` | `f` is the definition, the prototype is in `parts` |
| C++: `Socket() { … }` and `Socket(const Socket&) = delete;` | `Socket+…`, `Socket+…`: the deleted constructor is complete and takes no part in the merging |
| Swift: `struct Row` on 1–9 and `extension Row: Hashable` on 11–20 | `Row` 1–9 [11–20], base `Hashable:conforms`, the children of both blocks together |
| Swift: `func make()` and `static func make()` | instance method `make`, type method `make+…` |
| Swift: `var count: Int` and `func count(where:)` | method `count`, property `count+…` |
| Objective-C: `@interface A` on 1–9 and `@implementation A` on 11–40 | class `A` 1–9 [11–40]; the methods declared in the first and defined in the second are one node each, with the lines of the definition |
| Objective-C: `@interface A ()` on 1–4 and `@implementation A` on 6–20, the class itself is not in the file | `A` 6–20 [1–4]: only `@implementation` has a body |
| Objective-C: `@property title` on line 4 and `- (NSString *)title { … }` on 20–26 | method `title` 20–26 [4] |
| Objective-C: class and protocol `Cache` | class `Cache`, protocol `Cache+…` |
| Ruby: `class Session < Base` on 1–9 and `class Session` on 20–30 | `Session` 1–9 [20–30] |
| Ruby: `def self.call` and `def call` | instance method `call`, class method `call+…` |
| Rust: field `depth` and method `depth()` | method `depth`, field `depth+…` |
| Rust: `fn trace` and `macro_rules! trace` | function `trace`, macro `trace+…` |
| C#: two halves of `partial class A` with the same header | `A`, the second half in `parts`. With different headers, two nodes with suffixes |

### 1.3. Base types (`bases`)

A base type is a name that the declaration inherits from or that it implements, as written in its header: `{name, rel, line}`. `name` is recorded as in the source text, with the qualifier but without generic arguments, call parentheses and spaces: `Base`, `abc.ABC`, `fmt::Display`. `line` is the line on which the name stands. The order is text order.

`rel` is `conforms` if the notation distinguishes the implementation of an interface from inheritance, otherwise `inherits`.

| language | `conforms` | `inherits` |
|---|---|---|
| TypeScript, Java, PHP | `implements`; `use` of a trait in the body of a PHP type | `extends` |
| JavaScript, Python, C++ | | all; for Python only positional arguments (`metaclass=M` is skipped) |
| Go | | embedded fields of a struct (`B`, `*B`, `pkg.B`) and embedded interfaces |
| Rust | the trait in `impl Trait for T` | the traits after the colon for `trait`; lifetimes and `?Sized` are skipped |
| Swift | everything after the colon for `struct`, `actor`, `extension` | everything after the colon for `class`, `enum`, `protocol`: a superclass and an underlying type cannot be distinguished from a protocol by the text |
| Kotlin | a name without call parentheses for a class, an object and an enum, including with `by` | a name with call parentheses; all ancestors of an interface |
| C# | all for `struct` and `record struct`; for `class` and `record`, those whose last segment begins with `I` and an uppercase letter (`IDisposable`) | the others for `class` and `record`; all ancestors of an interface |
| Objective-C | the protocols of a class, a category and an extension | the superclass; the protocols that a protocol refines |
| Ruby | the arguments of `include`, `extend`, `prepend` | the class after `<` and the argument of `Class.new(Base)` |

The following do not count as base types: the underlying type of an enum in C#, PHP and C++ (`enum E : byte`), generic constraints (`where`), attributes (`#[derive(Debug)]`) and annotations.

### 1.4. Members that name their owner themselves

A declaration may stand outside its type and name it itself: a Go method with a receiver, `void Foo::bar() { … }` in C++, an extension function in Kotlin, `class A::B` in Ruby, `namespace A.B` in TypeScript. A type may name an owner too: `struct Session::Impl { … }`. Such a declaration is placed in its owner, not where it is written.

**Who names an owner:**

| language | notation | owner path |
|---|---|---|
| Go | `func (s *Server) Start()` | `Server` |
| C++ | `void ns::Grid::Cell::clear() { … }`, `int Counter::total = 0;`, `struct Session::Impl { … }` | `ns`, `Grid`, `Cell`; `Counter`; `Session` |
| Kotlin | a function and a property with a type before the dot, standing directly in the file: `fun Map.Entry<K, V>.swap()` | `Map`, `Entry` |
| Ruby | `class Billing::Tax::Rate`, `Billing::LIMIT = 1`, `def Billing.reset`; `def f` directly inside `class << Billing` and `Billing.class_eval do` | `Billing`, `Tax`; `Billing` |
| TypeScript, TSX | `namespace A.B.C { … }` | `A`, `B` |

A Kotlin extension inside a class does not name an owner: it can be called only in this class, which means that it is its member. Neither does the explicit implementation `void IDisposable.Dispose()` in C#: `IDisposable` is an interface, not an owner. `self` in Ruby is not an owner; `def self.f` belongs to the enclosing type.

**The path** is split into segments at `.`, `::` and `->`. Generic arguments, brackets, spaces and the signs `*`, `&`, `?`, `!` are not part of it: `pkg.Server[T]` is `pkg`, `Server`. Of a path longer than 64 segments the last 64 are taken.

**`ext` blocks** name the type that they extend. If the name consists of one segment, the block stays where it is written; 1.2 merges it with the type of the same name in the same container. A name of several segments (`extension App.Outer.Inner` in Swift) is a path, and the block looks up its type in the same way as a member looks up its owner. In Rust and C# only the last segment serves as the name of the block: `impl Draw for crate::geometry::Meters` is `Meters`, `extension(Shop.Order order)` is `Order`. In Rust, modules stand before it, and in C# the members of the block are called through the class inside which the block is written; therefore the block must not be moved.

**Owner lookup:**

1. The longest tail of the path that can be found wins. For `ns::Grid::Cell`, `ns.Grid.Cell` is looked up first, then `Grid.Cell`, then `Cell`.
2. Each tail is looked up first in the nearest enclosing declaration, then in the next one outward and last in the file.
3. A tail is found if its first segment names a type or an `ext` block in this place, and each next one names a type or an `ext` block inside the previous one. A type alias qualifies. A container created by the engine does not count as an owner.
4. If several declarations bear the name in the place found, the first type by position is taken, and without types the first `ext` block.

**Placement order.** A declaration with an owner can be found only where it is placed, not where it is written. Therefore types are placed first, then `ext` blocks, then members. Among types and among blocks those with a shorter path come earlier; with equal length, by position. If a declaration stands inside another one that is not yet placed, the outer one is placed first.

**The owner is found.** The declaration becomes a child of the type found. An `ext` block gets the name of the type found and comes to stand next to it, in the same container; then 1.2 merges them.

**The owner is not found.** An `ext` block stays where it is written, and its name is the whole dot-separated path: `Outer.Inner` (in `sym` the dot inside the name is encoded: `Outer%2EInner`). For any other declaration the engine creates a container in the place where it is written: `kind: ext`, `tag: methods`, an empty signature, the `synthetic` flag, the lines of the first member by position. How many containers are created is given by the `ownerPath` setting:

| `ownerPath` | what is created for the path `A::B::C` | languages |
|---|---|---|
| `last` (if not given) | one container with the last segment: `C` | C++, Go |
| `whole` | one container with the whole path: `A.B.C` | Kotlin |
| `nested` | one container per segment: `A`, in it `B`, in it `C`. Segments that are already in the file are used; the first of them is looked up outward | Ruby, TypeScript, TSX |

Members with the same unknown owner that are written in one place go into one container. The created containers count toward the nesting depth (1.1): with `nested`, at most as many of them are created as there are levels left up to 64, but at least one, and the last segments of the path are taken.

**Tags.** For a member of a type, `function` becomes `method` according to step 2 of the procedure in 1.2. A static C++ field defined outside the class (`int Counter::total = 0;`) gets the tag `field` from the query.

| source | nodes |
|---|---|
| Go: `func (s *Server) Start() {}`, there is no type `Server` in the file | container `Server`, in it method `Start` |
| C++: `struct Grid { struct Cell { void clear(); }; };` and `void ns::Grid::Cell::clear() {}` | `Grid`, `Grid.Cell`, `Grid.Cell.clear`: the primary declaration is the definition, the declaration in the struct is in `parts` |
| Kotlin: `fun Color.Companion.parse() {}`, there is no type `Color` in the file | container `Color.Companion` (`Color%2ECompanion` in `sym`), in it method `parse` |
| Ruby: `class A::B; end`, below it `class A::B::C; end` and `def B.f; end` | container `A`, classes `A.B` and `A.B.C`; container `B` in the file, in it method `B.f`: there is no `B` in the file, it exists only inside `A` |
| Swift: `struct Outer { struct Inner {} }` and `extension App.Outer.Inner {}` | `Outer`, `Outer.Inner` is the struct, the extension is in `parts` |
| TypeScript: `namespace Shop.Cart {}` and below it `namespace Shop { namespace Cart {} }` | `Shop`, `Shop.Cart` is the first declaration, the second is in `parts` |

### 1.5. Imports (`imports`)

One fact per imported module. A statement that names several modules gives several facts: `import a, b` in Python, `use A\B, C\D;` in PHP. The exception is a statement with a tree or a group: `use a::{b, c::d};` in Rust and `use A\{B, C};` in PHP give one fact for the whole statement (the table "What is recorded" below). An import in a branch of conditional compilation is an ordinary fact; a repeated import of the same module is a second fact.

- `line` is the line where the import statement begins, together with its attributes. If the statement names several modules, it is the line where this module is written (the specification in `import ( … )` of Go). For a call (`require`, `import()`) it is the line of the call. The exception is Rust: the attributes above `use` stand separately and are not part of the line.
- `spec` is the module specifier, as written, without quotes and angle brackets, in one line. Backticks, `@` and `r#`, which allow a keyword to be used as a name, are stripped here too: ``import a.`object`.Key`` gives `a.object.Key`.
- `alias` is the local name of the module as a whole: `import numpy as np`.
- `names` are the imported names in text order. `name` is the name in the target: `default` for a default import, `*` for the module as a namespace. `alias` is the local name, if it differs. `typeOnly`: the name is needed only by types: `import { type A }`.
- `flags` and `form`: below.

| flag | when it is set |
|---|---|
| `typeOnly` | the import exists only for type checking: `import type` and `export type … from` in TypeScript, `if TYPE_CHECKING:` in Python |
| `lazy` | the module is loaded when a function runs: `import` in the body of a Python function, `import()` and `require()` in the body of a function in TypeScript and JavaScript, `require` in a Ruby method and in a PHP function and also `autoload` in Ruby always |
| `reexport` | what is imported is visible to those who import this file: `export … from`, `pub use` in Rust, `@_exported` in Swift, `requires transitive` in Java |
| `dynamic` | the import is a function call inside an expression: `import('./x')` and `require('./x')` in TypeScript and JavaScript |
| `star` | all names of the target go into the scope of the file |

`lazy` means "loading is deferred", not "the import stands inside a function". Therefore `use` in the body of a Rust function and `#include` in the body of a C function do not get the flag, and `import('./x')` at the top level gets only `dynamic`. A function that serves as the value of a name is a function too: in `const load = () => import('./chart.mjs')` the import gets `dynamic` and `lazy`.

**What is recorded:**

| language | `spec` | `names` | `star` |
|---|---|---|---|
| C, C++, Objective-C | the path of the header file; for `@import M.Sub;` it is the module | none | always |
| C# | the namespace or the type | none | for `using` without an alias; for `using X = A.B;`, `alias` instead of it |
| Go | the path of the package | none | for `import . "x"`, its `alias` is `.`; for `import _ "x"` `alias` is `_` |
| Java, Kotlin | the full name together with the last segment; for `a.b.*` it is `a.b` | the last segment, in Kotlin also `C as D` | for `.*` |
| JavaScript, TypeScript, TSX | the module specifier | as written | for `export * from` |
| PHP, `use` | the full name; for the group `use A\{B, C as D};` it is the common part `A` | the last segment with the alias; for a group it is everything in the braces, as written | no |
| PHP, `require` and `include` | the content of the string; another expression, as written | none | always |
| Python | the module with the dots in front: `.x`, `.` | as written | for `from x import *` |
| Ruby | the path | only for `autoload`: the constant | always, except `autoload` |
| Rust, `use` | the whole tree after `use`: `a::{b, c::d as e}` | all leaves of the tree: `b`, `d as e` | if the whole tree is one path that ends in `::*` |
| Swift | the module | the name for `import struct M.X` | for an import of a whole module |

**`form`** is the form tag. It is needed where what is written cannot be understood from the other fields. There are no other values:

| language | `form` | notation |
|---|---|---|
| C, C++, Objective-C | `system` | `#include <x.h>`, `#import <x.h>` |
| C, C++, Objective-C | `macro` | `#include CONFIG_HEADER` |
| Objective-C | `module` | `@import CoreData;` |
| C# | `static`, `global`, `global static` | `using static A.B;`, `global using A;`, `global using static A.B;` |
| C# | `extern` | `extern alias Legacy;` |
| Java | `static` | `import static a.b.C.max;` |
| Java | `requires` | `requires a.b;` in `module-info.java` |
| PHP | `function`, `const` | `use function A\f;`, `use const A\X;` |
| PHP | `group`, `function-group`, `const-group` | `use A\{B, C};`, `use function A\{f, g};`, `use const A\{X, Y};` |
| PHP | `include` | `require`, `include` and their `_once` variants, if the argument is one string without interpolation |
| PHP | `computed` | the same with any other argument: `require __DIR__ . '/a.php';`; `spec` is the expression together with the quotes |
| Ruby | `relative`, `load`, `autoload` | `require_relative '../a'`, `load 'a.rb'`, `autoload :Parser, 'billing/parser'` |
| Rust | `mod` | `mod x;` |
| Rust | `path` | `#[path = "sys/unix.rs"] mod sys;`: `spec` is the path, `alias` is `sys` |
| Rust | `crate`, `include` | `extern crate alloc;`, `include!("tables.rs");` |
| Swift | `struct`, `class`, `enum`, `protocol`, `typealias`, `func`, `let`, `var` | `import struct Foundation.URL`: the kind keyword |
| Swift | `testable` | `@testable import App`, including together with a kind keyword |

The full list of forms of each language and what does not count as an import are in section 6 of its inventory and in part 4.

### 1.6. Local exports (`exports`)

They are recorded only where the exported name may differ from the local one, that is, in TypeScript, TSX and JavaScript: `{name, local, line}`, where `name` is the exported name, `local` is the local one.

| source | `name` | `local` |
|---|---|---|
| `export { a, b as c };` without `from` | `a`; `c` | `a`; `b` |
| `export default foo;` | `default` | `foo` |
| `export default class Foo { … }`, `export default function foo() { … }` | `default` | `Foo`; `foo` |
| `module.exports = foo;` in JavaScript | `default` | `foo` |
| `module.exports = { a, b: c };` | `a`; `b` | `a`; `c` |
| `exports.a = b;`, `module.exports.a = b;` | `a` | `b` |

In CommonJS a simple name must stand on the right; any other expression gives no export. An unnamed default declaration is itself named `default`; therefore it needs no entry in `exports`. Neither does a declaration under `export`: its name is the exported one. In the other languages the list is empty.

### 1.7. Type references (`refs`)

Only for languages with `uses.scm`: at present these are Go and Java, where a file sees the types of its package without an import. Each mention of a type name is one entry `{name, qual?, line, from}` in text order:

- `name` is the name of the type without the qualifier, `qual` is the qualifier before it: `http.Handler` gives `Handler` and `http`, `java.util.Date` gives `Date` and `java.util`;
- `line` is the line of the mention;
- `from` is the index of the innermost node to which the mention belongs, or `-1`. A mention inside one of the `parts` belongs to the node as a whole.

A mention is a type in a signature, in a field, in the body of a function, in a generic argument. What a declaration says about itself does not count as a mention: its name, its owner (`func (s *Server)`) and its base types. The arguments of a base type count: `Base[Item]` mentions `Item`. A type declared inside a function does not become a node; therefore what is embedded in it is mentioned by the function. Package names, generic parameters and the predefined types of the language (`int`, `string`, `error` in Go) give no mentions.

### 1.8. Package (`pkg`)

The name of the package or namespace that the file declares for itself, as written, without spaces inside:

| language | `pkg` |
|---|---|
| Go, Java, Kotlin | the name from `package` |
| C#, PHP | the first top-level namespace in the text: `namespace A.B;` and `namespace A.B { … }` give `A.B`, `namespace A { namespace B { … } }` gives `A` |
| the others | none |

For C++ `pkg` is empty: a file usually opens several namespaces, and all of them continue in other files. The namespaces nested in the first one and those that follow it do not become nodes and are not recorded anywhere.

### 1.9. Size, errors and file note (`loc`, `errors`, `note`)

`loc` is the number of lines of the file; a last line without a newline counts too. `errors` is the number of `ERROR` and `MISSING` tree nodes: 0 means that the whole file is parsed. Declarations that can be parsed next to an error are recorded as usual.

`note` is present if nothing is extracted from the file. All its lists are empty, it has no description, `loc` is 0:

| `note` | when | `errors` |
|---|---|---|
| `binary` | there is a NUL byte in the first 8 KB | 0 |
| `too-large` | the file is larger than 1 MB | 0 |
| `parse-failed` | parsing is aborted | 1 |
| `extract-failed` | the facts cannot be assembled | 1 |

A file with the note `parse-failed` or `extract-failed` is read again on every run.

## 2. Queries and language settings

The engine knows no language: everything that distinguishes a language from the others lies in the directory `queries/<id>/`.

| file | what it holds |
|---|---|
| `language.json` | settings (2.5) |
| `structure.scm` | declarations, base types, package name (2.1) |
| `imports.scm` | imports and local exports (2.2) |
| `uses.scm` | type references (2.3); only Go and Java have it |

A language is registered by the mere presence of the directory. As long as the directory has no `structure.scm`, the files of the language are visible in the project tree but are not parsed. To check one file: `node src/cli/main.ts debug facts <file>`.

**Common to all queries.** The `#eq?`, `#not-eq?`, `#match?`, `#not-match?`, `#any-of?` and `#not-any-of?` predicates, their variants for a capture of several nodes `#any-eq?`, `#any-not-eq?`, `#any-match?`, `#any-not-match?` and the `#set!` directive are supported; everything else is an error (2.6). Captures with an underscore (`@_x`) serve only predicates. The `#not-eq?`, `#not-match?` and `#not-any-of?` predicates are also true when an optional capture is empty; therefore a query can express the absence of a word:

```scm
; Java: everything without the word private is visible from outside
((method_declaration (modifiers)? @_modifiers name: (identifier) @name)
 (#not-match? @_modifiers "\\bprivate\\b")
 (#set! exported))
```

When the capture is empty, `#eq?` is true too, while `#match?` and `#any-of?` are false. Therefore the presence of a word is checked with them, not with `#eq?`: otherwise the pattern also matches where the word is absent.

If the modifiers are separate tree nodes, like `(modifier)` in C#, they are captured all at once: `(modifier)* @_modifiers`. Then the predicate must hold for every captured node, and its `any-` variant for at least one. With `(modifier)? @_modifiers` the pattern matches separately on each modifier, and `static private` passes the check for the absence of `private` on the word `static`.

If a construct cannot be expressed with the captures, directives and settings of this part, the query is not bent to fit and the engine is not changed for the sake of one language, but the gap is reported.

### 2.1. `structure.scm`

**All captures:**

| capture | what to capture | what the engine does with it |
|---|---|---|
| `@def.<kind>.<tag>` | the tree node that is the declaration itself, together with the value | creates a declaration; `kind` is `type`, `ext` or `member`, `tag` is a tag from 1.1. There is no `@def` capture without a kind and a tag |
| `@name` | the name; if it consists of parts, each part | matches are merged by the first `@name` node; the parts are concatenated in text order without a separator |
| `@statement` | the statement around the declaration: `export …`, `const …;`, `typedef …;`, `static …;` | gives the range, the start of the signature and the comment to one name or several |
| `@body` | the block, the value or whatever serves as the body (1.1) | the signature ends before it; the declaration has a body; for a member, everything that begins from this place on is local |
| `@sigend` | the node before which the signature ends although there is no body: the first member of an `@interface` | only the end of the signature |
| `@owner` | the owner (1.4), may be together with the name: `A::B::f` | the text before the name is split into segments |
| `@base`, `@base.conforms` | the name of a base type, one node per base type | an entry in `bases` with `inherits` or `conforms` (1.3) |
| `@doc` | a string or a comment that describes what it stands inside | the documentation of the declaration, and in a pattern without `@name` and `@def` the file description (1.1). `docIgnore` is not applied to it |
| `@package` | the package name, in a separate pattern without `@name` and `@def` | `pkg`; of several, the first in the text is taken. The comment above this statement may describe the file (1.1) |
| `@local` | a tree node whose content is not visible from outside | neither the node itself nor what is inside becomes a node of the facts |
| `@local.block` | a block of which only hoisted declarations are visible | the same, but declarations with `hoisted` stay |
| `@_x` | anything | nothing; for predicates |

**All directives:**

| directive | meaning |
|---|---|
| `(#set! name "default")` | a name that is not in the text; takes precedence over `@name` |
| `(#set! exported)`, `(#set! accessor)`, `(#set! bodiless)` | the flag of the same name (1.1) |
| `(#set! static)` | the member belongs to the type itself, not to the instance (1.2); this does not go into the facts |
| `(#set! hoisted)` | the declaration is visible outside every `@local.block` in which it stands |

#### One declaration, several matches

Matches whose first `@name` node in the text is the same describe one declaration. If a match has no name, the `@def` node serves as the key. The data of the matches is merged as follows:

- `@def` and `@statement`: the widest node wins. The range without `@statement` is the range of the widest `@def`.
- Kind and tag, `@owner`, `@doc`, `(#set! name …)` and the end of the signature (`@body`, `@sigend`): the pattern that stands below in the file wins. Within one match the signature ends before the earliest of the `@body` and `@sigend` nodes.
- There is a body if at least one match captures `@body`.
- Base types and directives add up. If one node is captured both as `@base` and as `@base.conforms`, `conforms` stays.
- The name is the longest of the lists of parts.

Therefore a pattern with a general tag stands above the patterns with specific ones: first `member.method`, below it `member.constructor` for the same node. A pattern that only adds data does not need `@def` but needs `@name`: from it the engine learns which declaration the data belongs to. If no match has `@def`, there is no node.

```scm
(function_definition name: (identifier) @name body: (block) @body) @def.member.function
; decorators widen the range
(decorated_definition definition: (function_definition name: (identifier) @name)) @def.member.function
; docstring
(function_definition name: (identifier) @name body: (block . (expression_statement (string) @doc)))
```

A declaration with an empty name gives no node.

#### A statement with one name or several

`@statement` stands in the same match as `@name`. The engine itself counts how many names a statement introduces: every name with this same `@statement` is one more, and a declaration without `@statement` that stands inside the statement before the first name is a type that the statement defines.

- One name and no type: the statement is the declaration itself. The range, the start of the signature and the comment are taken from it.
- Otherwise the range of each name is its `@def`. Therefore `@def` is put on the individual declarator (`variable_declarator`, `init_declarator`), not on the whole statement. The start of the signature and the comment: according to 1.1.

```scm
; const a = 1, b = 2;
(lexical_declaration (variable_declarator name: (identifier) @name)) @statement
(lexical_declaration (variable_declarator name: (identifier) @name value: (_)? @body) @def.member.const)
; under export the same statement is wider
((export_statement declaration: (_ (variable_declarator name: (identifier) @name))) @statement
 (#set! exported))
```

In Go the statement is not captured: outside a group `@def` stands on the whole declaration, and in a group on the specification.

#### What is not visible from outside

The engine itself hides only what stands in a member starting from its `@body`. The rest must be marked by the query:

- **`@local`**: functions and classes without a name, lambdas, object literals, initializer blocks, members with a computed name and, in languages with block scope, also the blocks themselves (`if`, `for`, `try`).
- **A header hides nothing.** The block of an unnamed struct in the type of a field (`struct { int x; } pos;` in C, C++, Objective-C and Go) and the fields of an enum case (`Rect { min: Point }` in Rust) must be marked `@local`. The body of a Java enum constant is the `@body` of the constant. Members declared in the parameters of a constructor and the constants of an unnamed `enum` need not be marked: they become siblings of what they stand inside.
- **The value of a name may be marked.** `@local` that covers the start of the `@body` of the nearest enclosing declaration is the value of that declaration, and the engine skips it. Therefore the query marks all functions and classes in expressions `@local` without distinction, and `const A = class { … }` keeps its members.
- **`@local` on the same node as `@def`** removes the declaration itself. This is how a construct that only looks like a declaration is expressed: `const fs = require('fs')`.
- **`@local.block`** is needed only where a declaration may leave the block: `var` in TypeScript and JavaScript with the `hoisted` directive. In the other languages `@local` is enough.

#### Body and end of the signature

`@body` says two things: the signature ends here, and this is a definition, not a promise. The second decides which declaration becomes the primary one (1.2). `@sigend` says only the first.

- Every value is captured as `@body`, even a number: otherwise it goes into the signature, and the declarations inside it become nodes.
- Of the class blocks in Objective-C only `@implementation` has a body: `@body` is `{`, the first member or, if the block is empty, `@end`. For `@interface`, `@protocol` and a category, `@sigend` stands in the same place.
- `= default` and `= delete` in a C++ class and for a free function are neither `@body` nor `bodiless`: such a declaration is complete, but it has no definition. Outside the class, `A::A() = default;` is a definition, and `= default` is captured as `@body`. `virtual ~A() = 0;` is `bodiless`.
- An accessor list without code (`{ get; set; }`) is not captured.

#### Multi-part names and owners

An Objective-C selector is captured part by part, together with the colons:

```scm
(method_declaration ((identifier) @name . (method_parameter . ":" @name))+)
```

The owner is captured as a whole together with the name if the tree has no separate node for it:

```scm
; void Grid::reset() { … }; each nesting depth has its own pattern
(function_definition
  declarator: (function_declarator declarator: (qualified_identifier name: (identifier) @name) @owner)
  body: (_) @body) @def.member.function
```

The engine removes pointers, generic arguments and brackets from the owner and from the base type; the `nameStrip` setting removes backticks and other signs from names.

#### Time

A pattern like `(parent (child) @x)`, where `parent` nests inside itself (a sum, a nested call, a list), takes quadratic time on a long expression. Capture the node itself: `(child) @x`. A pattern that begins with `(_ …)` without a field or captures every identifier runs on every tree node.

### 2.2. `imports.scm`

**All captures:**

| capture | what to capture |
|---|---|
| `@import` | the node of one import: one node is one fact, `line` is its first line |
| `@spec` | the module specifier. Several nodes in one match give the text from the start of the first to the end of the last |
| `@binding` with `@name` and an optional `@alias` | one imported name |
| `@alias` in a match with `@import` but without `@binding` | the local name of the module as a whole |
| `@lazy` | a region inside which the import is deferred: the body of a function |
| `@typeonly` | a region inside which the import is needed only by types: the body of `if TYPE_CHECKING:` |
| `@export` with `@name` and an optional `@alias` | a local export: `@name` is the local name, `@alias` is the exported one |
| `@_x` | anything; for predicates |

**All directives:**

| directive | applies to | meaning |
|---|---|---|
| `(#set! typeOnly)` | `@binding` if the match has one, otherwise `@import` | the flag (1.5) |
| `(#set! lazy)`, `(#set! reexport)`, `(#set! dynamic)`, `(#set! star)` | `@import` | the flag of the same name (1.5) |
| `(#set! form "system")` | `@import` | the form tag (1.5) |
| `(#set! verbatim)` | the `@spec` of the same pattern | the module specifier is an expression: quotes are not stripped, `nameStrip` is not applied |
| `(#set! name "default")`, `(#set! name "*")` | `@binding` | a name that is not in the text |
| `(#set! alias "default")` | `@export` | an exported name that is not in the text |

**How matches add up.** Matches with the same `@import` node describe one fact. For `@spec`, `@alias` and `form` the pattern that stands below in the file wins; flags add up. `@binding` belongs to the `@import` of the same match, and if the match has none, to the nearest enclosing `@import`. `@import` without `@spec`, `@binding` without a name or outside any import and `@export` without `@name` give no fact.

The engine strips the quotes and angle brackets around the module specifier, the quotes around names and everything that `nameStrip` describes. An alias equal to the name is not recorded.

```scm
; import { a, b as c, type T } from './x'
(import_statement source: (string) @spec) @import
(import_specifier name: (_) @name alias: (_)? @alias) @binding
((import_specifier "type" name: (_)) @binding (#set! typeOnly))
; import('./x') in the body of an arrow function
((call_expression function: (import) arguments: (arguments . (string) @spec)) @import (#set! dynamic))
(arrow_function body: (_) @lazy)
```

### 2.3. `uses.scm`

**All captures:** `@ref` is the name of a type at the place of the mention, `@qual` in the same match is the qualifier before it, `@_x` is for predicates. There are no directives.

Matches with the same `@ref` node are one mention. The query may capture the name of a declaration, its owner and its base types together with the others: the engine knows about them from `structure.scm` and does not record them (1.7). The query itself excludes predefined types with the `#not-any-of?` predicate. The `nameStrip` setting is not applied to type references.

### 2.4. Hooks: what changes in the text before parsing

The grammar cannot read some notations, although the language allows them. For them there is a hook: a change to the text before parsing. Line numbers do not shift in the process. The table of hooks in `src/core/extract/prepass.ts` is the only place where the engine names a language by name.

| language | hook |
|---|---|
| TypeScript, TSX | a semicolon is put at the end of a line under which stands a line that begins with `<`: the grammar does not end the statement there itself |
| C, C++, Objective-C | macros are removed from the grammar's way |

#### Macros in C, C++ and Objective-C

The grammar reads the text before the preprocessor, and a macro in the place of a modifier, an attribute or a whole declaration is for it an error that takes the neighboring declarations with it. Therefore such macros are replaced by spaces or by a keyword no longer than the macro itself. Every character stays in its place. Queries are written for the tree that results after the replacement.

A word of uppercase letters, digits and underscores that has an underscore after its first letter counts as resembling a macro: `NS_ENUM`, `SQLITE_API`, `_LIB_API`. Words without it (`EXPORT`, `WINAPI`) and words like `__init`, `__user` (two underscores and a lowercase letter, but not a keyword of a compiler such as `__weak`) count as a macro only in the places where this is stated. The parentheses with the arguments are part of the macro if they open on the line of its name, even if they occupy several lines; after a word of uppercase letters without an underscore they are part of it only in rows 6, 7 and 12. In the body of a function only rows 9, 11 and 13 apply.

| No. | place | example | what the grammar sees | in the signature |
|---|---|---|---|---|
| 1 | one or more macros alone on a line, where a declaration may begin | `NS_ASSUME_NONNULL_BEGIN`, `Q_OBJECT`, `API_AVAILABLE(ios(13.0))` above `@interface` | spaces | no |
| 2 | at the start of a declaration, before `@interface`, `@protocol`, `@implementation`, `@property`, `template`, `class`, `struct`, `union`, `enum`, `namespace`, `using`, `typedef`, but not where `struct s` is only the type of another name (row 3); including a word without an underscore and `__exported`, which may also stand on the line above | `LIB_EXPORT @interface A`, `FMT_EXPORT template <class T> …` | spaces | no |
| 3 | a modifier: a type and a name follow, or a constructor, destructor or conversion operator; including a word without an underscore (except in `@property`) and `__init`, which may also stand on the line above. A macro before `class`, `struct`, `union`, `enum` is a modifier if another modifier, `typedef` or `template <…>` stands before it | `SQLITE_API int f(void);`, `EXPORT int f(void)`, `static FMT_CONSTEXPR void f()`, `template <class T> LIB_EXPORT class A {` | `inline`; spaces if the macro is shorter, before the definition of a type, before `friend`, in a `typedef` and in an explicit instantiation of a template | stays |
| 4 | between the type and the name, also on a line of its own; including a word without an underscore and `__init` | `BOOL WINAPI DllMain(…)`, `static int __init setup(void)`, `void __user *p`, `} LIB_PACKED s_t;` | spaces; at the end of a line, possibly `inline` | stays |
| 5 | between `class`, `struct`, `union`, `enum` and the name: in a definition, in `class LIB_API A;` (but `struct LIB_API s;` declares a variable `s`) and in the type of another name; including a word without an underscore and, in a definition, `__exported` | `class QT_EXPORT Widget : public Base {`, `struct LIB_PACKED s *next;` | spaces | stays |
| 6 | an attribute at the end, including words like `__unused`: after the parameters, after the name of a variable, field, property, alias, function parameter or enum case, at the end of an Objective-C method, after the name of a type before `:` or `{` (in an enum before `{` only with arguments). After `}` on the same line, if a name or `;` follows: a macro with arguments; any macro if the enum is one of row 7; words like `__packed` and `__aligned(8)`, but before `;` only if the type has a name and nothing stands before the type. A word without an underscore counts only after parameters and the size of an array, at the end of a method and, without arguments, after the name of a type | `- (void)f NS_REQUIRES_SUPER;`, `void f(void) __acquires(lock);`, `int x LIB_UNUSED = 3;`, `typedef NSString *Key NS_TYPED_ENUM;`, `class Widget LIB_FINAL : public Base {`, `} NS_SWIFT_NAME(State);`, `} __packed;` | spaces | no |
| 7 | an enum created by a macro: the last part of the word is `ENUM` or `OPTIONS`, the last argument is one word, and the enum cases follow in braces. That word is the name; if it is a built-in type (`int`, `uint32_t`), the first argument is. With one argument the enum has no name | `typedef NS_ENUM(NSInteger, State) {`, `LIB_ENUM(State, int) {`, `CF_ENUM(uint32_t) {` | `enum State {`, `enum {` | as written: `typedef NS_ENUM(NSInteger, State)` |
| 8 | a macro with arguments in the place of a template parameter | `template <typename T, FMT_ENABLE_IF(…)>` | `int` | stays |
| 9 | the name of a header, in `<…>` or in quotes, as the argument of `__has_include`, `__has_include_next` and of macros ending in `HAS_INCLUDE` in `#if` and `#elif` | `#if FMT_HAS_INCLUDE(<bit>)` | `0` | — |
| 10 | `extern "C" {` and its `}`, each under its own `#ifdef __cplusplus` | the wrapper of a C header file | spaces | — |
| 11 | a group `#if … #endif` that cuts a declaration apart: in one of the branches the brackets do not balance or a branch contains only a part of a declaration. In the body of a function and in the braces of a value: the brackets do not balance, or no branch ends with `;` or `}` and the one that stays ends with something other than a word or `)`, such as `=`, `,` or a number | `#ifdef X` ⏎ `if (a) {` ⏎ `#else` ⏎ `{` ⏎ `#endif` | the first branch that is not under `#if 0`; the other branches and the directives themselves are spaces | the same branch |
| 12 | a call with `;` outside the bodies of functions and of `class`, `struct`, `union`, if its arguments contain both a type recognizable as such (`int`, `const T`, `T *`, but not `T` or `std::string`) and a value that cannot be a parameter (`3`, `"x"`, `false`, `a + 1`, but not `MAX_X` or `f(1)`), or a list in braces; including a word without an underscore and `__decl` | `LIB_FLAG(bool, verbose, false);`, `LIB_DECL(kind, { A, B });` | spaces; the `;` stays | — |
| 13 | a macro before a block in the body of a function, right after `{`, `}` or `;` | `LIB_TRY { f(); } LIB_CATCH(...) { }` | spaces | — |

**A macro before a declaration is its attribute.** A macro of rows 1 and 2 is part of the range of the declaration if there is nothing between them except spaces, comments and other such macros, and no blank line: `l0` is the line of the first of them. The comment above them documents the declaration; if there is none, the comment between them and the declaration does. Macros in which one of the parts of the name is `BEGIN` or `END` are never attributes.

| source | node |
|---|---|
| `LIB_API int WINAPI open_file(const char *path) LIB_PURE;` | `open_file`, signature `LIB_API int WINAPI open_file(const char *path)` |
| `// Opens a file.` ⏎ `LIB_DEPRECATED("x")` ⏎ `int open_file(void);` on lines 1–3 | `open_file` 2–3, signature `int open_file(void)`, `doc` is `Opens a file.` |
| `typedef NS_ENUM(NSInteger, State) { StateIdle, StateFailed NS_SWIFT_NAME(failed) };` | enum `State` with the signature `typedef NS_ENUM(NSInteger, State)`, enum cases `StateIdle` and `StateFailed` |
| `EFI_STATUS` ⏎ `EFIAPI` ⏎ `start(void);` on lines 1–3 | `start` 1–3, signature `EFI_STATUS EFIAPI start(void)` |
| `STATIC VOID f(void);` | `f`, signature as written; the type in the tree is `STATIC`. Where only words of uppercase letters and words like `__init` can be the type, the first one counts, unless it contains `API`, `EXPORT`, `IMPORT`, `EXTERN`, `INLINE`, `CALL` or `DECL` (in `LIB_API BOOL f(void);` the type is `BOOL`), has arguments that cannot be a type (`LIB_OLD(1)`) or stands before a keyword like `static` or `extern`; in a parameter the last one counts |
| `int f LIB_PROTO((int a));` | `f`, signature `int f`: the grammar sees a variable |

**What is not replaced.** A word of uppercase letters that may be a type (`SCROLL_INFO info;`; `MY_RESULT` on the line above `find(int a);`), a name (`static const size_t MAX_SIZE = 3;`, `struct LIB_PACKED { int a; } x;`), a value or a call (`int x = MAX_SIZE;`, `LIB_EXPORT_SYMBOL(f);`) stays in place; only the calls of row 12 are replaced. The same applies to bodies that a macro writes, `TEST(suite, name) { … }`, and to a value with braces in the body of a function, `LIB_GUARD{a};`. A group of row 11 stays whole if a branch that would be replaced defines a macro, includes a file or, outside the body of a function, contains a whole declaration, and also if it asks whether the language is C++ (`#ifdef __cplusplus`). It may also stay whole if one branch ends a declaration and another, or a missing `#else`, does not. In a doubtful case, as a rule, nothing is replaced: an extra replacement loses a declaration, and a missing one leaves everything as it was. Therefore a macro that the engine does not recognize may still cost a neighboring declaration. A few notations are nevertheless read in favor of a macro, and what they declare is lost if they mean something else: `class WIDGET f;` and `struct RECT f{};` (read as a type named `f`), `struct s { int a; } __pools;` (an attribute), `LIB_API` ⏎ `LIB_FUNC(a_t *b);` (an attribute and a call).

### 2.5. Language settings (`language.json`)

The full list of fields. "None" in the "default" column means that the field is required.

| field | type | default | effect |
|---|---|---|---|
| `id` | string | none | equals the directory name |
| `name` | string | none | the name of the language for people |
| `extensions` | list of strings | none | file extensions in lowercase letters, with the dot; letter case in the file name does not matter. One extension belongs to one language. `.h` is assigned to C, but the language of a header file (C, C++ or Objective-C) is determined by its content |
| `grammar` | string | none | the name of the file in `grammars/` |
| `queries` | string | the `id` itself | the directory from which the `.scm` files are taken: TSX uses the queries of `typescript` |
| `comments` | list of node types | none | all kinds of comments of the grammar |
| `attributes` | list of node types | empty | sibling nodes that stand before a declaration and belong to it: its range begins with the first of them |
| `sigSkip` | list of node types | empty | what is cut out of signatures besides comments: decorators, attributes, annotations |
| `preamble` | list of node types | empty | what may stand above the file description and does not count as code: `<?php`, the `#!` line |
| `docComments` | `before` or `none` | none | whether a comment documents the declaration above which it stands (1.1). With `none` only the query names the documentation |
| `docIgnore` | list of strings | empty | markers that begin comments that do not serve as a description |
| `docStrip` | list of regular expressions | empty | what is removed from the text of a description |
| `nameStrip` | list of regular expressions | empty | what is written together with a name but is not part of it |
| `overloads` | `true` or `false` | none | whether several things of one group may bear one name (1.2) |
| `pairBodiless` | `true` or `false` | none if `overloads` is `true`; otherwise forbidden | whether a declaration without a body belongs to the only definition of the same name (1.2) |
| `apart` | list of tags | empty | tags that have a namespace of their own (1.2) |
| `ownerPath` | `last`, `whole` or `nested` | `last` | which containers are created for an owner that is not in the file (1.4) |
| `resolver` | string | none | who resolves the import targets; an empty string: imports are not resolved |
| `scope` | `file`, `dir`, `package`, `module` or `global` | none | which files see each other's top-level names without an import |
| `ecosystem` | string | no value | whose modules limit a `scope` equal to `package` or `module` |
| `nesting` | `own` | no value | the name of a base type inside the body of a type sees only the names of that body, but not of the enclosing bodies |
| `looseNames` | `true` or `false` | `false` | a name may begin with a namespace that does not become a node; then its last segment is looked up |
| `order` | `text` | no value | the top level of a file and the body of a type run from top to bottom; therefore a base type means what is declared above its line |
| `exportsOnly` | `true` or `false` | `false` | a file and a namespace block show others only the declarations with the `exported` flag |
| `valueBases` | `true` or `false` | `false` | a base type may be a value that holds a type: a member with the tag `const`, `var` or `function` |
| `reopen` | `none` or `types` | no value | which containers continue in other places, so that what is declared in one part is found from the others. Without a value: containers with the tag `namespace` or `module`; `none`: no containers; `types`: besides them, all types and `ext` blocks |
| `entry` | list of name patterns | empty | files whose description also serves as the description of their folder, the best one first; `*` replaces any characters except a dot |

The linker reads the fields from `resolver` and below; they do not affect the facts of a file. The values of `scope`: `file`: no files; `dir`: the files of one folder with the same `pkg`; `package`: the files of one module with the same `pkg`; `module`: all files of one module; `global`: all files of the repository, but only after imports with `star`.

#### How the lists work

**`docStrip` and `nameStrip`** are JavaScript regular expressions; they run with the `g` and `u` flags. Every place found is replaced by the first group of the expression, and if there is no group or it is empty, by nothing. `docStrip` is applied to every line of a description after the comment delimiters are stripped and once more to the finished paragraph. `nameStrip` is applied to the names of declarations, owners, base types and packages, and in imports to names, aliases and module specifiers without `verbatim`.

**`docIgnore`**: the starts of comments. A marker is compared with the comment as it is written, delimiters included (`//go:`, `#--`), and with its first line that has a letter or a digit, already without delimiters (`TODO`, `eslint`). A marker that ends with a letter, a digit or an underscore must end where the word ends: `region` does not fit `regional`. Letter case matters. Comments that the query names with the `@doc` capture are not checked.

#### Parsing and signatures

| language | `comments` | `attributes` | `sigSkip` | `preamble` |
|---|---|---|---|---|
| C, C++ | `comment` | | `attribute_specifier`, `attribute_declaration`, `ms_declspec_modifier`, `alignas_qualifier` | |
| Objective-C | `comment` | | the same and `availability_attribute_specifier` | |
| C# | `comment`, `documentation_comment` | | `attribute_list` | |
| Go, Ruby | `comment` | | | |
| Java | `line_comment`, `block_comment` | | `annotation`, `marker_annotation` | |
| JavaScript | `comment` | | `decorator` | `hash_bang_line` |
| TypeScript, TSX | `comment` | `decorator` | `decorator` | `hash_bang_line` |
| Kotlin | `line_comment`, `block_comment` | | `annotation` | |
| PHP | `comment` | | `attribute_list` | `php_tag` |
| Python | `comment` | | `decorator` | |
| Rust | `line_comment`, `block_comment` | `attribute_item` | | |
| Swift | `comment`, `multiline_comment` | | `attribute` | |

#### Names

`overloads`, `pairBodiless` and `apart`: in the table of section 1.2; `ownerPath`: in 1.4.

| language | `nameStrip` | example |
|---|---|---|
| Kotlin, Swift | `` ` `` | `` `when` `` is `when` |
| C# | `(^\|[.:])@` | `@class` is `class` |
| Rust | `(^\|:)r#` | `r#match` is `match` |
| PHP | `^\$` | the property `$count` is `count` |
| Ruby | `^:(?!:)` | `attr_reader :id` is `id` |
| C++ | `^operator(?=\W)\s*` | `operator==` is `==`, `operator bool` is `bool` |

#### Comments that do not describe

`docComments` is `none` only for Python, and `before` for the others. In all languages except Python, `docIgnore` includes `TODO`, `FIXME`, `XXX` and `HACK`. Besides them:

| language | `docIgnore` |
|---|---|
| C, C++ | `///<`, `//!<`, `/**<`, `/*!<`, `NOLINT`, `clang-format`, `cppcheck-suppress`, `coverity[`, `IWYU pragma`, `-*-` |
| Objective-C | the same and `MARK:` |
| C# | `////`, `#region`, `region`, `ReSharper`, `<auto-generated`, `<copyright` |
| Go | `//go:`, `// +build`, `//line ` and `//export ` with a space at the end, `nolint`, `lint:` |
| Java | `region`, `endregion`, `<editor-fold`, `</editor-fold`, `noinspection`, `@formatter:`, `CHECKSTYLE`, `spotless:`, `NOPMD`, `NOSONAR` |
| JavaScript, TypeScript, TSX | `#!`, `#region`, `#endregion`, `/// <`, `eslint`, `jslint`, `jshint`, `tslint:`, `@ts-`, `@vite-ignore`, `@jsx`, `prettier-ignore`, `biome-ignore`, `deno-lint-ignore`, `deno-fmt-ignore`, `istanbul ignore`, `c8 ignore`, `v8 ignore`, `webpack` |
| Kotlin | `#!`, `region`, `endregion`, `noinspection`, `@formatter:`, `ktlint-`, `detekt:`, `spotless:`, `language=` |
| PHP | `phpcs:`, `@codingStandards`, `@phpstan-ignore`, `@psalm-suppress`, `@noinspection`, `@codeCoverageIgnore`, `#region`, `#endregion`, `region`, `endregion` |
| Ruby | `#!`, `#--`, `#++`, `#:`, `:nodoc:`, `:startdoc:`, `:stopdoc:`, `-*-`, `frozen_string_literal:`, `encoding:`, `coding:`, `warn_indent:`, `shareable_constant_value:`, `typed:`, `rubocop:`, `standard:`, `steep:`, `@rbs` |
| Rust | `//!`, `/*!`, `SAFETY:`, `rustfmt` |
| Swift | `swift-tools-version`, `swiftlint:`, `swiftformat:`, `swift-format-ignore`, `sourcery:`, `MARK:` |

#### Markup in descriptions

The `docStrip` expressions themselves lie in `language.json`. They do the following:

| language | what is removed | example |
|---|---|---|
| C, C++, Objective-C | a tag before the description (`@brief`, `\brief`, `@abstract`, `@discussion`); a line that has only `@file`, `@class`, `\defgroup` or a similar tag with a name; the signs `\c`, `@p`, `\ref` before a word | `\brief Opens \c Session.`: `Opens Session.` |
| C# | the tags `<summary>`, `<see>`, `<c>`, `<b>` and similar ones; of a tag with a reference, what it refers to stays | `Reads <see cref="T:App.Report"/>.`: `Reads App.Report.` |
| Java, Kotlin | `{@inheritDoc}` and HTML tags inside a line; of `{@code …}` the content stays, of `{@link …}` the label, and without it the name | `{@link #open} and {@link Session#close closes}`: `open and closes` |
| JavaScript, TypeScript, TSX | a tag before the description (`@fileoverview`, `@description`, `@summary`); the line `@module name`; of `{@link …}` the label stays, and without it the name | `@fileoverview Routes requests.`: `Routes requests.` |
| PHP | `@inheritDoc` and HTML tags inside a line; of `{@see …}` and `{@link …}` the label stays, and without it the name | `{@see Session::open()}`: `Session::open()` |
| Go, Python, Ruby, Rust, Swift | nothing: Markdown markup stays as it is | |

#### Links between files

A setting named in the "other" column without a value is `true`.

| language | `extensions` | `resolver` | `scope` | other | `entry` |
|---|---|---|---|---|---|
| C | `.c`, `.h` | `cfamily` | `file` | | |
| C++ | `.cc`, `.cpp`, `.cxx`, `.c++`, `.hpp`, `.hh`, `.hxx`, `.h++`, `.ipp`, `.tpp`, `.inl` | `cfamily` | `file` | `looseNames` | |
| Objective-C | `.m`, `.mm`, `.pch` | `cfamily` | `file` | | |
| C# | `.cs` | empty string | `module` | `looseNames`; `reopen`: `types` | |
| Go | `.go` | `go` | `dir` | | `doc.go`, `*.go`, `main.go` |
| Java | `.java` | `jvm` | `package` | `ecosystem`: `gradle` | `package-info.java` |
| JavaScript | `.js`, `.mjs`, `.cjs`, `.jsx` | `ecmascript` | `file` | `exportsOnly`; `valueBases` | `index.*` |
| TypeScript | `.ts`, `.mts`, `.cts` | `ecmascript` | `file` | `exportsOnly`; `valueBases` | `index.*` |
| TSX | `.tsx` | `ecmascript` | `file` | `queries`: `typescript`; `exportsOnly`; `valueBases` | `index.*` |
| Kotlin | `.kt`, `.kts` | `jvm` | `package` | `ecosystem`: `gradle` | |
| PHP | `.php`, `.phtml` | empty string | `dir` | | |
| Python | `.py`, `.pyi` | `python` | `file` | `nesting`: `own`; `order`: `text`; `valueBases` | `__init__.py`, `__init__.pyi` |
| Ruby | `.rb`, `.rake`, `.gemspec`, `.ru` | `ruby` | `global` | `valueBases`; `reopen`: `types` | |
| Rust | `.rs` | `rust` | `file` | `reopen`: `none` | `lib.rs`, `mod.rs`, `main.rs` |
| Swift | `.swift` | `swift` | `module` | `ecosystem`: `swiftpm`; `reopen`: `types` | |

### 2.6. Errors at load time

Queries and settings are checked once, when the language is loaded. An error stops the whole run: the index is not written, the previous one stays. The message has the shape `language "<id>": <file>[:<line>]: <what is wrong>`.

| what is wrong | message |
|---|---|
| the syntax of a query; a node type or a field that is not in the grammar | the error text of the parser |
| a capture that is not in 2.1–2.3 | `unknown capture @x` |
| a directive that is not in the list of this file | `unknown directive (#set! x)` |
| `name`, `form` or `alias` without a value | `(#set! form) needs a value` |
| a predicate that is not in the list of part 2 | `unsupported predicate #x` |
| `#is?` and `#is-not?` | `unsupported predicate #is? or #is-not?` |
| a predicate or a directive after the closing parenthesis of the pattern | `a predicate or directive stands outside the parentheses of its pattern` |
| `@def` without an `@name` that is in every match, and without `(#set! name …)` | `a pattern with @def needs @name or (#set! name …)` |
| a node type in `comments`, `attributes`, `sigSkip`, `preamble` that is not in the grammar | `"sigSkip" lists "x", which is not a node type of <grammar>` |
| an entry in `docStrip` or `nameStrip` is not a regular expression | `"docStrip" lists "x", which is not a regular expression` |
| `overloads` is missing | `"overloads" is missing: …` |
| `overloads` is `true` and `pairBodiless` is missing | `"pairBodiless" is missing: …` |
| `pairBodiless` with `overloads` equal to `false` | `"pairBodiless" is read only where "overloads" is true` |
| a tag in `apart` that is not in `structure.scm` | `"apart" lists "x", which is not a tag of structure.scm` |
| `ownerPath` with another value | `"ownerPath" is "x", not "last", "whole" or "nested"` |

Three cases have separate messages: `id` does not equal the directory name, one extension is assigned to two languages, the grammar or the parser itself cannot be read. The last message says with which npm command to fix this.

Not an error: `structure.scm` is missing (the files of the language are not parsed), `imports.scm` or `uses.scm` is missing (there are no such facts). Typos in the `scope`, `docComments`, `nesting`, `resolver` and `ecosystem` fields are not detected at load time.

## 3. Reference fixtures

A reference fixture is written according to part 1 of this document and to the source text, without reading the queries or the engine code. Otherwise it checks only that the code is equal to itself.

Location: `test/fixtures/lang/<id>/<case>/<file>` and next to it `<file>.expected.json`:

```json
{
  "lang": "python",
  "pkg": null,
  "doc": "Shapes of the layout engine.",
  "docLine": 1,
  "defs": [
    { "sym": "Shape", "kind": "type", "tag": "class", "l0": 5, "l1": 22, "sig": "class Shape(ABC)", "doc": "Base shape.", "bases": ["ABC"] },
    { "sym": "Shape.area", "kind": "member", "tag": "property", "l0": 9, "l1": 11, "sig": "def area(self) -> float", "parts": [[13, 15]], "flags": ["accessor"] }
  ],
  "imports": [
    { "line": 2, "spec": "abc", "names": ["ABC", "abstractmethod"], "flags": [] },
    { "line": 3, "spec": ".geometry", "alias": "geo", "names": [], "flags": ["typeOnly"] }
  ],
  "exports": []
}
```

- `pkg` is `null` if there is no package. The top-level `doc` and `docLine` are the file description; if there is none, both are omitted. They are always compared.
- `defs`: in the order of step 12 of the procedure in 1.2. The `doc`, `bases`, `parts` fields are omitted when they are empty.
- `sym`: according to `docs/address-grammar.md`: special characters in the name are encoded, `#priv` is `%23priv`, `setObject:forKey:` is `setObject%3AforKey%3A`. The command `printf '%s' '<full signature>' | shasum -a 256 | cut -c1-4` gives the digits of the suffix.
- `bases` are strings `Name`, for the implementation of an interface `Name:conforms`.
- `parts` are pairs of lines `[l0, l1]`.
- `names` are strings `name` or `name as alias`; a name that is only for types has ` (type)` at the end.
- `flags` are the names of the flags that are set, in alphabetical order. For an import the field is required, an empty list is `[]`: `dynamic`, `lazy`, `reexport`, `star`, `typeOnly`. For a declaration it is optional and is compared only where it is written: `accessor`, `bodiless`, `exported`, `synthetic`.
- `alias` is omitted when there is none. `form` is compared only where it is written; therefore it is written for every import that has it.
- `exports` are entries `{ "name": …, "local": …, "line": … }`. `defs`, `imports` and `exports` are always written, an empty list is `[]`.
- `refs` is an optional list for languages with `uses.scm`: `{ "line": 12, "name": "Handler", "qual": "http", "from": "Server.Start" }`. `qual` is omitted when there is none; `from` is the `sym` of the innermost node, at file level there is none. If the list is written, it is compared as a whole.

The files of a reference fixture must be small (up to 80 lines) and cover every row of the inventory of the language at least once.

## 4. Inventory by language

The inventory says which construct becomes which node. Ranges, signatures, flags and documentation: according to part 1. Below are TypeScript, JavaScript, Python and Go; the inventories of the other languages lie in `docs/languages/<id>.md`.

### TypeScript and TSX

| construct | node | notes |
|---|---|---|
| `class A`, `abstract class A` | `type.class` | `extends X` is `inherits`, `implements I` is `conforms` |
| `interface I extends A` | `type.interface` | `extends` is `inherits` |
| `type T = …` | `type.alias` | the value is the body |
| `enum E { A, B = 2 }` | `type.enum` | the enum cases are `member.case`, the value of an enum case is the body |
| `namespace N { … }`, `module N { … }` | `type.namespace` | the content is children; functions inside stay `member.function`; `namespace A.B` names the owner `A` (1.4) |
| `function f() {}`, `function* g() {}` | `member.function` | an overload signature and `declare function` are `bodiless` |
| `const x = …` | `member.const` | `let`, `var` are `member.var` |
| `const f = () => …`, `const f = function () {}` | `member.function` | the body is the body of the function |
| `const A = class { … }` | `type.class` | members and base types: as for an ordinary class |
| `constructor(…)` | `member.constructor` | an overload signature is `bodiless` |
| constructor parameter with `public`, `protected`, `private`, `override` or `readonly` | `member.field` | a member of the class (1.1) |
| method of a class | `member.method` | an abstract one and an overload signature are `bodiless` |
| `get x()`, `set x(v)` | `member.property` | `accessor`; an abstract one is also `bodiless` |
| field of a class, including `#priv`, `static` and `accessor` | `member.field` | the value is the body; the name of a private field: with the hash sign; a field with `abstract` is `bodiless` |
| field whose value is a function | `member.method` | |
| property of an interface | `member.property` | without flags |
| method of an interface | `member.method` | `bodiless`; `get x()` and `set x(v)` are `member.property` with `accessor` and `bodiless` |

Members with the word `static` belong to the class itself (1.2). Declarations under `export` get `exported`. A name given as a string or a number is recorded without quotes.

Not nodes: members of object literals, members with a computed name, call, construct and index signatures, destructuring declarations, `declare module '…'` and `declare global` (their content lies in the file), `const fs = require('fs')`, `export default <expression>`. `let`, `const`, `class` and function declarations inside `if`, `for`, `while`, `do`, `switch`, `try`, `with`, a labeled statement and a bare block are local, `var` is not. `export =`, `export as namespace`, `export import`, `import r = A.B` and `using` are not recorded.

**Imports** (`form` is not set):

| source | `alias` | `names` | `flags` |
|---|---|---|---|
| `import d, { a as b, type C } from './x'` | | `default as d`, `a as b`, `C (type)` | |
| `import * as ns from './x'` | | `* as ns` | |
| `import type { A } from './x'` | | `A` | `typeOnly` |
| `import './side'` | | | |
| `import x = require('y')` | `x` | | |
| `export { a as b } from './x'` | | `a as b` | `reexport` |
| `export * from './x'` | | | `reexport`, `star` |
| `export * as ns from './x'` | | `* as ns` | `reexport` |
| `export type { A } from './x'` | | `A` | `reexport`, `typeOnly` |
| `import('./x')`, `require('./x')` | | | `dynamic` |
| `const x = require('y')` | `x` | | `dynamic` |
| `const { a, b: c } = require('y')` | | `a`, `b as c` | `dynamic` |

Only a call with a string without interpolation counts as an import. An import in the body of a function, including a function value, also gets `lazy`. Local exports: according to 1.6.

### JavaScript

The same without the type constructs; `using x = …` is `member.const`. In addition, writing to a CommonJS module:

| construct | node | notes |
|---|---|---|
| `exports.show = function () {}`, `module.exports.show = () => …` | `member.function` with the name `show` | `exported`; the signature is everything written up to the body: `exports.show = async (req, res)` |
| `exports.List = class { … }` | `type.class` with the name `List` | `exported` |
| `module.exports = function run() {}`, `module.exports = class Foo { … }` | `member.function` `run`, `type.class` `Foo` | `exported`; the export `{name: "default", local: "run"}` |
| `module.exports = () => …`, `module.exports = class { … }` | the same with the name `default` | `exported` |

`exports.version = '1.0'` does not become a node: the value is neither a function nor a class. Assignments to other objects (`Foo.prototype.bar = function () {}`, `app.use = function () {}`) are not nodes either.

### Python

| construct | node | notes |
|---|---|---|
| `class A(B, metaclass=M)` | `type.class` | positional arguments are `inherits`; keyword arguments are skipped |
| `type P = …` | `type.alias` | the value is the body |
| `def f()`, `async def f()` at module level | `member.function` | decorators are part of the range |
| the same in a class | `member.method` | including `@staticmethod`, `@classmethod` and `@cached_property` |
| `@property`, `@x.getter`, `@x.setter`, `@x.deleter` | `member.property` | `accessor` |
| function under `@overload` or `@typing.overload` | — | `bodiless`; the tag is the ordinary one |
| `X = …`, `X: T = …`, `X: T` at module level | `member.var` | on the left: only a simple name; the value is the body, the annotation stays in the signature |
| the same in the body of a class | `member.field` | |

`OK = SUCCESS = 0` declares both names; the range of every name except the last is the name itself. The name `_` is an ordinary name.

Not nodes: an assignment to an attribute, an index or a tuple, an augmented assignment (`+=`), a loop variable, a name after `as` and `:=`, everything inside functions. Definitions inside `if`, `for`, `while`, `try`, `with` at module or class level are nodes of that module or class. A function in two branches of a condition is one node (1.2). The documentation is the docstring; comments do not count. The docstring of the module describes the file.

**Imports:**

| source | `spec` | `alias` | `names` | `flags` |
|---|---|---|---|---|
| `import a.b` | `a.b` | | | |
| `import a.b as c` | `a.b` | `c` | | |
| `import a, b` is two facts | `a`; `b` | | | |
| `from .x import a, b as c` | `.x` | | `a`, `b as c` | |
| `from . import x` | `.` | | `x` | |
| `from x import *` | `x` | | | `star` |
| `from __future__ import annotations` | `__future__` | | `annotations` | |

Under `if TYPE_CHECKING:` and `if typing.TYPE_CHECKING:`, `typeOnly` is added, in the `else` branch it is not. In the body of a function, `lazy` is added.

### Go

| construct | node | notes |
|---|---|---|
| `type A struct { … }` | `type.struct` | the fields are `member.field`, one node per name; an embedded field `B`, `*B`, `pkg.B` is `inherits`, not a member |
| `type I interface { … }` | `type.interface` | the methods are `member.method`, `bodiless`; embedded interfaces are `inherits`; type sets `~int \| ~string` are neither |
| `type T = X`, `type T X` | `type.alias` | the type on the right stays in the signature |
| `func f()` | `member.function` | a function without a body (it is written in assembly) is `bodiless` |
| `func (r *T) m()` | `member.method` | owner `T` (1.4) |
| `const X = …`, `var X …` at file level | `member.const`, `member.var` | one node per name; the value is the body |

In a group `type ( … )`, `const ( … )`, `var ( … )` the range of a node is its own specification; outside a group it is the whole declaration. For several names written together (`X, Y float64`, `const min, max int = 1, 64`) the range and the signature are shared: `X, Y float64`, `const min, max int`. The field tag stays in the signature: ``ID int `json:"id"` ``.

Not nodes: the name `_`, members of an unnamed struct and of an unnamed interface, everything inside functions. Two functions with the same name (`init`) are one node.

The documentation is the comment above a declaration or above a specification in a group. The comment above `package` describes the file. `pkg` is the name from `package`.

**Imports:** one fact per specification, `line` is the line of the specification. `import j "encoding/json"`: `alias` `j`; `import _ "x"`: `alias` `_`; `import . "x"`: `alias` `.` and the `star` flag.

**References** (`uses.scm`): type names in signatures, fields, bodies and generic arguments; for `pkg.Type` the qualifier is `pkg`. Predefined types (`int`, `string`, `error`, `any` and the others) are not recorded.
