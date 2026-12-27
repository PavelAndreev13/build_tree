package geometry

import (
	"fmt"
	"io"
	"sync"
)

// Point is a position on the plane.
//
// The zero value is the origin.
type Point struct {
	X, Y float64
}

// Label is drawn next to a shape.
type Label struct {
	Text string `json:"text"`
}

type Shape struct {
	Point
	*Label
	sync.Mutex
	*io.SectionReader

	// Name identifies the shape.
	Name    string `json:"name,omitempty"`
	visible bool   // toggled by Hide
	parent  *Shape
	OnMove  func(
		from, to Point,
	) error
}

// Move shifts the shape by the given offset.
func (s *Shape) Move(dx, dy float64) {
	type delta struct {
		dx, dy float64
	}
	d := delta{dx, dy}
	s.X += d.dx
	s.Y += d.dy
}

// String implements fmt.Stringer.
func (p Point) String() string {
	return fmt.Sprintf("(%g, %g)", p.X, p.Y)
}

func (Point) Dimensions() int { return 2 }

type Empty struct{}
