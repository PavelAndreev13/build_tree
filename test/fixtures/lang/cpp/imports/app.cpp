// Entry point of the demo server.
#include "app.h"

#include <chrono>
#include <memory>  // std::unique_ptr
#include <sys/types.h>

#include "../net/socket.hpp"
# include "log.h"

#define LOCAL_CONFIG "config/local.h"
#include LOCAL_CONFIG

#if defined(_WIN32)
#include <winsock2.h>
#include "platform/win32.h"
#else
#include "platform/posix.h"
#endif

extern "C" {
#include "legacy/codec.h"
}

using namespace std::chrono_literals;
using std::unique_ptr;
namespace chr = std::chrono;

namespace app {

// Registers every command listed in commands.def.
void register_commands(Registry& registry) {
#define COMMAND(name) registry.add(#name);
#include "commands.def"
#undef COMMAND
}

}  // namespace app

#include "app.inl"
