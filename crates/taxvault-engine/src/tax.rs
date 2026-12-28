//! Regular tax on taxable income, the preferential-rate worksheets and the AMT.

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, round_dollar, FilingStatus};

use crate::form::Form;
use crate::rules::Rules;

/// Column of the published federal tax table.
fn table_column(status: FilingStatus) -> usize {
    match status {
        FilingStatus::MarriedJoint | FilingStatus::SurvivingSpouse => 1,
        FilingStatus::MarriedSeparate => 2,
        FilingStatus::HeadOfHousehold => 3,
        FilingStatus::Single | FilingStatus::Unanswered => 0,
    }
}

fn brackets(rules: &Rules, status: FilingStatus) -> &[Decimal] {
    let b = &rules.federal.brackets;
    match table_column(status) {
        1 => &b.joint,
        2 => &b.separate,
        3 => &b.head,
        _ => &b.single,
    }
}

/// Tax from the rate schedule, before rounding.
pub fn schedule_tax(income: Decimal, starts: &[Decimal], rates: &[Decimal]) -> Decimal {
    let mut tax = Decimal::ZERO;
    for (index, start) in starts.iter().enumerate() {
        if income <= *start {
            break;
        }
        let top = starts.get(index + 1).map_or(income, |next| income.min(*next));
        tax += (top - *start) * rates[index];
    }
    tax
}

/// The IRS rule: use the Tax Table below $100,000 and the rate schedule from there up.
pub fn regular_tax(rules: &Rules, status: FilingStatus, income: Decimal) -> Decimal {
    if income <= Decimal::ZERO {
        return Decimal::ZERO;
    }
    if income < dollars(100_000) {
        return rules.tax_table.half_open(income, table_column(status)).expect("the published table covers every amount below $100,000");
    }
    round_dollar(schedule_tax(income, brackets(rules, status), &rules.federal.brackets.rates))
}

/// Top rate that applies to the last dollar of ordinary income.
pub fn marginal_rate(rules: &Rules, status: FilingStatus, income: Decimal) -> Decimal {
    let starts = brackets(rules, status);
    let index = starts.iter().rposition(|start| income > *start).unwrap_or(0);
    rules.federal.brackets.rates[index]
}

/// Inputs that decide which worksheet figures line 16.
#[derive(Clone, Copy, Debug, Default)]
pub struct TaxInputs {
    pub taxable_income: Decimal,
    pub qualified_dividends: Decimal,
    /// Net capital gain that gets preferential rates (smaller of Schedule D lines 15 and
    /// 16 when both are gains, or capital gain distributions without Schedule D).
    pub net_capital_gain: Decimal,
    /// Schedule D line 18.
    pub collectibles: Decimal,
    /// Schedule D line 19.
    pub section_1250: Decimal,
}

pub struct TaxResult {
    pub tax: Decimal,
    pub method: &'static str,
    /// The explanation shown on line 16.
    pub how: String,
    pub worksheet: Option<Form>,
    /// Values Form 6251 Part III reads back.
    pub preferential: Decimal,
    pub sheet_line10: Decimal,
    pub ordinary_part: Decimal,
    pub ordinary_part_for_15: Decimal,
}

pub fn line_16(rules: &Rules, status: FilingStatus, input: TaxInputs) -> TaxResult {
    let income = input.taxable_income;
    let has_preferential = input.qualified_dividends > Decimal::ZERO || input.net_capital_gain > Decimal::ZERO;
    if income <= Decimal::ZERO || !has_preferential {
        let small = income < dollars(100_000);
        let special = (input.collectibles + input.section_1250).min(input.net_capital_gain);
        return TaxResult {
            tax: regular_tax(rules, status, income),
            method: if small { "Tax Table" } else { "Tax Computation Worksheet" },
            how: if income <= Decimal::ZERO {
                "No taxable income, so no tax".into()
            } else if small {
                format!("The row of the 2026 Tax Table that holds {}, for your filing status", money(income))
            } else {
                format!("The 2026 tax rates applied to {}, on the Tax Computation Worksheet", money(income))
            },
            worksheet: None,
            preferential: input.qualified_dividends + input.net_capital_gain - special,
            sheet_line10: input.qualified_dividends + input.net_capital_gain,
            ordinary_part: pos(income),
            ordinary_part_for_15: pos(income),
        };
    }
    if input.collectibles + input.section_1250 > Decimal::ZERO && input.net_capital_gain > Decimal::ZERO {
        schedule_d_worksheet(rules, status, input)
    } else {
        qualified_dividend_worksheet(rules, status, input)
    }
}

