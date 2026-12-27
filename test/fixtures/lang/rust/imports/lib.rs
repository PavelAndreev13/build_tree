//! Crate root: every form of import.
#![warn(missing_docs)]

extern crate alloc;
#[macro_use]
extern crate log as logging;

#[macro_use]
mod macros;
/// Storage.
pub mod store;
#[cfg(unix)]
#[path = "sys/unix.rs"]
mod sys;
#[cfg(windows)]
#[path = "sys/windows.rs"]
mod sys;
mod r#async;

use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::{self, Read, Write as IoWrite};
use ::serde::Serialize;
use anyhow;
use serde_json as json;
use crate::store::{
    cache::{Cache, Entry as CacheEntry},
    index::*,
    Store,
};
use self::sys::Handle;
use {alloc::vec, core::mem as memory};
use macros::*;

pub use store::Config;
pub(crate) use crate::store::Error as StoreError;
pub use store::prelude::*;

include!("generated/tables.rs");

/// Opens the default store.
pub fn open(path: &str) -> io::Result<Store> {
    use std::fs::File;
    let _file = File::open(path)?;
    Ok(Store::default())
}
