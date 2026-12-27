/** Keep v between lo and hi. */
static int clamp(int v, int lo, int hi);
static int open_log(const char *);
extern int log_limit;
int log_count;
int log_count;

#ifdef _WIN32
#define PATH_SEPARATOR '\\'
#define TRACE(fmt) trace(fmt)
/** Mutual exclusion. */
struct lock {
    void *handle;
    int held;
};
#else
#define PATH_SEPARATOR '/'
#define TRACE(fmt, ...) trace(fmt, __VA_ARGS__)
struct lock {
    int handle;
    int held;
    int owner;
};
#endif

/* Milliseconds since start. */
#ifdef _WIN32
__declspec(dllexport) long now_ms(void)
{
    return 0;
}
#else
long now_ms(void)
{
    return 1;
}
#endif

#ifdef _WIN32
int close_socket(void *socket)
{
    return socket ? 0 : -1;
}
#else
/* POSIX sockets are plain descriptors. */
int close_socket(int fd)
{
    return fd >= 0 ? 0 : -1;
}
#endif

struct timer {
    long due;
};

/* Start the timer: the tag and the function have different name spaces. */
void timer(struct timer *t)
{
    t->due = now_ms() + clamp(log_limit, 0, 10);
}

static int clamp(int v, int lo, int hi)
{
    return v < lo ? lo : v > hi ? hi : v;
}

static int open_log(const char *path)
{
    return path ? log_count++ : -1;
}

int log_limit = 100;
int reset(void) { return open_log(0) + PATH_SEPARATOR; }
extern int reset(void);