/// Qualified Dividends and Capital Gain Tax Worksheet, Form 1040 instructions, line 16.
fn qualified_dividend_worksheet(rules: &Rules, status: FilingStatus, input: TaxInputs) -> TaxResult {
    let cg = &rules.federal.capital_gains;
    let mut w = Form::new("ws_qdcg", "Worksheet", "Qualified Dividends and Capital Gain Tax Worksheet", "");
    w.set("1", "Taxable income", input.taxable_income, "Form 1040, line 15");
    w.set("2", "Qualified dividends", input.qualified_dividends, "Form 1040, line 3a");
    w.set("3", "Net capital gain", input.net_capital_gain, "Schedule D, or Form 1040 line 7a when Schedule D is not required");
    w.sum("4", "Total taxed at capital gain rates", &["2", "3"]);
    w.minus_floor("5", "Ordinary part of taxable income", "1", "4");
    let zero_max = cg.zero_rate_max.for_status(status);
    w.set("6", "Top of the 0% capital gain range", zero_max, "Published amount for your filing status");
    w.smaller("7", "Smaller of line 1 or line 6", "1", "6");
    w.smaller("8", "Smaller of line 5 or line 7", "5", "7");
    w.minus("9", "Taxed at 0%", "7", "8");
    w.smaller("10", "Smaller of line 1 or line 4", "1", "4");
    w.set("11", "Amount from line 9", w.get("9"), "Line 9");
    w.minus("12", "Left after the 0% part", "10", "11");
    let fifteen_max = cg.fifteen_rate_max.for_status(status);
    w.set("13", "Top of the 15% capital gain range", fifteen_max, "Published amount for your filing status");
    w.smaller("14", "Smaller of line 1 or line 13", "1", "13");
    w.sum("15", "Line 5 plus line 9", &["5", "9"]);
    w.minus_floor("16", "Room left in the 15% range", "14", "15");
    w.smaller("17", "Taxed at 15%", "12", "16");
    w.times("18", "15% tax", "17", Decimal::new(15, 2));
    w.sum("19", "Line 9 plus line 17", &["9", "17"]);
    w.minus("20", "Taxed at 20%", "10", "19");
    w.times("21", "20% tax", "20", Decimal::new(20, 2));
    let ordinary = regular_tax(rules, status, w.get("5"));
    w.set("22", "Regular tax on line 5", ordinary, "Tax Table or Tax Computation Worksheet");
    w.sum("23", "Total with capital gain rates", &["18", "21", "22"]);
    let all_regular = regular_tax(rules, status, w.get("1"));
    w.set("24", "Regular tax on line 1", all_regular, "Tax Table or Tax Computation Worksheet");
    let tax = w.smaller("25", "Tax", "23", "24");
    TaxResult {
        tax,
        method: "Qualified Dividends and Capital Gain Tax Worksheet",
        how: format!(
            "{} on {} of ordinary income, plus {} on {} at capital gain rates. Qualified Dividends and Capital Gain Tax Worksheet, line 25.",
            money(ordinary),
            money(w.get("5")),
            money(w.get("18") + w.get("21")),
            money(w.get("10"))
        ),
        preferential: w.get("4"),
        sheet_line10: w.get("4"),
        ordinary_part: w.get("5"),
        ordinary_part_for_15: w.get("5"),
        worksheet: Some(w),
    }
}

