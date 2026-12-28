//! Input model for a TaxVault return: what the person tells us, and nothing more.
//!
//! The model deliberately has no field for a Social Security number, a street address
//! or a bank account. Those are typed on the last screen of the web app, go straight
//! onto the forms, and never reach this engine or a saved file.

mod amount;
mod date;
pub mod facts;

pub use amount::{dollars, money, pos, round_dollar, Amt};
pub use date::DateYmd;
pub use facts::*;
pub use rust_decimal::Decimal;
