//! Browser boundary. Two calls, JSON in and JSON out, no state and no input or output of
//! any other kind.

use wasm_bindgen::prelude::*;

/// Computes every form, worksheet and warning for one return.
#[wasm_bindgen]
pub fn evaluate(return_json: &str) -> String {
    taxvault_engine::evaluate_json(return_json)
}

/// Rule versions, figures and sources, for the "Where the numbers come from" page.
#[wasm_bindgen]
pub fn rule_sources() -> String {
    taxvault_engine::rule_sources_json()
}
