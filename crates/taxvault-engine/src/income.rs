//! Interest, dividends, retirement, Social Security, government payments and other income,
//! before the adjustments and credits.

use rust_decimal::Decimal;
use taxvault_core::{
    money, pos, DateYmd, DigitalIncomeKind, FilingStatus, OtherIncomeKind, Owner, Retirement, Return, StateTaxDeducted, StudentWho,
};

use crate::form::{Form, Statement};
use crate::form_1042s;
use crate::issues::Issues;
use crate::rules::Rules;

/// Early retirement distributions of one person.
#[derive(Default, Clone)]
pub struct Early {
    pub taxable: Decimal,
    pub exception: Decimal,
    pub code: String,
}

#[derive(Default)]
pub struct Income {
    pub taxable_interest: Decimal,
    pub exempt_interest: Decimal,
    pub private_activity: Decimal,
    pub us_obligations: Decimal,
    /// Part of the dividends that came from U.S. Treasury interest.
    pub us_dividends: Decimal,
    pub early_withdrawal_penalty: Decimal,
    pub ordinary_dividends: Decimal,
    /// Part of the ordinary dividends that a nonresident is not taxed on.
    pub exempt_dividends: Decimal,
    pub qualified_dividends: Decimal,
    pub reit_dividends: Decimal,
    pub capital_gain_distributions: Decimal,
    pub foreign_tax: Decimal,
    pub schedule_b: Option<Form>,

    pub unemployment: Decimal,
    pub unemployment_repaid: Decimal,
    pub family_leave: Decimal,
    pub state_refund: Decimal,

    pub ira_count: usize,
    pub ira_gross: Decimal,
    pub ira_taxable: Decimal,
    pub ira_rollover: bool,
    /// Part of the IRA money went straight to a charity.
    pub ira_charity: bool,
    /// Disability pensions before the minimum retirement age, which count as pay on line 1h.
    pub disability_pay: [Decimal; 2],
    pub pension_gross: Decimal,
    pub pension_taxable: Decimal,
    /// Part of the pensions from annuities outside a retirement plan. Form 8960 counts them.
    pub annuities: Decimal,
    pub pension_rollover: bool,
    /// Early retirement distributions: yours, then your spouse's.
    pub early: [Early; 2],
    /// Taken out of retirement accounts in 2026 and not put back. It lowers the saver's credit.
    pub withdrawn: Decimal,

    pub benefits: Decimal,

    pub gambling: Decimal,
    pub jury_duty: Decimal,
    /// Part of the jury pay that went to an employer.
    pub jury_duty_returned: Decimal,
    pub alaska_fund: Decimal,
    /// Pay without a Form W-2: yours, then your spouse's.
    pub household_pay: [Decimal; 2],
    pub strike_pay: [Decimal; 2],
    pub prizes: Decimal,
    pub hobby: Decimal,
    pub scholarship: Decimal,
    /// Part of the scholarships that is on Forms 1042-S.
    pub scholarship_1042s: Decimal,
    /// Pay and scholarships that the payer left untaxed because of a treaty.
    pub exempt_1042s: Decimal,
    /// The part of it that is pay for a job or training.
    pub exempt_pay_1042s: Decimal,
    /// Scholarships that the payer left untaxed because of a treaty.
    pub exempt_scholarship_1042s: Decimal,
    /// Interest on Forms 1042-S that a nonresident is taxed on.
    pub taxed_interest_1042s: Decimal,
    pub other: Decimal,
    pub other_note: String,
    pub statements: Vec<Statement>,
    pub digital: Decimal,

    /// Withholding on Forms 1099 and SSA-1099.
    pub withheld_1099: Decimal,
    /// Withholding on Form W-2G.
    pub withheld_other: Decimal,
    pub withheld_1042s: Decimal,
    /// State income tax withheld on Forms 1099-R.
    pub state_withheld: Decimal,
    pub california_withheld: Decimal,
    /// California exempts these.
    pub california_exempt_other: Decimal,
}

pub fn read(facts: &Return, rules: &Rules, nonresident: bool, issues: &mut Issues) -> Income {
    let mut income = Income::default();
    interest_and_dividends(facts, rules, nonresident, &mut income, issues);
    government(facts, &mut income, issues);
    retirement(facts, rules, &mut income, issues);
    other(facts, nonresident, &mut income, issues);
    form_1042s::add(facts, rules, nonresident, &mut income, issues);
    income
}

