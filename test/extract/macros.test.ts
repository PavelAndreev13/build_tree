/**
 * Macros of C, C++ and Objective-C, on the real grammars. A case is one text in which the macros are marked:
 *
 *   «LIB_BEGIN»          blanks for the grammar and for names and signatures
 *   ‹WINAPI›             blanks for the grammar only
 *   ‹LIB_API|inline›     the grammar reads the word after the bar, padded with blanks
 *
 * Every case shows three things: the grammar cannot read the source, it reads the masked text without an error,
 * and it finds these declarations in it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExtractor } from '../../src/core/extract/index.ts';
import { maskMacros } from '../../src/core/extract/macros.ts';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { createRuntime, type Language, type Node, type ParseRuntime } from '../../src/core/parse/runtime.ts';
import { PACKAGE_ROOT } from '../../src/core/paths.ts';
import type { Extractor } from '../../src/core/types.ts';
import { packageRoot } from './package-root.ts';

type Lang = 'c' | 'cpp' | 'objc';

let runtime: ParseRuntime;
const grammars = {} as Record<Lang, Language>;
beforeAll(async () => {
  runtime = await createRuntime();
  const registry = loadLanguages();
  for (const lang of ['c', 'cpp', 'objc'] as const) {
    grammars[lang] = (await runtime.loadLanguage(registry.grammarPath(lang)!))!;
  }
});
afterAll(() => runtime.dispose());

const LABELS: Readonly<Record<string, string>> = {
  function_definition: 'function', declaration: 'variable', field_declaration: 'field', type_definition: 'typedef',
  struct_specifier: 'struct', class_specifier: 'class', union_specifier: 'union', enum_specifier: 'enum',
  enumerator: 'enumerator', namespace_definition: 'namespace', alias_declaration: 'alias',
  class_interface: 'interface', class_implementation: 'implementation', protocol_declaration: 'protocol',
  method_declaration: 'method', method_definition: 'method', property_declaration: 'property',
};
const TAGGED = new Set(['struct_specifier', 'class_specifier', 'union_specifier', 'enum_specifier']);

/** Reads a text with a grammar: the errors in the tree and what it declares, as `label name`, in text order. */
function read(lang: Lang, text: string): { errors: number; declared: string[] } {
  const tree = runtime.parse(grammars[lang], text)!;
  const declared: string[] = [];
  let errors = 0;
  const visit = (node: Node): void => {
    if (node.isError || node.isMissing) errors++;
    const label = LABELS[node.type];
    if (label !== undefined && node.isNamed && !(TAGGED.has(node.type) && node.childForFieldName('body') === null)) {
      for (const { name, called } of namesOf(node)) declared.push(`${called ? 'function' : label} ${name}`);
    }
    for (const child of node.children) if (child) visit(child);
  };
  visit(tree.rootNode);
  tree.delete();
  return { errors, declared };
}

function namesOf(node: Node): { name: string; called: boolean }[] {
  if (/^(class_|protocol_)(interface|implementation|declaration)$/.test(node.type)) {
    return [{ name: node.namedChildren.find((child) => child?.type === 'identifier')?.text ?? '', called: false }];
  }
  if (/^method_/.test(node.type)) {
    const parts = node.children.map((child) => (child?.type === 'identifier' ? child.text : child?.type === 'method_parameter' ? ':' : ''));
    return [{ name: parts.join(''), called: false }];
  }
  if (node.type === 'property_declaration') {
    const declared = node.descendantsOfType('struct_declarator')[0];
    return declared ? [leaf(declared)] : [];
  }
  const name = node.childForFieldName('name');
  if (name || TAGGED.has(node.type)) return [{ name: name?.text ?? '(none)', called: false }];
  return node.childrenForFieldName('declarator').filter((child) => child !== null).map(leaf);
}

const NAMES = /^(qualified_identifier|destructor_name|operator_name|operator_cast|.*identifier)$/;

/** The name in the middle of a declarator, and whether it is that of a function. */
function leaf(declarator: Node): { name: string; called: boolean } {
  let called = false;
  for (let at: Node | null | undefined = declarator; at; ) {
    if (NAMES.test(at.type)) return { name: at.text, called };
    if (at.type === 'function_declarator') called = at.childForFieldName('declarator')?.type !== 'parenthesized_declarator';
    at = at.childForFieldName('declarator') ?? at.namedChildren.find((child) => child !== null && (/declarator$/.test(child.type) || NAMES.test(child.type)));
  }
  return { name: '', called };
}

/** The three texts that a marked one stands for. */
function unmark(marked: string): { source: string; parsed: string; shown: string } {
  const blanks = (macro: string, word = ''): string => word + macro.slice(word.length).replace(/[^\r\n]/g, ' ');
  const replace = (by: (macro: string, word: string | undefined, hidden: boolean) => string): string =>
    marked.replace(/«([^»]*)»|‹([^›|]*)(?:\|(\w+))?›/g, (_, hidden, macro, word) => by(hidden ?? macro, word, hidden !== undefined));
  return {
    source: replace((macro) => macro),
    parsed: replace((macro, word) => blanks(macro, word)),
    shown: replace((macro, _, hidden) => (hidden ? blanks(macro) : macro)),
  };
}

type Case = [title: string, lang: Lang, marked: string, declared: string[]];

/** The sources of all cases, for what has to hold whatever the text is. */
const sources: string[] = [];

function expectMasked(lang: Lang, marked: string, declared: string[]): void {
  const { source, parsed, shown } = unmark(marked);
  const prepared = maskMacros(source);
  expect(prepared.parsed).toBe(parsed);
  expect(prepared.shown).toBe(shown);
  expect(read(lang, parsed)).toEqual({ errors: 0, declared });
}

/** Cases the grammar cannot read without the mask. */
function broken(cases: Case[]): void {
  sources.push(...cases.map(([, , marked]) => unmark(marked).source));
  it.each(cases)('%s (%s)', (_, lang, marked, declared) => {
    expect(read(lang, unmark(marked).source).errors).toBeGreaterThan(0);
    expectMasked(lang, marked, declared);
  });
}

/** Cases the grammar takes for something else without the mask, and does not notice. */
function misread(cases: Case[]): void {
  sources.push(...cases.map(([, , marked]) => unmark(marked).source));
  it.each(cases)('%s (%s)', (_, lang, marked, declared) => {
    const before = read(lang, unmark(marked).source);
    expect(before.errors).toBe(0);
    expect(before.declared).not.toEqual(declared);
    expectMasked(lang, marked, declared);
  });
}

/** Cases with a macro that the grammar knows by its name: masking it changes nothing. */
function known(cases: Case[]): void {
  sources.push(...cases.map(([, , marked]) => unmark(marked).source));
  it.each(cases)('%s (%s)', (_, lang, marked, declared) => {
    expect(read(lang, unmark(marked).source)).toEqual({ errors: 0, declared });
    expectMasked(lang, marked, declared);
  });
}

describe('what is text to the compiler stays as it is', () => {
  /** A macro on its own line after the text, so that the mask has to find its way to it. */
  const expectOnlyLast = (before: string): void => {
    const source = `${before}\nLIB_BEGIN\nint last;\n`;
    expect(maskMacros(source).parsed).toBe(`${before}\n         \nint last;\n`);
  };

  it.each([
    ['a line comment', '// one\n// LIB_ONE\n//'],
    ['a line comment that goes on after a backslash', '// one \\\nLIB_ONE\n// two \\\r\nLIB_TWO'],
    ['a block comment', '/*\nLIB_ONE\n * // LIB_TWO\n */'],
    ['a string', 'const char *a = "\\\\\\"LIB_ONE";\nconst char *b = "/*";'],
    ['a string that goes on after a backslash', 'const char *a = "\\\nLIB_ONE\\\n";'],
    ['a string with a prefix', 'const char *a = u8"LIB_ONE \\" LIB_TWO";\nconst wchar_t b = L\'"\';'],
    ['an Objective-C string', 'NSString *a = @"\\"LIB_ONE";'],
    ['a raw string', 'const char *a = R"x(\nLIB_ONE\n)" )y" LIB_TWO "\n)x";'],
    ['a character', "char a = '\"'; char b = '\\''; char c = '\\\\';"],
    ['a number with separators', "int a = 1'000'000; double b = 0x1.8p+3; int c = 0b1'0;"],
    ['a definition of a macro', '#define LIB_ONE \\\n  LIB_TWO \\\n  LIB_THREE'],
    ['a definition with a comment over several lines', '#define LIB_ONE 1 /* one\nLIB_TWO\n */'],
    ['a definition with an open quote', '#define LIB_ONE \'"\'\n#define LIB_TWO "/*"'],
    ['an error message with an apostrophe', "#error don't\n#warning \"can't"],
  ])('%s', (_, before) => expectOnlyLast(before));

  it('a string or a comment that is never closed ends with its line or with the text', () => {
    expectOnlyLast('const char *a = "open\n;');
    expectOnlyLast("int a = 'open\n;");
    const source = 'int a;\n/* open\nLIB_BEGIN\nint b;\n';
    expect(maskMacros(source).parsed).toBe(source);
  });
});

