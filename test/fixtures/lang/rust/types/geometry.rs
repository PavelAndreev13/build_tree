//! Geometry primitives shared by the renderer.

use std::marker::PhantomData;

/// A point on the plane.
#[derive(Debug, Clone, Copy, PartialEq)]
#[repr(C)]
pub struct Point {
    /// Distance from the left edge.
    pub x: f64,
    #[doc(hidden)]
    pub y: f64,
    pub(crate) tag: Option<&'static str>,
}

pub struct Size { pub width: u32, pub height: u32 }

/// Length in meters.
pub struct Meters(pub f64);

struct Marker;

pub struct Handle<T>
where
    T: Copy,
{
    raw: u64,
    marker: PhantomData<T>,
}

#[derive(Debug, Default)]
pub enum Shape {
    #[default]
    Empty,
    Circle { center: Point, radius: f64 },
    Polygon(Vec<Point>),
    /// Axis-aligned.
    Rect {
        min: Point,
        max: Point,
    },
}

#[repr(u8)]
enum Color {
    Red = 1,
    Green = 1 << 1,
}

#[repr(C)]
pub union Bits {
    pub int: u32,
    pub float: f32,
}

pub type Outline<'a> = &'a [Point];

/// Where every drawing starts.
pub const ORIGIN: Point = Point { x: 0.0, y: 0.0, tag: None };
pub static NAMES: [&str; 2] = [
    "point",
    "shape",
];
static mut COUNTER: u64 = 0;

const _: () = assert!(std::mem::size_of::<Bits>() == 4);