fn interest_and_dividends(facts: &Return, rules: &Rules, nonresident: bool, income: &mut Income, issues: &mut Issues) {
    let california = facts.california.status.files();
    let mut b = Form::new("f1040sb", "Schedule B", "Interest and Ordinary Dividends", "08");
    let mut row = 0;
    for (index, item) in facts.interest.iter().enumerate() {
        let payer = item.payer.trim();
        let taxable = item.taxable.v() + item.us_obligations.v();
        if payer.is_empty() {
            issues.fix(
                &format!("interest.{index}.payer"),
                "interest",
                format!("Name the payer on Form 1099-INT number {}", index + 1),
                "Use the name printed on the form.",
            );
        }
        if item.taxable.is_blank() && item.us_obligations.is_blank() {
            issues.fix(
                &format!("interest.{index}.amount"),
                "interest",
                format!("Enter the interest from {}", if payer.is_empty() { "this payer" } else { payer }),
                "Boxes 1 and 3. Type 0 if both are empty on the form. Interest under $10 counts even when the bank sends no form.",
            );
        }
        if california && !item.tax_exempt.is_zero() && item.tax_exempt_california.v() > item.tax_exempt.v() {
            issues.fix(
                &format!("interest.{index}.california"),
                "interest",
                format!("{}: the part from California bonds is larger than box 8", if payer.is_empty() { "This payer" } else { payer }),
                "It is a part of box 8, so it cannot be larger.",
            );
        }
        if taxable > Decimal::ZERO {
            b.text(&format!("1.{row}.name"), "Payer", payer);
            b.set(&format!("1.{row}.amount"), "Interest", taxable, "Form 1099-INT, boxes 1 and 3");
            row += 1;
        }
        income.taxable_interest += taxable;
        income.us_obligations += item.us_obligations.v();
        income.exempt_interest += item.tax_exempt.v();
        income.private_activity += item.private_activity.v();
        income.early_withdrawal_penalty += item.early_withdrawal_penalty.v();
        income.foreign_tax += item.foreign_tax.v();
        income.withheld_1099 += item.federal_withheld.v();
    }
    let mut dividend_row = 0;
    for (index, item) in facts.dividends.iter().enumerate() {
        let payer = item.payer.trim();
        let label = if payer.is_empty() { "this payer" } else { payer };
        if payer.is_empty() {
            issues.fix(
                &format!("dividend.{index}.payer"),
                "dividends",
                format!("Name the payer on Form 1099-DIV number {}", index + 1),
                "Use the name printed on the form.",
            );
        }
        if item.ordinary.is_blank() {
            issues.fix(
                &format!("dividend.{index}.amount"),
                "dividends",
                format!("Enter the dividends from {label}"),
                "Box 1a. Type 0 if the box is empty on the form.",
            );
        }
        if item.ordinary.v() > Decimal::ZERO && item.qualified.is_blank() {
            issues.fix(
                &format!("dividend.{index}.qualified_blank"),
                "dividends",
                format!("Enter box 1b for {label}"),
                "Qualified dividends are taxed at lower rates. Type 0 if the box is empty on the form.",
            );
        }
        if item.qualified.v() > item.ordinary.v() {
            issues.fix(
                &format!("dividend.{index}.qualified"),
                "dividends",
                format!("{label}: box 1b is larger than box 1a"),
                "Qualified dividends are part of ordinary dividends, so they can never be more.",
            );
        }
        if item.section_199a.v() > item.ordinary.v() {
            issues.fix(
                &format!("dividend.{index}.199a"),
                "dividends",
                format!("{label}: box 5 is larger than box 1a"),
                "Section 199A dividends are part of ordinary dividends.",
            );
        }
        if item.section_1202.v() > Decimal::ZERO {
            issues.unsupported(
                &format!("dividend.{index}.1202"),
                "dividends",
                format!("{label} reports section 1202 gain in box 2c"),
                "The exclusion needs an adjustment on Form 8949 that TaxVault does not figure.",
                "Use a preparer or full tax software.",
            );
        }
        if item.ordinary.v() > Decimal::ZERO {
            b.text(&format!("5.{dividend_row}.name"), "Payer", payer);
            b.set(&format!("5.{dividend_row}.amount"), "Ordinary dividends", item.ordinary.v(), "Form 1099-DIV, box 1a");
            dividend_row += 1;
        }
        if nonresident {
            if item.ordinary.v() > Decimal::ZERO && item.exempt_nonresident.is_blank() {
                issues.fix(
                    &format!("dividend.{index}.exempt_nonresident"),
                    "dividends",
                    format!("Enter how much of box 1a from {label} is not taxed for nonresidents"),
                    "Two kinds are left out: dividends from companies outside the United States, even in a U.S. brokerage account, and interest-related dividends that a U.S. fund lists in its yearly tax letter. Money market and bond funds often have them. Enter 0 if there are none.",
                );
            } else if item.exempt_nonresident.v() > item.ordinary.v() {
                issues.fix(
                    &format!("dividend.{index}.exempt_nonresident"),
                    "dividends",
                    format!("{label}: the part that is not taxed is larger than box 1a"),
                    "It is a part of box 1a, so it cannot be larger.",
                );
            }
            income.exempt_dividends += item.exempt_nonresident.v().min(item.ordinary.v());
        }
        if california && item.us_obligations.v() > item.ordinary.v() {
            issues.fix(
                &format!("dividend.{index}.treasury"),
                "dividends",
                format!("{label}: the part from U.S. Treasury interest is larger than box 1a"),
                "It is a part of box 1a, so it cannot be larger.",
            );
        }
        if california && !item.tax_exempt.is_zero() && item.tax_exempt_california.v() > item.tax_exempt.v() {
            issues.fix(
                &format!("dividend.{index}.california"),
                "dividends",
                format!("{label}: the part from California bonds is larger than box 12"),
                "It is a part of box 12, so it cannot be larger.",
            );
        }
        let free_there = item.us_obligations.v() + if item.tax_exempt.is_zero() { Decimal::ZERO } else { item.tax_exempt_california.v() };
        if california && free_there > Decimal::ZERO && item.california_half.unanswered() {
            // Only the state estimate depends on it.
            issues.fix(
                &format!("dividend.{index}.california_half"),
                "california",
                format!("{label}: say whether the fund passed California's 50% test"),
                "California leaves the part from Treasury and California bonds untaxed only when at least half of the fund was in such bonds at the end of every quarter. The fund's yearly tax letter says whether it was.",
            );
        }
        income.ordinary_dividends += item.ordinary.v();
        income.qualified_dividends += item.qualified.v();
        income.capital_gain_distributions += item.capital_gain.v();
        income.reit_dividends += item.section_199a.v();
        income.exempt_interest += item.tax_exempt.v();
        income.private_activity += item.private_activity.v();
        if item.california_half.yes() {
            income.us_dividends += item.us_obligations.v();
        }
        income.foreign_tax += item.foreign_tax.v();
        income.withheld_1099 += item.federal_withheld.v();
    }
    if row > 14 || dividend_row > 15 {
        issues.note(
            "schedule_b.many",
            "interest",
            "Schedule B has more payers than lines",
            "The extra payers go on a second page 1 in the packet, which is allowed.",
            "Schedule B (2026)",
        );
    }

    // These reports are for citizens and residents, and so is Part III of Schedule B.
    if nonresident {
        issues.note(
            "nonresident.home_accounts",
            "nonresident",
            "Accounts in your home country",
            "Nonresidents do not file an FBAR or Form 8938 for accounts abroad, and interest and dividends from abroad are not on Form 1040-NR. Gains are different: if your main place of work or study was in the United States, sales in accounts abroad count too. All of this changes in the first year you are a U.S. resident for tax purposes.",
            "31 CFR 1010.350(b); Publication 519, chapter 2",
        );
        return;
    }

    let screening = &facts.screening;
    if screening.foreign_account.unanswered() {
        issues.fix(
            "screening.foreign_account",
            "screening",
            "Say whether you had a bank or investment account outside the United States",
            "Include accounts you can sign for and accounts shared with family. The question covers any time in 2026.",
        );
    }
    if screening.foreign_account.yes() {
        if screening.foreign_account_over_10k.unanswered() {
            issues.fix(
                "screening.fbar",
                "screening",
                "Say whether your foreign accounts together were ever over $10,000",
                "Add the highest 2026 balance of every account outside the United States.",
            );
        }
        if screening.foreign_account_over_10k.yes() {
            issues.review("screening.fbar_due", "screening", "File an FBAR for your foreign accounts", "FinCEN Form 114 goes to the Treasury online, separately from your tax return. It is due April 15, 2027, with an automatic extension to October 15. Penalties are high even when no tax is due.", "FinCEN Form 114 instructions; Schedule B (2026), Part III");
        }
        if screening.foreign_funds.unanswered() {
            issues.fix("screening.form_8621", "screening", "Answer the question about funds based outside the United States", "Mutual funds and similar funds from another country have their own form and much higher tax rules. This includes funds bought years ago at home.");
        }
        if screening.foreign_funds.yes() {
            issues.unsupported("screening.form_8621_due", "screening", "Foreign funds need Form 8621", "Each foreign mutual fund, ETF or similar fund needs its own Form 8621, and gains and payouts can be taxed at the highest rates with interest. TaxVault does not prepare it.", "Use a preparer with international experience.");
        }
        if screening.foreign_assets_over_8938.unanswered() {
            issues.fix("screening.form_8938", "screening", "Say whether your foreign accounts and investments passed the Form 8938 threshold", "In the United States, the thresholds start at $50,000 on December 31 or $75,000 at any time in 2026. They are double on a joint return.");
        }
        if screening.foreign_assets_over_8938.yes() {
            issues.unsupported(
                "screening.form_8938_due",
                "screening",
                "Form 8938 has to be attached",
                "Your foreign accounts and investments are above the reporting threshold. TaxVault does not prepare Form 8938.",
                "Use a preparer with international experience.",
            );
        } else {
            issues.review(
                "screening.foreign_income_check",
                "screening",
                "Report income from your foreign accounts",
                "Interest and dividends from foreign accounts count, even when tax was withheld abroad and no Form 1099 was sent. Enter them in U.S. dollars, at the exchange rate of the day you got them or a yearly average.",
                "Publication 550; Publication 54, chapter 1",
            );
        }
    }

    b.set("2", "Total interest", income.taxable_interest, "Total of the payers on line 1");
    b.set("4", "Taxable interest", income.taxable_interest, "Line 2 minus line 3 (none)");
    b.set("6", "Total ordinary dividends", income.ordinary_dividends, "Total of the payers on line 5");
    let limit = rules.federal.schedule_b.over;
    let over = income.taxable_interest > limit || income.ordinary_dividends > limit;
    let foreign = screening.foreign_account.yes();
    if over || foreign {
        b.check("7a_yes", "Foreign account", foreign);
        b.check("7a_no", "No foreign account", screening.foreign_account.no());
        if foreign {
            b.check("fbar_yes", "FinCEN Form 114 required", screening.foreign_account_over_10k.yes());
            b.check("fbar_no", "FinCEN Form 114 not required", screening.foreign_account_over_10k.no());
            if screening.foreign_account_over_10k.yes() {
                b.text("7b", "Countries", screening.foreign_account_countries.trim());
                if screening.foreign_account_countries.trim().is_empty() {
                    issues.fix(
                        "screening.countries",
                        "screening",
                        "Name the countries where your foreign accounts are",
                        "Schedule B, line 7b.",
                    );
                }
            }
        }
        b.check("8_no", "No foreign trust", true);
        b.attach_because(if over { "Interest or ordinary dividends are more than $1,500" } else { "You had a foreign account" });
    }
    income.schedule_b = Some(b);
}

