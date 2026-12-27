package store

import (
	"context"
	"fmt"
	"io"
)

/* Reader loads records. */
type Reader interface {
	// Get returns one record by key.
	Get(ctx context.Context, key string) (Record, error)
	List(
		ctx context.Context,
		prefix string, // empty matches all
	) ([]Record, error)
}

// Store is a Reader that can also write.
type Store interface {
	Reader
	io.Closer
	fmt.Stringer

	/*
		Put saves a record.
		It overwrites silently.
	*/
	Put(ctx context.Context, r Record) error
}

type Iterator[T any] interface {
	Next() (T, bool)
}

// Cursor walks records in key order.
type Cursor interface {
	Iterator[Record]
	Seek(key string) bool // false past the end
	Reset()
}

type Record struct {
	Key   string
	Value []byte
}