describe('a macro that is alone on its line', () => {
  broken([
    ['around declarations', 'c', '«LIB_BEGIN_DECLS»\nint f(void);\n«LIB_END_DECLS»\n', ['function f']],
    ['around types', 'cpp', '«FMT_BEGIN_NAMESPACE»\nstruct A { int x; };\n\n«FMT_END_NAMESPACE»', ['struct A', 'field x']],
    ['around a class', 'objc', '«NS_ASSUME_NONNULL_BEGIN»\n@interface A : NSObject\n@end\n«NS_ASSUME_NONNULL_END»\n', ['interface A']],
    ['with arguments', 'c', '«GENERATED_BODY()»\nint f(void);', ['function f']],
    ['with arguments over several lines', 'cpp', 'class A {\n  «Q_PROPERTY(int width\n    READ width)»\n  int x;\n};', ['class A', 'field x']],
    ['with leading underscores', 'c', '«__BEGIN_DECLS»\nint f(void);\n«__END_DECLS»', ['function f']],
    ['two that make all the fields of a type', 'c', 'struct s {\n  «LIB_BASE_FIELDS»\n  «LIB_MORE_FIELDS»\n};', ['struct s']],
    ['in a class', 'cpp', 'class A : public B {\n  «Q_OBJECT»\npublic:\n  int x;\n};', ['class A', 'field x']],
    ['above a constructor', 'cpp', 'class A : public B {\n  «Q_OBJECT»\n  A(int x);\n  «Q_GADGET»\n  ~A();\n};', ['class A', 'function A', 'function ~A']],
    ['above a class', 'objc', '/// Doc.\n«LIB_AVAILABLE(ios(13.0))»\n@interface A : NSObject\n- (void)f;\n@end', ['interface A', 'method f']],
    ['above a method', 'objc', '@interface A : NSObject\n«LIB_MAIN_ACTOR»\n- (void)f;\n@end', ['interface A', 'method f']],
    ['above a function', 'c', '«LIB_API»\nint f(void);\n«LIB_API»\nconst char *g(void) { return 0; }', ['function f', 'function g']],
    ['above a function in the old style', 'c', '«LIB_API»\n‹LIB_HOT|inline› int f(a, b)\nint a;\nint b;\n{ return a; }', ['function f', 'variable a', 'variable b']],
    ['above a function whose type is a macro too', 'c', '«LIB_API»\nLIB_RESULT f(void);', ['function f']],
    ['above a call with a value', 'c', '«LIB_HOT»\nLIB_LEVEL(3);\nint f(void);', ['function f']],
    ['with arguments above a call', 'c', '«LIB_API(ios)»\nLIB_TYPE(a);\n«LIB_AVAILABLE(ios(13))»\nLIB_TYPE(b);\n«LIB_HOT()»\nLIB_TYPE(c);\nint f(void);', ['function f']],
    ['several in a row', 'objc', '«LIB_AVAILABLE(ios(13.0)) LIB_UNAVAILABLE(tvos)»\n«LIB_MAIN_ACTOR» // why\n@interface A : NSObject\n@end', ['interface A']],
    ['above another one that may be a type, and a call', 'c', '«LIB_EXPORT» LIB_SEEN\nLIB_DECLARE(a, b);\nint f(void);', ['function LIB_DECLARE', 'function f']],
    ['between Windows line breaks', 'c', '«LIB_BEGIN_DECLS»\r\nint f(void);\r\n«LIB_CHECK(a,\r\n\tb)»\r\nint g(void);\r\n', ['function f', 'function g']],
  ]);
  misread([
    ['above a call', 'c', '«LIB_EXPORT»\nLIB_TYPE(array);\nint f(void);', ['function f']],
  ]);
  known([
    ['with an empty line between it and what looks like its function', 'cpp', 'class A : public B {\n  «Q_OBJECT»\n\n  create(int x);\n};', ['class A', 'function create']],
    ['above a class', 'objc', '«API_AVAILABLE(ios(13.0))»\n@interface A : NSObject\n@end', ['interface A']],
    ['above a function in capitals, where it opens a region', 'cpp', '«LIB_BEGIN»\nMY_FUNC(int a) { return a; }', ['function MY_FUNC']],
  ]);
});

describe('a macro on the line of a declaration that needs no type', () => {
  broken([
    ['class', 'objc', '«LIB_EXPORT» @interface A : NSObject\n@end', ['interface A']],
    ['protocol', 'objc', '«LIB_EXPORT» @protocol P\n- (void)f;\n@end', ['protocol P', 'method f']],
    ['implementation', 'objc', '«LIB_EXPORT» @implementation A\n@end', ['implementation A']],
    ['property', 'objc', '@interface A\n«LIB_OUTLET» @property (nonatomic) int x;\n@end', ['interface A', 'property x']],
    ['template of a type', 'cpp', '«FMT_EXPORT» template <class T> struct A { T x; };', ['struct A', 'field x']],
    ['template of a function', 'cpp', '«FMT_EXPORT» template <class T> void f(T x);', ['function f']],
    ['class', 'cpp', '«LIB_EXPORT» class A { int x; };', ['class A', 'field x']],
    ['struct', 'c', '«LIB_EXPORT» struct s { int a; };', ['struct s', 'field a']],
    ['union', 'c', '«LIB_EXPORT» union u { int a; };', ['union u', 'field a']],
    ['enumeration', 'c', '«LIB_EXPORT» enum e { A, B };', ['enum e', 'enumerator A', 'enumerator B']],
    ['namespace', 'cpp', '«LIB_EXPORT» namespace n { int x; }', ['namespace n', 'variable x']],
    ['alias', 'cpp', '«LIB_EXPORT» using X = int;', ['alias X']],
    ['imported name', 'cpp', '«LIB_EXPORT» using std::string;', []],
    ['type definition', 'c', '«LIB_EXPORT» typedef int foo;', ['typedef foo']],
    ['two macros', 'objc', '«LIB_EXPORT» «LIB_AVAILABLE(ios(13.0))» @interface A : NSObject\n@end', ['interface A']],
    ['one macro above and one on the line', 'cpp', '«LIB_BEGIN_EXPORT»\n«LIB_API» class A { int x; };', ['class A', 'field x']],
  ]);
});

describe('a macro that modifies a declaration', () => {
  broken([
    ['a prototype', 'c', '‹SQLITE_API|inline› int f(void);', ['function f']],
    ['a prototype', 'cpp', '‹SQLITE_API|inline› int f(void);', ['function f']],
    ['a prototype', 'objc', '‹SQLITE_API|inline› int f(void);', ['function f']],
    ['a constant', 'objc', '‹LIB_EXTERN|inline› NSString *const Key;', ['variable Key']],
    ['after another modifier', 'c', 'static ‹FMT_CONSTEXPR|inline› void f();', ['function f']],
    ['in front of another modifier', 'c', '‹LIB_API|inline› extern const int x;', ['variable x']],
    ['without an underscore', 'c', '‹EXPORT|inline› int f(void);', ['function f']],
    ['in front of a definition', 'c', '‹EXPORT|inline› int f(void)\n{ return 1; }', ['function f']],
    ['shorter than the keyword', 'c', '‹LIB_X› int f(void);', ['function f']],
    ['with arguments', 'c', '‹LIB_DEPRECATED("use g")|inline› int f(void);', ['function f']],
    ['with arguments that break the line early', 'c', '‹L_X(\n  1)› int f(void);', ['function f']],
    ['in front of a modifier and a type that looks the same', 'cpp', '‹LIB_NODISCARD|inline› static ITEM_T f();', ['function f']],
    ['in front of a type that looks the same', 'c', '‹LIB_API|inline› LIB_RESULT f(void);', ['function f']],
    ['in front of a type in capitals', 'c', '‹LIB_API|inline› BOOL f(void);', ['function f']],
    ['in front of a pointer to a type in capitals', 'objc', '‹LIB_API|inline› NSURL * _Nullable f(NSURL * _Nonnull a);', ['function f']],
    ['two of them', 'c', '‹LIB_API|inline› ‹LIB_NORETURN|inline› void f(void);', ['function f']],
    ['in front of a tagged type', 'c', '‹LIB_API|inline› struct s *f(void);', ['function f']],
    ['in front of a type in capitals', 'c', '‹LIB_API|inline› LIB_RESULT x;', ['variable x']],
    ['in front of a type on a line of its own', 'c', '‹LIB_API|inline› int\nx;', ['variable x']],
    ['a member that takes no temporary object', 'cpp', 'struct A { ‹LIB_HIDE|inline› int &f() & { return x; } int x; };', ['struct A', 'function f', 'field x']],
    ['in front of a type with a scope', 'cpp', '‹LIB_API|inline› std::vector<int> f();', ['function f']],
    ['in front of a pointer to a function', 'c', '‹LIB_API|inline› int (*f)(int);', ['variable f']],
    ['in front of a pointer to an array', 'c', '‹LIB_API|inline› MY_INT (*rows)[3];', ['variable rows']],
    ['in a template', 'cpp', 'template <typename T> ‹FMT_CONSTEXPR|inline› void f(T x) { }', ['function f']],
    ['in extern "C"', 'cpp', 'extern "C" ‹LIB_API|inline› int f(void);', ['function f']],
    ['a field', 'c', 'struct s { ‹LIB_FIELD|inline› int a; };', ['struct s', 'field a']],
    ['a parameter', 'c', 'void f(‹EV_P_› struct w *a, ‹LIB_OUT|inline› char *b, ‹LIB_IN|inline› char *);', ['function f']],
    ['a parameter whose type looks the same', 'c', 'void f(‹IN› HANDLE_T a, ‹LIB_OUT|inline› SCROLL_INFO *b);', ['function f']],
    ['a type definition', 'c', 'typedef ‹LIB_ALIGNED(8)› int foo;', ['typedef foo']],
    ['a constructor', 'cpp', 'struct A { ‹FMT_CONSTEXPR|inline› A() : x(0) {} int x; };', ['struct A', 'function A', 'field x']],
    ['an explicit constructor', 'cpp', 'struct A { explicit ‹FMT_CONSTEXPR|inline› A(int a) {} int x; };', ['struct A', 'function A', 'field x']],
    ['a destructor', 'cpp', 'struct A { ‹FMT_CONSTEXPR|inline› ~A() {} };', ['struct A', 'function ~A']],
    ['a conversion', 'cpp', 'struct A { ‹LIB_HIDE|inline› operator string() const { return a; } int x; };', ['struct A', 'function operator string() const', 'field x']],
    ['a constructor outside of its class', 'cpp', '‹LIB_INLINE|inline› A::A(int x) : y(x) {}', ['function A::A']],
    ['a constructor that is explicit on a condition', 'cpp', 'struct A { ‹LIB_HIDE|inline› constexpr explicit(!is_a<int>) A(int x) {} };', ['struct A', 'function A']],
    ['a friend', 'cpp', 'struct A { ‹LIB_HIDE› ‹LIB_CONSTEXPR› friend A& f(A& a, int b) { return a; } };', ['struct A', 'function f']],
    ['a friend with another modifier', 'cpp', 'struct A { ‹LIB_HIDE› constexpr friend int f(A a) { return 1; } };', ['struct A', 'function f']],
    ['with two underscores', 'c', 'static ‹__always_inline|inline› int f(void) { return 1; }', ['function f']],
    ['with two underscores in front of a name', 'c', '‹__must_check|inline› foo_t *f(void);', ['function f']],
    ['with two underscores and arguments', 'c', 'extern ‹__printflike(1, 2)|inline› int f(const char *a, ...);', ['function f']],
    ['with two underscores in front of a type with two underscores', 'c', 'static ‹__always_inline|inline› __u32 f(__u32 a) { return a; }', ['function f']],
    ['with two underscores in front of a function in capitals', 'c', 'static ‹__always_inline|inline› foo_t MY_HASH(int a) { return a; }', ['function MY_HASH']],
    ['with two underscores in front of a variable in capitals', 'c', 'static ‹__read_mostly|inline› foo_t MY_LIMIT = 3;', ['variable MY_LIMIT']],
    ['in front of a function in capitals', 'c', '‹LIB_HIDE|inline› foo_t MY_HASH(int a) { return a; }', ['function MY_HASH']],
    ['in front of a function in capitals and in the old style', 'c', '‹LIB_API|inline› int MY_HASH(a, b)\nint a;\nchar *b;\n{ return a; }', ['function MY_HASH', 'variable a', 'variable b']],
    ['in front of a constant in capitals', 'c', '‹LIB_EXPORT|inline› const foo_t LIB_KEY;', ['variable LIB_KEY']],
    ['with arguments in front of a variable in capitals', 'c', '‹LIB_AVAILABLE(ios(13))|inline› foo_t LIB_KEY;', ['variable LIB_KEY']],
    ['in front of another modifier and a constant in capitals', 'c', '‹LIB_DLL|inline› extern foo_t LIB_KEY;', ['variable LIB_KEY']],
    ['in front of a name with two underscores', 'cpp', '‹LIB_HIDE|inline› foo_t __alloc_;', ['variable __alloc_']],
    ['in front of a function with two underscores', 'cpp', '‹LIB_HIDE|inline› pair<A, A>\n__search(int a) const { }', ['function __search']],
    ['a constructor with two underscores', 'cpp', 'struct __tuple { ‹LIB_HIDE|inline› ‹LIB_CONSTEXPR|inline› __tuple(int a) { } };', ['struct __tuple', 'function __tuple']],
    ['behind a constraint', 'cpp', 'template <class T>\n  requires (LIB_A<T> || requires(T a) { a.b(); }) && __is_a<T>\n‹LIB_HIDE|inline› void f(T a) { }', ['function f']],
  ]);
  known([
    ['an explicit instantiation', 'cpp', 'template ‹FMT_API› auto f(double x) noexcept -> int;', []],
    ['an explicit instantiation of a constructor', 'cpp', 'template ‹FMT_API› A::A(const B& b);', []],
    ['in front of a type of two words', 'c', '‹LIB_API|inline› unsigned long f(void);', ['function f']],
    ['a constant', 'objc', '‹FOUNDATION_EXPORT|inline› NSString *const Key;', ['variable Key']],
    ['a friend', 'cpp', 'struct A { friend ‹FMT_CONSTEXPR|inline› auto f(A a) -> int { return 1; } };', ['struct A', 'function f']],
  ]);

  it('is where the declaration starts, so that signatures keep it', () => {
    for (const source of ['SQLITE_API int f(void);', 'EXPORT int f(void) { return 1; }', 'LIB_EXTERN(x) NSString *const Key;']) {
      const tree = runtime.parse(grammars.objc, maskMacros(source).parsed)!;
      expect(tree.rootNode.firstChild?.startIndex).toBe(0);
      expect(tree.rootNode.firstChild?.type).toMatch(/declaration|function_definition/);
      tree.delete();
    }
  });
});

