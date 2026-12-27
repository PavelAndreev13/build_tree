extern int verbose;
int exit_code;

static int retries = 3, *retry_cursor, waits[4] = {
    1, 2, 4, 8
};

const double ratio = 1.5;
static const char *program_name = "server"; /* the pointer may change */
static char *const banner = "ready";
const int highest = 9, lowest = 1;

/* Names of the log levels. */
static const char *const level_names[] = {
    "debug",
    "error",
};

static int (*on_error)(int code) = 0;
static int (*const handlers[])(int code) = { 0, 0 };

static struct {
    int width;
    int height;
} screen = { 80, 24 };

static struct limits {
    int files;
    int sockets;
} defaults = {
    .files = 64,
    .sockets = 16,
};

struct limits *current = &defaults;

static enum { STATE_BUSY, STATE_IDLE } worker = STATE_IDLE;

struct pair { int first, second; } origin, *selected;

__attribute__((unused))
static volatile int interrupted;

static __thread int depth;

int parse_config(const char *text), write_config(const char *path);
