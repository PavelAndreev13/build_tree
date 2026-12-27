package server

import (
	"fmt"
	"net/http"
)

// ServeHTTP answers health checks.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	fmt.Fprintln(w, "ok")
}

func newMux(s *Server) *http.ServeMux {
	mux := http.NewServeMux()
	mux.Handle("/", s)
	return mux
}

// Len reports how many items are cached.
func (c Cache[K, V]) Len() int { return len(c.items) }

func (s Server) Addr() string {
	return s.addr
}

type Middleware struct {
	next http.Handler
}

func (c *Cache[K, V]) Put(
	key K,
	value V,
) {
	c.items[key] = value
}

func (m *Middleware) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	m.next.ServeHTTP(w, r)
}

func (*Server) Reset() {}