/// Schedule D Tax Worksheet, needed for unrecaptured section 1250 or collectibles gain.
fn schedule_d_worksheet(rules: &Rules, status: FilingStatus, input: TaxInputs) -> TaxResult {
    let cg = &rules.federal.capital_gains;
    let mut w = Form::new("ws_schd", "Worksheet", "Schedule D Tax Worksheet", "");
    let income = w.set("1", "Taxable income", input.taxable_income, "Form 1040, line 15");
    w.set("6", "Qualified dividends", input.qualified_dividends, "Form 1040, line 3a");
    w.set("9", "Net capital gain", input.net_capital_gain, "Smaller of Schedule D line 15 or line 16");
    w.sum("10", "Line 6 plus line 9", &["6", "9"]);
    w.set("11", "Schedule D lines 18 and 19", input.collectibles + input.section_1250, "28% rate gain plus unrecaptured section 1250 gain");
    w.smaller("12", "Smaller of line 9 or line 11", "9", "11");
    w.minus("13", "Line 10 minus line 12", "10", "12");
    w.minus_floor("14", "Line 1 minus line 13", "1", "13");
    w.set("15", "Top of the 0% range", cg.zero_rate_max.for_status(status), "Published amount for your filing status");
    w.smaller("16", "Smaller of line 1 or line 15", "1", "15");
    w.smaller("17", "Smaller of line 14 or line 16", "14", "16");
    w.minus_floor("18", "Line 1 minus line 10", "1", "10");
    let bracket_24_top = brackets(rules, status)[4];
    w.set("19", "Smaller of line 1 or the top of the 24% bracket", income.min(bracket_24_top), "Published amount for your filing status");
    w.smaller("20", "Smaller of line 14 or line 19", "14", "19");
    w.larger("21", "Larger of line 18 or line 20", "18", "20");
    w.minus("22", "Taxed at 0%", "16", "17");
    if w.get("1") != w.get("16") {
        w.smaller("23", "Smaller of line 1 or line 13", "1", "13");
        w.set("24", "Amount from line 22", w.get("22"), "Line 22");
        w.minus_floor("25", "Line 23 minus line 24", "23", "24");
        w.set("26", "Top of the 15% range", cg.fifteen_rate_max.for_status(status), "Published amount for your filing status");
        w.smaller("27", "Smaller of line 1 or line 26", "1", "26");
        w.sum("28", "Line 21 plus line 22", &["21", "22"]);
        w.minus_floor("29", "Line 27 minus line 28", "27", "28");
        w.smaller("30", "Taxed at 15%", "25", "29");
        w.times("31", "15% tax", "30", Decimal::new(15, 2));
        w.sum("32", "Line 24 plus line 30", &["24", "30"]);
        if w.get("1") != w.get("32") {
            w.minus("33", "Taxed at 20%", "23", "32");
            w.times("34", "20% tax", "33", Decimal::new(20, 2));
            if input.section_1250 > Decimal::ZERO {
                w.set(
                    "35",
                    "Smaller of line 9 or Schedule D line 19",
                    w.get("9").min(input.section_1250),
                    "Unrecaptured section 1250 gain",
                );
                w.sum("36", "Line 10 plus line 21", &["10", "21"]);
                w.set("37", "Taxable income", income, "Line 1");
                w.minus_floor("38", "Line 36 minus line 37", "36", "37");
                w.minus_floor("39", "Taxed at 25%", "35", "38");
                w.times("40", "25% tax", "39", Decimal::new(25, 2));
            }
            if input.collectibles > Decimal::ZERO {
                w.sum("41", "Lines 21, 22, 30, 33 and 39", &["21", "22", "30", "33", "39"]);
                w.minus("42", "Taxed at 28%", "1", "41");
                w.times("43", "28% tax", "42", Decimal::new(28, 2));
            }
        }
    }
    let ordinary = regular_tax(rules, status, w.get("21"));
    w.set("44", "Regular tax on line 21", ordinary, "Tax Table or Tax Computation Worksheet");
    w.sum("45", "Total with capital gain rates", &["31", "34", "40", "43", "44"]);
    let all_regular = regular_tax(rules, status, income);
    w.set("46", "Regular tax on line 1", all_regular, "Tax Table or Tax Computation Worksheet");
    let tax = w.smaller("47", "Tax", "45", "46");
    TaxResult {
        tax,
        method: "Schedule D Tax Worksheet",
        how: format!(
            "{} at ordinary rates, plus {} at capital gain rates. Schedule D Tax Worksheet, line 47.",
            money(ordinary),
            money(w.get("45") - ordinary)
        ),
        preferential: w.get("13"),
        sheet_line10: w.get("10"),
        ordinary_part: w.get("14"),
        ordinary_part_for_15: w.get("21"),
        worksheet: Some(w),
    }
}

