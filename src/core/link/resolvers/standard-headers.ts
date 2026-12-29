/** The headers of the C standard, up to C23. Those of POSIX and of the operating systems are not among them. */
export const C_HEADERS: ReadonlySet<string> = new Set([
  'assert.h', 'complex.h', 'ctype.h', 'errno.h', 'fenv.h', 'float.h', 'inttypes.h', 'iso646.h', 'limits.h', 'locale.h', 'math.h',
  'setjmp.h', 'signal.h', 'stdalign.h', 'stdarg.h', 'stdatomic.h', 'stdbit.h', 'stdbool.h', 'stdckdint.h', 'stddef.h', 'stdint.h',
  'stdio.h', 'stdlib.h', 'stdnoreturn.h', 'string.h', 'tgmath.h', 'threads.h', 'time.h', 'uchar.h', 'wchar.h', 'wctype.h',
]);

/** The headers of the C++ standard, up to C++26 and with those that later editions removed, and the C headers it takes over. */
export const CPP_HEADERS: ReadonlySet<string> = new Set([
  ...C_HEADERS,
  'algorithm', 'any', 'array', 'atomic', 'barrier', 'bit', 'bitset', 'charconv', 'chrono', 'codecvt', 'compare', 'complex',
  'concepts', 'condition_variable', 'contracts', 'coroutine', 'debugging', 'deque', 'exception', 'execution', 'expected',
  'filesystem', 'flat_map', 'flat_set', 'format', 'forward_list', 'fstream', 'functional', 'future', 'generator', 'hazard_pointer',
  'hive', 'initializer_list', 'inplace_vector', 'iomanip', 'ios', 'iosfwd', 'iostream', 'istream', 'iterator', 'latch', 'limits',
  'linalg', 'list', 'locale', 'map', 'mdspan', 'memory', 'memory_resource', 'meta', 'mutex', 'new', 'numbers', 'numeric',
  'optional', 'ostream', 'print', 'queue', 'random', 'ranges', 'ratio', 'rcu', 'regex', 'scoped_allocator', 'semaphore', 'set',
  'shared_mutex', 'simd', 'source_location', 'span', 'spanstream', 'sstream', 'stack', 'stacktrace', 'stdexcept', 'stdfloat',
  'stop_token', 'streambuf', 'string', 'string_view', 'strstream', 'syncstream', 'system_error', 'text_encoding', 'thread',
  'tuple', 'type_traits', 'typeindex', 'typeinfo', 'unordered_map', 'unordered_set', 'utility', 'valarray', 'variant', 'vector',
  'version',
  'cassert', 'ccomplex', 'cctype', 'cerrno', 'cfenv', 'cfloat', 'cinttypes', 'ciso646', 'climits', 'clocale', 'cmath', 'csetjmp',
  'csignal', 'cstdalign', 'cstdarg', 'cstdbool', 'cstddef', 'cstdint', 'cstdio', 'cstdlib', 'cstring', 'ctgmath', 'ctime',
  'cuchar', 'cwchar', 'cwctype',
]);
