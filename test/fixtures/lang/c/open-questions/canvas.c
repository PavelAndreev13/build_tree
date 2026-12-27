/* The literal result of the rules where a question is still open. */

/** A figure on the canvas. */
typedef struct shape {
    int width, height;
    unsigned int visible : 1, filled : 1;
} shape;

/** The drawing surface. */
typedef struct canvas canvas;

struct canvas {
    shape *shapes;
    int count;
};

/* Opaque, declared twice. */
struct brush;
typedef struct brush brush;

int canvas_count(const canvas *c);
#define canvas_count(c) ((c)->count)

extern int redraws;
int redraws;

int area();

int area(width, height)
    int width, height;
{
    return width * height;
}

void present(void);

#ifdef _WIN32
void present(void)
{
    redraws += 2;
}
#else
void present(void)
{
    redraws++;
}
#endif

int blit(const canvas *, int);

#ifdef _WIN32
int blit(const canvas *c, int device) { return device + c->count; }
#else
int blit(const canvas *c, int fd) { return fd - c->count; }
#endif

/* Position of the cursor. */
static int column, row;

int move(int dx /* columns */, int dy /* rows */)
{
    return (column += dx) + (row += dy);
}
