package com.acme.http;

import java.net.URI;
import java.time.Duration;
import java.util.Objects;

/** One HTTP request. */
public record Request(URI target, String method) {

  public URI target() {
    return target.normalize();
  }

  /** Where a request goes. */
  interface Route {
    Route resolve(URI other);

    /** Same as resolving a parsed address. */
    default Route resolve(String other) {
      return resolve(URI.create(other));
    }
  }

  abstract static class Channel {
    /** Sends a part of the buffer. */
    protected abstract void send(byte[] buffer, int from, int to);

    public void send(byte[] buffer) {
      send(buffer, 0, buffer.length);
    }
  }

  static class Builder {
    /** Host name without a port. */
    private String host;
    private Duration timeout = Duration.ofSeconds(10);
    private boolean secure;

    Builder host(String host) {
      this.host = Objects.requireNonNull(host);
      return this;
    }

    Builder timeout(Duration timeout) {
      this.timeout = timeout;
      return this;
    }

    boolean secure() {
      return secure;
    }

    Builder secure(boolean secure) {
      this.secure = secure;
      return this;
    }
  }
}
