#ifndef CHECK_H
#define CHECK_H

/** Version of this header. */
#define CHECK_VERSION 3
#define CHECK_NAME "check" /* shown in every report */
#define CHECK_ENABLED

/* Report a failed condition. */
void check_failed(const char *file, int line, const char *text);

/**
 * Stop unless the condition holds.
 */
#define CHECK(cond) \
    do { \
        if (!(cond)) \
            check_failed(__FILE__, __LINE__, #cond); \
    } while (0)

#define CHECK_EQ(a, b) CHECK((a) == (b))

/* Print a message with the name of the library. */
// NOLINTNEXTLINE
#define CHECK_LOG(fmt, ...) \
    check_log(CHECK_NAME ": " fmt, \
              __VA_ARGS__)

#define CHECK_LONG_VALUE \
    (CHECK_VERSION * 1000)

#ifdef CHECK_QUIET
# define CHECK_NOTE(text)
#elif defined(CHECK_STRICT)
# define CHECK_STRICT_MODE 1
#endif

/* The comment above a conditional block documents nothing. */
#ifndef CHECK_DEPTH
#define CHECK_DEPTH 8
#endif

#define CHECK_EXPORT(name) extern int name##_exported
CHECK_EXPORT(check_failed);

#undef CHECK_LONG_VALUE
#pragma once
#endif
