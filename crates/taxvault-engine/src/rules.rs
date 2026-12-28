//! Loads the 2026 figures and tables that are compiled into the program.

use rust_decimal::Decimal;
use serde::Deserialize;
use std::sync::OnceLock;
use taxvault_core::FilingStatus;

const FEDERAL_TOML: &str = include_str!("../../../rules/federal_2026.toml");
const CALIFORNIA_TOML: &str = include_str!("../../../rules/california_2026.toml");
const FEDERAL_TABLE: &str = include_str!("../../../tax-table/federal_2026_table.csv");
const EIC_TABLE: &str = include_str!("../../../tax-table/eic_2026_table.csv");
const CALIFORNIA_TABLE: &str = include_str!("../../../tax-table/california_2026_table.csv");
const PREMIUM_TABLE: &str = include_str!("../../../tax-table/premium_credit_2026_table.csv");
pub const TREATY_TABLE: &str = include_str!("../../../tax-table/treaty_2026_table.csv");
const BUSINESS_CODES: &str = include_str!("../../../tax-table/business_codes_2026.csv");

/// One amount per rate schedule. Qualifying surviving spouse reads the joint column.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ByStatus {
    pub single: Decimal,
    pub joint: Decimal,
    pub separate: Decimal,
    pub head: Decimal,
}

impl ByStatus {
    pub fn for_status(&self, status: FilingStatus) -> Decimal {
        match status {
            FilingStatus::MarriedJoint | FilingStatus::SurvivingSpouse => self.joint,
            FilingStatus::MarriedSeparate => self.separate,
            FilingStatus::HeadOfHousehold => self.head,
            FilingStatus::Single | FilingStatus::Unanswered => self.single,
        }
    }

    /// Several limits give the joint amount only to married couples who file jointly. A
    /// qualifying surviving spouse uses the "all others" amount there.
    pub fn joint_return_only(&self, status: FilingStatus) -> Decimal {
        if status == FilingStatus::SurvivingSpouse {
            self.single
        } else {
            self.for_status(status)
        }
    }
}

macro_rules! group {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? }) => {
        #[derive(Clone, Debug, Deserialize)]
        #[serde(deny_unknown_fields)]
        #[allow(dead_code)]
        pub struct $name { pub source: String, pub status: String, $(pub $field: $ty,)* }
    };
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Meta {
    pub tax_year: u16,
    pub version: String,
    pub checked_on: String,
}

