//! `Draw` for types that are declared in other files.

use crate::geometry::Point;
use crate::render::{Canvas, Draw};

/// Helpers used only while drawing.
impl Point {
    fn offset(&self, dx: f64) -> Point {
        Point { x: self.x + dx, ..*self }
    }
}

impl Draw for Point {
    const LAYER: u8 = 1;

    fn draw(&self, canvas: &mut Canvas) {
        canvas.dot(self.offset(0.5));
    }
}

impl Draw for crate::geometry::Meters {
    const LAYER: u8 = 2;

    fn draw(&self, canvas: &mut Canvas) {
        canvas.ruler(self.0);
    }
}

impl<T: Draw + ?Sized> Draw for Box<T> {
    const LAYER: u8 = T::LAYER;

    fn draw(&self, canvas: &mut Canvas) {
        (**self).draw(canvas);
    }
}

impl Draw for [f64] {
    const LAYER: u8 = 3;

    fn draw(&self, canvas: &mut Canvas) {
        canvas.polyline(self);
    }
}

impl Draw for (f64, f64) {
    const LAYER: u8 = 4;

    fn draw(&self, canvas: &mut Canvas) {
        canvas.segment(self.0, self.1);
    }
}

impl Draw for &str {
    const LAYER: u8 = 5;

    fn draw(&self, canvas: &mut Canvas) {
        canvas.text(self);
    }
}