describe('a macro between a type and a name', () => {
  broken([
    ['a calling convention', 'c', 'BOOL ‹WINAPI› DllMain(HINSTANCE h) { return 1; }', ['function DllMain']],
    ['a calling convention', 'c', 'jint ‹JNICALL› Java_f(int a);', ['function Java_f']],
    ['with one in front as well', 'c', '‹JNIEXPORT|inline› jint ‹JNICALL› Java_f(int a);', ['function Java_f']],
    ['a section', 'c', 'static int ‹__init› setup(void) { return 0; }', ['function setup']],
    ['in front of a pointer', 'c', 'struct s { void ‹__user› *p; int x; };', ['struct s', 'field p', 'field x']],
    ['after a pointer', 'c', 'char *‹LIB_CALL› f(void);', ['function f']],
    ['behind a tagged type in capitals', 'c', 'struct NODE ‹FAR› *p;', ['variable p']],
    ['with arguments', 'c', 'int ‹LIB_PRINTF(1, 2)› f(const char *a, ...);', ['function f']],
    ['behind a type that looks the same', 'c', 'LIB_RESULT ‹LIB_FAST› f(int a);\nLIB_RESULT ‹LIB_FAST› *g(int a);', ['function f', 'function g']],
    ['a type with two underscores behind a word that may be one too', 'c', 'lib_inline ‹__iter_t› f(int a) { return a; }', ['function f']],
    ['in a parameter', 'c', 'void f(ref_t ‹__unused› s, const void ‹LIB_UNUSED› *data);', ['function f']],
    ['in a pointer to a function', 'c', 'typedef void (‹CALLBACK› *fn)(int);', ['typedef fn']],
    ['after the star of a pointer to a function', 'c', 'typedef void (*‹LIB_CALL› ‹LIB_PURE› fn)(int);', ['typedef fn']],
    ['at the end of the line above the name', 'c', 'LIB_RESULT ‹WINAPI›\nCreateThing(int a);', ['function CreateThing']],
    ['at the end of the line below the type', 'c', 'INT_PTR\n‹CALLBACK› f(int a) { return a; }', ['function f']],
    ['on a line of its own below the type', 'c', 'MY_RESULT\n‹MY_CALL|inline›\nf(int a) { return a; }', ['function f']],
    ['on a line of its own without an underscore', 'c', 'EFI_STATUS\n‹EFIAPI|inline›\nf(int a);', ['function f']],
    ['two of them on a line of their own', 'c', 'MY_RESULT\n‹LIB_DECL› ‹MY_CALL|inline›\nf(int a);', ['function f']],
    ['on a line of its own between a type and a function in capitals', 'c', 'MY_RESULT\n‹MY_CALL|inline›\nMY_FUNC(int a);', ['function MY_FUNC']],
    ['below a type and another macro', 'c', '«LIB_PURE»\nMY_RESULT\n‹MY_CALL|inline›\nf(int a);', ['function f']],
    ['on its own line in front of a name with two underscores', 'c', 'static float\n  ‹LIB_ATTRS›\n  __acos(float x) { return x; }', ['function __acos']],
    ['two of them in front of a name with two underscores', 'c', 'bool ‹__always_inline› ‹LIB_RESULT›\n__check(bool x) { return x; }', ['function __check']],
    ['in front of a pointer to a function', 'c', 'extern ‹LIB_API|inline› void ‹LIB_CALL› (*hook)(int);', ['variable hook']],
    ['in brackets with the name', 'c', 'typedef void (‹APIENTRYP› PFNFOO)(int a);', ['typedef PFNFOO']],
    ['in brackets with the name', 'c', 'BOOL (‹WINAPI› f)(int a) { return a; }', ['function f']],
  ]);
});

describe('a macro between a keyword and the name of a type', () => {
  broken([
    ['a class with a base', 'cpp', 'class ‹QT_EXPORT› Widget : public Base { int x; };', ['class Widget', 'field x']],
    ['without an underscore', 'cpp', 'class ‹EXPORT› Widget : public Base { int x; };', ['class Widget', 'field x']],
    ['an enumeration', 'cpp', 'enum class ‹LIB_API› Color : int { Red };', ['enum Color', 'enumerator Red']],
    ['with arguments', 'c', 'struct ‹LIB_ALIGNED(8)› s { int a; };', ['struct s', 'field a']],
    ['a final class', 'cpp', 'class ‹LIB_API› A final : public B<int> { int x; };', ['class A', 'field x']],
    ['a final class with a name that looks the same', 'cpp', 'class ‹LIB_API› MY_NODE final : public B<int> { int x; };', ['class MY_NODE', 'field x']],
    ['in a type definition', 'c', 'typedef struct ‹LIB_PACKED› s { int a; } s_t;', ['typedef s_t', 'struct s', 'field a']],
    ['and one after the name', 'cpp', 'class ‹LIB_API› Widget «LIB_FINAL» : public Base { int x; };', ['class Widget', 'field x']],
    ['and one with arguments in front of a base', 'cpp', 'class WIDGET «LIB_FINAL_IF(1)» : public Base { int x; };', ['class WIDGET', 'field x']],
    ['and one with arguments after a name in capitals', 'c', 'struct NODE «LIB_ALIGNED(8)» { int a; };', ['struct NODE', 'field a']],
    ['the same with the body on lines of its own', 'c', 'struct NODE «LIB_ALIGNED(8)» {\n  int a;\n};', ['struct NODE', 'field a']],
    ['an enumeration with one between its name and its type', 'cpp', 'enum color «LIB_OLD» : int { RED «LIB_X», BLUE };', ['enum color', 'enumerator RED', 'enumerator BLUE']],
    ['in front of a name that looks the same', 'cpp', 'class ‹LIB_API› MY_NODE : public Base { int x; };', ['class MY_NODE', 'field x']],
    ['with two underscores and arguments', 'cpp', 'class ‹__deprecated_msg("Use B.")› Widget : public Base { int x; };', ['class Widget', 'field x']],
    ['with two underscores and one on the line above', 'cpp', '«__exported_push»\nclass ‹__exported› Widget : public Base { int x; };', ['class Widget', 'field x']],
    ['of a type in front of a qualifier', 'c', 'struct ‹LIB_PACKED› s const *next;', ['variable next']],
    ['a class with nothing but a label', 'cpp', 'class ‹LIB_API› A { public: };', ['class A']],
    ['two in front of the body of a type without a name', 'objc', 'typedef struct LIB_SENDABLE «LIB_UNAVAILABLE(watchos)» {\n  CGFloat low;\n} Range «LIB_UNAVAILABLE(watchos)»;', ['typedef Range', 'struct LIB_SENDABLE', 'field low']],
    ['two in front of the body of a union without a name', 'c', 'typedef union LIB_PACKED «LIB_ALIGNED(8)» { int a; } u_t;', ['typedef u_t', 'union LIB_PACKED', 'field a']],
    ['two in front of the body of a type that declares a variable', 'c', 'struct LIB_PACKED «LIB_ALIGNED(8)» { int a; } v, *w;', ['variable v', 'variable w', 'struct LIB_PACKED', 'field a']],
    ['of a type that is only named', 'c', 'typedef struct ‹LIB_BRIDGED(id)› __key *key_ref;', ['typedef key_ref']],
    ['of a type that is only named', 'c', 'struct ‹LIB_PACKED› ‹EXPORT› s next;', ['variable next']],
    ['of a type in capitals that is only named', 'c', 'typedef const struct ‹LIB_BRIDGED(id)› __NODE *node_ref;', ['typedef node_ref']],
    ['two in front of a class without a body', 'cpp', 'class ‹LIB_NAME(a)› ‹LIB_NAME(b)› Widget;\nclass Widget *next;', ['variable next']],
  ]);
  misread([
    ['a class', 'cpp', 'class ‹QT_EXPORT› Widget { int x; };', ['class Widget', 'field x']],
    ['a struct', 'c', 'struct ‹LIB_PACKED› s { int a; };', ['struct s', 'field a']],
    ['a union', 'c', 'union ‹LIB_PACKED› u { int a; };', ['union u', 'field a']],
    ['a struct without members', 'cpp', 'struct ‹LIB_API› A { };', ['struct A']],
    ['a class that begins with its destructor', 'cpp', 'class ‹LIB_API› A { ~A() { } };', ['class A', 'function ~A']],
    ['a class that begins with an attribute', 'cpp', 'class ‹LIB_API› A { [[nodiscard]] int f() { } };', ['class A', 'function f']],
    ['a class that begins with a type of the global scope', 'cpp', 'class ‹LIB_API› A { ::b::c f() { } };', ['class A', 'function f']],
    ['a specialisation', 'cpp', 'template <> struct ‹LIB_API› A<int> { int x; };', ['struct A<int>', 'field x']],
    ['a class without a body', 'cpp', 'class ‹LIB_API› Widget;\ntemplate <class T> class ‹LIB_API› Box;', []],
    ['an enumeration with its type in a macro behind the name', 'cpp', 'enum type «LIB_UNDERLYING(unsigned char)» { none, left };', ['enum type', 'enumerator none', 'enumerator left']],
  ]);
});