group!(Brackets { rates: Vec<Decimal>, single: Vec<Decimal>, joint: Vec<Decimal>, separate: Vec<Decimal>, head: Vec<Decimal>, });
group!(CapitalGains { zero_rate_max: ByStatus, fifteen_rate_max: ByStatus, loss_limit: Decimal, loss_limit_separate: Decimal });
group!(StandardDeduction {
    amount: ByStatus,
    extra_unmarried: Decimal,
    extra_married: Decimal,
    dependent_minimum: Decimal,
    dependent_earned_plus: Decimal,
});
group!(Charity {
    non_itemizer_max: Decimal,
    non_itemizer_max_joint: Decimal,
    itemizer_floor_rate: Decimal,
    receipt_threshold: Decimal,
    form_8283_threshold: Decimal,
});
group!(AdditionalDeductions {
    tips_max: Decimal,
    overtime_max: Decimal,
    overtime_max_joint: Decimal,
    tips_overtime_threshold: Decimal,
    tips_overtime_threshold_joint: Decimal,
    tips_overtime_step: Decimal,
    car_loan_max: Decimal,
    car_loan_threshold: Decimal,
    car_loan_threshold_joint: Decimal,
    car_loan_step: Decimal,
    senior_amount: Decimal,
    senior_threshold: Decimal,
    senior_threshold_joint: Decimal,
    senior_rate: Decimal,
});
group!(ItemizedRules {
    medical_floor_rate: Decimal,
    salt_cap: Decimal,
    salt_phaseout_start: Decimal,
    salt_phaseout_rate: Decimal,
    salt_floor: Decimal,
    mortgage_insurance_phaseout_start: Decimal,
    gambling_loss_rate: Decimal,
    overall_limit_question: Decimal,
    overall_limit_start: ByStatus,
    overall_limit_rate: Decimal,
});
group!(Qbi { rate: Decimal, threshold: ByStatus, minimum_deduction: Decimal, minimum_income: Decimal });
group!(SelfEmployment {
    net_earnings_rate: Decimal,
    social_security_rate: Decimal,
    medicare_rate: Decimal,
    wage_base: Decimal,
    minimum: Decimal,
});
group!(Payroll {
    social_security_rate: Decimal,
    max_social_security: Decimal,
    medicare_rate: Decimal,
    additional_medicare_rate: Decimal,
    additional_medicare_threshold: ByStatus,
});
group!(NetInvestmentIncome { rate: Decimal, threshold: ByStatus });
group!(Amt {
    exemption: ByStatus,
    phaseout_start: ByStatus,
    phaseout_rate: Decimal,
    upper_rate_start: Decimal,
    low_rate: Decimal,
    high_rate: Decimal,
});
group!(ChildCredit {
    child: Decimal,
    other_dependent: Decimal,
    refundable_per_child: Decimal,
    phaseout_start: Decimal,
    phaseout_start_joint: Decimal,
    phaseout_rate: Decimal,
    earned_income_floor: Decimal,
    earned_income_rate: Decimal,
});
group!(Eic {
    investment_income_limit: Decimal, end_other: Vec<Decimal>, end_joint: Vec<Decimal>, start_other: Vec<Decimal>, start_joint: Vec<Decimal>,
    minimum_age: i32, maximum_age: i32,
});
group!(StudentLoan {
    maximum: Decimal,
    phaseout_start: Decimal,
    phaseout_start_joint: Decimal,
    phaseout_range: Decimal,
    phaseout_range_joint: Decimal,
});
group!(Ira {
    limit: Decimal,
    limit_age_50: Decimal,
    covered_end: Decimal,
    covered_end_joint: Decimal,
    uncovered_spouse_end: Decimal,
    separate_end: Decimal,
    roth_end: Decimal,
    roth_end_joint: Decimal,
});
group!(Deferrals {
    limit: Decimal,
    catch_up: Decimal,
    catch_up_60_to_63: Decimal,
    simple_limit: Decimal,
    simple_limit_higher: Decimal,
    simple_catch_up_higher: Decimal,
    simple_catch_up: Decimal,
    simple_catch_up_60_to_63: Decimal,
});
group!(CharityFromIra { maximum: Decimal });
group!(Educator { maximum: Decimal });
group!(HsaRules { self_only: Decimal, family: Decimal, age_55_extra: Decimal, penalty_rate: Decimal });
group!(BusinessLoss { limit: Decimal, limit_joint: Decimal });
group!(BusinessRules {
    mileage_first_half: Decimal,
    mileage_second_half: Decimal,
    home_office_per_sqft: Decimal,
    home_office_max_sqft: Decimal,
    meals_rate: Decimal,
    information_return_threshold: Decimal,
});
group!(Sep { self_employed_rate: Decimal, maximum: Decimal });
group!(SaversCredit { contribution_cap: Decimal, half: ByStatus, fifth: ByStatus, tenth: ByStatus });
group!(EducationCredits { phaseout_end: Decimal, phaseout_end_joint: Decimal, phaseout_range: Decimal, phaseout_range_joint: Decimal });
group!(DependentCareRules { one_person: Decimal, two_people: Decimal, benefit_exclusion: Decimal, benefit_exclusion_separate: Decimal });
group!(ForeignTaxCredit { no_form_1116_max: Decimal, no_form_1116_max_joint: Decimal });
group!(PremiumCredit { poverty_first: Decimal, poverty_each: Decimal });
group!(Penalty {
    minimum_due: Decimal,
    current_year_share: Decimal,
    high_income_agi: Decimal,
    high_income_share: Decimal,
    payment_dates: Vec<String>,
});
group!(SocialSecurityBenefits { base: Decimal, base_joint: Decimal, second: Decimal, second_joint: Decimal });
group!(DependentRules { qualifying_relative_income: Decimal, kiddie_tax_unearned: Decimal });
group!(NonresidentRules {
    flat_rate: Decimal,
    presence_days: Decimal,
    presence_minimum: u16,
    student_exempt_years: u8,
    gain_presence_days: u16,
});

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Federal {
    pub meta: Meta,
    pub brackets: Brackets,
    pub capital_gains: CapitalGains,
    pub standard_deduction: StandardDeduction,
    pub charity: Charity,
    pub additional_deductions: AdditionalDeductions,
    pub itemized: ItemizedRules,
    pub qbi: Qbi,
    pub self_employment: SelfEmployment,
    pub payroll: Payroll,
    pub net_investment_income: NetInvestmentIncome,
    pub amt: Amt,
    pub child_credit: ChildCredit,
    pub eic: Eic,
    pub student_loan: StudentLoan,
    pub ira: Ira,
    pub business_loss: BusinessLoss,
    pub deferrals: Deferrals,
    pub charity_from_ira: CharityFromIra,
    pub educator: Educator,
    pub hsa: HsaRules,
    pub business: BusinessRules,
    pub sep: Sep,
    pub savers_credit: SaversCredit,
    pub education_credits: EducationCredits,
    pub dependent_care: DependentCareRules,
    pub foreign_tax_credit: ForeignTaxCredit,
    pub premium_credit: PremiumCredit,
    pub penalty: Penalty,
    pub social_security_benefits: SocialSecurityBenefits,
    pub dependents: DependentRules,
    pub nonresident: NonresidentRules,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
pub struct CaMeta {
    pub tax_year: u16,
    pub version: String,
    pub checked_on: String,
    pub forms_published: bool,
}

group!(CaBrackets {
    rates: Vec<Decimal>, single: Vec<Decimal>, joint: Vec<Decimal>, head: Vec<Decimal>,
    behavioral_health_start: Decimal, behavioral_health_rate: Decimal,
});
group!(CaDeductions {
    standard: ByStatus,
    dependent_minimum: Decimal,
    dependent_earned_plus: Decimal,
    high_income: ByStatus,
    itemized_reduction_rate: Decimal,
    itemized_reduction_cap: Decimal,
    job_expense_floor: Decimal,
});
group!(CaCredits {
    personal: Decimal,
    dependent: Decimal,
    exemption_step: Decimal,
    exemption_step_separate: Decimal,
    exemption_reduction: Decimal,
    renter_single: Decimal,
    renter_joint: Decimal,
    renter_agi_single: Decimal,
    renter_agi_joint: Decimal,
    eitc_agi: Decimal,
});
group!(CaAmt { exemption: ByStatus, phaseout_start: ByStatus, rate: Decimal });
group!(CaEarly { rate: Decimal });
group!(CaDifferences { care_exclusion: Decimal, care_exclusion_separate: Decimal });
group!(CaFiling {
    gross_single: Decimal,
    gross_joint: Decimal,
    agi_single: Decimal,
    agi_joint: Decimal,
    coverage_penalty_adult: Decimal,
    coverage_penalty_child: Decimal,
});

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CaliforniaRules {
    pub meta: CaMeta,
    pub brackets: CaBrackets,
    pub deductions: CaDeductions,
    pub credits: CaCredits,
    pub early_withdrawals: CaEarly,
    pub amt: CaAmt,
    pub differences: CaDifferences,
    pub filing: CaFiling,
}

/// A published table: rows of `[from, to)` with one value per column.
pub struct Table {
    rows: Vec<(u32, u32, Vec<i32>)>,
    lines: usize,
    pub status: String,
    pub source: String,
    pub method: String,
    pub reviewed_by: String,
}

impl Table {
    /// `closed` tables print "at least / but not over"; they are shifted to `[from, to)` on
    /// whole dollars, which is what these tables are defined for.
    fn parse(text: &str) -> Self {
        let mut table = Table {
            rows: Vec::with_capacity(2100),
            // One line holds the names of the columns.
            lines: text.lines().filter(|line| !line.starts_with('#')).count() - 1,
            status: "unverified".into(),
            source: String::new(),
            method: String::new(),
            reviewed_by: String::new(),
        };
        for line in text.lines() {
            if let Some(comment) = line.strip_prefix("# ") {
                if let Some((key, value)) = comment.split_once('=') {
                    match key {
                        "verification.status" => table.status = value.into(),
                        "verification.method" => table.method = value.into(),
                        "verification.reviewed_by" => table.reviewed_by = value.into(),
                        "source" => table.source = value.into(),
                        _ => {}
                    }
                }
                continue;
            }
            let numbers: Vec<i32> = line.split(',').filter_map(|part| part.parse().ok()).collect();
            if numbers.len() > 2 {
                table.rows.push((numbers[0] as u32, numbers[1] as u32, numbers[2..].to_vec()));
            }
        }
        // A table can only claim a human check if it names the person.
        if table.status == "human_verified" && table.reviewed_by.is_empty() {
            table.status = "machine_checked".into();
        }
        table
    }

    /// Row where `from <= amount < to`.
    pub fn half_open(&self, amount: Decimal, column: usize) -> Option<Decimal> {
        let index = self.rows.partition_point(|row| Decimal::from(row.1) <= amount);
        let row = self.rows.get(index)?;
        (Decimal::from(row.0) <= amount).then(|| Decimal::from(row.2[column]))
    }

    /// Row where `from <= amount <= to`, for whole-dollar amounts.
    pub fn closed(&self, amount: Decimal, column: usize) -> Option<Decimal> {
        let index = self.rows.partition_point(|row| Decimal::from(row.1) < amount);
        let row = self.rows.get(index)?;
        (Decimal::from(row.0) <= amount).then(|| Decimal::from(row.2[column]))
    }

    pub fn allows_compute(&self) -> bool {
        matches!(self.status.as_str(), "machine_checked" | "human_verified")
    }

    #[allow(clippy::len_without_is_empty)]
    pub fn len(&self) -> usize {
        self.lines
    }
}

pub struct Rules {
    pub federal: Federal,
    pub california: CaliforniaRules,
    pub tax_table: Table,
    pub eic_table: Table,
    pub california_table: Table,
    /// Form 8962 applicable figures, in ten-thousandths.
    pub premium_table: Table,
    /// Rows of text, read by the treaty module.
    pub treaty_table: Table,
}

/// The rules compiled into this build.
pub fn rules() -> &'static Rules {
    static RULES: OnceLock<Rules> = OnceLock::new();
    RULES.get_or_init(|| Rules {
        federal: toml::from_str(FEDERAL_TOML).expect("rules/federal_2026.toml is valid"),
        california: toml::from_str(CALIFORNIA_TOML).expect("rules/california_2026.toml is valid"),
        tax_table: Table::parse(FEDERAL_TABLE),
        eic_table: Table::parse(EIC_TABLE),
        california_table: Table::parse(CALIFORNIA_TABLE),
        premium_table: Table::parse(PREMIUM_TABLE),
        treaty_table: Table::parse(TREATY_TABLE),
    })
}

