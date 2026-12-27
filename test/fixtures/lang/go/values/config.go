package config

import (
	"errors"
	"time"
)

type Level int

// Log levels, lowest first.
const (
	// Debug is the most verbose level.
	Debug Level = iota
	Info
	Warn // recoverable
	Error
)

// DefaultPort is used when PORT is unset.
const DefaultPort = 8080

const minWorkers, maxWorkers int = 1, 64

var ErrMissing = errors.New("config: missing value")

var (
	host, port string

	// timeouts per operation.
	timeouts = map[string]time.Duration{
		"dial": time.Second,
		"read": 5 * time.Second,
	}

	current = struct {
		Name  string
		Level Level
	}{Name: "dev", Level: Debug}
)

var normalize = func(level Level) Level {
	const floor = Debug
	var result = level
	if result < floor {
		result = floor
	}
	return result
}

var hits, misses = counters()

var registry map[string]Level

func counters() (int, int) { return 0, 0 }