describe('a trailing attribute', () => {
  broken([
    ['of a prototype', 'c', 'void f(void) «LIB_NOEXCEPT»;', ['function f']],
    ['two of them', 'c', 'void f(const char *a, ...) «LIB_NOEXCEPT» «LIB_PRINTF(1, 2)»;', ['function f']],
    ['of a variable with a value', 'c', 'int x «LIB_UNUSED» = 3;', ['variable x']],
    ['of a variable', 'c', 'int x «LIB_UNUSED»;', ['variable x']],
    ['of a prototype whose parameters are its argument', 'c', 'extern int f «LIB_PROTO((int a, const char *b, ...))»;\nint g;', ['variable f', 'variable g']],
    ['of an array', 'c', 'int a[3] «LIB_ALIGNED(8)» = {0};', ['variable a']],
    ['of each of several names', 'c', 'int a «LIB_UNUSED», *b «LIB_UNUSED» = 0;', ['variable a', 'variable b']],
    ['of a field', 'c', 'struct s { int a «LIB_UNUSED»; int b; };', ['struct s', 'field a', 'field b']],
    ['of a member', 'cpp', 'struct A { void f() const «LIB_OVERRIDE»; int x «LIB_GUARDED_BY(m)»; };', ['struct A', 'function f', 'field x']],
    ['of a constructor with initialisers', 'cpp', 'A::A(int x) «LIB_NOEXCEPT» : y(x) {}', ['function A::A']],
    ['between a function and its parameters', 'cpp', 'inline auto f «FMT_NOMACRO»(...) -> int { return 1; }', ['function f']],
    ['between a function and its parameters', 'cpp', 'template <class T> T f «LIB_NOMACRO» (T a, T b) { return a; }', ['function f']],
    ['of a variable in front of its value', 'cpp', 'int x «LIB_ALIGNED(8)» {3};', ['variable x']],
    ['of a parameter', 'c', 'void f(int x «LIB_UNUSED», char *y[] «LIB_UNUSED»);', ['function f']],
    ['of a type definition', 'objc', 'typedef NSString *Key «NS_TYPED_ENUM»;', ['typedef Key']],
    ['of a type definition', 'c', 'typedef int my_int «LIB_MAY_ALIAS»;', ['typedef my_int']],
    ['of an alias', 'cpp', 'using X «LIB_MAY_ALIAS» = int;', ['alias X']],
    ['of an enumerator', 'c', 'enum e { A «LIB_OLD», B «LIB_DEPRECATED("x")» = 3, C «LIB_LAST» };', ['enum e', 'enumerator A', 'enumerator B', 'enumerator C']],
    ['of an enumerator of a type without a name', 'c', 'enum { A «LIB_OLD», B };', ['enum (none)', 'enumerator A', 'enumerator B']],
    ['of a type, after its body', 'c', 'struct s { int a; } «LIB_ALIGNED(16)»;', ['struct s', 'field a']],
    ['of a method with a parameter', 'objc', '@interface A\n- (void)f:(int)x «LIB_REPLACED("g:", macos(10.10, 10.10))»;\n- (void)g;\n@end', ['interface A', 'method f:', 'method g']],
    ['of a method that is defined', 'objc', '@implementation A\n- (void)f «LIB_REQUIRES_SUPER» { }\n@end', ['implementation A', 'method f']],
    ['of a method behind a word on the same line', 'objc', '@protocol P\n@optional - (void)f:(int)x «LIB_REPLACED("g:", ios(3))»;\n@end', ['protocol P', 'method f:']],
    ['of a prototype with an address in its arguments', 'cpp', 'void f() «LIB_REQUIRES(&mutex)»;', ['function f']],
    ['of a definition with a pointer in its arguments', 'c', 'int f(int *n)\n  «LIB_SIZED_BY(*n)» { return *n; }', ['function f']],
    ['with two underscores', 'c', 'int x «__unused» = 3, y «LIB_A» «__unused»;', ['variable x', 'variable y']],
    ['with two underscores and an argument', 'c', 'foo_t x «__aligned(8)»;', ['variable x']],
    ['with two underscores behind a type with two underscores', 'c', '__u32 x «__unused»;', ['variable x']],
    ['behind types with two underscores', 'c', 'static __u32 x «LIB_UNUSED» = 3;\nstatic __iter_t y «LIB_UNUSED» = 3;\nstatic __be16 z «LIB_UNUSED» = 3;', ['variable x', 'variable y', 'variable z']],
    ['with two underscores behind a type that is a macro', 'c', '__node_pointer x «__unused»;', ['variable x']],
    ['with two underscores after an array', 'c', 'int x[3] «__section(name)» = {0};', ['variable x']],
    ['with two underscores in front of the name of a type definition', 'c', 'typedef struct { int a; } «__packed» s_t;', ['typedef s_t', 'struct (none)', 'field a']],
    ['of an imported name', 'cpp', 'using ::mbstate_t «LIB_IF_EXISTS»;', []],
    ['in front of a constraint', 'cpp', 'template <class T> void f(T a) «LIB_NOEXCEPT» requires A<T> { }', ['function f']],
  ]);
  misread([
    ['of a method', 'objc', '@interface A\n- (void)f «NS_REQUIRES_SUPER»;\n- (void)g;\n@end', ['interface A', 'method f', 'method g']],
    ['of a property', 'objc', '@interface A\n@property (nonatomic) CGFloat width «LIB_APPEARANCE»;\n@end', ['interface A', 'property width']],
    ['of a type, after its body', 'c', 'struct s { int a; } «__packed»;', ['struct s', 'field a']],
  ]);
  known([
    ['of a definition', 'c', 'void f(void) «LIB_NOEXCEPT» { }', ['function f']],
    ['of a property', 'objc', '@interface A\n@property (nonatomic, getter=isOpen) BOOL open «API_DEPRECATED("Use state.", ios(13.0, 15.0))»;\n@end', ['interface A', 'property open']],
    ['of a method', 'objc', '@interface A\n- (instancetype)init «NS_UNAVAILABLE»;\n@end', ['interface A', 'method init']],
  ]);
});

describe('a trailing attribute without an underscore, which only parameters make certain', () => {
  broken([
    ['of a prototype', 'c', 'foo_t f(int a) «NOTHROW»;', ['function f']],
    ['of a member', 'cpp', 'struct A { bool f(int a) const «_NOEXCEPT» { return a; } };', ['struct A', 'function f']],
    ['of a constructor', 'cpp', 'struct A { A() «NOEXCEPT» = default; };', ['struct A', 'function A']],
    ['of a constructor with two underscores', 'cpp', 'struct __a { ‹LIB_HIDE|inline› __a() «_NOEXCEPT» : x(0) {} int x; };', ['struct __a', 'function __a', 'field x']],
    ['of a constructor with initialisers', 'cpp', 'A::A(int x) «NOEXCEPT» : y(x) {}', ['function A::A']],
    ['in front of a keyword and with arguments', 'cpp', 'struct A { void f() «LOCKS(m, n)» «NOEXCEPT» override; };', ['struct A', 'function f']],
  ]);
});

describe('a call with a type and a value among its arguments, which costs the declaration behind it', () => {
  broken([
    ['a flag', 'cpp', '«LIB_FLAG(bool, verbose, false, "help")»;\nint f(int a) { return a; }', ['function f']],
    ['a name of a type that the grammar knows', 'cpp', '«LIB_FLAG(int32_t, port, 0, "help")»;\nint f(int a) { return a; }', ['function f']],
    ['several of them', 'cpp', 'namespace n {\n«LIB_DEFAULT(unsigned long, 0U)»;  // why\n«LIB_DEFAULT(const T*, nullptr)»;\ntemplate <class T> T f(T a);\n}', ['namespace n', 'function f']],
    ['a type with a name', 'cpp', '«LIB_ARGUMENT(int a, 3 + 4)»;\ntypedef struct { int size; } Value;', ['typedef Value', 'struct (none)', 'field size']],
    ['a comparison', 'cpp', '«LIB_CHECK(bool, a * b == c)»;\nint f(int a) { return a; }', ['function f']],
    ['an assignment', 'cpp', '«LIB_FLAG(bool, verbose = 3)»;\nint f(int a) { return a; }', ['function f']],
    ['an enumerator with a macro behind it', 'cpp', '«LIB_LEVELS(int, k_one LIB_OLD = 3)»;\nint f(int a) { return a; }', ['function f']],
    ['a value behind a parameter with a value', 'cpp', '«LIB_FLAG(int a = 3, 4)»;\nint f(int a) { return a; }', ['function f']],
    ['below a macro that is alone', 'cpp', '«LIB_BEGIN»\n«LIB_DEFAULT(struct a, 3)»;\nint x = 3;', ['variable x']],
    ['a list of enumerators', 'c', '«__enum_decl(kind_t, natural_t, {\n  K_ONE = 1,\n  K_TWO = 2,\n})»;\nint f(kind_t a);\n«__END_DECLS»\n', ['function f']],
    ['a list of enumerators with macros behind them', 'c', '«LIB_ENUM(kind_t, int,\n  k_one LIB_OLD_v1 = 1,\n  k_two LIB_OLD_v1\n)»;\nint f(kind_t a);', ['function f']],
    ['a list with the definition of a macro inside', 'c', '«LIB_CLOSED_ENUM(kind_t, uint32_t, {»\n#define K_ONE K_ONE\n«  K_ONE,\n})»;\nint f(kind_t a);', ['function f']],
  ]);

  it('is a loss without the mask', () => {
    const { source, parsed } = unmark('«LIB_FLAG(bool, verbose, false, "help")»;\nint f(int a) { return a; }');
    expect(read('cpp', source).declared).not.toContain('function f');
    expect(read('cpp', parsed).declared).toContain('function f');
  });
});

