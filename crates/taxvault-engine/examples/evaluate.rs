//! Reads one saved return per line on standard input and prints one result per line.
//! The comparison scripts in validation/ use it, and it is handy for debugging.
//!
//!     cargo run -q -p taxvault-engine --example evaluate < returns.jsonl

use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let line = line.expect("standard input is readable");
        if !line.trim().is_empty() {
            println!("{}", taxvault_engine::evaluate_json(&line));
        }
    }
}
