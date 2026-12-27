// Command report prints its first argument as JSON.
package main

import "errors"

import (
	"fmt"
	"os"

	j "encoding/json"
	// Registers the profiling handlers.
	_ "net/http/pprof"
	. "strings"

	"example.com/report/internal/render"
)

var errEmpty = errors.New("empty argument")

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		return errEmpty
	}
	out, err := j.Marshal(Fields(args[0]))
	if err != nil {
		return err
	}
	return render.Write(os.Stdout, ToUpper(string(out)))
}
