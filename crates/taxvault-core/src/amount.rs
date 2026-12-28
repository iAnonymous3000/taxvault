use rust_decimal::{Decimal, RoundingStrategy};
use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;

/// A money amount typed by the person. `None` means the box was left blank, which is
/// not the same thing as typing zero.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Amt(pub Option<Decimal>);

impl Amt {
    pub fn new(value: Decimal) -> Self {
        Self(Some(value))
    }

    /// Value with blank treated as zero.
    pub fn v(&self) -> Decimal {
        self.0.unwrap_or(Decimal::ZERO)
    }

    pub fn is_blank(&self) -> bool {
        self.0.is_none()
    }

    pub fn is_zero(&self) -> bool {
        self.v().is_zero()
    }

    pub fn is_negative(&self) -> bool {
        self.v() < Decimal::ZERO
    }
}

impl From<i64> for Amt {
    fn from(value: i64) -> Self {
        Self(Some(Decimal::from(value)))
    }
}

impl Serialize for Amt {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self.0 {
            Some(value) => serializer.serialize_str(&value.to_string()),
            None => serializer.serialize_str(""),
        }
    }
}

fn parse_amount(raw: &str) -> Result<Option<Decimal>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let negative_parens = trimmed.starts_with('(') && trimmed.ends_with(')');
    let cleaned: String = trimmed.chars().filter(|c| !matches!(c, '$' | ',' | ' ' | '(' | ')')).collect();
    let value = Decimal::from_str(&cleaned).map_err(|_| format!("'{raw}' is not a dollar amount"))?;
    let limit = Decimal::from(1_000_000_000_i64);
    if value.abs() > limit {
        return Err(format!("'{raw}' is larger than TaxVault accepts"));
    }
    Ok(Some(if negative_parens { -value } else { value }))
}

impl<'de> Deserialize<'de> for Amt {
    /// Most boxes have no place for a minus sign. A file that has one there is refused.
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let amount = signed(deserializer)?;
        if amount.is_negative() {
            return Err(de::Error::custom("an amount that cannot be negative"));
        }
        Ok(amount)
    }
}

/// Reads an amount that can be below zero, such as an adjustment to a sale.
pub fn signed<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Amt, D::Error> {
    struct Visitor;

    impl de::Visitor<'_> for Visitor {
        type Value = Amt;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("a dollar amount as text or a number")
        }

        fn visit_str<E: de::Error>(self, v: &str) -> Result<Amt, E> {
            parse_amount(v).map(Amt).map_err(E::custom)
        }

        fn visit_i64<E: de::Error>(self, v: i64) -> Result<Amt, E> {
            parse_amount(&v.to_string()).map(Amt).map_err(E::custom)
        }

        fn visit_u64<E: de::Error>(self, v: u64) -> Result<Amt, E> {
            parse_amount(&v.to_string()).map(Amt).map_err(E::custom)
        }

        fn visit_f64<E: de::Error>(self, v: f64) -> Result<Amt, E> {
            parse_amount(&format!("{v}")).map(Amt).map_err(E::custom)
        }

        fn visit_unit<E: de::Error>(self) -> Result<Amt, E> {
            Ok(Amt(None))
        }

        fn visit_none<E: de::Error>(self) -> Result<Amt, E> {
            Ok(Amt(None))
        }
    }

    deserializer.deserialize_any(Visitor)
}

/// Whole-dollar constant.
pub fn dollars(value: i64) -> Decimal {
    Decimal::from(value)
}

/// Rounds the way the IRS instructions describe: drop amounts under 50 cents and raise
/// amounts from 50 to 99 cents to the next dollar. Losses round by the same rule applied
/// to their size.
pub fn round_dollar(value: Decimal) -> Decimal {
    value.round_dp_with_strategy(0, RoundingStrategy::MidpointAwayFromZero).normalize()
}

/// Zero when negative.
pub fn pos(value: Decimal) -> Decimal {
    value.max(Decimal::ZERO)
}

/// Formats a dollar amount for explanations: `$1,234`, `$1,234.56` or `-$1,234`.
pub fn money(value: Decimal) -> String {
    let value = value.round_dp(2).normalize();
    let negative = value.is_sign_negative() && !value.is_zero();
    let text = value.abs().to_string();
    let (whole, cents) = match text.split_once('.') {
        Some((whole, cents)) => (whole.to_string(), Some(format!("{cents:0<2}"))),
        None => (text, None),
    };
    let mut grouped = String::new();
    for (index, ch) in whole.chars().enumerate() {
        if index > 0 && (whole.len() - index) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    let sign = if negative { "-" } else { "" };
    match cents {
        Some(cents) => format!("{sign}${grouped}.{cents}"),
        None => format!("{sign}${grouped}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_is_not_zero() {
        let blank: Amt = serde_json::from_str("\"\"").unwrap();
        let zero: Amt = serde_json::from_str("\"0\"").unwrap();
        assert!(blank.is_blank());
        assert!(!zero.is_blank());
        assert_eq!(blank.v(), zero.v());
    }

    #[test]
    fn accepts_pasted_formats() {
        let parsed: Amt = serde_json::from_str("\"$1,234.56\"").unwrap();
        assert_eq!(parsed.v(), Decimal::new(123456, 2));
        let number: Amt = serde_json::from_str("19.99").unwrap();
        assert_eq!(number.v(), Decimal::new(1999, 2));
    }

    #[test]
    fn accepts_a_minus_sign_only_where_the_form_does() {
        let read = |text: &str| signed(&mut serde_json::Deserializer::from_str(text));
        assert_eq!(read("\"(250)\"").unwrap().v(), Decimal::from(-250));
        assert_eq!(read("-250").unwrap().v(), Decimal::from(-250));
        assert!(serde_json::from_str::<Amt>("\"(250)\"").is_err());
        assert!(serde_json::from_str::<Amt>("-250").is_err());
    }

    #[test]
    fn rejects_words_instead_of_guessing() {
        assert!(serde_json::from_str::<Amt>("\"about 500\"").is_err());
    }

    #[test]
    fn rounds_half_dollars_up_in_size() {
        assert_eq!(round_dollar(Decimal::new(250, 2)), Decimal::from(3));
        assert_eq!(round_dollar(Decimal::new(249, 2)), Decimal::from(2));
        assert_eq!(round_dollar(Decimal::new(-250, 2)), Decimal::from(-3));
    }

    #[test]
    fn formats_money() {
        assert_eq!(money(Decimal::from(1234567)), "$1,234,567");
        assert_eq!(money(Decimal::new(-12345, 1)), "-$1,234.50");
        assert_eq!(money(Decimal::ZERO), "$0");
    }
}
