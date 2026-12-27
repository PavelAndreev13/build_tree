use std::fmt;
use std::ops::Index;

/// A last-in, first-out list.
#[derive(Clone)]
pub struct Stack<T> {
    items: Vec<T>,
}

impl<T> Stack<T> {
    pub const DEFAULT_CAPACITY: usize = 16;

    pub fn new() -> Self {
        Self { items: Vec::with_capacity(Self::DEFAULT_CAPACITY) }
    }

    /// Adds a value on top.
    #[inline]
    pub fn push(&mut self, value: T) {
        fn is_full(len: usize, capacity: usize) -> bool {
            len == capacity
        }
        if is_full(self.items.len(), self.items.capacity()) {
            self.items.reserve(Self::DEFAULT_CAPACITY);
        }
        self.items.push(value);
    }
}

// Read-only access.
impl<T> Stack<T> {
    pub fn len(&self) -> usize {
        self.items.len()
    }
}

impl<T: fmt::Display> fmt::Display for Stack<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for item in &self.items {
            writeln!(f, "{}", item)?;
        }
        Ok(())
    }
}

impl<T> Index<usize> for Stack<T> {
    type Output = T;

    fn index(&self, at: usize) -> &Self::Output {
        &self.items[at]
    }
}

impl<'a, T> IntoIterator for &'a Stack<T> {
    type Item = &'a T;
    type IntoIter = std::slice::Iter<'a, T>;

    fn into_iter(self) -> Self::IntoIter {
        self.items.iter()
    }
}

#[cfg(feature = "sync")]
unsafe impl<T: Send> Sync for Stack<T> {}
