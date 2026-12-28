//! A tax form as data. Calculations are written line by line in the order the official
//! form prints them, and every line keeps a sentence that says where its number came from.

use std::collections::HashMap;

use rust_decimal::Decimal;
use serde::Serialize;
use taxvault_core::{money, pos, round_dollar};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum Val {
    Money(Decimal),
    Text(String),
    Check(bool),
    Ratio(Decimal),
    Count(i64),
}

#[derive(Clone, Debug, Serialize)]
pub struct Line {
    pub id: String,
    pub label: String,
    #[serde(flatten)]
    pub val: Val,
    /// Plain-language account of how this line was reached.
    pub how: String,
    /// Lines on the same form that feed this one.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub from: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Form {
    /// Stable id, also the key of the official PDF and field map (`f1040`, `f8949`).
    pub id: String,
    /// Distinguishes copies, such as one Schedule C per business.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub copy: Option<String>,
    /// Belongs to the spouse on a joint return, so it carries the spouse's name and number.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub spouse: bool,
    pub name: String,
    pub title: String,
    /// Why this form is in the packet.
    pub why: String,
    pub attach: bool,
    /// Attachment sequence number printed on the form, used to order the packet.
    pub sequence: String,
    pub lines: Vec<Line>,
    /// Where each line is. Form 8949 can have tens of thousands of them.
    #[serde(skip)]
    places: HashMap<String, usize>,
}

impl Form {
    pub fn new(id: &str, name: &str, title: &str, sequence: &str) -> Self {
        Self {
            id: id.into(),
            copy: None,
            spouse: false,
            name: name.into(),
            title: title.into(),
            why: String::new(),
            attach: false,
            sequence: sequence.into(),
            lines: Vec::new(),
            places: HashMap::new(),
        }
    }

    pub fn attach_because(&mut self, why: impl Into<String>) {
        self.attach = true;
        if self.why.is_empty() {
            self.why = why.into();
        }
    }

    fn put(&mut self, id: &str, label: &str, val: Val, how: String, from: Vec<String>) {
        let line = Line { id: id.into(), label: label.into(), val, how, from };
        match self.places.get(id) {
            Some(place) => self.lines[*place] = line,
            None => {
                self.places.insert(id.into(), self.lines.len());
                self.lines.push(line);
            }
        }
    }

    fn val(&self, id: &str) -> Option<&Val> {
        self.places.get(id).map(|place| &self.lines[*place].val)
    }

    /// Whole-dollar line.
    pub fn set(&mut self, id: &str, label: &str, value: Decimal, how: impl Into<String>) -> Decimal {
        let value = round_dollar(value);
        self.put(id, label, Val::Money(value), how.into(), vec![]);
        value
    }

    /// Whole-dollar line that names the lines feeding it.
    pub fn set_from(&mut self, id: &str, label: &str, value: Decimal, from: &[&str], how: impl Into<String>) -> Decimal {
        let value = round_dollar(value);
        let from = from.iter().map(ToString::to_string).collect();
        self.put(id, label, Val::Money(value), how.into(), from);
        value
    }

    /// Line that keeps cents, used on Form 8949 and hourly or per-unit worksheets.
    pub fn exact(&mut self, id: &str, label: &str, value: Decimal, how: impl Into<String>) -> Decimal {
        let value = value.round_dp(2);
        self.put(id, label, Val::Money(value), how.into(), vec![]);
        value
    }

    pub fn ratio(&mut self, id: &str, label: &str, value: Decimal, how: impl Into<String>) -> Decimal {
        self.put(id, label, Val::Ratio(value), how.into(), vec![]);
        value
    }

    pub fn count(&mut self, id: &str, label: &str, value: i64, how: impl Into<String>) {
        self.put(id, label, Val::Count(value), how.into(), vec![]);
    }

    pub fn text(&mut self, id: &str, label: &str, value: impl Into<String>) {
        self.put(id, label, Val::Text(value.into()), String::new(), vec![]);
    }

    pub fn check(&mut self, id: &str, label: &str, value: bool) {
        self.put(id, label, Val::Check(value), String::new(), vec![]);
    }