describe('an enumeration made by a macro', () => {
  broken([
    ['with attributes', 'objc', '‹typedef NS_ENUM(NSInteger, |enum›State‹)› {\n  StateIdle = 0,\n  StateFailed «API_DEPRECATED("Use", ios(13.0, 15.0))»,\n} «NS_SWIFT_NAME(State)»;', ['enum State', 'enumerator StateIdle', 'enumerator StateFailed']],
    ['of options', 'c', '‹typedef LIB_OPTIONS(unsigned, |enum›Flags‹)› {\n  FlagA = 1 << 0,\n  FlagB = 1 << 1\n};', ['enum Flags', 'enumerator FlagA', 'enumerator FlagB']],
    ['of errors', 'objc', '‹typedef NS_ERROR_ENUM(ABCErrorDomain, |enum›ABCErrorCode‹)›\n{\n  ABCErrorNone\n} «NS_SWIFT_SENDABLE»;', ['enum ABCErrorCode', 'enumerator ABCErrorNone']],
    ['without a type definition', 'c', '‹LIB_ENUM(int, |enum›Color‹)› { Red, Green };', ['enum Color', 'enumerator Red', 'enumerator Green']],
    ['with its name in front of its type', 'c', '‹LIB_ENUM(|enum›Color‹, uint32_t)› { Red, Green };', ['enum Color', 'enumerator Red', 'enumerator Green']],
    ['without a name', 'c', '‹CF_ENUM(uint32_t)|enum› { A = 1, B };', ['enum (none)', 'enumerator A', 'enumerator B']],
    ['with its body on the next line', 'c', '‹CF_ENUM(uint32_t)|enum›\n{\n  A = 1,\n  B «LIB_OLD»\n};', ['enum (none)', 'enumerator A', 'enumerator B']],
    ['with an attribute in front of its body', 'objc', '‹typedef NS_ENUM(NSInteger, |enum›State‹)› «LIB_NAME(S)» { StateIdle };', ['enum State', 'enumerator StateIdle']],
    ['with a macro in front and no type definition', 'c', '«LIB_EXPORT» ‹LIB_ENUM(int, |enum›Color‹)› { Red };', ['enum Color', 'enumerator Red']],
    ['with a macro in front', 'objc', '«LIB_EXPORT» ‹typedef NS_ENUM(NSInteger, |enum›State‹)› { StateIdle };', ['enum State', 'enumerator StateIdle']],
  ]);

  it('is where the enumeration starts, so that the signature is the whole line', () => {
    const tree = runtime.parse(grammars.objc, maskMacros('\ntypedef NS_ENUM(NSInteger, State) { StateIdle };').parsed)!;
    expect(tree.rootNode.descendantsOfType('enum_specifier')[0]?.startIndex).toBe(1);
    tree.delete();
  });
});

describe('a macro in place of a template parameter', () => {
  broken([
    ['a condition', 'cpp', 'template <typename T, ‹FMT_ENABLE_IF(!std::is_integral<T>::value)|int›>\nvoid f(T x);', ['function f']],
    ['a condition with angle brackets', 'cpp', 'template <typename T, ‹FMT_ENABLE_IF((sizeof(T) > 4) && is<T>())|int›, int N>\nvoid f(T x) { }', ['function f']],
  ]);
  known([
    ['a condition', 'cpp', 'template <typename T, ‹FMT_ENABLE_IF(std::is_integral<T>::value)|int›>\nvoid f(T x);', ['function f']],
  ]);
});

describe('the question whether a header exists', () => {
  broken([
    ['through a macro', 'cpp', '#if FMT_HAS_INCLUDE(‹<bit>|0›)\nint a;\n#endif', ['variable a']],
    ['of the compiler', 'c', '#if defined(X) && __has_include(‹"x.h"|0›) && \\\n  __has_include( ‹<y.h>|0› )\nint a;\n#elif __has_include(‹<z.h>|0›)\nint b;\n#endif', ['variable a', 'variable b']],
  ]);
  known([
    ['of the compiler', 'objc', '#if __has_include(‹<x.h>|0›)\nint a;\n#endif', ['variable a']],
  ]);
});

describe('the frame that a C header has for C++', () => {
  broken([
    ['under #ifdef', 'c', '#ifdef __cplusplus\n«extern "C" {»\n#endif\nint f(void);\n#ifdef __cplusplus\n«}» /* extern "C" */\n#endif', ['function f']],
    ['under #if defined', 'c', '#if defined(__cplusplus)\n«extern "C"\n{»\n#endif\nint f(void);\n#if defined(__cplusplus)\n«}»\n#endif', ['function f']],
    ['with macros inside', 'c', '#ifdef __cplusplus\n«extern "C" {»\n#endif\n‹LIB_API|inline› int f(void);\n#ifdef __cplusplus\n«}»\n#endif\nvoid g(void) «LIB_NOEXCEPT»;', ['function f', 'function g']],
  ]);
});

describe('other uses of extern "C" are left alone', () => {
  it.each([
    ['without a condition', 'extern "C" {\nint f(void);\n}\n'],
    ['both brackets under one condition', '#ifdef __cplusplus\nextern "C" {\nint f(void);\n}\n#endif\n'],
    ['a bracket for each of two languages', '#ifdef __cplusplus\nextern "C" {\n#else\nextern "C++" {\n#endif\nint f(void);\n}\n'],
    ['only the opening bracket', '#ifdef __cplusplus\nextern "C" {\n#endif\nint f(void);\n'],
    ['only the closing bracket', 'int f(void);\n#ifdef __cplusplus\n}\n#endif\n'],
  ])('%s', (_, source) => expect(maskMacros(source).parsed).toBe(source));
});

describe('a conditional group that cuts through a declaration', () => {
  broken([
    ['with a head for one body in each branch', 'c', '«#ifdef A»\nint f(int a) {\n«#else\nint f(long a) {\n#endif»\n  return a; }\nint g;', ['function f', 'variable g']],
    ['with a statement that opens in each branch', 'c', 'int f(int a) {\n«#if A»\n  if (a) {\n«#elif B\n  a = 2;\n  if (a > 1) {\n#else\n  {\n#endif»\n    a = 1;\n  }\n  return a;\n}\nint g;', ['function f', 'variable g']],
    ['with a statement that goes on behind it', 'cpp', 'int f(int a) {\n«#ifdef A»\n  int b =\n«#endif»\n      B(a).g(a);\n  return a;\n}\nint h;', ['function f', 'variable b', 'variable h']],
    ['with an argument', 'c', 'void f(int a) {\n  g(a,\n«#if A»\n    h(a),\n«#else\n    3,\n#endif»\n    4);\n}\nint h;', ['function f', 'variable h']],
    ['with a head in each branch and the body behind them', 'objc', '@implementation A\n«#if A»\n- (void)f\n«#else\n- (void)g\n#endif»\n{ }\n- (void)h { }\n@end', ['implementation A', 'method f', 'method h']],
    ['with the head of a class in each branch', 'objc', '«#if A»\n@interface A : B\n«#else\n@interface A : C\n#endif»\n- (void)f;\n@end', ['interface A', 'method f']],
    ['with attributes', 'objc', '@interface A\n- (id)f:(int)a «LIB_INIT»\n«#if B»\n«LIB_DEPRECATED("g")»\n«#endif»\n;\n- (void)g;\n@end', ['interface A', 'method f:', 'method g']],
    ['with an attribute and a semicolon in each branch', 'cpp', 'class A {\n  void f(A& a)\n«#if B»\n  «NOEXCEPT»;\n«#else\n  LIB_NOEXCEPT(is<A>());\n#endif»\n  int x;\n};', ['class A', 'function f', 'field x']],
    ['behind the parameters of a template', 'cpp', 'template <class T>\n«#if A»\n‹LIB_DEPRECATED|inline›\n«#endif»\nT f(T a) { return a; }', ['function f']],
    ['behind a modifier', 'c', 'static\n«#if A»\ninline\n«#endif»\nint f(int a) { return a; }', ['function f']],
    ['between parameters', 'c', 'void f(int a\n«#ifdef A»\n  , int b\n«#endif»\n  );\nint g;', ['function f', 'variable g']],
    ['between the bases of a class', 'cpp', 'class A\n«#if A»\n  : public B\n«#else\n  : public C\n#endif»\n{ int x; };', ['class A', 'field x']],
    ['with a branch that is never read', 'c', 'int f(int a)\n«#if 0\n  LIB_A(\n#else»\n{\n«#endif»\n  return a; }\nint g;', ['function f', 'variable g']],
    ['with the brackets of a namespace', 'cpp', '«#ifdef A»\nnamespace n {\n«#endif»\nint x;\n«#ifdef A»\n}\n«#endif»', ['namespace n', 'variable x']],
    ['with the head of a class in each branch, one of them with a macro', 'cpp', '«#if A»\nclass ‹__deprecated_msg("Use B.")› Widget : public Base\n«#else\nclass Widget : public Base\n#endif»\n{ int x; };', ['class Widget', 'field x']],
    ['one inside of another', 'cpp', 'class A {\n«#if A»\n  int f(int a)\n«#if B»\n    «LIB_A»\n«#else\n    LIB_B\n#endif\n#else\n  int f(long a)\n#endif»\n  ;\n  int x;\n};', ['class A', 'function f', 'field x']],
  ]);

  it.each([
    ['whole declarations', 'int a;\n#if A\nint f(int a);\n#else\nint f(long a);\n#endif\nint b;\n'],
    ['a whole declaration in a branch that would go', '#if A\nint f(int a)\n#else\nint g(void);\nint f(long a)\n#endif\n{ return a; }\n'],
    ['a whole declaration behind the end of the one that is cut', 'int f(int a)\n#if A\n;\n#else\n;\nint g;\n#endif\n'],
    ['the definition of a macro in a branch that would go', '#if A\nint f(int a) {\n#else\n#define B 1\nint f(long a) {\n#endif\n  return a; }\n'],
    ['an import in a branch that would go', '#if A\nint f(int a) {\n#else\n#if B\n#include <b.h>\n#endif\nint f(long a) {\n#endif\n  return a; }\n'],
    ['a declaration that is cut only where another branch ends', '#if A\nint f(int a);\n#else\nint f(long a)\n#endif\n{ return a; }\n'],
    ['the question for the language', 'struct s\n#ifdef __cplusplus\n  : t\n#endif\n{ int a; };\n'],
    ['a bracket that is never opened', 'int f(void);\n#ifdef A\n}\n#endif\nint g;\n'],
    ['a bracket that is never closed', '#ifdef A\n{\n#endif\nint g;\n'],
    ['a word in a body that may be a statement', 'void f(int a) {\n#ifdef A\n  LIB_LOG(a)\n#endif\n  g(a);\n}\n'],
    ['a word without arguments in a body that may be a statement', 'void f(int a) {\n#ifdef A\n  LIB_LOCK\n#endif\n  g(a);\n}\n'],
    ['a whole statement in a body', 'void f(int a) {\n#ifdef A\n  h();\n#endif\n  g(a);\n}\n'],
    ['a whole statement in a branch that would go', 'void f(int a) {\n#if A\n  a =\n#else\n  h();\n#endif\n  g(a);\n}\n'],
    ['enumerators', 'enum {\n  A,\n#if B\n  C\n#else\n  D\n#endif\n};\n'],
    ['a word on a line of its own', 'lib_begin\n#if A\nint f(void);\n#else\nint g(void);\n#endif\n'],
    ['a word that may be anything', '#ifdef lib_external\nlib_external\n#else\nextern\n#endif\nint f(void);\n'],
  ])('leaves alone %s', (_, source) => {
    expect(maskMacros(source)).toEqual({ parsed: source, shown: source, attributes: [] });
  });
});