fn government(facts: &Return, income: &mut Income, issues: &mut Issues) {
    for (index, item) in facts.government_payments.iter().enumerate() {
        let key = |code: &str| format!("government.{index}.{code}");
        income.unemployment += pos(item.unemployment.v() - item.repaid.v());
        income.unemployment_repaid += item.repaid.v().min(item.unemployment.v());
        if item.repaid.v() > item.unemployment.v() {
            issues.unsupported(
                &key("repaid"),
                "government",
                "You repaid more unemployment than you received in 2026",
                "Only benefits you got in 2026 and paid back in 2026 come off. Paying back benefits from an earlier year follows separate rules (section 1341).",
                "Enter only the part of box 1 that you paid back. For an earlier year, use a preparer.",
            );
        }
        income.family_leave += item.family_leave.v();
        income.withheld_1099 += item.federal_withheld.v();
        if item.from_california.yes() {
            income.california_exempt_other += item.family_leave.v();
        } else if facts.california.status.files()
            && item.from_california.unanswered()
            && item.unemployment.v() + item.family_leave.v() > Decimal::ZERO
        {
            issues.fix(
                &key("state"),
                "government",
                "Say whether California paid these benefits",
                "California does not tax unemployment or paid family leave benefits.",
            );
        }
        if item.state_refund.v() > Decimal::ZERO {
            match item.deducted_last_year {
                StateTaxDeducted::No => {}
                StateTaxDeducted::Yes if item.state_refund_taxable.is_blank() => issues.fix(&key("refund"), "government", "Work out how much of your state tax refund is taxable", "You itemized in 2025, so part of the refund can be income. Use the State and Local Income Tax Refund Worksheet in the Schedule 1 instructions, with your 2025 return in hand. The answer is between 0 and the whole refund."),
                StateTaxDeducted::NonresidentLimited if item.state_refund_taxable.is_blank() => issues.fix(&key("refund"), "government", "Work out how much of your state tax refund is taxable", "The tax that your 2025 deduction left out cannot make the refund taxable. On Schedule A of your 2025 Form 1040-NR, take line 1b from line 1a. Take that difference from the refund. What is left is taxable, or 0 if nothing is left. With more than one refund, take the difference off only once."),
                StateTaxDeducted::Yes | StateTaxDeducted::NonresidentLimited => {
                    if item.state_refund_taxable.v() > item.state_refund.v() {
                        issues.fix(&key("refund_high"), "government", "The taxable part of the refund is more than the refund", "Check both amounts.");
                    }
                    income.state_refund += item.state_refund_taxable.v();
                }
                // Form 1040-NR has no standard deduction, so the whole deduction lowered the tax.
                StateTaxDeducted::Nonresident => {
                    income.state_refund += item.state_refund.v();
                    issues.review(&key("refund_whole"), "government", "Your whole state tax refund is income", "You deducted all of the state tax on Form 1040-NR, which has no standard deduction to compare it with. Less counts if line 1b of its Schedule A was less than line 1a, so choose that answer then. Less also counts if you had no taxable income in 2025.", "Publication 525, Itemized Deduction Recoveries, Nonresident aliens");
                }
                StateTaxDeducted::Unanswered => issues.fix(&key("deducted"), "government", "Say whether you deducted state income tax on your 2025 federal return", "A state refund is only income if you deducted state income tax the year before. Look for Schedule A in your 2025 return."),
            }
        }
    }
    for (index, item) in facts.social_security.iter().enumerate() {
        income.benefits += item.net_benefits.v();
        income.withheld_1099 += item.federal_withheld.v();
        if item.net_benefits.is_blank() {
            issues.fix(&format!("benefits.{index}"), "benefits", "Enter box 5 of Form SSA-1099", "Net benefits for 2026.");
        }
        if item.federal_withheld.is_blank() {
            issues.fix(
                &format!("benefits.{index}.withheld"),
                "benefits",
                "Enter box 6 of Form SSA-1099",
                "This is federal tax you already paid. Type 0 if the box is empty on the form.",
            );
        }
        if item.lump_sum_for_prior_years.v() > Decimal::ZERO {
            issues.opportunity("benefits.lump_sum", "benefits", "Part of your benefits was for earlier years", "The lump-sum election can lower the tax. TaxVault uses the regular method, which is always allowed. Compare them with the worksheets in Publication 915.", "Publication 915, Lump-Sum Election");
        }
    }
    if income.benefits > Decimal::ZERO && !facts.dependents.is_empty() {
        issues.review(
            "benefits.whose",
            "benefits",
            "Check that no child's benefits are among yours",
            "Benefits paid for a child are the child's own income, even when the money comes to you. Enter only your own Form SSA-1099, and your spouse's on a joint return.",
            "Publication 915, Who is taxed",
        );
    }
    if income.benefits < Decimal::ZERO {
        issues.unsupported(
            "benefits.negative",
            "benefits",
            "Your net Social Security benefits are negative",
            "Repayments larger than the benefits follow separate rules.",
            "See Publication 915 or a preparer.",
        );
        income.benefits = Decimal::ZERO;
    }
}

