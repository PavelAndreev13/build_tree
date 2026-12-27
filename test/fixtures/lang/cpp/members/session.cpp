#include "session.hpp"

#include <cstdio>
#include <utility>

namespace net {
namespace {

constexpr int kRetryLimit = 3;

// Writes one line to the log.
void trace(const char* message) {
    struct Guard {
        ~Guard() { std::fflush(stderr); }
    } guard;
    enum { kNewline = '\n' };
    int written = std::fprintf(stderr, "%s%c", message, kNewline);
    (void)written;
}

}  // namespace

struct Session::Impl {
    int socket = -1;
    char buffer[512];
};

int Session::opened = 0;

Session::Session(std::string host, int port)
    : host_(std::move(host)), port_(port), impl_(new Impl{}) {
    ++opened;
}

Session::~Session() = default;

/// Opens the connection.
bool Session::open() {
    auto ready = [this] { return impl_->socket >= 0; };
    for (int i = 0; i < kRetryLimit; ++i) {
        if (ready()) return true;
    }
    trace("cannot open the session");
    return false;
}

Session::operator bool() const {
    return impl_->socket >= 0;
}

char& Session::operator[](std::size_t index) { return impl_->buffer[index]; }

Session& net::Session::operator<<(const char* text) {
    trace(text);
    return *this;
}

// Delay between two attempts.
class Backoff {
    int delay_ = 1;

public:
    explicit Backoff(int delay);
    int next();
};

Backoff::Backoff(int delay) : delay_(delay) {}

int Backoff::next() {
    return delay_ *= 2;
}

}  // namespace net
