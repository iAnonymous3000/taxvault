use std::fmt;

/// A calendar date. Tax tests turn on exact dates, so this type never guesses.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct DateYmd {
    year: u16,
    month: u8,
    day: u8,
}

impl DateYmd {
    pub fn new(year: u16, month: u8, day: u8) -> Option<Self> {
        if year < 1800 || !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
            return None;
        }
        Some(Self { year, month, day })
    }

    /// Parses `YYYY-MM-DD`.
    pub fn parse(text: &str) -> Option<Self> {
        let mut parts = text.trim().split('-');
        let year = parts.next()?.parse().ok()?;
        let month = parts.next()?.parse().ok()?;
        let day = parts.next()?.parse().ok()?;
        if parts.next().is_some() {
            return None;
        }
        Self::new(year, month, day)
    }

    pub fn year(&self) -> u16 {
        self.year
    }

    pub fn month(&self) -> u8 {
        self.month
    }

    pub fn day(&self) -> u8 {
        self.day
    }

    /// Full years lived on a day. Someone born on February 29 has the birthday on March 1 in other years.
    pub fn age_on(&self, day: DateYmd) -> i32 {
        i32::from(day.year) - i32::from(self.year) - i32::from((day.month, day.day) < (self.month, self.day))
    }

    /// The same for rules that count a birthday as reached on the day before. Most rules about
    /// the taxpayer do, so someone born on January 1 is 65 for the year before.
    pub fn legal_age_on(&self, day: DateYmd) -> i32 {
        self.age_on(day.next())
    }

    /// Age on the last day of `tax_year`, for rules written as "at the end of the year".
    pub fn age_at_year_end(&self, tax_year: u16) -> i32 {
        self.age_on(Self::year_end(tax_year))
    }

    /// The last day of a year.
    pub fn year_end(year: u16) -> Self {
        Self { year, month: 12, day: 31 }
    }

    fn next(self) -> Self {
        if self.day < days_in_month(self.year, self.month) {
            Self { day: self.day + 1, ..self }
        } else if self.month < 12 {
            Self { month: self.month + 1, day: 1, ..self }
        } else {
            Self { year: self.year + 1, month: 1, day: 1 }
        }
    }

    /// Long-term means held more than one year. The holding period starts the day after
    /// the purchase, so a sale on the first anniversary is still short-term.
    pub fn is_long_term_when_sold(&self, sold: DateYmd) -> bool {
        let (year, month, day) = (self.year + 1, self.month, self.day);
        // February 29 purchase: the anniversary test uses the last day of February.
        let day = day.min(days_in_month(year, month));
        (sold.year, sold.month, sold.day) > (year, month, day)
    }

    pub fn us(&self) -> String {
        format!("{:02}/{:02}/{:04}", self.month, self.day, self.year)
    }

    /// Day number within the year, starting at 1.
    pub fn ordinal(&self) -> u16 {
        (1..self.month).map(|month| u16::from(days_in_month(self.year, month))).sum::<u16>() + u16::from(self.day)
    }
}

impl fmt::Display for DateYmd {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }
}

fn days_in_month(year: u16, month: u8) -> u8 {
    match month {
        4 | 6 | 9 | 11 => 30,
        2 if (year.is_multiple_of(4) && !year.is_multiple_of(100)) || year.is_multiple_of(400) => 29,
        2 => 28,
        _ => 31,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> DateYmd {
        DateYmd::parse(text).unwrap()
    }

    #[test]
    fn rejects_impossible_dates() {
        assert!(DateYmd::parse("2026-02-29").is_none());
        assert!(DateYmd::parse("2026-13-01").is_none());
        assert!(DateYmd::parse("2026-01-01-01").is_none());
        assert!(DateYmd::parse("").is_none());
        assert!(DateYmd::parse("2024-02-29").is_some());
    }

    #[test]
    fn age_65_starts_the_day_before_the_birthday() {
        let ages = |born: &str, day: &str| (d(born).age_on(d(day)), d(born).legal_age_on(d(day)));
        assert_eq!(ages("1961-07-10", "2026-07-08"), (64, 64));
        assert_eq!(ages("1961-07-10", "2026-07-09"), (64, 65));
        assert_eq!(ages("1961-07-10", "2026-07-10"), (65, 65));
        assert_eq!(ages("1961-07-10", "2027-01-01"), (65, 65));
        assert_eq!(ages("1960-02-29", "2025-02-27"), (64, 64));
        assert_eq!(ages("1960-02-29", "2025-02-28"), (64, 65));
        assert_eq!(ages("1960-02-29", "2025-03-01"), (65, 65));
    }

    #[test]
    fn age_65_uses_the_january_second_rule() {
        let end = DateYmd::year_end(2026);
        assert_eq!((d("1962-01-01").age_on(end), d("1962-01-01").legal_age_on(end)), (64, 65));
        assert_eq!((d("1962-01-02").age_on(end), d("1962-01-02").legal_age_on(end)), (64, 64));
    }

    #[test]
    fn long_term_needs_more_than_one_year() {
        assert!(!d("2025-03-10").is_long_term_when_sold(d("2026-03-10")));
        assert!(d("2025-03-10").is_long_term_when_sold(d("2026-03-11")));
        assert!(!d("2024-02-29").is_long_term_when_sold(d("2025-02-28")));
        assert!(d("2024-02-29").is_long_term_when_sold(d("2025-03-01")));
    }

    #[test]
    fn ordinal_counts_from_january_first() {
        assert_eq!(d("2026-01-01").ordinal(), 1);
        assert_eq!(d("2026-12-31").ordinal(), 365);
    }
}