/// The principal business codes printed in the Schedule C instructions, with their names.
pub fn business_codes() -> impl Iterator<Item = (&'static str, &'static str)> {
    BUSINESS_CODES
        .lines()
        .filter_map(|line| line.split_once(','))
        .filter(|(code, _)| code.len() == 6 && code.bytes().all(|c| c.is_ascii_digit()))
}

/// Raw rule text, for the sources page.
pub fn raw_rules() -> (toml::Table, toml::Table) {
    (FEDERAL_TOML.parse().expect("valid TOML"), CALIFORNIA_TOML.parse().expect("valid TOML"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_rules_load() {
        let rules = rules();
        assert_eq!(rules.federal.meta.tax_year, 2026);
        assert_eq!(rules.tax_table.len(), 2062);
        assert_eq!(rules.eic_table.len(), 1405);
        assert_eq!(rules.california_table.len(), 1001);
        assert_eq!(rules.treaty_table.len(), 213);
        assert_eq!(business_codes().count(), 304);
        assert!(rules.tax_table.allows_compute());
    }

    #[test]
    fn table_lookup_uses_published_boundaries() {
        let table = &rules().tax_table;
        // Sample printed in the 2026 booklet: $25,300 joint is the $25,300 to $25,350 row.
        assert_eq!(table.half_open(Decimal::from(25299), 0), table.half_open(Decimal::from(25250), 0));
        assert_ne!(table.half_open(Decimal::from(25300), 0), table.half_open(Decimal::from(25250), 0));
        assert_eq!(table.half_open(Decimal::from(100000), 0), None);
        assert_eq!(table.half_open(Decimal::ZERO, 0), Some(Decimal::ZERO));
        let ca = &rules().california_table;
        assert_eq!(ca.closed(Decimal::from(100000), 0), Some(Decimal::from(5615)));
        assert_eq!(ca.closed(Decimal::from(50), 0), Some(Decimal::ZERO));
        assert_eq!(ca.closed(Decimal::from(51), 0), Some(Decimal::from(1)));
    }

    fn whole(value: Decimal) -> Decimal {
        taxvault_core::round_dollar(value)
    }

    fn middle(from: u32, to: u32) -> Decimal {
        (Decimal::from(from) + Decimal::from(to)) / Decimal::TWO
    }

    fn follows_on(table: &Table, step: u32) {
        for pair in table.rows.windows(2) {
            assert_eq!(pair[1].0, pair[0].1 + step, "gap after {}", pair[0].1);
        }
    }

    /// The IRS and the FTB print the tax on the middle of each row.
    #[test]
    fn every_tax_table_row_matches_the_rate_schedules() {
        let rules = rules();
        let b = &rules.federal.brackets;
        let table = &rules.tax_table;
        follows_on(table, 0);
        assert_eq!((table.rows[0].0, table.rows.last().unwrap().1), (0, 100_000));
        for (from, to, values) in &table.rows {
            for (column, starts) in [&b.single, &b.joint, &b.separate, &b.head].into_iter().enumerate() {
                let expected = whole(crate::tax::schedule_tax(middle(*from, *to), starts, &b.rates));
                assert_eq!(Decimal::from(values[column]), expected, "federal row {from}, column {column}");
            }
        }
        let b = &rules.california.brackets;
        let table = &rules.california_table;
        follows_on(table, 1);
        assert_eq!((table.rows[0].0, table.rows.last().unwrap().1), (1, 100_000));
        for (from, to, values) in &table.rows {
            for (column, starts) in [&b.single, &b.joint, &b.head].into_iter().enumerate() {
                let expected = whole(crate::tax::schedule_tax(middle(from - 1, *to), starts, &b.rates));
                assert_eq!(Decimal::from(values[column]), expected, "California row {from}, column {column}");
            }
        }
    }

    /// Section 32 with the amounts in Rev. Proc. 2025-32, section 4.06.
    #[test]
    fn every_earned_income_credit_row_matches_the_law() {
        let rules = rules();
        let (e, table) = (&rules.federal.eic, &rules.eic_table);
        follows_on(table, 0);
        let kids = [(8_680, 664, 765, 765), (13_020, 4_427, 3_400, 1_598), (18_290, 7_316, 4_000, 2_106), (18_290, 8_231, 4_500, 2_106)];
        for (from, to, values) in &table.rows {
            let low = if *from == 1 { 0 } else { *from };
            for (column, value) in values.iter().enumerate() {
                let (group, child) = (column / 4, column % 4);
                let (peak_at, peak, rate_in, rate_out) = kids[child];
                let (starts, ends) = if group == 0 { (&e.start_other, &e.end_other) } else { (&e.start_joint, &e.end_joint) };
                let (start, end) = (starts[child], ends[child]);
                let rate = |basis_points: i64| Decimal::new(basis_points, 4);
                let expected = if Decimal::from(low) >= end {
                    Decimal::ZERO
                } else if *to > peak_at && Decimal::from(low) <= start {
                    // Any row that touches the flat part of the curve shows the full credit.
                    Decimal::from(peak)
                } else {
                    let at = (Decimal::from(low) + Decimal::from(*to).min(end)) / Decimal::TWO;
                    let credit = (at * rate(rate_in)).min(Decimal::from(peak)) - (at - start).max(Decimal::ZERO) * rate(rate_out);
                    whole(credit.max(Decimal::ZERO))
                };
                assert_eq!(Decimal::from(*value), expected, "EIC row {from}, column {column}");
            }
        }
    }

    #[test]
    fn a_table_cannot_claim_human_review_without_a_name() {
        let table = Table::parse("# verification.status=human_verified\n# verification.reviewed_by=\n0,5,1");
        assert_eq!(table.status, "machine_checked");
        let named = Table::parse("# verification.status=human_verified\n# verification.reviewed_by=A. Reviewer\n0,5,1");
        assert_eq!(named.status, "human_verified");
    }
}