/// Deductions for IRA contributions from the year of turning 70 and a half on make the same amount of
/// later gifts taxable, once for each person.
fn deducted_after_70(facts: &Return, rules: &Rules, spouse: bool, issues: &mut Issues) -> Decimal {
    let gave = facts.retirement.iter().any(|item| item.owner.is_spouse() == spouse && item.to_charity.v() > Decimal::ZERO);
    if !gave {
        return Decimal::ZERO;
    }
    let (owner, deducted, contribution, key) = if spouse {
        (&facts.spouse, facts.ira_gifts.deducted_spouse, facts.adjustments.ira_spouse, "ira_gifts.deducted_spouse")
    } else {
        (&facts.you, facts.ira_gifts.deducted_you, facts.adjustments.ira_you, "ira_gifts.deducted_you")
    };
    // Someone who turned 70 and a half this year has no earlier year that counts.
    let earlier = owner.dob().is_some_and(|dob| DateYmd::new(rules.federal.meta.tax_year - 71, 7, 1).is_some_and(|limit| dob < limit));
    if earlier && deducted.is_blank() {
        issues.fix(
            key,
            "retirement",
            format!("Enter the IRA contributions {} deducted since the year of turning 70 and a half", if spouse { "your spouse" } else { "you" }),
            format!("A gift from an IRA is tax-free only as far as it is more than these. Look for the IRA deduction on Schedule 1 of each return from that year on. A joint return shows both of you together there, so count only {} part. Type 0 if there were none.", if spouse { "your spouse's" } else { "your own" }),
        );
    }
    if contribution.v() > Decimal::ZERO {
        issues.unsupported(
            "retirement.gift_and_contribution",
            "retirement",
            "A gift from an IRA and a contribution to one for the same year",
            "The deduction for the contribution makes the same amount of the gift taxable, and the taxable part can lower the deduction. TaxVault does not work out the two together.",
            "Use a preparer or full tax software. A contribution to a Roth IRA does not touch the gift.",
        );
    }
    if earlier {
        deducted.v()
    } else {
        Decimal::ZERO
    }
}

/// The part of an IRA payment that went straight to a charity. It is not income from age 70 and a half.
fn charity_from_ira(item: &Retirement, facts: &Return, rules: &Rules, code: &str, payer: &str, issues: &mut Issues) -> Decimal {
    let year = rules.federal.meta.tax_year;
    let owner = if item.owner.is_spouse() { &facts.spouse } else { &facts.you };
    // Someone born by June 30 turns 70 and a half by the end of the year.
    let old_enough = item.is_ira.yes() && owner.dob().is_some_and(|dob| DateYmd::new(year - 70, 7, 1).is_some_and(|limit| dob < limit));
    if old_enough && item.to_charity.is_blank() {
        issues.fix(
            code,
            "retirement",
            format!("{payer}: say how much the IRA paid straight to a charity"),
            "From age 70 and a half, that part is not taxed. Type 0 if there was none.",
        );
    }
    if !old_enough && item.to_charity.v() > Decimal::ZERO {
        issues.fix(
            code,
            "retirement",
            format!("{payer}: gifts straight from an IRA start at age 70 and a half"),
            "Take the amount out. If you gave IRA money to a charity before that age, the withdrawal is taxed and the gift can go under deductions.",
        );
        return Decimal::ZERO;
    }
    if item.to_charity.v() > Decimal::ZERO {
        issues.review(
            &format!("{code}_check"),
            "retirement",
            format!("{payer}: check the gift from your IRA"),
            "The IRA had to pay the charity directly, after you turned 70 and a half, and you got nothing in return. A donor-advised fund does not count. Keep the charity's letter, and do not list the same gift under deductions.",
            "Instructions for Form 1040 (2026), lines 4a and 4b",
        );
    }
    item.to_charity.v()
}

