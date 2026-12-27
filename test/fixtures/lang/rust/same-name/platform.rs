use std::ffi::{c_int, c_void, CStr};

#[cfg(unix)]
pub struct Handle {
    fd: c_int,
}

#[cfg(windows)]
pub struct Handle {
    raw: *mut c_void,
}

#[cfg(unix)]
pub fn page_size() -> usize {
    4096
}

#[cfg(not(unix))]
pub fn page_size() -> usize {
    65536
}

extern "C" {
    #[cfg(unix)]
    fn getpid() -> c_int;
}

#[cfg(not(unix))]
unsafe extern "C" fn getpid() -> c_int {
    0
}

#[cfg(unix)]
pub fn exists(path: &CStr) -> bool {
    !path.to_bytes().is_empty()
}

#[cfg(windows)]
pub fn exists(path: &[u16]) -> bool {
    !path.is_empty()
}

macro_rules! trace {
    ($text:expr) => {
        trace($text)
    };
}

fn trace(text: &str) {
    eprintln!("{}", text);
}

pub mod flags {
    pub const READ: u32 = 1;
}

pub fn flags() -> u32 {
    flags::READ
}

pub struct Limits {
    depth: usize,
}

impl Limits {
    pub fn depth(&self) -> usize {
        self.depth.max(1)
    }

    pub fn set_depth(&mut self, depth: usize) {
        self.depth = depth;
    }
}
