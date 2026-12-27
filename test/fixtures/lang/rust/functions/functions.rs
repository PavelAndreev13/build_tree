use std::collections::HashMap;

pub const fn kib(n: u64) -> u64 {
    n * 1024
}

/// Reads one byte.
#[must_use]
#[inline(always)]
pub(crate) unsafe fn read_raw(ptr: *const u8) -> u8 { *ptr }

pub async fn fetch(url: &str) -> String { url.to_owned() }

pub extern "C" fn on_signal(code: i32) -> i32 { code }

fn configure(
    name: &str,
    // how many attempts are allowed
    retries: u32,
    #[allow(unused_variables)] verbose: bool,
) -> bool {
    const LIMIT: u32 = 5;
    struct Attempt { index: u32 }
    impl Attempt {
        fn next(&self) -> u32 { self.index + 1 }
    }
    fn allowed(n: u32) -> bool { n < LIMIT }
    let (first, _rest) = (Attempt { index: retries }, name.len());
    allowed(first.next())
}

pub fn merge_indexes<K, V, F>(
    primary: &HashMap<K, Vec<V>>,
    secondary: &HashMap<K, Vec<V>>,
    resolve_conflict: F,
    keep_empty_groups: bool,
) -> HashMap<K, Vec<V>>
where
    K: Clone + Eq + std::hash::Hash,
    V: Clone + PartialEq,
    F: Fn(&K, &[V], &[V]) -> Vec<V>,
{
    let mut merged = primary.clone();
    for (key, values) in secondary {
        let current = merged.remove(key).unwrap_or_default();
        let chosen = resolve_conflict(key, &current, values);
        if keep_empty_groups || !chosen.is_empty() { merged.insert(key.clone(), chosen); }
    }
    merged
}

pub fn r#match(text: &str) -> bool { !text.is_empty() }

pub static NEXT: fn(i32) -> i32 = |x| x + 1;

/// Declares a getter that returns a constant.
#[macro_export]
macro_rules! getter {
    ($name:ident, $value:expr) => {
        pub fn $name() -> u32 { $value }
    };
}

getter!(answer, 42);

thread_local! {
    static DEPTH: std::cell::Cell<u32> = std::cell::Cell::new(0);
}

#[link(name = "m")]
extern "C" {
    /// Cosine from the C library.
    pub fn cos(x: f64) -> f64;
    static signgam: i32;
    fn printf(format: *const i8, ...) -> i32;
}