fn retirement(facts: &Return, rules: &Rules, income: &mut Income, issues: &mut Issues) {
    let year = rules.federal.meta.tax_year;
    let mut gifts = [Decimal::ZERO; 2];
    let mut deducted = [deducted_after_70(facts, rules, false, issues), deducted_after_70(facts, rules, true, issues)];
    let (mut ira_rolled, mut ira_given) = (Decimal::ZERO, Decimal::ZERO);
    for (index, item) in facts.retirement.iter().enumerate() {
        let payer = if item.payer.trim().is_empty() { format!("Form 1099-R number {}", index + 1) } else { item.payer.trim().to_string() };
        let key = |code: &str| format!("retirement.{index}.{code}");
        let codes: String = item.codes.to_ascii_uppercase().chars().filter(char::is_ascii_alphanumeric).collect();
        income.withheld_1099 += item.federal_withheld.v();
        income.state_withheld += item.state_withheld.v();
        if item.state.trim().eq_ignore_ascii_case("CA") {
            income.california_withheld += item.state_withheld.v();
        }
        if item.owner == Owner::Unanswered && facts.filing.status == FilingStatus::MarriedJoint {
            issues.fix(
                &key("whose"),
                "retirement",
                format!("{payer}: say whose it is"),
                "The 10% tax on early withdrawals is figured for each person.",
            );
        }
        if item.gross.is_blank() || codes.is_empty() {
            issues.fix(
                &key("basics"),
                "retirement",
                format!("{payer}: enter box 1 and the codes in box 7a"),
                "The code in box 7a decides how the payment is taxed.",
            );
            continue;
        }
        if item.federal_withheld.is_blank() {
            issues.fix(
                &key("withheld"),
                "retirement",
                format!("{payer}: enter box 4"),
                "This is federal tax you already paid. Type 0 if the box is empty on the form.",
            );
        }
        if item.state_withheld.v() > Decimal::ZERO && item.state.trim().is_empty() {
            issues.fix(
                &key("state"),
                "retirement",
                format!("{payer}: choose the state in box 15"),
                "TaxVault needs it to place the withholding on the right state return.",
            );
        }
        if let Some(code) = codes.chars().find(|code| !"12347BDGHLMQY".contains(*code)) {
            issues.unsupported(&key("code"), "retirement", format!("{payer} uses distribution code {code}"), "TaxVault supports codes 1, 2, 3, 4, 7, B, D, G, H, L, M, Q and Y. Other codes, such as J and T for Roth IRAs or 8 and P for excess contributions, need Form 8606 or special steps.", "Use a preparer or full tax software.");
            continue;
        }
        let annuity = codes.contains('D');
        if annuity && codes.contains(['1', '3']) {
            issues.unsupported(
                &key("early_annuity"),
                "retirement",
                format!("{payer} paid you early from an annuity"),
                "Code D with 1 or 3 is money from an annuity you bought yourself, before age 59 and a half or for a disability. It has its own rules for the 10% tax.",
                "Use a preparer or full tax software.",
            );
            continue;
        }
        if item.is_ira.unanswered() {
            issues.fix(
                &key("is_ira"),
                "retirement",
                format!("{payer}: say whether box 7b is marked"),
                "IRA money and pension money go on different lines, and only IRA money brings the questions about after-tax contributions.",
            );
            continue;
        }
        // Payers leave box 7b empty for a Roth IRA, and its money still goes on the IRA lines.
        let roth_qualified = codes.contains('Q');
        let ira = item.is_ira.yes() || roth_qualified;
        let direct_rollover = codes.contains('G') || codes.contains('H');
        // Inherited accounts (code 4) and gifts to charity cannot turn into a Roth IRA of the owner.
        // Money from a workplace plan only matters here when some of it was moved.
        let moved = ira || item.rolled_over.v() > Decimal::ZERO;
        let can_be_roth = moved && !direct_rollover && codes.contains(['1', '2', '3', '7']);
        let to_roth = can_be_roth && item.to_roth.yes();
        if ira && !roth_qualified && !direct_rollover {
            if item.has_basis.unanswered() {
                issues.fix(
                    &key("basis"),
                    "retirement",
                    format!("{payer}: say whether you ever put after-tax money in a traditional IRA"),
                    "Then part of every withdrawal is tax-free, and Form 8606 figures it.",
                );
            } else if item.has_basis.yes() || to_roth {
                issues.unsupported(&key("form_8606"), "retirement", format!("{payer} needs Form 8606"), "After-tax contributions and Roth conversions are figured across all of your IRAs on Form 8606. TaxVault does not prepare it.", "Use a preparer or full tax software. Keep every Form 8606 you have filed.");
            }
        }
        if can_be_roth && item.to_roth.unanswered() {
            issues.fix(
                &key("to_roth"),
                "retirement",
                format!("{payer}: say whether any of this money went into a Roth IRA"),
                "Moving it to a Roth IRA is not tax-free, unlike a move to another plan or a traditional IRA.",
            );
        }
        if !ira && to_roth {
            issues.unsupported(
                &key("plan_to_roth"),
                "retirement",
                format!("{payer}: money from a workplace plan went into a Roth IRA"),
                "That part is taxed for 2026, but without the 10% tax on early withdrawals. TaxVault does not split it.",
                "Use a preparer or full tax software.",
            );
        }
        let gross = item.gross.v();
        let taxable = if roth_qualified {
            Decimal::ZERO
        } else if item.taxable.is_blank() {
            if item.taxable_not_determined && ira && item.has_basis.no() {
                gross
            } else {
                issues.fix(&key("taxable"), "retirement", format!("{payer}: enter box 2a"), "If the form says 'taxable amount not determined' and this is a pension, ask the payer for your after-tax contributions. The Simplified Method in Publication 575 gives the amount.");
                continue;
            }
        } else {
            item.taxable.v()
        };
        if taxable > gross {
            issues.fix(&key("taxable_high"), "retirement", format!("{payer}: box 2a is larger than box 1"), "Check both boxes.");
        }
        // Payments after a death (code 4) are left to the question about earlier withdrawals. An
        // annuity from outside a retirement plan (code D) and a loan that only counts as a payment
        // (code L) do not matter there.
        if !direct_rollover && !codes.contains(['4', 'D', 'L']) {
            income.withdrawn += pos(gross - item.rolled_over.v());
        }
        if codes.contains('L') && item.rolled_over.v() > Decimal::ZERO {
            issues.fix(&key("loan_rollover"), "retirement", format!("{payer}: this loan cannot be rolled over"), "Code L is a loan from the plan that counts as a payment because it was not paid back in time. It is taxed even if you pay it back later. Take the amount you moved out.");
        }
        if codes.contains('D') && item.rolled_over.v() > Decimal::ZERO {
            issues.fix(&key("annuity_rollover"), "retirement", format!("{payer}: money from this annuity cannot be rolled over"), "Code D is an annuity that you bought yourself, outside a retirement plan. Its payments are taxed even if you put the money into an IRA. Take the amount you moved out.");
        }
        let rolled = item.rolled_over.v().min(taxable);
        let offset = codes.contains('M');
        if rolled > Decimal::ZERO {
            issues.review(
                &key("rollover"),
                "retirement",
                format!("{payer}: check your rollover"),
                format!("{} Only one IRA-to-IRA rollover is allowed in any 12 months. If IRA money went into a workplace plan, or went back in 2027, add a statement that says so.", if offset { "Code M is a plan loan that was settled with your account. The same amount has to reach the new account by the due date of this return, with extensions." } else { "The money had to reach the new account within 60 days." }),
                "Publication 590-A",
            );
        } else if offset && taxable > Decimal::ZERO {
            issues.opportunity(
                &key("loan_offset"),
                "retirement",
                format!("{payer}: you can still undo the tax on your plan loan"),
                format!("Code M means that the plan settled a loan with your account when you left the job or the plan ended. If you put up to {} of your own money into a traditional IRA by the due date of this return, with extensions, that part is not taxed. Enter it as money you moved.", money(taxable)),
                "Publication 590-A, Plan loan offset",
            );
        }
        let given = charity_from_ira(item, facts, rules, &key("charity"), &payer, issues).min(taxable - rolled);
        let taxed = given.min(deducted[usize::from(item.owner.is_spouse())]);
        deducted[usize::from(item.owner.is_spouse())] -= taxed;
        if taxed > Decimal::ZERO {
            issues.review(
                &key("charity_taxed"),
                "retirement",
                format!("{payer}: {} of your gift is taxed", money(taxed)),
                "That much was deducted in IRA contributions since the year of turning 70 and a half. A gift that is taxed can count as an ordinary cash gift, so add this part under Home, medical and charity. Keep the numbers for next year, when only the contributions that this gift did not use up count.",
                "Publication 590-B, Qualified charitable distributions and Appendix D",
            );
        }
        let given = given - taxed;
        gifts[usize::from(item.owner.is_spouse())] += item.to_charity.v();
        let taxable = taxable - rolled - given;
        if codes.contains('Y') && item.to_charity.is_zero() {
            issues.fix(
                &key("charity_code"),
                "retirement",
                format!("{payer}: code Y means the IRA paid a charity"),
                "Enter the amount that went straight to the charity.",
            );
        }
        if codes.contains('3') && !ira {
            if item.past_minimum_age.unanswered() {
                issues.fix(
                    &key("minimum_age"),
                    "retirement",
                    format!("{payer}: say whether you had reached the plan's minimum retirement age"),
                    "Code 3 is a disability pension. Until that age it counts as pay, which can bring the earned income credit. The plan can tell you the age.",
                );
            }
            if item.past_minimum_age.no() {
                income.disability_pay[usize::from(item.owner.is_spouse())] += taxable;
                continue;
            }
        }
        if ira {
            income.ira_count += 1;
            income.ira_gross += gross;
            income.ira_taxable += taxable;
            ira_rolled += if direct_rollover { gross } else { rolled };
            ira_given += given;
        } else {
            income.pension_gross += gross;
            income.pension_taxable += taxable;
            if annuity {
                income.annuities += taxable;
            }
            income.pension_rollover |= direct_rollover || rolled > Decimal::ZERO;
        }
        if codes.contains('1') {
            let early = &mut income.early[usize::from(item.owner.is_spouse())];
            early.taxable += taxable;
            let exception = item.penalty_exception.v();
            if exception > taxable {
                issues.fix(
                    &key("exception"),
                    "retirement",
                    format!("{payer}: the exception is larger than the taxable amount"),
                    "The exception can only cover the taxable part.",
                );
            }
            if exception.is_zero() && taxable > Decimal::ZERO {
                let both = "certain medical costs (05), a birth or adoption, up to $5,000 (19), total disability (03), or an IRS levy (10)";
                let own = if ira {
                    "a first home, up to $10,000 (09), college (08), health insurance while unemployed (07)"
                } else {
                    "leaving the job in or after the year you turned 55 (01), a divorce order that gave you the money (06)"
                };
                issues.opportunity(
                    &key("exceptions"),
                    "retirement",
                    format!("{payer}: the 10% tax of {} has exceptions", money(taxable * rules.federal.early_withdrawals.rate)),
                    format!("It does not apply to money for {own}, {both}. The full list is in the Form 5329 instructions, line 2. Enter the part that is covered and its number."),
                    "Instructions for Form 5329 (2026), line 2",
                );
            }
            if exception > Decimal::ZERO {
                let code = item.penalty_exception_code.trim();
                if code.len() != 2 || !code.chars().all(|c| c.is_ascii_digit()) {
                    issues.fix(&key("exception_code"), "retirement", format!("{payer}: enter the two-digit exception number"), "The list is in the Form 5329 instructions, line 2. For example, 05 is certain medical expenses and 08 is higher education (IRA only).");
                }
                early.exception += exception.min(taxable);
                if early.code.is_empty() {
                    early.code = code.to_string();
                } else if early.code != code {
                    early.code = "99".into();
                }
                issues.review(
                    &key("exception_check"),
                    "retirement",
                    format!("{payer}: check that the 10% tax exception applies"),
                    "Each exception has its own limits, and some only work for IRAs or only for workplace plans.",
                    "Instructions for Form 5329, line 2",
                );
            }
            let owner = if item.owner.is_spouse() { &facts.spouse } else { &facts.you };
            let near_59 =
                owner.dob().and_then(|dob| DateYmd::new(dob.year() + 59, dob.month(), dob.day())).is_some_and(|day| day.year() < year);
            if near_59 {
                issues.review(&key("age"), "retirement", format!("{payer} uses code 1, but you may have been over age 59 and a half"), "Code 1 means early distribution. If you were older than 59 and a half on that day, ask for a corrected form or claim exception 12.", "Instructions for Form 5329");
            }
        }
    }
    income.ira_rollover = ira_rolled > Decimal::ZERO;
    income.ira_charity = ira_given > Decimal::ZERO;
    if income.ira_rollover && income.ira_charity {
        // Line 4c wants the amounts when more than one of its boxes is marked.
        income.statements.push(Statement {
            title: "Lines 4b and 4c, IRA distributions".into(),
            text: format!("Line 4b: {} rollover and {} QCD", money(ira_rolled), money(ira_given)),
        });
    }
    minimum_withdrawals(facts, rules, issues);
    let pension = |item: &Retirement| {
        item.is_ira.no() && item.taxable.v() > Decimal::ZERO && item.codes.contains(['2', '3', '7']) && !item.codes.contains(['D', 'd'])
    };
    if facts.retirement.iter().any(pension) {
        issues.opportunity(
            "retirement.officers",
            "retirement",
            "Retired police officers, firefighters, chaplains and rescue crews can leave out up to $3,000",
            "It covers health and long-term care premiums paid from a government pension. TaxVault does not subtract it.",
            "Instructions for Form 1040 (2026), lines 5a and 5b",
        );
    }
    let most = rules.federal.charity_from_ira.maximum;
    if gifts.iter().any(|total| *total > most) {
        issues.fix(
            "retirement.charity_limit",
            "retirement",
            format!("Gifts straight from an IRA stop at {} a year for each person", money(most)),
            "Enter only the part up to the limit. The rest is taxed as an ordinary withdrawal and can go under deductions.",
        );
    }
}

