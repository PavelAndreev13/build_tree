use std::fmt::{self, Debug, Display};

/// Something that is stored under a key.
pub trait Entity: Debug + Send + 'static {
    /// Type of the key.
    type Key: Clone + Eq;
    type Row<'a>
    where
        Self: 'a;

    const TABLE: &'static str;
    const VERSION: u32 = 1;

    fn key(&self) -> Self::Key;

    /// Name shown to a person.
    fn label(&self) -> String {
        format!("{}@{}", Self::TABLE, Self::VERSION)
    }

    fn load(key: &Self::Key) -> Option<Self>
    where
        Self: Sized;
}

/// # Safety
/// The type must be valid when every byte is zero.
pub unsafe trait Zeroed {}

pub trait Visitor<T>: fmt::Write + for<'a> Fn(&'a T) -> bool {
    fn visit(&mut self, node: &T);
}

pub trait Describe {
    fn describe(&self) -> String;
}

impl<T: Display + ?Sized> Describe for T {
    fn describe(&self) -> String {
        self.to_string()
    }
}

pub trait Plugin {
    fn name(&self) -> &str;
}

impl dyn Plugin {
    pub fn is_builtin(&self) -> bool {
        self.name().starts_with("core.")
    }
}

impl Debug for dyn Plugin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.name())
    }
}
