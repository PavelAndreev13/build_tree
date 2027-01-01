/**
 * Macros in C, C++ and Objective-C, taken out of the way of the grammar.
 *
 * A grammar reads the text before the preprocessor has run, so a macro that is not an expression or a call is an
 * error to it, and an error takes the declarations around it along: in the worst case a whole header. The macros of
 * a declaration are found here by their place in it and replaced by blanks, or by a keyword that may stand in the
 * same place. Of a conditional group that cuts through a declaration one branch is left. Every character keeps its
 * offset, so a tree of the masked text fits the source.
 *
 * What a macro stands for is never known, only what the words around it can be. A wrong mask loses a declaration, a
 * missing one leaves things as they are without any mask, so a doubtful word is left alone. In the bodies of functions
 * nothing is declared for the index: only what can end them in the wrong place is masked there.
 */
import { firstFrom, type Span } from './spans.ts';
import { NONE, readTokens, type Branch, type Directive, type Group } from './tokens.ts';

export interface Prepared {
  /** What the grammar reads. */
  parsed: string;
  /** What names, signatures and import paths are cut out of. */
  shown: string;
  /** Attributes in front of a declaration that the grammar does not see, as offsets, in the order of the text. */
  attributes: readonly Span[];
}

interface Edit extends Span {
  /** What the grammar reads in this place; blanks fill it up. */
  word: string;
  /** Not part of names and signatures either. */
  hidden: boolean;
}

/** What a pair of curly brackets holds, for those whose content is read. */
interface Block {
  /** Enumerators, or else declarations. */
  enumerators: boolean;
  /** Name of the class whose body it is, or ''. */
  owner: string;
  /** Attributes and names may follow the closing bracket. */
  type: boolean;
  /** The type has a name of its own and nothing in front asks for another one, so that what follows is rather an attribute. */
  named: boolean;
  /** Opened by a macro such as `NS_ENUM(…)`. */
  made: boolean;
}

/** What stands in front of a declared name. */
interface Head {
  /** Words that may be macros; one of them may turn out to be the type. The first of them may stand on lines above. */
  macros: number[];
  /** The first of `macros` that no modifier follows: `LIB_API static LIB_RESULT f();`. */
  from: number;
  /** One of these is rather a type than a modifier. */
  likely: boolean;
  /** The first word that is a type whatever the macros are, or NONE. */
  type: number;
  /** Nothing but macros has been read. */
  plain: boolean;
  /** The grammar takes no `inline` here, in a type definition and in the instantiation of a template. */
  strict: boolean;
  /** The word `friend`, or NONE. No `inline` may stand in front of it either. */
  friend: number;
  /** In front of the name of a parameter, where the word next to it is the type: `IN HANDLE_T file`. */
  parameter: boolean;
}

/** Attributes in a row. */
interface Run {
  /** The index after them. */
  end: number;
  /** The last of them that may as well be the name of a function, or NONE: `__f(a)` and `F_MAX(int a)`, but not `__aligned(8)`. */
  called: number;
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/));

/** The usual macro: capitals with an underscore between them, `LIB_API`. */
const MACRO = /^_*[A-Z][A-Z0-9]*_[A-Z0-9_]*$/;
/** `EXPORT` and `WINAPI`, but `BOOL` as well. A single letter is a parameter of a template. */
const CAPITALS = /^_*[A-Z][A-Z0-9]+$/;
/** `__init`, `__user`: names that only a compiler and its headers may give. */
const RESERVED = /^__[a-z]\w*$/;
/** The names of types among them: `__iter_t`, `__u32`, `__m128i`, `__be16`, but not `__pure2`. */
const RESERVED_TYPE = /^__(?:\w+_t|[a-z]{1,2}\d\w*)$/;

/** Stand in front of the type. */
const MODIFIERS = words('static extern register inline __extension__ __inline __inline__ __forceinline __thread _Thread_local _Noreturn');
/** The same in C++. In C these are names like any other. */
const CPP_MODIFIERS = words('virtual friend explicit mutable constexpr consteval constinit thread_local typename export');
/** Stand in front of the type or after it. */
const QUALIFIERS = words(`const volatile restrict __const __const__ __volatile __volatile__ __restrict __restrict__ __unaligned
  __cdecl __stdcall __fastcall __thiscall __vectorcall __clrcall __weak __strong __block __unsafe_unretained __autoreleasing
  __kindof __nullable __nonnull __null_unspecified _Nullable _Nonnull _Null_unspecified _Nullable_result`);
/** Types that are keywords, for a compiler or only for the grammars. */
const BUILT_IN = words(`void bool char short int long float double signed unsigned auto wchar_t char8_t char16_t char32_t
  char64_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t size_t ssize_t ptrdiff_t intptr_t uintptr_t
  charptr_t nullptr_t max_align_t _Bool _Complex __signed __signed__ __int8 __int16 __int32 __int64 __int128 __complex__
  __auto_type`);
/** Types that are written like calls. */
const TYPE_CALLS = words('decltype typeof __typeof __typeof__ _Atomic');
/** Bring arguments of their own along and are no type. */
const WITH_ARGUMENTS = words('__attribute__ __attribute __declspec alignas _Alignas __asm__ __asm asm __pragma _Pragma requires');
/** May stand between a declared name and the end of its declaration. */
const TRAILING = words('const volatile override final noexcept throw requires __attribute__ __attribute __asm__ __asm asm');
const TAGS = words('struct class union enum');
/** Open something other than a name with a type. */
const OPENS = words('template namespace using typedef');
/** A declaration may begin with one of these on a line of its own. */
const STARTS = [MODIFIERS, CPP_MODIFIERS, QUALIFIERS, BUILT_IN, TAGS, OPENS];
const ACCESS = words('public private protected');
const VALUES = words('true false nullptr');
/** Of these a parameter is made, apart from what its brackets hold. */
const IN_PARAMETER = ['word', '::', '*', '&', '<', '(', '[', '...'];