/// Nothing on the return shows a withdrawal that was never taken, so the age has to raise it.
fn minimum_withdrawals(facts: &Return, rules: &Rules, issues: &mut Issues) {
    let old_enough =
        |person: &taxvault_core::Person| person.dob().is_some_and(|dob| dob.age_at_year_end(rules.federal.meta.tax_year) >= 73);
    let joint = facts.filing.status == FilingStatus::MarriedJoint;
    let inherited = facts.retirement.iter().any(|item| item.codes.contains('4'));
    if old_enough(&facts.you) || (joint && old_enough(&facts.spouse)) || inherited {
        issues.review(
            "retirement.minimum",
            if facts.retirement.is_empty() { "situations" } else { "retirement" },
            "Check that enough money came out of your retirement accounts",
            "From the year you turn 73, a minimum has to come out of traditional IRAs and most workplace plans each year. Inherited accounts often have a yearly minimum at any age. If you turned 73 in 2026, the first one can wait until April 1, 2027. Too little costs 25% of the missing amount on Form 5329, which TaxVault does not prepare for this.",
            "Publication 590-B; Instructions for Form 5329 (2026), Part IX",
        );
    }
}

fn other(facts: &Return, nonresident: bool, income: &mut Income, issues: &mut Issues) {
    let mut notes: Vec<String> = Vec::new();
    for (index, item) in facts.other_income.iter().enumerate() {
        let amount = item.amount.v();
        let key = |code: &str| format!("other.{index}.{code}");
        if item.kind == OtherIncomeKind::Unanswered {
            issues.fix(
                &key("kind"),
                "other_income",
                format!("Choose the type of other income number {}", index + 1),
                "The type decides the line on Schedule 1.",
            );
        }
        if item.amount.is_blank() {
            issues.fix(
                &key("amount"),
                "other_income",
                format!("Enter the amount of other income number {}", index + 1),
                "Use the full amount before any tax was withheld.",
            );
        }
        match item.kind {
            OtherIncomeKind::Gambling => {
                income.gambling += amount;
                income.withheld_other += item.federal_withheld.v();
                if item.california_lottery {
                    income.california_exempt_other += amount;
                }
            }
            OtherIncomeKind::JuryDuty => {
                income.jury_duty += amount;
                income.jury_duty_returned += item.given_to_employer.v().min(amount);
                if item.given_to_employer.v() > amount {
                    issues.fix(
                        &key("jury"),
                        "other_income",
                        "The jury pay you gave to your employer is more than the jury pay",
                        "Enter only the part you handed over.",
                    );
                }
            }
            OtherIncomeKind::AlaskaFund => income.alaska_fund += amount,
            OtherIncomeKind::Household => {
                income.household_pay[usize::from(item.owner.is_spouse())] += amount;
                let au_pair =
                    if nonresident { " An au pair on a J-1 visa usually gets no Form W-2, and the stipend belongs here." } else { "" };
                issues.review(&key("household"), "other_income", "Check that the family you worked for did not owe you a Form W-2", format!("They have to send one when they paid you $3,000 or more in cash in 2026, or withheld tax. If you worked for many clients and decided how to do the work, it is self-employment instead.{au_pair}"), "Instructions for Form 1040 (2026), line 1b");
            }
            OtherIncomeKind::Strike => income.strike_pay[usize::from(item.owner.is_spouse())] += amount,
            OtherIncomeKind::Prize => income.prizes += amount,
            OtherIncomeKind::Hobby => income.hobby += amount,
            OtherIncomeKind::Scholarship => {
                income.scholarship += amount;
                let abroad = if nonresident {
                    " Leave out money from outside the United States, such as a grant from your own government, a foundation or your family. Form 1040-NR does not tax it."
                } else {
                    ""
                };
                issues.review(&key("scholarship"), "other_income", "Check the taxable part of your scholarship", format!("Only the part spent on tuition, required fees, books and required equipment is tax-free, and only for a degree student. Room, board and travel are taxable.{abroad}"), "Publication 970, chapter 1; Publication 519, chapter 2");
                if facts.education.iter().any(|school| school.who == StudentWho::Dependent) {
                    issues.review(
                        &key("scholarship_whose"),
                        "other_income",
                        "Check whose scholarship this is",
                        "You entered college costs of a dependent. A dependent's scholarship is the dependent's income and goes on the dependent's own return, if one is due. Enter only your own here, or your spouse's on a joint return.",
                        "Publication 970, chapter 1",
                    );
                }
                if nonresident && item.federal_withheld.v() > Decimal::ZERO {
                    issues.fix(
                        &key("on_1042s"),
                        "other_income",
                        "Enter this scholarship under Form 1042-S",
                        "Tax taken from a nonresident's scholarship is on that form. Enter it there and remove this entry.",
                    );
                }
            }
            OtherIncomeKind::Other => {
                income.other += amount;
                if item.description.trim().is_empty() {
                    issues.fix(
                        &key("description"),
                        "other_income",
                        "Describe your other income",
                        "Schedule 1, line 8z, asks for the type.",
                    );
                } else {
                    notes.push(format!("{} {}", item.description.trim(), money(amount)));
                }
            }
            OtherIncomeKind::Unanswered => {}
        }
        if item.kind != OtherIncomeKind::Gambling {
            income.withheld_1099 += item.federal_withheld.v();
        }
        let pay = matches!(item.kind, OtherIncomeKind::Household | OtherIncomeKind::Strike);
        if pay && item.owner == Owner::Unanswered && facts.filing.status == FilingStatus::MarriedJoint {
            issues.fix(
                &key("whose"),
                "other_income",
                format!("Say who earned other income number {}", index + 1),
                "It counts as that person's earnings.",
            );
        }
    }
    if income.gambling > Decimal::ZERO {
        issues.note("other.gambling", "other_income", "Gambling winnings are reported in full", "Losses do not reduce this line. They count only if you itemize, and from 2026 only 90% of the losses can be deducted, up to your winnings.", "Schedule A (2026), line 17a");
    }
    if income.family_leave > Decimal::ZERO {
        notes.push(format!("Paid family leave {}", money(income.family_leave)));
        income.other += income.family_leave;
    }
    income.other_note = notes.join("; ");

    for (index, item) in facts.digital_income.iter().enumerate() {
        if item.kind == DigitalIncomeKind::Unanswered || item.amount.is_blank() {
            issues.fix(
                &format!("digital.{index}"),
                "digital_income",
                format!("Finish digital income number {}", index + 1),
                "Choose the type and enter the dollar value on the day you received the tokens.",
            );
        }
        income.digital += item.amount.v();
        income.withheld_1099 += item.federal_withheld.v();
        if item.kind == DigitalIncomeKind::Mining {
            issues.review("digital.mining", "digital_income", "Mining or validating as a business belongs on Schedule C", "Regular activity run for profit is self-employment and also owes self-employment tax. TaxVault treats what you entered here as occasional income.", "Digital asset FAQs on IRS.gov; Notice 2014-21");
        }
    }
    if income.digital > Decimal::ZERO {
        issues.review("digital.basis", "digital_income", "Keep the value of every token you received", "The value on the day you got control of the tokens is income now and becomes your cost when you sell them. This includes staking rewards and reward tokens such as BAT.", "Rev. Rul. 2023-14; Digital asset FAQs on IRS.gov");
    }
}

