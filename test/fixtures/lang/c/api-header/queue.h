/* SPDX-License-Identifier: MIT */
#ifndef QUEUE_H
#define QUEUE_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Slots of a queue created without a size. */
#define QUEUE_DEFAULT_SLOTS 64

/** A bounded queue of pointers. The layout is private to queue.c. */
struct queue;

/** Position of a reader inside a queue. */
typedef struct queue_cursor queue_cursor_t;

/** Called for every item left in a queue when it is freed. */
typedef void (*queue_free_fn)(void *item, void *context);

/** Items pushed since the program started. */
extern unsigned long queue_total_pushed;

/**
 * Create a queue.
 *
 * Returns NULL when there is no memory.
 */
struct queue *queue_new(size_t slots, queue_free_fn free_item);

/* This comment is not directly above the declaration. */

void queue_free(struct queue *q);

int queue_push(struct queue *q, void *item), queue_pop(struct queue *q, void **item);

/** Report a broken queue and stop. */
void queue_panic(const char *fmt, ...)
    __attribute__((noreturn, format(printf, 1, 2)));

/* Only in debug builds. */
#ifdef QUEUE_DEBUG
void queue_dump(const struct queue *q);
#endif

#ifdef __cplusplus
}
#endif

#endif /* QUEUE_H */
