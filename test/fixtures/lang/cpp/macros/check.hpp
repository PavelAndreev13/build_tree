#ifndef APP_CHECK_HPP
#define APP_CHECK_HPP

#include <cstdio>

#define CHECK_ENABLED

/* Longest message that is printed whole. */
#define CHECK_LIMIT 256

#ifdef __GNUC__
#define CHECK_LIKELY(x) __builtin_expect(!!(x), 1)
#else
#define CHECK_LIKELY(x) (x)
#endif

// Aborts with a message
// when the condition does not hold.
#define CHECK(condition) do { \
        if (!CHECK_LIKELY(condition)) fail(__FILE__, __LINE__); \
    } while (false)

#define CHECK_EQ(a, b) \
    CHECK((a) == (b))

#define CASE(name) static void name()

/// Reports the failed check and stops the program.
[[noreturn]]
void fail(const char* file, int line);

/*! Prints a formatted message. */
__attribute__((cold)) void report(const char* format, ...);

// This remark belongs to nothing.

struct alignas(16) Frame {
    [[maybe_unused]] void* caller;  // set by the profiler
    int depth;
};

inline int clamp(int value,  // may be negative
                 int low /* inclusive */ = 0,
                 int high = CHECK_LIMIT) {
#define CLAMP_LOW(v) ((v) < low ? low : (v))
    struct Range { int low, high; } range{low, high};
    const int raised = CLAMP_LOW(value);
#undef CLAMP_LOW
    return raised > range.high ? range.high : raised;
}

static_assert(sizeof(void*) >= 4, "unsupported platform");

CASE(clamps_low_values) {
    CHECK_EQ(clamp(-1), 0);
}

#endif  // APP_CHECK_HPP