/// Social Security Benefits Worksheet, lines 6a and 6b.
pub fn taxable_benefits(
    rules: &Rules,
    status: FilingStatus,
    apart_all_year: bool,
    benefits: Decimal,
    other_income: Decimal,
    exempt_interest: Decimal,
    adjustments: Decimal,
) -> Form {
    let r = &rules.federal.social_security_benefits;
    let mut w = Form::new("ws_ss", "Worksheet", "Social Security Benefits Worksheet", "");
    w.set("1", "Benefits from box 5", benefits, "All Forms SSA-1099");
    w.times("2", "Half of the benefits", "1", r.first_rate);
    w.set("3", "Other income", other_income, "Form 1040, lines 1z, 2b, 3b, 4b, 5b, 7a and 8");
    w.set("4", "Tax-exempt interest", exempt_interest, "Form 1040, line 2a");
    w.sum("5", "Combined income", &["2", "3", "4"]);
    w.set("6", "Adjustments", adjustments, "Schedule 1, lines 11 to 20, 23 and 25");
    let combined = w.minus_floor("7", "Line 5 minus line 6", "5", "6");
    if status == FilingStatus::MarriedSeparate && !apart_all_year {
        w.times("16", "85% of line 7", "7", r.second_rate);
    } else {
        let joint = status == FilingStatus::MarriedJoint;
        w.set("8", "Base amount", if joint { r.base_joint } else { r.base }, "Set by law for your filing status");
        if combined <= w.get("8") {
            w.set("18", "Taxable benefits", Decimal::ZERO, "Line 7 is not more than the base amount");
            return w;
        }
        w.minus("9", "Amount over the base", "7", "8");
        w.set("10", "Second step", if joint { r.second_joint } else { r.second }, "Set by law for your filing status");
        w.minus_floor("11", "Amount over the second step", "9", "10");
        w.smaller("12", "Smaller of line 9 or line 10", "9", "10");
        w.times("13", "Half of line 12", "12", r.first_rate);
        w.smaller("14", "Smaller of line 2 or line 13", "2", "13");
        w.times("15", "85% of line 11", "11", r.second_rate);
        w.sum("16", "Line 14 plus line 15", &["14", "15"]);
    }
    w.times("17", "85% of the benefits", "1", r.second_rate);
    w.smaller("18", "Taxable benefits", "16", "17");
    w
}

