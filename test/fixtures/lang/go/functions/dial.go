package netutil

import (
	"context"
	"net"
	"time"
)

// Dial opens a TCP connection with retries.
// The context bounds all attempts together.
func Dial(
	ctx context.Context,
	addr string, // host:port
	/* at least one */ attempts int,
) (conn net.Conn, err error) {
	var d net.Dialer
	for i := 0; i < attempts; i++ {
		if conn, err = d.DialContext(ctx, "tcp", addr); err == nil {
			break
		}
		time.Sleep(backoff(i))
	}
	return
}

// This note is about the file, not about backoff.

func backoff(attempt int) time.Duration {
	const base = 50 * time.Millisecond
	type step struct{ n int }
	var s = step{n: attempt}
	double := func(d time.Duration) time.Duration { return d * 2 }
	out := base
	for range s.n {
		out = double(out)
	}
	return out
}

/* Map applies f to every element. */
func Map[T, U any](in []T, f func(T) U) (out []U) {
	for _, v := range in {
		out = append(out, f(v))
	}
	return
}

func Clamp(v /* value */, lo, hi int) int { return max(lo, min(v, hi)) }

func Notify(v interface{}) <-chan struct{} /* closed at once */ {
	ch := make(chan struct{})
	close(ch)
	return ch
}

func nanotime() int64

func Listen(ctx context.Context, network, address, zone string, maxBacklog int, keepAlive time.Duration, control func(fd uintptr) error, onAccept func(net.Conn), onError func(error), onClose func() error) (net.Listener, func() error, error) {
	return nil, nil, nil
}

func Relay(
	ctx context.Context,
	source, target net.Conn,
	bufferSize, maxChunks int,
	idleTimeout, totalTimeout time.Duration,
	progress func(written int64),
	done chan<- struct{}, // closed by Relay
) (sent int64, received int64, failure error, closed bool, reason string) {
	return
}
