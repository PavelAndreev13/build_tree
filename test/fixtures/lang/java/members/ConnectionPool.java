package com.acme.net;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Supplier;

// Keeps open connections
// and hands them out again.
public class ConnectionPool implements AutoCloseable {
  private static final Map<String, Integer> LIMITS;

  static {
    record Limit(String host, int value) {}
    class Loader { int read() { return 8; } }
    LIMITS = new TreeMap<>(Map.of("localhost", new Loader().read()));
  }

  private int active, idle = 1, waiting[] = {0};
  private final Object $lock = new Object[0]; // guards the counters
  protected volatile boolean closed;

  /// Creates a name for the next connection.
  @Deprecated(since = "2.0", forRemoval = true)
  protected final Supplier<String> naming = new Supplier<>() {
    private int next;

    @Override
    public String get() { return "conn-" + next++; }
  };

  {
    int spare = 2;
    idle += spare;
  }

  /**
   *
   * Opens the pool. {@code size} may be zero.
   *
   * @param size connections to open at once
   */
  public ConnectionPool(int size) throws IOException {
    active = size;
  }

  /** Counts open connections. */
  // noinspection unused
  synchronized int total() {
    return active + idle + waiting[0];
  }

  // region Life cycle
  public native void reopen();

  /** Belongs to nothing: a blank line follows. */

  @Override
  @SuppressWarnings({"unchecked", "rawtypes"})
  public void close() {
    enum State { OPEN, DONE }
    interface Step { State run(); }
    class Drain implements Step {
      public State run() { return State.DONE; }
    }
    Step step = new Drain();
    closed = step.run() == State.DONE;
  }
  // endregion

  static class Queue {
    private final Deque<Runnable> jobs = new ArrayDeque<>();
  }
}