describe('a macro in front of a block in the body of a function', () => {
  broken([
    ['around statements', 'cpp', 'class A {\n  ~A() { ‹LIB_TRY› { f(); } ‹LIB_CATCH(...)› { } }\n  int g();\n};', ['class A', 'function ~A', 'function g']],
    ['with a semicolon behind it', 'cpp', 'void f() { ‹LIB_TRY› { g(); }; }\nint h;', ['function f', 'variable h']],
    ['in place of a loop', 'c', 'void f(void) {\n  int a;\n  ‹LIB_EACH(a, b)›\n  { g(); }\n}', ['function f', 'variable a']],
    ['without a semicolon inside', 'cpp', 'void f() {\n  ‹LIB_TRY› { } ‹LIB_CATCH(...)› { }\n  ‹LIB_TRY› { }\n  *a = 3;\n  ‹LIB_TRY› { } }\nint g;', ['function f', 'variable g']],
    ['one inside of another', 'cpp', 'void f() { if (a) { ‹LIB_TRY› { ‹LIB_EACH(a, b)› { ‹LIB_FOREVER› { } } } } }\nint g;', ['function f', 'variable g']],
  ]);
});

describe('what stands in front of a macro is read to its end', () => {
  broken([
    ['the name of an operator', 'cpp', '‹LIB_API|inline› bool operator==(const A& a, const A& b);', ['function operator==']],
    ['the name of the operator that is a comma', 'cpp', 'LIB_RESULT\n‹LIB_CALL|inline›\noperator,(const A &a, B b);', ['function operator,']],
    ['a type with a scope and nothing in front of it', 'cpp', '‹LIB_API|inline› static ::a::B f();', ['function f']],
    ['a comment that ends on the line of the macro', 'c', 'int a; /* One\n   two. */ «LIB_BEGIN_DECLS»\nint f(void);', ['variable a', 'function f']],
    ['a statement that declares nothing on the same line', 'cpp', 'asm("nop"); int x «LIB_UNUSED» = 3;', ['variable x']],
    ['the protocols of a category', 'objc', '@interface A (B) <P, Q> - (void)f «LIB_NAME(b)»;\n@end', ['interface A', 'method f']],
    ['a return type on a line of its own', 'cpp', 'auto f(int a)\n    -> A {\n  return a;\n}\n‹LIB_API|inline› int g();', ['function f', 'function g']],
    ['the initialisers of a constructor', 'cpp', 'A::A(int x) : a(x) {}\n‹LIB_API|inline› int g();', ['function A::A', 'function g']],
    ['a label', 'cpp', 'class A {\n public:\n  ‹LIB_API|inline› int f();\n};', ['class A', 'function f']],
    ['the second part of a selector', 'objc', '@interface A\n- (void)a:(int)b c:(int)d «LIB_AVAILABLE(1)»;\n@end', ['interface A', 'method a:c:']],
    ['a method of the class', 'objc', '@interface A : B\n+ (instancetype)make «LIB_NAME(make())»;\n@end', ['interface A', 'method make']],
    ['a star in the definition of a macro', 'cpp', '#define A(x) (x * 2)\n‹LIB_API|inline› int f();', ['function f']],
    ['a slash in the path of a header', 'cpp', '#include <a/b.h>\n‹LIB_API|inline› int f();', ['function f']],
    ['angle brackets inside of angle brackets', 'cpp', 'template <typename T, int = f<T>(1)>\n‹LIB_API|inline› void g(T t);', ['function g']],
  ]);
  known([
    ['the name of a class that is a keyword elsewhere', 'cpp', 'struct final { ‹LIB_API|inline› final(int a); };', ['struct (none)', 'function final']],
    ['the protocols of a class with type arguments', 'objc', '@interface A : B<T> <P, Q> {\n  int a «LIB_UNUSED»;\n}\n@end', ['interface A']],
  ]);

  it('a bracket that is never closed ends with the block around it', () => {
    expect(maskMacros('int f(int a\n}\nstruct s { int a LIB_UNUSED; };').parsed).toBe('int f(int a\n}\nstruct s { int a           ; };');
  });

  it('a bit field needs no name', () => {
    expect(maskMacros('struct s { int a : 3, : 4, b LIB_UNUSED; };').parsed).toBe('struct s { int a : 3, : 4, b           ; };');
  });
});

