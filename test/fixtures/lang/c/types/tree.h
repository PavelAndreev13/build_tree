/* Every form of typedef, and types that are only declared. */

typedef unsigned char uint8_t;
typedef unsigned long ticks_t, *ticks_ptr;
typedef char name_buf[32];

struct tree_node;

/** Order of two keys: negative, zero or positive. */
typedef int (*compare_fn)(const void *, const void *);
typedef void visit_fn(struct tree_node *node,
                      void *context);

/** A node of the index tree. */
typedef struct tree_node {
    struct tree_node *left, *right;
    const char *key;
} tree_node_t, *tree_ptr;

/** A point on the screen. */
typedef struct {
    int x;
    int y;
} point_t;

typedef struct {
    point_t min, max;
} box_t, *box_ptr;

/** Sort order of a query. */
typedef enum {
    SORT_NONE,
    SORT_ASCENDING = 1, /* smallest first */
    SORT_DESCENDING
} sort_order;

typedef enum level { LEVEL_HIGH, LEVEL_LOW } level_t;

typedef union {
    long number;
    double real;
} *value_ref;

/* Opaque: the layout is in tree.c. */
typedef struct tree_index tree_index_t;
typedef const struct tree_index *tree_index_ref;
union tree_cell;
