#include <stdarg.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
/*
 * Length of a string,
 * at most limit.
 */
size_t str_length(const char *s, size_t limit)
{
    static int calls = 0;
    struct cursor { const char *at; } cursor = { s };
    typedef unsigned char byte;
    enum { STEP = 1 };
#define AT_END(c) (*(c).at == '\0')
    int str_compare(const char *, const char *);
    calls++;
    while (limit-- > 0 && !AT_END(cursor)) cursor.at += STEP;
    return (size_t)((const byte *)cursor.at - (const byte *)s);
}

// Whether c separates words.
// Only ASCII is known.
static inline int is_space(int c) { return c == ' ' || c == '\t'; }

/* Sum of all bytes, written before C89. */
int checksum(data, size)
    const char *data;
    int size;
{
    int sum = 0;
    while (size-- > 0) sum += *data++;
    return sum;
}

/** Print the message and exit. */
__attribute__((noreturn, format(printf, 1, 2)))
static void die(const char *fmt, ...)
{
    va_list args;
    va_start(args, fmt);
    vfprintf(stderr, fmt, args);
    exit(1);
}

/* Compare two strings. */
// NOLINTNEXTLINE(readability-identifier-length)
int str_compare(/* in */ const char *a, // the left side
                const char   *b)
{
    while (*a && *a == *b) a++, b++;
    return *a - *b;
}

int (str_abs)(int value) { return value < 0 ? -value : value; }

static void (*handler)(int);

void (*set_handler(int code, void (*next)(int)))(int)
{
    void (*old)(int) = handler;
    if (code) handler = next; else die("code %d", code);
    return old;
}

[[nodiscard]] char *str_format_table(char *out, size_t out_size,
    const char *const *column_names, const int *column_widths, size_t column_count,
    const char *const *cell_values, size_t row_count, const char *column_separator,
    const char *row_separator, int (*measure)(const char *text))
{
    (void)column_names; (void)column_widths; (void)column_count; (void)cell_values;
    (void)row_count; (void)column_separator; (void)row_separator; (void)measure;
    return out_size ? out : NULL;
}