describe('what may only look like a macro is left alone', () => {
  it.each([
    ['types', [
      'SCROLL_INFO info;', 'SCROLL_INFO *next;', 'struct SCROLL_INFO info;', 'HANDLE_T *open(const char *path);',
      'std::vector<ITEM_T> items;', 'ITEM_T operator+(ITEM_T a);', 'ITEM_T (*callback)(int);', 'ITEM_T find(int a);',
      'const SCROLL_INFO info = {0};', 'static SCROLL_INFO *a, *b;', 'void f(ITEM_T, SCROLL_INFO *a, const ITEM_T &b);',
      'struct SCROLL_INFO *next(struct SCROLL_INFO *a);', 'ITEM_T::VALUE_T a;', 'STACK_OF(X509) *a;', 'FILE *f;', 'BOOL a;',
      'ITEM_T\nfind_item(int a)\n{\n  return a;\n}', 'ITEM_T *\nfind_item(int a);', 'ITEM_T\nBox::find(int a) { return a; }',
      'unsigned __int64 a;', 'const __u32 a;', 'NSURL * _Nullable a;', 'NSURL * my_nullable a;', 'NSURL _Nonnull a;',
      'typedef void (^Block)(NSURL * _Nullable a, NSURL *b);', 'enum COLOR_KIND kind;', 'enum COLOR_KIND kind : 3;', 'struct LIB_NAME(node) a;',
      'struct LIB_NAME(node) *a;', '__iter_t __f(int a);', 'foo_t __state = 3;', 'template <class T> requires __is_a && B<T> struct A { };',
      'struct RECT f(int w) { struct RECT r = { w }; return r; }', 'enum COLOR f(int a) { return RED; }', 'static inline union VALUE f(void) { union VALUE a; return a; }',
      'struct RECT\nf(int w)\n{\n  return a;\n}', 'struct A { struct RECT f(int w) const { return a; } };', 'struct point MAKE_POINT(int x) { struct point p = { x }; return p; }',
      'struct RECT MAKE_RECT(item_t)\n{\n  return a;\n}', 'struct RECT MAKE_RECT(void) { return a; };', 'struct RECT MAKE_RECT() { return a; };', 'struct RECT MAKE_RECT(item_t *a) { return *a; };',
      'enum COLOR MAKE_COLOR(int a) { return RED; }', 'enum COLOR MAKE_COLOR(ITEM_T &&a) { }',
      'struct RECT box{3, 4};', 'struct RECT box{-3};', 'struct RECT box{a};', 'struct RECT box{MAX_W, MAX_H};', 'struct RECT box{{1, 2}, 3};', 'struct A { struct RECT box{0, 0}; int a; };',
      'const struct RECT box{.a = 3, .b = 4};', 'enum COLOR kind{3};', 'struct RECT __f(int a) noexcept;', 'struct A { struct RECT MAKE_RECT(int a) const { return a; } };', 'static const struct timeval MY_TIMEOUT{5, 0};', 'static const struct timeval MY_TIMEOUT{5};', 'static const struct timeval MY_TIMEOUT{MAX_TIME};', 'enum color MY_COLOR{RED};',
      'MY_RESULT\nMY_FUNC(int a) { return a; }', 'MY_RESULT\nMY_FUNC(int a);', 'MY_RESULT\nMY_FUNC(void)\n{\n  return 0;\n}', 'MY_RESULT\nDECODE(int a);', 'MY_RESULT\nMY_FUNC();',
      'MY_RESULT\nMY_FUNC(int a = 3);', 'MY_RESULT\nMY_FUNC(const char *a,\n        bool b = false);', 'MY_RESULT\nMY_FUNC(item_t *a = nullptr, a::item<int> b = {}, int c = MAX_SIZE);',
      'MY_RESULT\nMY_FUNC(void (*a)(int) = nullptr);', 'MY_RESULT\nGET_ENUM(int a = 3);',
      'LIB_RESULT EXPORT\n\nfind(int a);', 'LIB_DECLARE(size_t)\ncount(item_t *a);', 'LIB_DECLARE(size_t)\nDECODE(item_t *a);', 'LIB_RESULT\nfind(int a, int b = 3);',
      'LIST_OF(a::item<int> *)\nfind LIB_PROTO((int a));', 'LIST_OF(item_t) find LIB_PROTO((int a));',
      'LIST_OF(int) ITEMS;', 'STACK_OF(X509) __certs;', 'LIB_API STACK_OF(X509) __certs;', 'using namespace MY_SPACE;', 'using enum MY_COLOR;',
    ]],
    ['names', [
      'static const size_t MAX_SIZE = 3;', 'typedef unsigned int MY_UINT;', 'typedef struct node MY_NODE;',
      'typedef struct { int a; } MY_STRUCT;', 'typedef struct { int a; } MY_STRUCT, *MY_STRUCT_PTR;', 'struct { int a; } LIB_NAME(a), b;', 'enum { LEVEL_LOW, LEVEL_HIGH = 2 };',
      'enum {\n  LEVEL_LOW\n};', 'enum {\n  LEVEL_LOW,\n  LEVEL_HIGH\n};', '- (void)RESET_ALL;', '- (void)a:(int)b RESET_ALL:(int)c;',
      '- (void)a:(int)MAX_SIZE;', 'int MAX_SIZE;', 'int A_B, C_D;', 'int MAX_SIZE[3];', 'struct MY_NODE { int a; };', 'struct MY_NODE;',
      'class MY_NODE : public BASE_T { };', 'namespace MY_SPACE { int a; }', 'void URL_DECODE(const char *a);', 'extern int MAX_A;',
      'int MAX_SIZE LIB_UNUSED = 3;', 'void (*MY_CALLBACK LIB_UNUSED)(int);', 'LIB_RESULT WINAPI\nvalue;', 'LIB_RESULT LIB_FIND\n(int a);', 'NSString *URL;', 'typedef void (*MY_CALLBACK)(int);', 'template <typename T, int MAX_N> void f(T a);',
      'template <class T_> struct A { T_ a; };', 'typedef union { int a; } __state_t;', 'typedef struct s { int a; } __s_t, *__s_p;',
      'struct { int a; } __s;', 'static struct s { int a; } __s;', 'struct s { int a; } __s = {1};', 'struct s { int a; } __s[3];', 'struct s { int a; } __s{};', 'int __x __unused;', 'cairo_public foo_t __f(int a);', 'cairo_public foo_t __f(item_t);', 'int __f(int a), __g(void);',
      'MY_TIME operator""_s(unsigned long long a);', 'MY_TIME operator"" _s(unsigned long long a) { return a; }',
      'int MY_DECODE(a)\nint a;\n{ return a; }', 'BOOL MY_DECODE(a, b)\nHANDLE_T a;\nchar *b, *c;\n{ return 0; }',
      'MY_RESULT MY_DECODE(a)\nint a;\n{ return a; }', 'LIB_API\nMY_DECODE(a)\nint a;\n{ return a; }', 'MY_RESULT\nMY_DECODE(a)\nint a;\n{ return a; }', 'struct RECT MY_DECODE(a)\nint a;\n{ return a; }',
      'int MY_DECODE(a, b)\nint (*a)();\nint b;\n{ return b; }', 'int MY_DECODE(a, b)\nint b, (*a)(), (*c)[3];\n{ return b; }',
      '_Noreturn foo_t DIE_NOW(int a);', '_Thread_local foo_t MY_COUNT;', 'static _Atomic foo_t MY_COUNT;', 'static _Atomic(foo_t) MY_COUNT;',
      'int PARSE_OPTIONS(void) { return 0; }', 'MY_RESULT PARSE_OPTIONS(void) { return 0; }', 'int PARSE_OPTIONS(void) { }', 'int MY_MAX(int a, int b = 3);',
    ]],
    ['values and calls', [
      'int x = MAX_SIZE;', 'int x = f(A_B | C_D);', 'int x = (int)MAX_SIZE;', 'int x[] = { A_B, C_D };', 'int x[] = {\n  A_B,\n  C_D\n};',
      'int x[] = {\n  LIST_OF(A)\n};', 'LIB_EXPORT_SYMBOL(f);', 'LIB_DECLARE(int, a);', 'LIB_DECLARE(const T *, a, struct b);',
      'LIB_DECLARE(f, 3, "text", a + b);', 'LIB_ASSERT(sizeof(int) == 4, "text");', 'LIB_DECLARE((int)a, int(3), 4);', 'LIB_DECLARE(a::b<int>, 4);',
      'class A {\n  MOCK_METHOD(int, f, (int a), (override));\n  LIB_DEFAULT(int, 0);\n};', 'int f(int a) { switch (a) { case STATE_IDLE: return A_B; } }',
      'void f(void) {\n  LIB_CHECK(a)\n  LIB_LOG("b");\n  A_B * c;\n}', 'void f() { MY_POINT a{1}; a = MY_POINT{1}; g(MY_POINT{1}); return MY_POINT{1}; }', 'void f() { MY_GUARD{a}; MY_POINT{1, 2}.g(); MY_LOG{} << a; }',
      'void f() { MY_LIST{a, b}->g(); MY_POINT{1}(2); MY_POINT{1}[2]; MY_POINT{1} + 2; }',
      'void f() { MY_POINT{1}\n  .g(); MY_POINT{1}\n  ->g(); }', 'void f(int a = MAX_SIZE, int b = A_B | C_D);', 'int a : MAX_BITS;',
    ]],
    ['functions written by a macro', [
      'TEST(suite, name) { int a; }', 'TEST_F(suite, name) { int a; }', 'TEST_F(suite, name)\n{\n  int a;\n}',
      'RCT_EXPORT_METHOD(open:(NSString *)url) { return; }', 'LIB_FUNCTION(name)(int a) { return a; }', 'LIB_TEST(int, name, 3) { int a; }',
    ]],
    ['definitions of macros', [
      '#define LIB_API __declspec(dllexport)', '#define LIB_BEGIN namespace lib {', '#  define LIB_CALL(a) \\\n  LIB_API \\\n  a',
    ]],
  ])('%s', (_, ordinary) => {
    for (const source of ordinary) {
      expect(maskMacros(source), source).toEqual({ parsed: source, shown: source, attributes: [] });
      // The same between declarations that are masked.
      const around = maskMacros(`LIB_BEGIN\n\n${source}\n\nLIB_END\n`);
      expect(around.parsed).toBe(`         \n\n${source}\n\n       \n`);
    }
  });
});

describe('the attributes that a declaration gets from its macros', () => {
  const attributesOf = (source: string): string[] =>
    maskMacros(source).attributes.map(({ start, end }) => source.slice(start, end));

  it('are the macros on the lines above it and in front of its keyword, in the order of the text', () => {
    expect(attributesOf('LIB_AVAILABLE(ios(13.0),\n  macos(10.15))\nLIB_NAME(Session) LIB_FINAL\n@interface A : NSObject\n@end\n')).toEqual([
      'LIB_AVAILABLE(ios(13.0),\n  macos(10.15))', 'LIB_NAME(Session)', 'LIB_FINAL',
    ]);
    expect(attributesOf('LIB_HOT\nint f(void);\nLIB_EXPORT LIB_OLD class A { Q_OBJECT\n};\nclass B {\n  Q_OBJECT\n  int x;\n};')).toEqual([
      'LIB_HOT', 'LIB_EXPORT', 'LIB_OLD', 'Q_OBJECT',
    ]);
    expect(attributesOf('LIB_HOT\nstatic struct s { int a; } b;')).toEqual(['LIB_HOT']);
  });

  it('are not those that open or close a region', () => {
    expect(attributesOf('LIB_BEGIN\nLIB_BEGIN_DECLS\n__BEGIN_DECLS\nLIB_ASSUME_NONNULL_BEGIN\nint f(void);\nLIB_END_DECLS\nLIB_END\n')).toEqual([]);
    expect(attributesOf('LIB_BACKEND\nLIB_ENDIAN\nint f(void);')).toEqual(['LIB_BACKEND', 'LIB_ENDIAN']);
  });

  it('are not the macros inside and behind a declaration', () => {
    for (const source of [
      'LIB_API int f(void) LIB_PURE;', 'BOOL WINAPI f(int a LIB_UNUSED);', 'class LIB_API A : public B { };', 'struct s { int a; } LIB_ALIGNED(8);',
      'MY_RESULT\nMY_CALL\nf(int a);', 'INT_PTR\nCALLBACK f(int a);', 'typedef NS_ENUM(NSInteger, State) { StateIdle LIB_OLD } LIB_NAME(S);', 'template <typename T, LIB_IF(is<T>())> void f(T a);',
      '#if LIB_HAS_INCLUDE(<a.h>)\nint a;\n#endif', '#ifdef __cplusplus\nextern "C" {\n#endif\nint a;\n#ifdef __cplusplus\n}\n#endif', 'LIB_FLAG(bool, a, false);',
    ]) {
      const { parsed, attributes } = maskMacros(source);
      expect(parsed).not.toBe(source);
      expect(attributes, source).toEqual([]);
    }
  });
});

