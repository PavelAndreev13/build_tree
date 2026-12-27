//! Parser of the query language.

use std::str::Chars;

/// Tokens and the rules that produce them.
pub mod token {
    use std::fmt::{self, Display};

    #[derive(Debug)]
    pub enum Token {
        Number(u32),
        End,
    }

    pub(super) mod rules {
        use super::Token;
        use super::super::Parser;

        // A plain comment is documentation too.
        pub(in crate::parser) const MAX_DIGITS: usize = 8;

        pub fn end(_parser: &Parser) -> Token {
            Token::End
        }
    }

    mod table;
}

// This comment is separated by an empty line.

pub mod codes {
    //! Exit codes of the command line.
    pub const OK: i32 = 0;
    pub const FAILED: i32 = 1;
}

/**
 * Turns text into tokens.
 */
pub struct Parser<'a> {
    chars: Chars<'a>, // what is left of the text
    line: u32,
    /** Column, counted from one. */
    column: u32,
}

#[allow(dead_code)]
impl<'a> Parser<'a> {
    #[doc = "An attribute, not a comment."]
    pub fn new(text: &'a str) -> Self {
        Parser { chars: text.chars(), line: 1, column: 1 }
    }

    /// Reads the next token.
    ///
    /// Returns `Token::End` when the text is over.
    // Called in a loop.
    pub fn next(&mut self) -> token::Token {
        token::rules::end(self)
    }
}

#[cfg(test)]
mod tests {
    use super::token::{self, Token};
    use super::*;

    #[test]
    fn empty_text_has_no_tokens() {
        assert!(matches!(Parser::new("").next(), Token::End));
    }
}
