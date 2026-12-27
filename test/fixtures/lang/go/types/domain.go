package domain

import "time"

// ID is an opaque identifier.
type ID = string

type Celsius float64

// Fahrenheit converts to the imperial scale.
func (c Celsius) Fahrenheit() float64 { return float64(c)*9/5 + 32 }

// Shared shapes of the scheduler.
type (
	Queue []Job

	// Job is one unit of work.
	Job struct {
		ID    ID
		RunAt time.Time
	}

	Handler func(
		job Job, // never nil
	) error

	// Runner executes jobs.
	Runner interface {
		Run(Job) error
	}

	Clock = func() time.Time
)

func (q Queue) Len() int { return len(q) }

type List[T any] struct {
	items []T
}

type StringList = List[string]

// Push appends one item.
func (l *List[T]) Push(v T) {
	l.items = append(l.items, v)
}

func (l List[_]) Len() int { return len(l.items) }
