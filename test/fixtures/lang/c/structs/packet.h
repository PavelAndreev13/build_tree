#ifndef PACKET_H
#define PACKET_H

/** Header of a packet as it goes over the wire. */
struct __attribute__((packed)) packet_header {
    unsigned int version : 4; ///< protocol version,
                              ///< never zero
    unsigned int urgent : 1;
    unsigned int : 3;
    /** One of the PACKET_ values. */
    unsigned char kind;
#define PACKET_PING 1
#define PACKET_DATA 2
    unsigned short length;
};

/* A packet with its route. */
struct packet {
    struct packet_header header;
    union {
        unsigned char bytes[64];
        struct {
            int code;
            int detail; /* zero when unknown */
        };
    };
    struct {
        int x;
        int y;
    } origin;
    struct packet_trailer {
        unsigned int crc;
    } trailer;
    enum { ROUTE_LOCAL, ROUTE_REMOTE } via;
    int (*on_receive)(struct packet *self, int flags);
    const char *const label;
#ifdef PACKET_TRACE
    unsigned long trace_id;
#endif
    int timeout __attribute__((deprecated));
    _Alignas(8) unsigned char payload[];
};

union word { int number; float real; };

/** Colors of the status light. */
enum color {
    /** Something failed. */
    COLOR_RED,
    COLOR_GREEN = 2,
#ifdef PACKET_BLUE
    COLOR_BLUE,
#endif
};

enum opcode : int { OP_READ, OP_WRITE };

enum {
    /** Longest route. */
    MAX_HOPS = 32,
    MAX_ROUTES = MAX_HOPS * 2
};

_Static_assert(sizeof(struct packet_header) == 4, "header is four bytes");

#endif