describe('whatever the text is', () => {
  const FIXTURES = join(PACKAGE_ROOT, 'test/fixtures/lang');
  const files = (['c', 'cpp', 'objc'] as const).flatMap((lang) =>
    readdirSync(join(FIXTURES, lang), { recursive: true, encoding: 'utf8' })
      .filter((path) => /\.(c|h|cc|cpp|hpp|m|mm)$/.test(path))
      .map((path) => ({ lang, path, source: readFileSync(join(FIXTURES, lang, path), 'utf8') })));

  const breaks = (text: string): string => Array.from(text.matchAll(/[\r\n]/g), ({ index }) => index).join();

  /** What is wrong with the mask of a text, or undefined. */
  function fault(source: string): string | undefined {
    const { parsed, shown, attributes } = maskMacros(source);
    const wrong =
      [parsed, shown].some((text) => text.length !== source.length) ? 'the length changed' :
      [parsed, shown].some((text) => breaks(text) !== breaks(source)) ? 'a line break moved' :
      [...shown].some((char, i) => char !== source[i] && (char !== ' ' || parsed[i] !== ' ')) ? 'names are cut out of something new' :
      attributes.some(({ start }, i) => start < (attributes[i - 1]?.end ?? 0)) ? 'the attributes are out of order' :
      attributes.some(({ start, end }) => start === end || /\S/.test(parsed.slice(start, end) + shown.slice(start, end))) ? 'an attribute is not blank' :
      maskMacros(parsed).parsed !== parsed ? 'a second pass finds more' : undefined;
    return wrong && `${wrong}: ${source}`;
  }
  const faults = (texts: string[]): string[] => texts.map(fault).filter((wrong) => wrong !== undefined);

  it('nothing moves, and a second pass finds nothing to do', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(faults([...sources, ...files.map(({ source }) => source)])).toEqual([]);
  });

  it('nothing moves in a text that ends anywhere', () => {
    expect(sources.length).toBeGreaterThan(100);
    expect(faults(sources.flatMap((source) => Array.from(source, (_, end) => source.slice(0, end))))).toEqual([]);
  });

  it('what the grammar takes for a comment, a string or the definition of a macro is not touched', () => {
    const KEPT = ['comment', 'string_literal', 'raw_string_literal', 'char_literal', 'preproc_def', 'preproc_function_def'];
    let compared = 0;
    for (const { lang, path, source } of files) {
      const { parsed, shown } = maskMacros(source);
      const tree = runtime.parse(grammars[lang], parsed)!;
      for (const node of tree.rootNode.descendantsOfType(KEPT)) {
        const { startIndex, endIndex } = node!;
        expect(parsed.slice(startIndex, endIndex), path).toBe(source.slice(startIndex, endIndex));
        expect(shown.slice(startIndex, endIndex), path).toBe(source.slice(startIndex, endIndex));
        compared++;
      }
      tree.delete();
    }
    expect(compared).toBeGreaterThan(100);
  });

  it('takes a time in proportion to the length of the text', () => {
    // Each of them has made some way of looking ahead run to the end of the text again and again.
    for (const fragment of [
      'LIB_A ', 'LIB_A(', 'LIB_A EXPORT', '__f(a) EXPORT ', 'requires A && ', 'requires requires(', 'requires union requires A b ', 'int x LIB_A ', 'class LIB_A ', 'class : ', 'struct a : ', 'a & enum : ', ':: struct typedef ',
      'operator ) ( , ', 'template <', 'typedef NS_ENUM(a, ', '#if A\n{\n#else\n', '#if A\n{\n#endif\n', 'static\n#if A\ninline\n#endif\n', 'int f()\n#if A\n;\n#endif\n', '{(', '} ', 'LIB_A(a) b; ', 'f() : a(1), ', 'void f(void (*g)(', 'a<b, ', '[[', '"',
    ]) {
      expect(maskMacros(fragment.repeat(20_000)).parsed).toHaveLength(fragment.length * 20_000);
    }
  });

  it('is masked however deep its brackets are and however long its lines are', () => {
    const deep = `int ${'(*'.repeat(20_000)}a${')'.repeat(20_000)};`;
    expect(maskMacros(`${deep}\nLIB_BEGIN\n`).parsed).toBe(`${deep}\n         \n`);
    expect(maskMacros('LIB_A '.repeat(150_000)).parsed.trim()).toBe('');
  });

  it.each(['has_include(<', '/* a'])('takes no longer for a condition that repeats %s and never closes it', (fragment) => {
    const source = `#if ${fragment.repeat(100_000)}`;
    expect(maskMacros(source).parsed).toBe(source);
  }, 2_500);
});

describe('the facts of a file with macros', () => {
  // The languages have no queries of their own yet: a few lines over the real grammars stand in for them.
  const FUNCTIONS = `
    (function_definition declarator: (function_declarator declarator: (_) @name) body: (_) @body) @def.member.function
    (declaration declarator: (function_declarator declarator: (identifier) @name)) @def.member.function
    (declaration declarator: (init_declarator declarator: (identifier) @name value: (_) @body)) @def.member.var
    (declaration declarator: (identifier) @name) @def.member.var
    (field_declaration declarator: (field_identifier) @name) @def.member.field`;
  const ENUMERATIONS = `
    (enum_specifier name: (type_identifier) @name body: (_) @body) @def.type.enum
    (enumerator name: (identifier) @name value: (_)? @body) @def.member.case`;
  let extractor: Extractor;
  beforeAll(async () => {
    const spec = { docComments: 'before' } as const;
    extractor = await createExtractor(loadLanguages(packageRoot({
      c: { grammar: 'c', spec, structure: `${FUNCTIONS} ${ENUMERATIONS}`, imports: '(preproc_include path: (_) @spec) @import' },
      cpp: { grammar: 'cpp', spec, structure: `${FUNCTIONS} (class_specifier name: (_) @name body: (_) @body) @def.type.class` },
      objc: { grammar: 'objc', spec, structure: `${ENUMERATIONS} (class_interface . (identifier) @name . (identifier) . (method_declaration)? @body) @def.type.class (method_declaration (identifier) @name) @def.member.method` },
    })));
  });
  afterAll(() => extractor.dispose());

  /** `first-last path: signature (documentation)` of every declaration. */
  const factsOf = async (lang: Lang, source: string): Promise<string[]> => {
    const facts = await extractor.extract(lang, source);
    expect(facts.errors).toBe(0);
    return facts.defs.map(({ sym, l0, l1, sig, doc }) => `${l0}-${l1} ${sym}: ${sig}${doc === undefined ? '' : ` (${doc})`}`);
  };

  it('show the modifiers that the grammar did not read, and no attributes', async () => {
    expect(await factsOf('c', 'LIB_API int WINAPI open_file(const char *path) LIB_PURE;\nstatic LIB_INLINE int size LIB_UNUSED = 3;\n')).toEqual([
      '1-1 open_file: LIB_API int WINAPI open_file(const char *path)',
      '2-2 size: static LIB_INLINE int size',
    ]);
    expect(await factsOf('cpp', 'LIB_EXPORT class LIB_API A LIB_FINAL { LIB_CONSTEXPR int f() const LIB_NOEXCEPT { return 1; } };')).toEqual([
      '1-1 A: class LIB_API A',
      '1-1 A.f: LIB_CONSTEXPR int f() const',
    ]);
  });

  it('show an enumeration the way its macro was written', async () => {
    const source = '/// Where it stands.\ntypedef NS_ENUM(NSInteger, State) {\n    StateIdle = 0,\n    StateFailed LIB_OLD("no", ios(13.0)),\n} LIB_NAME(S);\n';
    expect(await factsOf('objc', source)).toEqual([
      '2-5 State: typedef NS_ENUM(NSInteger, State) (Where it stands.)',
      '3-3 State.StateIdle: StateIdle',
      '4-4 State.StateFailed: StateFailed',
    ]);
  });

  it('keep what a condition asks for and what stands between the brackets of extern "C"', async () => {
    const source = '#ifdef __cplusplus\nextern "C" {\n#endif\n#if LIB_HAS_INCLUDE(<a.h>)\n#include <a.h>\n#endif\nint f(void);\n#ifdef __cplusplus\n}\n#endif\n';
    expect(await factsOf('c', source)).toEqual(['7-7 f: int f(void)']);
    expect((await extractor.extract('c', source)).imports.map(({ spec, line }) => `${line} ${spec}`)).toEqual(['5 a.h']);
  });

  it('show one branch of a condition that cuts through a declaration', async () => {
    expect(await factsOf('cpp', '/// Doc.\nclass A\n#if B\n  : public C\n#else\n  : public D\n#endif\n{\n  int x;\n};')).toEqual([
      '2-10 A: class A : public C (Doc.)',
      '9-9 A.x: int x',
    ]);
    expect(await factsOf('c', '#ifdef A\nint f(int a) {\n#else\nint f(long a) {\n#endif\n  return a; }\nint g;')).toEqual(['2-6 f: int f(int a)', '7-7 g: int g']);
  });

  it('stay in their class behind a body with a macro in front of a block', async () => {
    expect(await factsOf('cpp', 'class A {\n  int f() { LIB_TRY { g(); } LIB_CATCH(...) { } }\n  int g() { return 1; }\n};')).toEqual([
      '1-4 A: class A',
      '2-2 A.f: int f()',
      '3-3 A.g: int g()',
    ]);
  });

  it('take the macros in front of a declaration for a part of it, with the comment above them', async () => {
    const source = [
      '/// Keeps one connection.', 'LIB_AVAILABLE(ios(13.0),', '  macos(10.15))', '// Nothing of interest.', 'LIB_NAME(Session) LIB_OLD', '@interface A : NSObject',
      '- (void)close;', '// Opens it.', 'LIB_OLD', '- (void)open;', '@end',
    ];
    expect(await factsOf('objc', source.join('\n'))).toEqual([
      '2-11 A: @interface A : NSObject (Keeps one connection.)',
      '7-7 A.close: - (void)close',
      '9-10 A.open: - (void)open (Opens it.)',
    ]);
    expect(await factsOf('objc', source.join('\r\n'))).toEqual(await factsOf('objc', source.join('\n')));
  });

  it('take the comment under such macros when there is none above them', async () => {
    expect(await factsOf('cpp', 'class A {\n  Q_OBJECT\n  /// How many.\n  int size;\n};')).toEqual([
      '1-5 A: class A',
      '2-4 A.size: int size (How many.)',
    ]);
  });

  it('do not take a macro behind an empty line, behind other code or one that opens a region', async () => {
    expect(await factsOf('c', '/// Not this.\nLIB_HOT\n\nint a;\nLIB_HOT int b;\n\nLIB_HOT\n#ifdef LIB_C\nint c;\n#endif\n/// Nor this.\nLIB_BEGIN_DECLS\nint d;\nLIB_END_DECLS\nint e;\n')).toEqual([
      '4-4 a: int a',
      '5-5 b: LIB_HOT int b',
      '9-9 c: int c',
      '13-13 d: int d',
      '15-15 e: int e',
    ]);
  });

  it('take only the macros behind one that opens or closes a region', async () => {
    expect(await factsOf('c', '/// Not this.\nLIB_HOT\nLIB_BEGIN_DECLS\nint a;\n/// Nor this.\nLIB_HOT\nLIB_END_DECLS\nLIB_COLD\nint b;\n')).toEqual([
      '4-4 a: int a',
      '8-9 b: int b',
    ]);
  });
});
