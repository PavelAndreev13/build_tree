package codec

import "io"

// Frame is padded to keep its hot field on a separate cache line.
type Frame struct {
	Size uint32
	_    [48]byte
	Seq  uint32
	_    [251]byte
	_    [3]byte
}

type nopCodec struct{}

var _ io.Reader = (*nopCodec)(nil)
var _ io.Writer = (*nopCodec)(nil)

var registry = map[string]int{}

// Text formats register first.
func init() {
	registry["json"] = 1
}

func (nopCodec) Read(p []byte) (int, error) { return 0, io.EOF }

func (nopCodec) Write(p []byte) (int, error) { return len(p), nil }

func init() {
	registry["gob"] = 2
}