/// The 10% tax on early retirement distributions, with a Form 5329 for each person when an
/// exception applies.
pub fn early_distribution_tax(rules: &Rules, income: &Income) -> (Decimal, Vec<Form>) {
    let rate = rules.federal.early_withdrawals.rate;
    if income.early.iter().all(|early| early.exception.is_zero()) {
        return (income.early.iter().map(|early| early.taxable).sum::<Decimal>() * rate, vec![]);
    }
    let mut forms = vec![];
    for (early, person) in income.early.iter().zip(["You", "Your spouse"]) {
        if early.taxable.is_zero() {
            continue;
        }
        let mut f = Form::new("f5329", "Form 5329", "Additional Taxes on Qualified Plans", "29");
        f.copy = Some(person.to_string());
        f.attach_because("Someone on this return claims an exception to the 10% tax on an early distribution");
        f.set("1", "Early distributions included in income", early.taxable, "Forms 1099-R with code 1, for this person");
        f.set("2", "Distributions not subject to the tax", early.exception, "Exception amount you entered");
        f.text("2.code", "Exception number", early.code.clone());
        f.minus("3", "Amount subject to the tax", "1", "2");
        f.times("4", "Additional tax", "3", rate);
        forms.push(f);
    }
    (forms.iter().map(|f| f.get("4")).sum(), forms)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;
    use taxvault_core::dollars;

    fn benefits(status: FilingStatus, apart: bool, benefits: i64, other: i64) -> Decimal {
        taxable_benefits(rules(), status, apart, dollars(benefits), dollars(other), Decimal::ZERO, Decimal::ZERO).get("18")
    }

    #[test]
    fn social_security_worked_examples() {
        // Publication 915, example 1: single, $5,980 benefits, $28,990 other income: $2,990.
        assert_eq!(benefits(FilingStatus::Single, false, 5_980, 28_990), dollars(2_990));
        // Below the base amount nothing is taxable.
        assert_eq!(benefits(FilingStatus::Single, false, 20_000, 15_000), Decimal::ZERO);
        // High income reaches the 85% ceiling.
        assert_eq!(benefits(FilingStatus::MarriedJoint, false, 30_000, 120_000), dollars(25_500));
        // Married filing separately while living together has no base amount.
        assert_eq!(benefits(FilingStatus::MarriedSeparate, false, 10_000, 0), dollars(4_250));
        assert_eq!(benefits(FilingStatus::MarriedSeparate, true, 10_000, 0), Decimal::ZERO);
    }
}