/** The last part of a macro that makes an enumeration: `NS_ENUM`, `CF_OPTIONS`. */
const MAKES_ENUM = /(?:^|_)(?:ENUM|OPTIONS)$/;
/** Opens or closes a region of a file and does not belong to the declaration below it. */
const REGION = /(?:^|_)(?:BEGIN|END)(?:_|$)/;
/** A header that is asked for in a condition; comments come first, so that nothing is found in them. */
const HAS_HEADER = /\/\*[^]*?(?:\*\/|$)|\/\/[^]*|((?:has_include(?:_next)?|HAS_INCLUDE)\s*\(\s*)(<[^<>\n]*>|"[^"\n]*")/g;
/** Speaks for a modifier where one of two words in capitals has to be the type. */
const MODIFIES = /API|EXPORT|IMPORT|EXTERN|INLINE|CALL|DECL/i;
/** What may follow a declared name, its parameters and its attributes. */
const ENDS = [';', ',', '=', '{', ')', ':', '->'];

const SCOPE: Block = { enumerators: false, owner: '', type: false, named: false, made: false };

const newHead = (given: Partial<Head>): Head => ({
  macros: [], from: 0, likely: false, type: NONE, plain: true, strict: false, friend: NONE, parameter: false, ...given,
});

/** How often a text is read at most: a declaration may go on behind a group that was cut, up to the next one. */
const READINGS = 4;

export function maskMacros(source: string): Prepared {
  for (let text = source, reading = 1; ; reading++) {
    const { prepared, cut } = maskOnce(text);
    if (cut.length === 0 || reading === READINGS) return prepared;
    text = follow(text, cut);
  }
}

/** The masked text, and the conditional groups that cut through a declaration. */
function maskOnce(source: string): { prepared: Prepared; cut: Group[] } {
  const { tokens, directives, groups } = readTokens(source);
  const edits: Edit[] = [];
  const attributes: Span[] = [];
  const blocks = new Map<number, Block>();
  /** Parameter lists and names in brackets that are still to be read: they may hold others, as deep as the text likes. */
  const pending: (() => void)[] = [];
  /** Where the declaration that is read begins, after labels and macros that are alone. */
  let begin = 0;
  /** The groups with a directive inside of a declaration, and whether the declaration began in front of the group. */
  const crossed = new Map<Group, boolean>();
  /** The attributes that were passed already, by the index of each: those behind a name and those behind parameters. */
  const runs = { name: new Map<number, Run>(), parameters: new Map<number, Run>() };

  const kind = (i: number): string => tokens[i]?.kind ?? '';
  const is = (i: number, ...kinds: string[]): boolean => kinds.includes(kind(i));
  const text = (i: number): string => (is(i, 'word') ? source.slice(tokens[i]!.start, tokens[i]!.end) : '');
  const paired = (i: number): boolean => tokens[i]!.pair > i;
  /** The index after a bracket and all it holds, or only after the bracket when it is never closed. */
  const past = (open: number): number => (paired(open) ? tokens[open]!.pair + 1 : open + 1);

  const isMacro = (i: number): boolean => MACRO.test(text(i));
  const isCapitals = (i: number): boolean => CAPITALS.test(text(i));
  const isReserved = (i: number): boolean => {
    const word = text(i);
    return RESERVED.test(word) && ![MODIFIERS, QUALIFIERS, BUILT_IN, TYPE_CALLS, WITH_ARGUMENTS].some((known) => known.has(word));
  };
  const mayBeMacro = (i: number): boolean => isMacro(i) || isCapitals(i) || isReserved(i);
  /** A modifier or an annotation rather than a type: `LIB_API`, `LIB_AVAILABLE(ios(13))`, but not `LIST_OF(item_t *)`. */
  function modifies(i: number): boolean {
    if (MODIFIES.test(text(i))) return true;
    if (after(i) === i + 1) return false;
    let k = i + 2;
    while (is(k, 'word', '::', '*', '<')) k = past(k);
    return k === i + 2 || k < after(i) - 1;
  }
  const isAttribute = (i: number): boolean => is(i, '[') && is(i + 1, '[') && paired(i);

  /** The index after the word at `i` and the arguments that belong to it. */
  function after(i: number): number {
    if (text(i) === 'requires') return pastConstraint(i + 1);
    const open = i + 1;
    return is(open, '(') && !tokens[open]!.first && paired(open) && !isDeclaratorGroup(open) && !isOldStyle(open) ? past(open) : open;
  }

  /** Plain capitals are names of functions when arguments follow them. */
  const afterMacro = (i: number): number => (isCapitals(i) ? i + 1 : after(i));

  const endsLine = (i: number): boolean => tokens[afterMacro(i)]?.first ?? true;

  /** `C<T> && (a || b) || requires(T a) { a.f(); }` */
  function pastConstraint(i: number): number {
    for (let k = i; ; k += 2) {
      if (text(k) === 'requires') {
        k = is(k + 1, '(') ? past(k + 1) : k + 1;
        if (is(k, '{')) k = past(k);
      } else if (TAGS.has(text(k))) return k;
      else k = is(k, '(') ? past(k) : pastName(k);
      if (!is(k, '&', '|') || kind(k + 1) !== kind(k)) return k;
    }
  }

  /**
   * `(*name)`, `(WINAPI *name)(int)`, `(Type::*name)[3]`, `(WINAPI name)(int)`: brackets around a declared name, not
   * around parameters or the arguments of a macro, as in `LIB_REQUIRES(&mutex)`.
   */
  function isDeclaratorGroup(open: number): boolean {
    if (!is(open, '(') || !paired(open)) return false;
    let k = open + 1;
    while (is(k, 'word', '::')) k++;
    const called = is(past(open), '(');
    if (is(k, '*', '&', '^')) return called || is(past(open), '[') || (k === open + 1 && !mayBeMacro(open - 1));
    return called && is(k, ')') && k === open + 3 && (isMacro(open + 1) || isCapitals(open + 1)) && !isMacro(open - 1);
  }

  function mask(i: number, word: string, hidden: boolean, end = afterMacro(i)): void {
    edits.push({ start: tokens[i]!.start, end: tokens[end - 1]!.end, word, hidden });
  }

  /** Masks a macro that stands in front of a whole declaration, or belongs to none. */
  function hide(i: number): void {
    mask(i, '', true);
    const { start, end } = edits.at(-1)!;
    if (!REGION.test(text(i))) attributes.push({ start, end });
  }

  /** Takes a call out, but for the definitions of macros between its arguments. */
  function drop(i: number): void {
    let { start } = tokens[i]!;
    const { end } = tokens[after(i) - 1]!;
    for (let at = firstFrom(directives, start); at < directives.length && directives[at]!.start < end; at++) {
      edits.push({ start, end: directives[at]!.start, word: '', hidden: true });
      start = directives[at]!.end;
    }
    edits.push({ start, end, word: '', hidden: true });
  }

  /** The first of the marks from `k` on, or the end of the brackets that `k` stands in. */
  function find(k: number, ...marks: string[]): number {
    while (k < tokens.length && !is(k, ...marks, '}', ')', ']')) {
      if (is(k, '{', '(', '[') && !paired(k)) break;
      k = past(k);
    }
    return k;
  }

  /** Whether a curly bracket opens a list, as in `{ A, B = 2 }`, and not statements or fields. */
  const holdsList = (open: number): boolean => is(open, '{') && is(find(open + 1, ';'), '}');

  /** The index after the name at `i` with its scopes and template arguments: `a::b<int>::~c`. */
  function pastName(i: number): number {
    let k = i;
    for (;;) {
      if (is(k, '~')) k++;
      if (text(k) === 'operator') return pastOperator(k);
      if (!is(k, 'word')) return k;
      k++;
      if (is(k, '<') && paired(k)) k = past(k);
      if (!is(k, '::')) return k;
      k++;
      if (text(k) === 'template') k++;
      if (TAGS.has(text(k))) return k;
    }
  }

  /** `operator()`, `operator,`, `operator<<`, `operator const a::B<int> &`. */
  function pastOperator(i: number): number {
    let k = i + 1;
    if (is(k, '(', '[') && paired(k)) return past(k);
    if (is(k, ',')) return k + 1;
    while (k < tokens.length && !is(k, '(', ')', '[', ']', '{', '}', ';', ',') && !TAGS.has(text(k)) && text(k) !== 'operator') k = past(k);
    return k;
  }

  /**
   * The attributes from `i` on, whether they are macros or not. No name can stand behind parameters and arrays, so
   * there plain capitals are attributes as well.
   */
  function runAt(i: number, behind: keyof typeof runs): Run {
    const known = runs[behind];
    const passed: number[] = [];
    let k = i;
    const isPassed = (at: number): boolean =>
      isMacro(at) || isReserved(at) || TRAILING.has(text(at)) || (behind === 'parameters' && isCapitals(at));
    for (; !known.has(k) && isPassed(k); k = after(k)) passed.push(k);
    const run = known.get(k) ?? { end: k, called: NONE };
    for (const at of passed) {
      known.set(at, run);
      if (hasParameters(at) && (isReserved(at) || argumentsAt(at + 1).types)) run.called = Math.max(run.called, at);
    }
    return run;
  }

  /** Whether what stands between the brackets after the word at `i` can be parameters. */
  const hasParameters = (i: number): boolean => after(i) > i + 1 && !is(i + 2, 'number', 'string');

  const pastTrailing = (i: number, behind: keyof typeof runs = 'name'): number => runAt(i, behind).end;

  /** Masks the attributes from `k` to `end`. When none of `ends` follows them they are something else. */
  function trailing(k: number, end: number, ends: readonly string[]): number {
    if (!is(end, ...ends)) return k;
    for (let at = k; at < end; at = after(at)) if (mayBeMacro(at)) mask(at, '', true, after(at));
    return end;
  }

  /** What follows `struct`, `class`, `union` or `enum`: the words, which of them is the name, and the body if there is one. */
  function tag(k: number): { names: number[]; name: number; open: number } {
    const names: number[] = [];
    let at = text(k) === 'enum' && ['class', 'struct'].includes(text(k + 1)) ? k + 2 : k + 1;
    for (;;) {
      if (isAttribute(at)) at = past(at);
      else if (WITH_ARGUMENTS.has(text(at))) at = after(at);
      else if (is(at, 'word') && !TAGS.has(text(at)) && !(names.length > 0 && (text(at) === 'final' || (is(at - 1, ')') && TRAILING.has(text(at)))))) {
        names.push(at);
        at = mayBeMacro(at) ? Math.max(afterMacro(at), pastName(at)) : pastName(at);
      } else break;
    }
    if (text(at) === 'final') at++;
    const open = is(at, ':') ? pastBases(at + 1) : at;
    // An ordinary word is the name whatever stands around it, a macro only when it has no arguments.
    const name = names.findLast((n) => !mayBeMacro(n)) ?? names.findLast((n) => afterMacro(n) === n + 1) ?? NONE;
    if (!is(open, '{')) return { names, name, open: NONE };
    const defines = name === NONE || open > at || (name === names.at(-1) ? !holdsValues(k, open) : holdsMembers(k, open));
    return { names, name, open: defines ? open : NONE };
  }

  /**
   * Whether the brackets at `open` belong to the type at `k`, although a macro stands between its name and them. That
   * may be a function or a variable too: `struct s MAKE_S(int a) {`, `struct s MY_S{1, 2};`. Arguments are certain
   * only where the type of an enumeration is written: `enum e LIB_TYPE(char) { A, B };`.
   */
  function holdsMembers(k: number, open: number): boolean {
    if (text(k) === 'enum') return is(open - 1, ')') && is(open + 1, 'word') && holdsList(open);
    if (holdsValues(k, open) || is(open + 2, '}')) return false;
    return !is(open - 1, ')') || (isArgument(tokens[open - 1]!.pair) && !(tokens[past(open)]?.first ?? true));
  }

  /** Whether the brackets at `open` hold something, and that can be no parameters: `(8)`, `(watchos)`. */
  function isArgument(open: number): boolean {
    return tokens[open]!.pair > open + 1 && !argumentsAt(open).types && !is(find(open + 1, '*', '&'), '*', '&');
  }

  /**
   * Whether the brackets at `open` behind the last word after the keyword at `k` hold the values of a variable, as in
   * `struct RECT box{3, 4};`. Members end with a semicolon or a body, unless macros make them: `class LIB_API A { Q_OBJECT };`.
   */
  function holdsValues(k: number, open: number): boolean {
    const first = pastLabel(open + 1);
    if (is(first, '}')) return false;
    if (!is(first, 'word', '~', '[', '::')) return true;
    if (text(k) === 'enum' || !is(find(first, ';', '{'), '}')) return false;
    return !mayBeMacro(first) || !is(after(first), 'word', '}');
  }

  /** The index after `public a::B<int>, C` or the type of an enumeration. */
  function pastBases(i: number): number {
    let k = i;
    while ((is(k, 'word') && !TAGS.has(text(k))) || is(k, '::', ',', '...') || (is(k, '<', '(') && paired(k))) k = past(k);
    return k;
  }

  /** Words of C++ that are names in C: there nothing that could be declared follows them. */
  const isKeyword = (k: number): boolean =>
    is(k + 1, 'word', '<', '{', ':', '::', '~') || isAttribute(k + 1) || (text(k) === 'explicit' && is(after(k), 'word'));

  /** Whether a type was read. A word with two underscores is one sooner than those in capitals. */
  const hasType = ({ type, macros }: Head): boolean => type !== NONE || macros.some(isReserved);

  /** `NAME(a, b) int a; char *b; {`: in the old style the parameters are declared behind the brackets at `open`. */
  function isOldStyle(open: number): boolean {
    const first = past(open);
    let k = first;
    while (is(k, 'word')) {
      k = find(k, ';', '(');
      while (isDeclaratorGroup(k)) k = find(is(past(k), '(') ? past(past(k)) : past(k), ';', '(');
      if (!is(k, ';')) return false;
      k++;
    }
    return k > first && is(k, '{');
  }

  /** Whether the word at `k` is the declared name, and not the type or a macro in front of it. */
  function isName(k: number, head: Head): boolean {
    const end = pastName(k);
    if (isDeclaratorGroup(end)) return false;
    const next = end === k + 1 && mayBeMacro(k) ? afterMacro(k) : end;
    if (is(next, '*', '&', '^', '~', '::') || isAttribute(next)) return false;
    if (!is(next, 'word')) return true;
    if (isReserved(k) && hasParameters(k)) return is(pastTrailing(next, 'parameters'), ...ENDS);
    const run = runAt(next, 'name');
    if (run.end === next || !is(run.end, ...ENDS)) return false;
    // `LIB_HIDE type NAME(int a);`, but `type min LIB_NOMACRO (type a, type b);`
    if (run.called >= next && (head.type === NONE || isReserved(run.called))) return false;
    if (head.type !== NONE || hasParameters(k)) return true;
    // `LIB_RESULT name LIB_UNUSED;`, but not `LIB_API type NAME;` or `LIB_HIDE type __name;`
    return isReserved(next) ? hasType(head) : head.likely;
  }

  /**
   * Reads the words in front of a declared name into `head`. Returns the index of the name, or of the first token
   * that shows that something else stands here.
   */
  function toName(k: number, head: Head): number {
    const setType = (at: number): void => {
      if (head.type === NONE) head.type = at;
    };
    for (;;) {
      const word = text(k);
      if (is(k, '*', '&', '^')) {
        // Only a type stands in front of these.
        head.type = typeOf(head);
        k++;
      } else if (is(k, '::')) k++;
      else if (isAttribute(k)) k = past(k);
      else if (word === '') return k;
      else if (word.startsWith('@') || (word === 'extern' && is(k + 1, 'string'))) return k;
      else if (WITH_ARGUMENTS.has(word)) k = after(k);
      else if (QUALIFIERS.has(word)) {
        head.plain = false;
        k++;
      } else if (MODIFIERS.has(word) || (CPP_MODIFIERS.has(word) && isKeyword(k))) {
        if (word === 'friend') head.friend = k;
        head.plain = false;
        head.from = head.macros.length;
        head.likely = false;
        k = word === 'explicit' ? after(k) : k + 1;
      } else if (BUILT_IN.has(word)) setType(k++);
      else if (word === '_Atomic' && !is(k + 1, '(')) k++;
      else if (TYPE_CALLS.has(word)) {
        setType(k);
        k = after(k);
      } else if (OPENS.has(word) && isKeyword(k)) return k;
      else if (TAGS.has(word) && isKeyword(k)) {
        const { names, open } = tag(k);
        if (open !== NONE) return k;
        setType(k);
        k = pastTag(k, names);
      } else if (isName(k, head) || madeBody(k) !== NONE) return k;
      else if (mayBeMacro(k) && pastName(k) === k + 1 && !(head.type === NONE && (RESERVED_TYPE.test(word) || isDeclaratorGroup(k + 1)))) {
        head.macros.push(k);
        head.likely ||= !isReserved(k) && !modifies(k);
        k = afterMacro(k);
      } else {
        setType(k);
        k = pastName(k);
      }
    }
  }

  /**
   * The index after `struct name` at `k`. Macros in front of the name are certain when a declared name follows it,
   * `struct LIB_PACKED s *a`, and in `class LIB_API A;`. But `struct SCROLL_INFO info;` declares a variable.
   */
  function pastTag(k: number, names: readonly number[]): number {
    if (names.length === 0) return k + 1;
    const ordinary = names.findIndex((at) => !isMacro(at) && !isCapitals(at));
    const name = ordinary < 0 ? names.findIndex((at) => afterMacro(at) === at + 1) : ordinary;
    if (name < 1) return pastName(names[0]!);
    const end = pastName(names[name]!);
    const certain = is(end, '*', '&') || !names.slice(name + 1).every(mayBeMacro) || (is(end, ';') && text(k) === 'class');
    if (!certain) return pastName(names[0]!);
    for (const at of names.slice(0, name)) mask(at, '', false);
    return end;
  }

  /** The parts of the name at `k` without template arguments; `~` counts as one, and so do the quotes of `operator""_s`. */
  function partsOf(k: number): string[] {
    const parts: string[] = [];
    for (let at = k, end = pastName(k); at < end; at = past(at)) {
      if (is(at, 'word')) parts.push(text(at));
      else if (is(at, '~')) parts.push('~');
      else if (is(at, 'string')) parts.push('""');
    }
    return parts;
  }

  /** Constructors, destructors and conversions have no type, so every word in front of them is a macro. */
  function hasNoType(k: number, head: Head, owner: string): boolean {
    const end = pastName(k);
    if (!is(end, '(')) return false;
    const parts = partsOf(k);
    const operator = parts.indexOf('operator');
    if (operator >= 0) return operator + 1 < parts.length && !['new', 'delete', 'co_await', '""'].includes(parts[operator + 1]!);
    const last = parts.at(-1);
    return parts.includes('~') || last === parts.at(-2) || last === owner || is(pastTrailing(past(end), 'parameters'), ':');
  }

  /**
   * The type in front of a name, or NONE. When only words in capitals can be it, this is the likely one, on the line of the
   * name if there is one: the tree shows the choice, names and signatures do not.
   */
  function typeOf({ macros, from, type, parameter }: Head): number {
    if (type !== NONE || macros.length === 0) return type;
    if (parameter) return macros.at(-1)!;
    const near = from < macros.length ? macros.slice(from) : macros;
    const likely = near.filter((at) => !modifies(at));
    return likely.find((at) => at >= begin) ?? likely.at(-1) ?? near.at(-1)!;
  }

  /** Whether what follows the word at `k` and the type in front of it show that it is a declared name. */
  function isDeclared(k: number, { macros }: Head, type: number): boolean {
    if (isDeclaratorGroup(k)) return true;
    const end = pastName(k);
    const called = is(end, '(');
    const ended = is(called ? pastTrailing(past(end), 'parameters') : pastTrailing(end), ...ENDS) || (called && isOldStyle(end));
    if (!ended && !is(end, '[') && !(called && !isMacro(k))) return false;
    if (!macros.includes(type)) return true;
    // Capitals on a line above may belong to anything. Only right above a function they are certain to be its type.
    const below = tokens.slice(after(type), k + 1);
    if (!below.some(({ first }) => first)) return true;
    return called && !below.some(({ apart }) => apart);
  }

  /** Masks the macros in front of a name, but for the one that is the type. */
  function settle(head: Head, type: number): void {
    for (const at of head.macros) {
      if (at === type) continue;
      const behind = type !== NONE && at > type;
      if (at < begin && !behind) {
        hide(at);
        continue;
      }
      // A line that became empty would part a type above it from the name.
      const blank = behind ? type >= begin || !endsLine(at) : head.strict || at < head.friend;
      mask(at, blank ? '' : 'inline', false);
    }
  }

  /** Masks the macros in front of a declaration that needs no type: a class, a template, an alias. */
  function front(head: Head): void {
    for (const at of head.macros) {
      if (head.plain || at < begin) hide(at);
      else mask(at, '', false);
    }
    head.macros = [];
  }

  /**
   * One declared name with its brackets and attributes: the index after them, and whether it has parameters. What
   * looks like a macro is a name for certain only behind a type (`typed`), and even there it may be an attribute.
   */
  function declarator(k: number, typed: boolean, named = !mayBeMacro(k)): { end: number; called: boolean } {
    let called = false;
    let at = isDeclaratorGroup(k) ? declaratorGroup(k) : pastName(k);
    if (typed && named && holdsParameters(at)) mask(at, '', true, ++at);
    const bare = at;
    for (; is(at, '(', '[') && paired(at); at = past(at)) {
      if (!is(at, '(')) continue;
      called = true;
      const open = at;
      if (!isMacro(k)) pending.push(() => parameters(open));
    }
    if (at > bare) return { end: typed || named ? trailing(at, pastTrailing(at, 'parameters'), ENDS) : at, called };
    return { end: typed && named ? trailing(at, pastTrailing(at), ENDS) : at, called };
  }

  /** `min LIB_NOMACRO (int a, int b) {`: the macro is there to keep the name from being expanded. */
  function holdsParameters(i: number): boolean {
    if (!isMacro(i) || after(i) === i + 1) return false;
    const end = pastTrailing(after(i), 'parameters');
    return is(end, '->') || (is(end, '{') && !is(past(end), ';', ','));
  }

  /** `(WINAPI *LIB_PURE name[3])`. */
  function declaratorGroup(open: number): number {
    let k = open + 1;
    for (; !is(k, '*', '&', '^') && !is(k + 1, ')'); k++) if (mayBeMacro(k)) mask(k, '', false);
    while (is(k, '*', '&', '^') || QUALIFIERS.has(text(k))) k++;
    let name = k;
    while (mayBeMacro(name)) name = afterMacro(name);
    if (is(name, 'word')) for (; k < name; k = afterMacro(k)) mask(k, '', false);
    if (is(k, 'word') || isDeclaratorGroup(k)) pending.push(() => declarator(k, true));
    return past(open);
  }

  /** From the first declared name to the end of the declaration. Returns the index to go on from. */
  function declarators(first: number, head: Head, typeless: boolean): number {
    let k = first;
    // After a body what has arguments cannot be a name.
    let next = declarator(k, typeless || hasType(head), !mayBeMacro(k) || (is(head.type, '}') && after(k + 1) > k + 2));
    for (;;) {
      const { end, called } = next;
      k = end;
      if (called && is(k, '->')) k = find(k, '{', ';', '=');
      if (called && is(k, ':')) k = pastInitialisers(k);
      if (called && is(k, '{')) return past(k);
      if (is(k, ':', '=', '{')) k = find(k, ',', ';');
      if (!is(k, ',')) return is(k, ';') ? k + 1 : k;
      do k++;
      while (is(k, '*', '&', '^') || QUALIFIERS.has(text(k)));
      next = declarator(k, true);
    }
  }

  /** `: a(1), b{2} {`: the body is the curly bracket that does not follow the name of a member. */
  function pastInitialisers(k: number): number {
    let at = find(k, '{', ';');
    while (is(at, '{') && is(at - 1, 'word', '>')) at = find(past(at), '{', ';');
    return at;
  }

  function parameters(open: number): void {
    const close = tokens[open]!.pair;
    for (let k = open + 1; k < close; k++) {
      const head = newHead({ parameter: true });
      k = toName(k, head);
      const named = is(k, 'word') || isDeclaratorGroup(k);
      if (named || head.type !== NONE) settle(head, typeOf(head));
      if (named) k = declarator(k, hasType(head)).end;
      k = find(k, ',');
    }
  }

  function templateParameters(open: number): void {
    const close = tokens[open]!.pair;
    for (let k = open + 1; k < close; k = find(k, ',', '>') + 1) {
      const end = after(k);
      if (isMacro(k) && end > k + 1 && (end === close || is(end, ',', '='))) mask(k, 'int', false);
    }
  }

  /** `- (type)name:(type)argument LIB_UNUSED;` */
  function method(i: number): number {
    let k = is(i + 1, '(') ? past(i + 1) : i + 1;
    // Right after a type or a colon stands a name, whatever it looks like.
    for (let name = true; ; ) {
      if (is(k, ':')) {
        k = is(k + 1, '(') ? past(k + 1) : k + 1;
        name = true;
      } else if (is(k, 'word') && (name || is(k + 1, ':'))) {
        k++;
        name = false;
      } else if (is(k, ',', '...')) k++;
      else break;
    }
    k = find(trailing(k, pastTrailing(k, 'parameters'), [';', '{']), '{', ';');
    return is(k, '{', ';') ? past(k) : k;
  }

  /** `@interface Name (Category) : Super <Protocol> {`. */
  function container(i: number): number {
    let k = i + 2;
    for (;;) {
      if (is(k, ':', ',')) k += 2;
      else if (is(k, '<', '(')) k = past(k);
      else break;
    }
    if (is(k, '{')) blocks.set(k, SCOPE);
    return is(k, '{', ';') ? k + 1 : k;
  }

  /** The opening bracket of `NS_ENUM(type, Name) {`, when that is what stands at `k`. */
  function madeBody(k: number): number {
    if (!MAKES_ENUM.test(text(k)) || after(k) === k + 1) return NONE;
    const close = after(k) - 1;
    const open = pastTrailing(close + 1);
    return holdsList(open) && is(close - 1, 'word') && is(close - 2, ',', '(') ? open : NONE;
  }

  /** `typedef NS_ENUM(type, Name) {` from the index `from` on; the macro stands at `k`. */
  function madeEnum(k: number, from: number): number {
    const open = madeBody(k);
    const close = after(k) - 1;
    // With one argument it is the type of an enumeration without a name.
    const named = is(close - 2, ',');
    // `LIB_ENUM(Name, int)`
    const name = tokens[BUILT_IN.has(text(close - 1)) ? k + 2 : close - 1]!;
    edits.push({ start: tokens[from]!.start, end: named ? name.start : tokens[close]!.end, word: 'enum', hidden: false });
    if (named) edits.push({ start: name.end, end: tokens[close]!.end, word: '', hidden: false });
    trailing(close + 1, open, ['{']);
    blocks.set(open, { enumerators: true, owner: '', type: true, named: true, made: true });
    return open + 1;
  }

  /** Macros that fill whole lines, from the one at `i` on. */
  function alone(i: number): number[] {
    const found: number[] = [];
    let whole = 0;
    for (let k = i; isMacro(k) && (found.length > whole || tokens[k]!.first); ) {
      found.push(k);
      k = after(k);
      if (tokens[k]?.first ?? true) whole = found.length;
    }
    return found.slice(0, whole);
  }

  /** Of the macros above a name those that may belong to it: its type and what follows the type, or only the last one. */
  function rightAbove(lone: readonly number[]): number[] {
    const near = lone.slice(lone.findLastIndex((at) => tokens[after(at)]!.apart || REGION.test(text(at))) + 1);
    const type = near.findLastIndex((at) => !modifies(at));
    return near.slice(type < 0 ? -1 : type);
  }

  /** The index after `public:`, `Q_SIGNALS:` or `public Q_SLOTS:`, or `k` itself. */
  function pastLabel(k: number): number {
    if (is(k, 'word') && !BUILT_IN.has(text(k)) && !TAGS.has(text(k)) && is(k + 1, ':')) return k + 2;
    return ACCESS.has(text(k)) && is(k + 1, 'word') && is(k + 2, ':') ? k + 3 : k;
  }

  /** Whether a parameter begins at `k` that has a value of its own: `int a = 3`, but not `a = 3` or `K_ONE LIB_OLD = 3`. */
  function hasDefault(k: number): boolean {
    const equals = find(k, ',', '=');
    if (!is(equals, '=') || equals < k + 2) return false;
    return isDeclaratorGroup(find(k, '(', '=')) || (is(equals - 1, 'word') && !mayBeMacro(equals - 1));
  }

  /**
   * Whether there are types and values among the arguments: `LIB_FLAG(bool, name, false)`, `LIB_ENUM(name, int, { A, B })`.
   * An ordinary call takes no types, and the parameters of a declaration are no values.
   */
  function argumentsAt(open: number): { types: boolean; values: boolean } {
    let types = false;
    let values = false;
    for (let k = open + 1; k < tokens[open]!.pair; k++) {
      let end = find(k, ',');
      if (holdsList(k)) return { types: true, values: true };
      const typed = (is(k, 'word') && is(k + 1, 'word')) || is(end - 1, '*', '&') || (BUILT_IN.has(text(k)) && !is(k + 1, '('));
      if (typed) types = true;
      if (!typed) values ||= !is(k, 'word', '::', '...') || VALUES.has(text(k));
      // In `LIB_ENUM(name, int, …)` every line is an enumerator.
      const enumerates = tokens[k]!.first && MAKES_ENUM.test(text(open - 1));
      if (!enumerates && hasDefault(k)) end = find(k, '=');
      for (; k < end; k = past(k)) values ||= !IN_PARAMETER.includes(kind(k));
      k = find(k, ',');
    }
    return { types, values };
  }

  /** One declaration, from its first token. Returns the index to go on from. */
  function declaration(i: number, block: Block): number {
    let k = i;
    let macros: number[] = [];
    const lone = alone(i);
    if (lone.length > 0) {
      k = after(lone.at(-1)!);
      if (!is(k, '', '}', '-', '+', '~', 'word', '*', '&', '::') && !isAttribute(k)) {
        // In front of a bracket or a value the last line is a call, or a function with its body below: `OPEN_FILE(int a)`.
        const next = k;
        do k = lone.pop()!;
        while (!tokens[k]!.first);
        if (!is(next, '{')) {
          lone.forEach(hide);
          return next;
        }
      }
      if (is(k, 'word', '*', '&', '::') && pastLabel(k) === k) macros = rightAbove(lone);
      lone.slice(0, lone.length - macros.length).forEach(hide);
    }
    begin = k;
    const label = pastLabel(k);
    if (label !== k) return label;
    if (is(k, '{')) return past(k);
    if (is(k, '-', '+')) return method(k);

    const head = newHead({ macros, likely: macros.some((at) => !modifies(at)) });
    let from = NONE;
    for (;;) {
      k = toName(k, head);
      switch (text(k)) {
        case 'template':
          front(head);
          head.plain = false;
          if (is(k + 1, '<') && paired(k + 1)) templateParameters(k + 1);
          else head.strict = true;
          k = is(k + 1, '<') ? past(k + 1) : k + 1;
          continue;
        case 'typedef':
          front(head);
          head.plain = false;
          head.strict = true;
          from = k++;
          continue;
        case 'extern':
          if (!is(k + 2, '{')) {
            head.plain = false;
            k += 2;
            continue;
          }
          linkage(k);
          return k + 3;
        case 'namespace':
          front(head);
          k = find(k, '{', ';');
          if (is(k, '{')) blocks.set(k, SCOPE);
          return is(k, '{', ';') ? k + 1 : k;
        case 'using': {
          front(head);
          let name = k + 1;
          while (text(name) === 'typename' || is(name, '::')) name++;
          // Not `using namespace LIB_A;` and `using enum LIB_A;`.
          if (!OPENS.has(text(name)) && !TAGS.has(text(name))) name = pastName(name);
          k = find(trailing(name, pastTrailing(name), ['=', ';']), ';');
          return is(k, ';') ? k + 1 : k;
        }
        case '@interface':
        case '@implementation':
        case '@protocol':
          front(head);
          return container(k);
        case '@property':
          front(head);
          head.plain = false;
          k = after(k);
          // `BOOL open LIB_OLD;`: a property has a type, so this is it.
          if (isCapitals(k)) head.type = k++;
          continue;
        case 'struct':
        case 'class':
        case 'union':
        case 'enum': {
          const { names, name, open } = tag(k);
          if (open === NONE) break;
          for (const at of names) if (at !== name && mayBeMacro(at)) mask(at, '', name !== NONE && at > name);
          front(head);
          blocks.set(open, {
            enumerators: text(k) === 'enum', owner: name === NONE ? '' : partsOf(name).at(-1)!, type: true, named: name !== NONE && head.plain, made: false,
          });
          return open + 1;
        }
      }
      break;
    }
    if (text(k).startsWith('@')) return k + 1;

    if (head.type === NONE && madeBody(k) !== NONE) {
      front(head);
      return madeEnum(k, from === NONE ? k : from);
    }
    return ending(names(k, head, block));
  }

  /** The names of a declaration after everything in front of them. */
  function names(k: number, head: Head, block: Block): number {
    if (is(k, ';', ':') && TAGS.has(text(head.type))) {
      front(head);
      return find(k, ';');
    }
    if (!is(k, 'word', '~') && !isDeclaratorGroup(k)) return k;
    // `LIB_DECLARE(a, 3);`, perhaps below `LIB_API`. But below `LIB_RESULT` stands a function: `OPEN_FILE(int a);`.
    const lonely = mayBeMacro(k) && after(k) > k + 1 && head.type === NONE && head.macros.every((at) => at < begin);
    const { types, values } = lonely ? argumentsAt(k + 1) : { types: true, values: false };
    const call = values || (isMacro(k) && !types && head.macros.every(modifies));
    const typeless = hasNoType(k, head, block.owner);
    const type = call || typeless ? head.type : typeOf(head);
    if (call || typeless || isDeclared(k, head, type)) settle(head, type);
    // The grammar of C++ loses what stands behind such a call at the level of a file or a namespace, and only there.
    if (types && values && !block.type && is(pastTrailing(after(k)), ';')) drop(k);
    return declarators(k, head, typeless);
  }

  /** What is not understood ends with its statement or with its line. */
  function ending(i: number): number {
    if (is(i - 1, ';', '}')) return i;
    let k = i;
    while (k < tokens.length && !tokens[k]!.first && !is(k, '}', ')', ']')) {
      if (is(k, ';', '{')) return past(k);
      k = past(k);
    }
    return k;
  }

  /** What follows the body of a type: attributes, and the names that are declared along with it. */
  function tail(i: number, { named, made }: Block): number {
    const macros: number[] = [];
    let k = i;
    for (; !tokens[k]?.first && (isReserved(k) || (isMacro(k) && (made || after(k) > k + 1))); k = after(k)) macros.push(k);
    // `} LIB_A(x), b;`, `} __a = {1};`: it is one of the names. `} __state;`: it is the name that is missing.
    if (!is(k, ',', '=', '[', '{')) for (const at of macros) if (named || is(k, 'word', '*') || !isReserved(at)) mask(at, '', true);
    if (tokens[k]?.first) return k;
    const head = newHead({ type: i - 1 });
    return ending(names(toName(k, head), head, SCOPE));
  }

  function enumerator(i: number): number {
    // On a line of its own it may be a list of enumerators, unless it has arguments.
    const attribute = is(i, 'word') && (!tokens[i + 1]?.first || after(i + 1) > i + 2);
    const k = find(attribute ? trailing(i + 1, pastTrailing(i + 1), [',', '=', '}']) : i, ',');
    return is(k, ',') ? k + 1 : k;
  }

  /**
   * `extern "C" {` at `i`. In a header for both languages it stands under its own `#ifdef __cplusplus`, and so does
   * its closing bracket: the grammar has no branch with only one of them.
   */
  function linkage(i: number): void {
    const open = i + 2;
    blocks.set(open, SCOPE);
    const close = tokens[open]!.pair;
    const [before, behind] = [tokens[open]!.group, tokens[close]?.group];
    if (!before || !behind || before === behind || !isForCpp(before) || !isForCpp(behind)) return;
    edits.push({ start: tokens[i]!.start, end: tokens[open]!.end, word: '', hidden: true });
    edits.push({ start: tokens[close]!.start, end: tokens[close]!.end, word: '', hidden: true });
  }

  /** Whether a group asks for the language, and not for a version of C++. */
  const isForCpp = ({ branches }: Group): boolean =>
    branches.some(({ from: { start, end } }) => /\b__cplusplus\b(?!\s*[<>])/.test(source.slice(start, end)));

  /** Whether an ordinary word is all there is between two places: it may be a macro as well as a type. */
  const isUnknown = (from: number, to: number): boolean =>
    to === from + 1 && is(from, 'word') && !mayBeMacro(from) && !STARTS.some((known) => known.has(text(from)));

  /**
   * Takes note of the groups with a directive inside of the declaration that was read, between `begin` and `end`.
   * Looks at the directives from the index `from` on and returns the index to go on from.
   */
  function cross(from: number, end: number, curly: number): number {
    let at = from;
    while (at < directives.length && directives[at]!.at <= begin) at++;
    for (; at < directives.length && directives[at]!.at < end; at++) {
      const { name, group, at: next } = directives[at]!;
      if (group?.curly !== curly) continue;
      const opens = /^if/.test(name);
      if (opens && isUnknown(begin, next)) continue;
      if (opens || !crossed.has(group)) crossed.set(group, opens);
      // The declaration began in an earlier branch, so the rest of the group does not belong to it.
      if (crossed.get(group)) continue;
      const { to } = group.branches.at(-1)!;
      while (at + 1 < directives.length && directives[at + 1] !== to && directives[at + 1]!.at < end) at++;
    }
    return at;
  }

  /** Whether a statement in a body goes on behind a branch: `int a =`, but not `LIB_LOG(a)`, which may be all of it. */
  const goesOn = (branch: Branch | undefined): boolean => branch?.ended === false && !is(branch.to.at - 1, 'word', ')');

  /**
   * Whether only one branch of a group can be read, because it cuts through a declaration or through the brackets
   * around it. A branch that holds a whole declaration does not go: that would lose it.
   */
  function isCut(group: Group): boolean {
    const { branches, followed, curly, unbalanced, paired } = group;
    const others = branches.filter((branch) => branch !== followed);
    if (!paired || isForCpp(group) || others.some(({ defines }) => defines)) return false;
    // Nothing is declared in the body of a function.
    if (curly !== NONE && !blocks.has(curly)) return unbalanced || (goesOn(followed) && others.every(({ ended }) => !ended));
    const open = crossed.get(group);
    if ((!unbalanced && open === undefined) || (followed && isUnknown(followed.from.at, followed.to.at))) return false;
    const ended = followed?.ended ?? false;
    if (ended && !(open && branches.at(-1)!.from.name === 'else')) return false;
    return others.every((branch) => !branch.whole && (branch.ended ?? false) === ended);
  }

  /**
   * The macro in front of the block that opens at `i`: `LIB_TRY { f(); } LIB_CATCH(...) { }`. In C++ a name in front of
   * a curly bracket is a type with its initialiser, and this mistake ends the body too early, and the class around it.
   */
  function statement(i: number): void {
    const word = is(i - 1, ')') ? tokens[i - 1]!.pair - 1 : i - 1;
    if (!isMacro(word) || !is(word - 1, '{', '}', ';')) return;
    // `LIB_GUARD{a};` and `LIB_POINT{1} + b` are such types indeed: no statement begins with what follows them.
    const next = past(i);
    const goesOn = is(next, ';', '.', '->', '<') || !(is(next, 'word', '}') || (tokens[next]?.first ?? true));
    if (!(holdsList(i) && goesOn)) mask(word, '', false, i);
  }

  /** `#if __has_include(<x.h>)`: the grammar has no name of a header in a condition. */
  function headers(directive: Directive): void {
    if (directive.name !== 'if' && directive.name !== 'elif') return;
    for (const match of source.slice(directive.start, directive.end).matchAll(HAS_HEADER)) {
      const [whole, , header] = match;
      if (header === undefined) continue;
      const end = directive.start + match.index + whole.length;
      edits.push({ start: end - header.length, end, word: '0', hidden: false });
    }
  }

  for (let i = 0, directive = 0; i < tokens.length; ) {
    const { up, pair } = tokens[i]!;
    const block = up === NONE ? SCOPE : blocks.get(up);
    let next = i + 1;
    // None of these begins a declaration, so a directive right in front of it stands inside of one.
    begin = is(i, ';', '{', ',', '=', ':', ')') ? i - 1 : i;
    if (is(i, '}')) {
      const closed = blocks.get(pair);
      if (closed?.type) next = tail(i + 1, closed);
    } else if (block) next = block.enumerators ? enumerator(i) : declaration(i, block);
    // A group between two enumerators cuts nothing.
    if (!block?.enumerators) directive = cross(directive, next, up);
    i = Math.max(i + 1, next);
    for (let read = pending.pop(); read; read = pending.pop()) read();
  }
  tokens.forEach(({ kind: mark, up }, i) => {
    // The blocks of declarations are known, so this one stands in the body of a function.
    if (mark === '{' && is(up, '{') && !blocks.has(up)) statement(i);
  });
  directives.forEach(headers);

  edits.sort((a, b) => a.start - b.start);
  attributes.sort((a, b) => a.start - b.start);
  return {
    prepared: {
      parsed: rewrite(source, edits),
      shown: rewrite(source, edits.filter((edit) => edit.hidden)),
      attributes,
    },
    cut: groups.filter(isCut),
  };
}

/** The text without the directives of these groups and without the branches that are not followed. */
function follow(source: string, groups: readonly Group[]): string {
  const edits = groups.flatMap(({ branches, followed }): Edit[] => {
    const blanks = (start: number, end: number): Edit => ({ start, end, word: '', hidden: true });
    const { start } = branches[0]!.from;
    const { end } = branches.at(-1)!.to;
    return followed ? [blanks(start, followed.from.end), blanks(followed.to.start, end)] : [blanks(start, end)];
  });
  return rewrite(source, edits.sort((a, b) => a.start - b.start));
}

/** The source with every edit made: its word, if there is room for it on the line, then blanks. Line breaks stay. */
function rewrite(source: string, edits: readonly Edit[]): string {
  let result = '';
  let at = 0;
  for (const { start, end, word } of edits) {
    if (start < at) continue;
    const blanks = source.slice(start, end).replace(/[^\r\n]/g, ' ');
    const fits = blanks.startsWith(' '.repeat(word.length));
    result += source.slice(at, start) + (fits ? word + blanks.slice(word.length) : blanks);
    at = end;
  }
  return result + source.slice(at);
}
