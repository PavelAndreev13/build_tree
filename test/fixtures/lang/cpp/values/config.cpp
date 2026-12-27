#include "config.hpp"

// Colors of the status line.
enum Color { Red, Green = 4, Blue };

enum {
    kMinPort = 1024,
    kMaxPort = 65535
};

using Id = std::uint64_t;
typedef unsigned long Ticks;
typedef unsigned char byte_t, *byte_ptr;
typedef int (*Compare)(const void* a, const void* b);

//! A point as C code sees it.
typedef struct {
    int x;
    int y;
} Point;

typedef struct Node {
    struct Node* next;
    int value;
} Node;

union Value {
    std::int64_t number;
    double real;
};

struct Options {
    bool verbose;
} defaults, *current;

extern int verbosity;
int verbosity = 0;

static const char* const kNames[] = {
    "host",
    "port",
};
constexpr double kPi{3.14159};
int width = 80, *cursor, grid[4][2];
std::string prefix("app");
void (*exit_hook)(int) = nullptr;
const auto square = [](int n) {
    int result = n * n;
    return result;
};
auto [first, second] = split(prefix);
struct { int rows, columns; } screen;

extern "C" {
// Loads the file; returns 0 on success.
int config_load(const char* path);
extern const char* config_error;
}

extern "C" int config_version(void);