    /// Adds lines of this form together.
    pub fn sum(&mut self, id: &str, label: &str, parts: &[&str]) -> Decimal {
        let total = parts.iter().map(|part| self.get(part)).sum();
        let how = self.describe_sum(parts);
        self.set_from(id, label, total, parts, how)
    }

    /// `a` minus `b`.
    pub fn minus(&mut self, id: &str, label: &str, a: &str, b: &str) -> Decimal {
        let (left, right) = (self.get(a), self.get(b));
        let how = format!("Line {a} ({}) minus line {b} ({})", money(left), money(right));
        self.set_from(id, label, left - right, &[a, b], how)
    }

    /// `a` minus `b`, but not below zero.
    pub fn minus_floor(&mut self, id: &str, label: &str, a: &str, b: &str) -> Decimal {
        let (left, right) = (self.get(a), self.get(b));
        let how = format!("Line {a} ({}) minus line {b} ({}), not less than zero", money(left), money(right));
        self.set_from(id, label, pos(left - right), &[a, b], how)
    }

    pub fn smaller(&mut self, id: &str, label: &str, a: &str, b: &str) -> Decimal {
        let (left, right) = (self.get(a), self.get(b));
        let how = format!("The smaller of line {a} ({}) and line {b} ({})", money(left), money(right));
        self.set_from(id, label, left.min(right), &[a, b], how)
    }

    pub fn larger(&mut self, id: &str, label: &str, a: &str, b: &str) -> Decimal {
        let (left, right) = (self.get(a), self.get(b));
        let how = format!("The larger of line {a} ({}) and line {b} ({})", money(left), money(right));
        self.set_from(id, label, left.max(right), &[a, b], how)
    }

    pub fn times(&mut self, id: &str, label: &str, a: &str, rate: Decimal) -> Decimal {
        let left = self.get(a);
        let how = format!("Line {a} ({}) times {}", money(left), percent(rate));
        self.set_from(id, label, left * rate, &[a], how)
    }

    fn describe_sum(&self, parts: &[&str]) -> String {
        let used: Vec<String> =
            parts.iter().filter(|part| !self.get(part).is_zero()).map(|part| format!("line {part} ({})", money(self.get(part)))).collect();
        match used.len() {
            0 => format!("Adds lines {}. All of them are zero.", parts.join(", ")),
            1 => format!("Only {} has an amount", used[0]),
            _ => format!("Adds {}", used.join(" + ")),
        }
    }

    /// Value of a money, ratio or count line. Lines that do not exist read as zero.
    pub fn get(&self, id: &str) -> Decimal {
        match self.val(id) {
            Some(Val::Money(value) | Val::Ratio(value)) => *value,
            Some(Val::Count(value)) => Decimal::from(*value),
            _ => Decimal::ZERO,
        }
    }

    /// Text on a line, or nothing.
    pub fn text_of(&self, id: &str) -> String {
        match self.val(id) {
            Some(Val::Text(value)) => value.clone(),
            _ => String::new(),
        }
    }

    pub fn has(&self, id: &str) -> bool {
        self.places.contains_key(id)
    }
}

/// Words that the instructions want on a page of their own, printed after the forms.
#[derive(Clone, Debug, Serialize)]
pub struct Statement {
    pub title: String,
    pub text: String,
}

/// `0.075` as `7.5%`.
pub fn percent(rate: Decimal) -> String {
    format!("{}%", (rate * Decimal::from(100)).normalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_round_only_the_total() {
        let mut form = Form::new("t", "T", "Test", "00");
        form.set("1", "One", Decimal::new(1049, 1), "typed");
        form.set("2", "Two", Decimal::from(5), "typed");
        assert_eq!(form.sum("3", "Total", &["1", "2"]), Decimal::from(110));
        assert_eq!(form.lines[2].from, vec!["1", "2"]);
        assert!(form.lines[2].how.contains("$105"));
    }

    #[test]
    fn setting_a_line_twice_replaces_it() {
        let mut form = Form::new("t", "T", "Test", "00");
        form.set("1", "One", Decimal::ONE, "a");
        form.set("1", "One", Decimal::TWO, "b");
        assert_eq!(form.lines.len(), 1);
        assert_eq!(form.get("1"), Decimal::TWO);
    }
}