pub struct AmtInputs<'a> {
    pub agi: Decimal,
    pub total_deductions: Decimal,
    pub senior_deduction: Decimal,
    /// Schedule A line 7, or the standard deduction.
    pub taxes_or_standard: Decimal,
    pub state_refund: Decimal,
    pub private_activity_interest: Decimal,
    pub regular_tax: Decimal,
    pub premium_repayment: Decimal,
    pub foreign_tax_credit: Decimal,
    pub section_1250: Decimal,
    pub result: &'a TaxResult,
}

/// Form 6251 for returns whose only adjustments are state taxes or the standard
/// deduction, state refunds and private activity bond interest. Situations with other
/// adjustments are stopped before this runs.
pub fn form_6251(rules: &Rules, status: FilingStatus, input: AmtInputs) -> Form {
    let amt = &rules.federal.amt;
    let half = if status == FilingStatus::MarriedSeparate { dollars(2) } else { Decimal::ONE };
    let mut f = Form::new("f6251", "Form 6251", "Alternative Minimum Tax for Individuals", "32");
    f.set(
        "1a",
        "Deductions other than the senior deduction",
        input.total_deductions - input.senior_deduction,
        "Form 1040, line 14, minus Schedule 1-A, line 43",
    );
    f.set("1b", "Adjusted gross income minus line 1a", input.agi - f.get("1a"), "Form 1040, line 11b, minus line 1a");
    f.set("2a", "State taxes, or the standard deduction", input.taxes_or_standard, "Not allowed for the AMT, so it is added back");
    f.set("2b", "State tax refund", -input.state_refund, "Schedule 1, line 1, is not AMT income");
    f.set("2g", "Private activity bond interest", input.private_activity_interest, "Form 1099-INT box 9 and Form 1099-DIV box 13");
    f.sum("4", "Alternative minimum taxable income", &["1b", "2a", "2b", "2g"]);
    let exemption = amt.exemption.for_status(status);
    let start = amt.phaseout_start.for_status(status);
    // Separate returns add income back once the exemption is gone, so that splitting a
    // return cannot keep more exemption than a joint return would.
    let gone_at = start + exemption / amt.phaseout_rate;
    if status == FilingStatus::MarriedSeparate && f.get("4") > gone_at {
        let extra = ((f.get("4") - gone_at) * amt.phaseout_rate).min(exemption);
        let how = format!("Lines 1b to 2g, plus {} that separate returns add above {}", money(round_dollar(extra)), money(gone_at));
        f.set("4", "Alternative minimum taxable income", f.get("4") + extra, how);
    }
    let income = f.get("4");
    let reduced = pos(exemption - pos(income - start) * amt.phaseout_rate);
    f.set(
        "5",
        "Exemption",
        reduced,
        if income > start {
            format!("{} minus half of the amount over {}", money(exemption), money(start))
        } else {
            "Published amount for your filing status".to_string()
        },
    );
    let base = f.minus_floor("6", "Line 4 minus line 5", "4", "5");
    let two_rates = |amount: Decimal| {
        let limit = amt.upper_rate_start / half;
        if amount <= limit {
            amount * amt.low_rate
        } else {
            amount * amt.high_rate - limit * (amt.high_rate - amt.low_rate)
        }
    };
    // Part III is for anyone with qualified dividends or a net capital gain, whatever its rate.
    if input.result.sheet_line10 > Decimal::ZERO && base > Decimal::ZERO {
        let cg = &rules.federal.capital_gains;
        let r = input.result;
        f.set("12", "Amount from line 6", base, "Line 6");
        f.set("13", "Income taxed at capital gain rates", r.preferential, "From the line 16 worksheet");
        f.set("14", "Unrecaptured section 1250 gain", input.section_1250, "Schedule D, line 19");
        let line15 = if input.section_1250 > Decimal::ZERO || r.method == "Schedule D Tax Worksheet" {
            (f.get("13") + f.get("14")).min(r.sheet_line10)
        } else {
            f.get("13")
        };
        f.set("15", "Lines 13 and 14, limited", line15, "From the line 16 worksheet");
        f.smaller("16", "Smaller of line 12 or line 15", "12", "15");
        f.minus("17", "Line 12 minus line 16", "12", "16");
        f.set("18", "Tax on line 17", two_rates(f.get("17")), "26% and 28% rates");
        f.set("19", "Top of the 0% range", cg.zero_rate_max.for_status(status), "Published amount for your filing status");
        f.set("20", "Ordinary part of regular taxable income", r.ordinary_part, "From the line 16 worksheet");
        f.minus_floor("21", "Line 19 minus line 20", "19", "20");
        f.smaller("22", "Smaller of line 12 or line 13", "12", "13");
        f.smaller("23", "Taxed at 0%", "21", "22");
        f.minus("24", "Line 22 minus line 23", "22", "23");
        f.set("25", "Top of the 15% range", cg.fifteen_rate_max.for_status(status), "Published amount for your filing status");
        f.set("26", "Amount from line 21", f.get("21"), "Line 21");
        f.set("27", "Ordinary part of regular taxable income", r.ordinary_part_for_15, "From the line 16 worksheet");
        f.sum("28", "Line 26 plus line 27", &["26", "27"]);
        f.minus_floor("29", "Line 25 minus line 28", "25", "28");
        f.smaller("30", "Taxed at 15%", "24", "29");
        f.times("31", "15% tax", "30", Decimal::new(15, 2));
        f.sum("32", "Line 23 plus line 30", &["23", "30"]);
        if f.get("32") != f.get("12") {
            f.minus("33", "Taxed at 20%", "22", "32");
            f.times("34", "20% tax", "33", Decimal::new(20, 2));
            if !f.get("14").is_zero() {
                f.sum("35", "Lines 17, 32 and 33", &["17", "32", "33"]);
                f.minus("36", "Taxed at 25%", "12", "35");
                f.times("37", "25% tax", "36", Decimal::new(25, 2));
            }
        }
        f.sum("38", "Lines 18, 31, 34 and 37", &["18", "31", "34", "37"]);
        f.set("39", "Tax on line 12 at 26% and 28%", two_rates(base), "26% and 28% rates");
        f.smaller("40", "Smaller of line 38 or line 39", "38", "39");
        f.set("7", "Tax on line 6", f.get("40"), "Line 40");
    } else {
        f.set("7", "Tax on line 6", two_rates(base), "26% and 28% rates");
    }
    f.set("8", "AMT foreign tax credit", input.foreign_tax_credit, "Same as the regular credit when Form 1116 is not required");
    f.minus_floor("9", "Tentative minimum tax", "7", "8");
    f.set(
        "10",
        "Regular tax",
        pos(input.regular_tax + input.premium_repayment - input.foreign_tax_credit),
        "Form 1040 line 16, plus Schedule 2 line 1z, minus Schedule 3 line 1",
    );
    f.minus_floor("11", "Alternative minimum tax", "9", "10");
    f
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;

    fn tax(status: FilingStatus, income: i64) -> Decimal {
        regular_tax(rules(), status, dollars(income))
    }

    #[test]
    fn matches_the_example_printed_with_the_2026_table() {
        // Row $25,200 to $25,250 of the published table: 2,779 / 2,531 / 2,779 / 2,673.
        assert_eq!(tax(FilingStatus::Single, 25_200), dollars(2_779));
        assert_eq!(tax(FilingStatus::MarriedJoint, 25_249), dollars(2_531));
        assert_eq!(tax(FilingStatus::MarriedSeparate, 25_200), dollars(2_779));
        assert_eq!(tax(FilingStatus::HeadOfHousehold, 25_200), dollars(2_673));
    }

    #[test]
    fn schedule_takes_over_at_100_000() {
        // $5,800 + 22% of $49,600.
        assert_eq!(tax(FilingStatus::Single, 100_000), dollars(16_712));
        // $192,979.25 + 37% of $359,400.
        assert_eq!(tax(FilingStatus::Single, 1_000_000), dollars(325_957));
        // $206,583.50 + 37% of $231,300.
        assert_eq!(tax(FilingStatus::MarriedJoint, 1_000_000), dollars(292_165));
    }

    #[test]
    fn separate_returns_add_back_the_lost_amt_exemption() {
        // Example in the 2026 Form 6251 instructions: $660,200 becomes $670,200.
        let result =
            line_16(rules(), FilingStatus::MarriedSeparate, TaxInputs { taxable_income: dollars(644_100), ..TaxInputs::default() });
        let at = |agi: i64| {
            form_6251(
                rules(),
                FilingStatus::MarriedSeparate,
                AmtInputs {
                    agi: dollars(agi),
                    total_deductions: dollars(16_100),
                    senior_deduction: Decimal::ZERO,
                    taxes_or_standard: dollars(16_100),
                    state_refund: Decimal::ZERO,
                    private_activity_interest: Decimal::ZERO,
                    regular_tax: result.tax,
                    premium_repayment: Decimal::ZERO,
                    foreign_tax_credit: Decimal::ZERO,
                    section_1250: Decimal::ZERO,
                    result: &result,
                },
            )
            .get("4")
        };
        assert_eq!(at(640_200), dollars(640_200));
        assert_eq!(at(660_200), dollars(670_200));
        assert_eq!(at(900_000), dollars(970_100));
    }

    #[test]
    fn the_minimum_tax_caps_section_1250_gain_without_other_gain() {
        let gain = TaxInputs {
            taxable_income: dollars(374_000),
            net_capital_gain: dollars(30_000),
            section_1250: dollars(30_000),
            ..TaxInputs::default()
        };
        let result = line_16(rules(), FilingStatus::Single, gain);
        let f = form_6251(
            rules(),
            FilingStatus::Single,
            AmtInputs {
                agi: dollars(390_100),
                total_deductions: dollars(16_100),
                senior_deduction: Decimal::ZERO,
                taxes_or_standard: dollars(16_100),
                state_refund: Decimal::ZERO,
                private_activity_interest: Decimal::ZERO,
                regular_tax: result.tax,
                premium_repayment: Decimal::ZERO,
                foreign_tax_credit: Decimal::ZERO,
                section_1250: dollars(30_000),
                result: &result,
            },
        );
        // Line 6 is 300,000. 28% of 270,000 minus 4,890 is 70,710, and 25% of 30,000 is 7,500.
        assert_eq!((f.get("6"), f.get("7")), (dollars(300_000), dollars(78_210)));
    }

    #[test]
    fn preferential_income_inside_the_zero_bracket_is_untaxed() {
        let result = line_16(
            rules(),
            FilingStatus::Single,
            TaxInputs { taxable_income: dollars(49_450), qualified_dividends: dollars(10_000), ..TaxInputs::default() },
        );
        assert_eq!(result.tax, tax(FilingStatus::Single, 39_450));
    }

    #[test]
    fn schedule_d_worksheet_agrees_with_the_simple_one_without_special_gain() {
        let input = TaxInputs {
            taxable_income: dollars(180_000),
            qualified_dividends: dollars(4_000),
            net_capital_gain: dollars(30_000),
            ..TaxInputs::default()
        };
        let simple = qualified_dividend_worksheet(rules(), FilingStatus::Single, input).tax;
        let long = schedule_d_worksheet(rules(), FilingStatus::Single, input).tax;
        assert_eq!(simple, long);
    }

    #[test]
    fn section_1250_gain_is_capped_at_25_percent() {
        let base = TaxInputs { taxable_income: dollars(180_000), net_capital_gain: dollars(30_000), ..TaxInputs::default() };
        let with_1250 = TaxInputs { section_1250: dollars(10_000), ..base };
        let a = line_16(rules(), FilingStatus::Single, base).tax;
        let b = line_16(rules(), FilingStatus::Single, with_1250).tax;
        // $10,000 moves from 15% to the 24% ordinary bracket, which is below the 25% cap.
        assert_eq!(b - a, dollars(900));
    }
}
