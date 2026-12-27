use std::fmt;
use std::ops::{Add, Mul};

#[derive(Clone, Copy)]
pub struct Celsius(f64);

impl fmt::Display for Celsius {
    /// Short form for people.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:.1}", self.0)
    }
}

impl fmt::Debug for Celsius {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Celsius({})", self.0)
    }
}

impl From<f64> for Celsius {
    fn from(degrees: f64) -> Self {
        Celsius(degrees)
    }
}

impl From<i32> for Celsius {
    fn from(degrees: i32) -> Self {
        Celsius(f64::from(degrees))
    }
}

impl Add for Celsius {
    type Output = Celsius;

    fn add(self, other: Celsius) -> Celsius {
        Celsius(self.0 + other.0)
    }
}

impl Mul<f64> for Celsius {
    type Output = Celsius;

    fn mul(self, factor: f64) -> Celsius {
        Celsius(self.0 * factor)
    }
}
