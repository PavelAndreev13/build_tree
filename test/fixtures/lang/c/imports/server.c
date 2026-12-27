/*
 * Command server: every way a C file names another file.
 */

#include <stdio.h>
#include <sys/types.h>
#include "server.h"
#include "net/socket.h"
#include "../common/log.h"
#  include <limits.h> /* spaces after the hash change nothing */

#ifdef _WIN32
#include <winsock2.h>
#else
#include <unistd.h>
#endif

#ifdef HAVE_CONFIG_H
#include CONFIG_HEADER
#endif
#include PLATFORM_HEADER(socket)

#ifdef USE_GNULIB
#include_next <stdlib.h>
#endif

#define COMMAND(name, help) int run_##name(int client);
#include "commands.def"
#undef COMMAND

/* Run one command by its number. */
int dispatch(int id, int client)
{
    int seen = 0;
#define COMMAND(name, help) if (id == seen++) return run_##name(client);
#include "commands.def"
#undef COMMAND
    return -1;
}
