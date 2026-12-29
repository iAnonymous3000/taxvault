//! Assembles Form 1040 and its schedules in the order the instructions set out.

use rust_decimal::Decimal;
use serde::Serialize;
use taxvault_core::{dollars, money, pos, DateYmd, DeductionChoice, FilingStatus, ImmigrationGroup, NumberKind, Owner, Return, YesNo};

use crate::adjustments;
use crate::business::{self, QbiInputs};
use crate::capital::{self, CapitalResult};
use crate::credits::{self, Earned, EicInputs};
use crate::deductions::{self, ItemizedInputs};
use crate::form::{Form, Statement};
use crate::income::{self, Income};
use crate::issues::Issues;
use crate::people::{self, People};
use crate::residency::{Determination, Track};
use crate::rules::Rules;
use crate::tax::{self, AmtInputs, TaxInputs};
use crate::treaty::{self, Claims};
use crate::wages::{self, Wages};

#[derive(Clone, Debug, Default, Serialize)]
pub struct Summary {
    pub total_income: Decimal,
    pub adjustments: Decimal,
    pub agi: Decimal,
    /// "standard" or "itemized".
    pub deduction_kind: String,
    pub deduction: Decimal,
    pub other_deductions: Decimal,
    pub taxable_income: Decimal,
    pub tax_method: String,
    pub income_tax: Decimal,
    pub nonrefundable_credits: Decimal,
    pub other_taxes: Decimal,
    pub total_tax: Decimal,
    pub withheld: Decimal,
    pub estimated: Decimal,
    pub refundable_credits: Decimal,
    pub total_payments: Decimal,
    pub refund: Decimal,
    pub applied_to_next_year: Decimal,
    pub owed: Decimal,
    /// Total tax as a share of total income.
    pub effective_rate: Decimal,
    pub marginal_rate: Decimal,
}

#[derive(Clone, Debug, Serialize)]
pub struct Comparison {
    pub standard_deduction: Decimal,
    pub itemized_deduction: Decimal,
    pub standard_result: Decimal,
    pub itemized_result: Decimal,
    pub chosen: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Carry {
    pub label: String,
    pub amount: Decimal,
    pub note: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct FilingNeed {
    pub required: bool,
    pub reasons: Vec<String>,
}

pub struct FederalReturn {
    pub forms: Vec<Form>,
    pub summary: Summary,
    pub comparison: Option<Comparison>,
    pub carryforwards: Vec<Carry>,
    pub filing_need: FilingNeed,
    pub statements: Vec<Statement>,
    /// Values the state return starts from.
    pub basis: StateBasis,
}

#[derive(Clone, Debug, Default)]
pub struct StateBasis {
    /// The federal return was Form 1040-NR.
    pub federal_nonresident: bool,
    pub agi: Decimal,
    pub wages: Decimal,
    pub interest: Decimal,
    pub us_obligations: Decimal,
    pub us_dividends: Decimal,
    pub dividends: Decimal,
    pub business: Decimal,
    pub capital_gain: Decimal,
    pub retirement: Decimal,
    pub taxable_benefits: Decimal,
    pub unemployment: Decimal,
    pub family_leave_california: Decimal,
    pub state_refund: Decimal,
    pub hsa_deduction: Decimal,
    pub hsa_employer: Decimal,
    pub hsa_taxable: Decimal,
    pub educator: Decimal,
    pub ira: Decimal,
    pub half_se: Decimal,
    pub earned: Decimal,
    /// Counts as earned income only for a dependent's standard deduction.
    pub scholarship: Decimal,
    /// Early retirement withdrawals that owe the federal 10% tax.
    pub early_withdrawals: Decimal,
    /// Income that a treaty keeps off the federal return. California taxes it.
    pub treaty_exempt: Decimal,
    /// Pay for days worked abroad, left off Form 1040-NR.
    pub pay_abroad: Decimal,
    pub adjustments: Decimal,
    /// Other income that both governments tax.
    pub other: Decimal,
    /// Digital asset rewards, which are not on the main part of Form 1040-NR.
    pub digital: Decimal,
    pub care_benefits_excluded: Decimal,
}

/// Everything before the choice between standard and itemized deductions.
struct Base {
    income: Income,
    treaty: Claims,
    /// Without the part that a treaty exempts.
    scholarship: Decimal,
    capital: CapitalResult,
    care: credits::CareResult,
    wages: Wages,
    business: business::BusinessResult,
    schedule_se: Vec<Form>,
    half_se_you: Decimal,
    half_se_spouse: Decimal,
    se_tax: Decimal,
    se_income: Decimal,
    sep: Decimal,
    health: Decimal,
    hsa: adjustments::HsaResult,
    educator: Decimal,
    earned: Earned,
    early_tax: Decimal,
    forms_5329: Vec<Form>,
    taxable_benefits: Decimal,
    f1040: Form,
    schedule_1: Form,
    worksheets: Vec<Form>,
    agi: Decimal,
    state_income_tax: Decimal,
    form_8843: Option<Form>,
}

pub fn compute(facts: &Return, rules: &Rules, residency: &Determination, issues: &mut Issues) -> FederalReturn {
    let status = facts.filing.status;
    let people = people::read(facts, rules, residency.track, issues);
    let base = before_deductions(facts, rules, residency, &people, issues);

    let mut standard_issues = Issues::default();
    let mut itemized_issues = Issues::default();
    let standard = finish(facts, rules, residency, &people, &base, false, &mut standard_issues);
    let itemized = finish(facts, rules, residency, &people, &base, true, &mut itemized_issues);
    let result = |outcome: &FederalReturn| outcome.summary.refund + outcome.summary.applied_to_next_year - outcome.summary.owed;
    let (standard_result, itemized_result) = (result(&standard), result(&itemized));
    let spouse_itemizes = status == FilingStatus::MarriedSeparate && facts.filing.spouse_itemizes.yes();
    let (use_itemized, reason) = match facts.choices.deduction {
        _ if spouse_itemizes => (true, "Your spouse itemizes, so you have to itemize too.".to_string()),
        DeductionChoice::Standard => (false, "You chose the standard deduction.".to_string()),
        DeductionChoice::Itemize => (true, "You chose to itemize.".to_string()),
        _ if itemized_result > standard_result => {
            (true, format!("Itemizing leaves you {} better off.", money(itemized_result - standard_result)))
        }
        _ if itemized_result == standard_result => (false, "Both give the same result, so TaxVault uses the simpler one.".to_string()),
        _ => (false, format!("The standard deduction leaves you {} better off.", money(standard_result - itemized_result))),
    };
    let comparison = Comparison {
        standard_deduction: standard.summary.deduction,
        itemized_deduction: itemized.summary.deduction,
        standard_result,
        itemized_result,
        chosen: if use_itemized { "itemized" } else { "standard" }.into(),
        reason,
    };
    if use_itemized && itemized_result < standard_result && !spouse_itemizes {
        issues.review(
            "deduction.worse",
            "itemized",
            format!("Itemizing costs you {} here", money(standard_result - itemized_result)),
            "The standard deduction gives a better federal result. Some people still itemize because it lowers a state return.",
            "Schedule A (2026), line 19",
        );
    }
    // Schedule A is always figured without the limits TaxVault cannot apply, so it can
    // only be too generous. When the standard deduction still wins, those limits and the
    // open questions about itemizing cannot change the answer.
    let chosen_issues = if use_itemized {
        itemized_issues
    } else {
        standard_issues.0.retain(|issue| !issue.code.starts_with("itemized."));
        standard_issues
    };
    issues.0.extend(chosen_issues.0);
    let mut chosen = if use_itemized { itemized } else { standard };
    chosen.comparison = Some(comparison);
    // Form 8615 is only for people who have to file.
    let required = chosen.filing_need.required;
    if required {
        warn_unearned(facts, rules, &people, &base, issues);
    }
    let credits = chosen.summary.refundable_credits > Decimal::ZERO || !facts.dependents.is_empty() || !facts.education.is_empty();
    people::claimed_on_a_joint_return(facts, required || credits, issues);
    chosen
}

fn warn_unearned(facts: &Return, rules: &Rules, people: &People, base: &Base, issues: &mut Issues) {
    // Form 8615 instructions, Child's Unearned Income Worksheet: all income that is not pay.
    let f = &base.f1040;
    let unearned = f.get("9") - (f.get("1z") - base.treaty.in_w2) - base.business.net_total - base.income.early_withdrawal_penalty;
    people::kiddie_tax_check(facts, rules, people, unearned, issues);
}

fn before_deductions(facts: &Return, rules: &Rules, residency: &Determination, people: &People, issues: &mut Issues) -> Base {
    let status = facts.filing.status;
    let joint = status == FilingStatus::MarriedJoint;
    let apart_all_year = facts.filing.lived_apart_all_year.yes();
    let wages = wages::read(facts, rules, residency.payroll_tax_exempt, joint, issues);
    wages::student_payroll_tax(&wages, facts, residency.payroll_tax_exempt, issues);
    let mut income = income::read(facts, rules, false, issues);
    let capital = capital::read(facts, rules, status, issues);
    capital::collectibles(facts, &capital, issues);
    let business = business::schedule_c(facts, rules, joint, issues);
    // A few treaties go on after someone becomes a resident. The income stays on its own line
    // and comes off again on Schedule 1, line 8z.
    let treaty = treaty::claims(facts, wages.box1, &income, true, issues);
    let scholarship = income.scholarship - treaty.scholarship();

    // Self-employment tax, one schedule per person.
    let mut schedule_se = Vec::new();
    let (mut half_you, mut half_spouse, mut se_tax, mut se_income) = (Decimal::ZERO, Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
    for (owner, net) in [(Owner::You, business.net_you), (Owner::Spouse, business.net_spouse)] {
        let label = if owner.is_spouse() { "Your spouse" } else { "You" };
        if let Some(form) = business::schedule_se(rules, label, net, wages.person(owner).social_security_wages) {
            se_tax += form.get("12");
            se_income += form.get("6");
            if owner.is_spouse() {
                half_spouse = form.get("13");
            } else {
                half_you = form.get("13");
            }
            schedule_se.push(form);
        }
    }
    if se_tax > Decimal::ZERO {
        business::notary_fees(facts, issues);
    }

    // The choice to be taxed as residents does not reach self-employment tax (section 6013(g)).
    let elected = [(residency.elected_you, business.net_you), (residency.elected_spouse, business.net_spouse)];
    if elected.iter().any(|(elected, net)| *elected && *net > Decimal::ZERO) {
        issues.unsupported(
            "business.electing_spouse",
            "business",
            "Self-employment tax is different for a nonresident spouse",
            "The choice to be taxed as residents covers income tax only. A nonresident does not owe self-employment tax, and TaxVault cannot tell how much of the year that covers.",
            "Use a preparer who handles nonresident spouses.",
        );
    }
    // Lines 1b and 1h: pay that is not in box 1 of a Form W-2.
    let other_pay = |person: &wages::PerPerson, who: usize| {
        person.excess_deferrals + income.disability_pay[who] + income.household_pay[who] + income.strike_pay[who]
    };
    // Exempt pay does not count as earnings.
    let pay_you = wages.you.wages - (treaty.in_w2 - treaty.in_w2_spouse) + treaty.taxed_pay;
    let pay_spouse = wages.spouse.wages - treaty.in_w2_spouse;
    let mut earned = Earned {
        you: pay_you + other_pay(&wages.you, 0) + business.net_you - half_you,
        spouse: pay_spouse + other_pay(&wages.spouse, 1) + business.net_spouse - half_spouse,
    };
    let care = credits::dependent_care(facts, rules, status, people, &wages, earned, issues);

    let hsa = adjustments::hsa(facts, rules, people, &wages, status, issues);
    let educator = adjustments::educator(facts, rules, joint, issues).allowed;
    let profits: Vec<Decimal> = business.schedules.iter().map(|s| s.get("31")).collect();
    let mine = adjustments::self_employed(facts, rules, Owner::You, &profits, half_you, issues);
    let theirs =
        if joint { adjustments::self_employed(facts, rules, Owner::Spouse, &profits, half_spouse, issues) } else { Default::default() };
    let sep = mine.sep + theirs.sep;
    let health = mine.health + theirs.health;
    let (early_tax, forms_5329) = income::early_distribution_tax(rules, &income);

    // Form 1040, income section.
    let mut f = Form::new("f1040", "Form 1040", "U.S. Individual Income Tax Return", "00");
    f.attach_because("Your main tax return");
    header(facts, residency, people, &income, &capital, &business, &mut f, issues);
    let other_forms =
        if treaty.taxed_pay.is_zero() { String::new() } else { format!(", and taxed pay on Forms 1042-S ({})", money(treaty.taxed_pay)) };
    f.set("1a", "Wages", wages.box1 + treaty.taxed_pay, format!("Box 1 of {} Form(s) W-2{other_forms}", facts.w2.len()));
    f.set("1e", "Taxable dependent care benefits", care.taxable_benefits, "Form 2441, line 26");
    set_other_pay(&wages, &income, &mut f);
    let line_1z = f.sum("1z", "Total wages", &["1a", "1b", "1e", "1h"]);
    f.set("2a", "Tax-exempt interest", income.exempt_interest, "Forms 1099-INT box 8 and 1099-DIV box 12");
    f.set("2b", "Taxable interest", income.taxable_interest, "Schedule B, line 4");
    f.set("3a", "Qualified dividends", income.qualified_dividends, "Forms 1099-DIV, box 1b");
    f.set("3b", "Ordinary dividends", income.ordinary_dividends, "Schedule B, line 6");
    // The instructions leave lines 4a and 5a empty when the whole payment is taxable, except
    // that several IRA distributions are always totaled on line 4a.
    let whole = "Left blank, because all of it is taxable";
    if income.ira_count == 1 && income.ira_gross == income.ira_taxable {
        f.set("4a", "IRA distributions", Decimal::ZERO, whole);
    } else {
        f.set("4a", "IRA distributions", income.ira_gross, "Forms 1099-R with the IRA box, box 1");
    }
    f.set("4b", "Taxable IRA distributions", income.ira_taxable, "Forms 1099-R with the IRA box, box 2a");
    f.check("4c_rollover", "Rollover", income.ira_rollover);
    f.check("4c_qcd", "Qualified charitable distribution", income.ira_charity);
    if income.pension_gross > Decimal::ZERO && income.pension_gross == income.pension_taxable {
        f.set("5a", "Pensions and annuities", Decimal::ZERO, whole);
    } else {
        f.set("5a", "Pensions and annuities", income.pension_gross, "Other Forms 1099-R, box 1");
    }
    f.set("5b", "Taxable pensions and annuities", income.pension_taxable, "Other Forms 1099-R, box 2a");
    f.check("5c_rollover", "Rollover", income.pension_rollover);
    f.set("6a", "Social Security benefits", income.benefits, "Forms SSA-1099, box 5");
    // Worked out below, once the other income is known. This keeps its place on the form.
    f.set("6b", "Taxable Social Security benefits", Decimal::ZERO, "");
    f.set(
        "7a",
        "Capital gain or loss",
        capital.line_7a,
        if capital.schedule_d.is_some() { "Schedule D" } else { "Capital gain distributions, or none" },
    );
    f.check("7b_not_required", "Schedule D not required", capital.schedule_d.is_none() && capital.line_7a > Decimal::ZERO);
    f.check(
        "6d",
        "Married filing separately and lived apart all year",
        status == FilingStatus::MarriedSeparate && apart_all_year && income.benefits > Decimal::ZERO,
    );

    // Schedule 1, Part I.
    let mut s1 = Form::new("f1040s1", "Schedule 1", "Additional Income and Adjustments to Income", "01");
    s1.set("1099k", "Forms 1099-K for personal things sold at a loss, or sent by mistake", facts.personal_1099k.v(), "Amount you entered");
    s1.set("1", "Taxable state tax refund", income.state_refund, "Form 1099-G, box 2, taxable part");
    s1.set("3", "Business income or loss", business.net_total, "Schedule C, line 31");
    s1.set("7", "Unemployment", income.unemployment, "Form 1099-G, box 1, minus what you repaid in 2026");
    s1.check("7_repaid", "Repaid a 2026 overpayment", income.unemployment_repaid > Decimal::ZERO);
    if income.unemployment_repaid > Decimal::ZERO {
        s1.set("7_repaid_amount", "Unemployment repaid", income.unemployment_repaid, "Amount you entered");
    }
    s1.set("8b", "Gambling", income.gambling, "Total winnings");
    s1.set("8f", "Income from an HSA", hsa.taxable, "Form 8889, line 16");
    s1.set("8g", "Alaska Permanent Fund dividend", income.alaska_fund, "Amount you entered");
    s1.set("8h", "Jury duty pay", income.jury_duty, "Amount you entered");
    s1.set("8i", "Prizes and awards", income.prizes, "Amount you entered");
    s1.set("8j", "Hobby income", income.hobby, "Amount you entered");
    s1.set("8r", "Taxable scholarships not on Form W-2", income.scholarship, "Amount you entered");
    s1.set(
        "8v",
        "Digital assets received as ordinary income",
        income.digital,
        "Staking, rewards, airdrops and similar, valued when received",
    );
    let exempt = treaty.in_w2 + treaty.scholarship();
    let mut note = income.other_note.clone();
    if exempt > Decimal::ZERO {
        let rest = if note.is_empty() { String::new() } else { format!("; {note}") };
        note = format!("Exempt income, {}{rest}", treaty.note);
    }
    s1.set("8z", "Other income", income.other - exempt, if note.is_empty() { "None" } else { &note });
    // The form has two short rows for the types and amounts.
    if note.chars().count() > 180 {
        let text = std::mem::replace(&mut note, "See attached statement".into());
        income.statements.push(Statement { title: "Other income on Schedule 1, line 8z".into(), text });
    }
    s1.text("8z_note", "Type of other income", note.clone());
    s1.sum("9", "Total other income", &["8b", "8f", "8g", "8h", "8i", "8j", "8r", "8v", "8z"]);
    let additional = s1.sum("10", "Additional income", &["1", "3", "7", "9"]);
    f.set("8", "Additional income", additional, "Schedule 1, line 10");

    // Social Security and the IRA deduction depend on each other. Publication 590-A,
    // Appendix B: figure the IRA deduction with benefits taxed as if there were no IRA
    // deduction, then figure the taxable benefits again with it.
    let other_income = line_1z
        + income.taxable_interest
        + income.ordinary_dividends
        + income.ira_taxable
        + income.pension_taxable
        + capital.line_7a
        + additional;
    let first_adjustments =
        educator + hsa.deduction + half_you + half_spouse + sep + health + income.early_withdrawal_penalty + income.jury_duty_returned;
    let benefits_at = |adjust: Decimal| {
        income::taxable_benefits(rules, status, apart_all_year, income.benefits, other_income, income.exempt_interest, adjust)
    };
    let has_benefits = income.benefits > Decimal::ZERO;
    let provisional = if has_benefits { benefits_at(first_adjustments).get("18") } else { Decimal::ZERO };
    let ira_magi = other_income + provisional - first_adjustments;
    let covered = |owner: Owner, sep: Decimal| wages.person(owner).covered_by_plan || sep > Decimal::ZERO;
    let (you_covered, spouse_covered) = (covered(Owner::You, mine.sep), covered(Owner::Spouse, theirs.sep));
    let comp_you = pos(pay_you) + income.household_pay[0] + pos(business.net_you - half_you - mine.sep);
    let comp_you = comp_you + adjustments::stipend_as_pay(facts, scholarship, comp_you, issues);
    let comp_spouse = pos(pay_spouse) + income.household_pay[1] + pos(business.net_spouse - half_spouse - theirs.sep);
    let a = &facts.adjustments;
    let your_ira = adjustments::IraInputs {
        contribution: a.ira_you.v(),
        roth: a.roth_you.v(),
        age: people.your_age,
        covered: you_covered,
        spouse_covered: if joint { spouse_covered } else { adjustments::spouse_plan(facts, you_covered, issues) },
        compensation: if joint { comp_you + pos(comp_spouse - a.ira_spouse.v() - a.roth_spouse.v()) } else { comp_you },
        modified_agi: ira_magi,
        lived_apart: apart_all_year,
    };
    let spouse_ira = adjustments::IraInputs {
        contribution: if joint { a.ira_spouse.v() } else { Decimal::ZERO },
        roth: if joint { a.roth_spouse.v() } else { Decimal::ZERO },
        age: people.spouse_age,
        covered: spouse_covered,
        spouse_covered: you_covered,
        compensation: comp_spouse + pos(comp_you - a.ira_you.v() - a.roth_you.v()),
        modified_agi: ira_magi,
        lived_apart: false,
    };
    let (ira_you, sheet_you) = adjustments::ira(rules, status, "you", &your_ira, issues);
    let (ira_spouse, sheet_spouse) = adjustments::ira(rules, status, "your spouse", &spouse_ira, issues);
    let ira = ira_you + ira_spouse;
    // The tick for a plan in box 13 is easy to overlook. Say so when it would change the deduction.
    let (you_may, spouse_may) = (you_covered || pay_you > Decimal::ZERO, spouse_covered || pay_spouse > Decimal::ZERO);
    let ticked = |input: &adjustments::IraInputs, covered, spouse_covered| {
        let input = adjustments::IraInputs { covered, spouse_covered: if joint { spouse_covered } else { input.spouse_covered }, ..*input };
        adjustments::ira(rules, status, "you", &input, &mut Issues::default()).0
    };
    if ticked(&your_ira, you_may, spouse_may) + ticked(&spouse_ira, spouse_may, you_may) < ira {
        issues.review("adjustments.box13", "adjustments", "Check box 13 of every Form W-2", "TaxVault deducts the whole IRA contribution because no plan at work is ticked. If 'Retirement plan' is marked in box 13 of a Form W-2, tick it on that entry. Income limits the deduction then.", "Instructions for Form 1040 (2026), Schedule 1, line 20");
    }
    let mut worksheets: Vec<Form> = [sheet_you, sheet_spouse].into_iter().flatten().collect();
    let taxable_benefits = if has_benefits {
        let sheet = benefits_at(first_adjustments + ira);
        let value = sheet.get("18");
        worksheets.push(sheet);
        value
    } else {
        Decimal::ZERO
    };
    f.set(
        "6b",
        "Taxable Social Security benefits",
        taxable_benefits,
        if has_benefits { "Social Security Benefits Worksheet, line 18" } else { "None" },
    );
    let total_income = f.sum("9", "Total income", &["1z", "2b", "3b", "4b", "5b", "6b", "7a", "8"]);
    let (student_loan, sheet) = adjustments::student_loan(facts, rules, status, total_income - first_adjustments - ira, issues);
    worksheets.extend(sheet);

    // Schedule 1, Part II.
    s1.set("11", "Educator expenses", educator, "Up to $350 for each educator");
    s1.set("13", "HSA deduction", hsa.deduction, "Form 8889, line 13");
    s1.set("15", "Half of self-employment tax", half_you + half_spouse, "Schedule SE, line 13");
    s1.set("16", "SEP contributions", sep, "Limited to 20% of net self-employment earnings");
    s1.set("17", "Self-employed health insurance", health, "Premiums, up to the profit of the business");
    s1.set("18", "Early withdrawal penalty", income.early_withdrawal_penalty, "Form 1099-INT, box 2");
    s1.set("20", "IRA deduction", ira, "IRA Deduction Worksheet");
    s1.check(
        "20_apart",
        "Married filing separately and lived apart all year",
        status == FilingStatus::MarriedSeparate && apart_all_year && ira > Decimal::ZERO,
    );
    s1.set("21", "Student loan interest", student_loan, "Student Loan Interest Deduction Worksheet");
    s1.set("24a", "Jury duty pay you gave to your employer", income.jury_duty_returned, "Amount you entered");
    s1.set("25", "Other adjustments", income.jury_duty_returned, "Line 24a");
    let total_adjustments = s1.sum("26", "Adjustments to income", &["11", "13", "15", "16", "17", "18", "20", "21", "25"]);
    // An exempt scholarship is on line 8r and comes off on line 8z, so line 9 can be zero.
    let part_one = ["1", "3", "7", "8z", "9"].iter().any(|line| !s1.get(line).is_zero());
    // Line 7 shows unemployment pay that was paid back, even when nothing of it is left.
    let repaid = income.unemployment_repaid > Decimal::ZERO;
    if part_one || repaid || !total_adjustments.is_zero() || !s1.get("1099k").is_zero() {
        s1.attach_because("You have income or adjustments that do not fit on Form 1040 itself");
    }
    f.set("10", "Adjustments to income", total_adjustments, "Schedule 1, line 26");
    let agi = f.minus("11a", "Adjusted gross income", "9", "10");
    f.set("11b", "Adjusted gross income", agi, "Line 11a");

    earned.you += care.taxable_benefits;
    let state_income_tax = state_tax_paid(facts, &wages, &income);
    let form_8843 = residency.needs_8843.then(|| crate::nonresident::form_8843(facts, false, issues));
    Base {
        income,
        treaty,
        scholarship,
        capital,
        care,
        wages,
        business,
        schedule_se,
        half_se_you: half_you,
        half_se_spouse: half_spouse,
        se_tax,
        se_income,
        sep,
        health,
        hsa,
        educator,
        earned,
        early_tax,
        forms_5329,
        taxable_benefits,
        f1040: f,
        schedule_1: s1,
        worksheets,
        agi,
        state_income_tax,
        form_8843,
    }
}

/// Lines 1b and 1h, for pay that is not in box 1 of a Form W-2.
pub fn set_other_pay(wages: &Wages, income: &Income, f: &mut Form) {
    f.set("1b", "Household pay without a Form W-2", income.household_pay.iter().sum(), "Amount you entered under Other income");
    let extra = wages.you.excess_deferrals + wages.spouse.excess_deferrals;
    let disability: Decimal = income.disability_pay.iter().sum();
    let strike: Decimal = income.strike_pay.iter().sum();
    f.set(
        "1h",
        "Other earned income",
        extra + disability + strike,
        "Workplace plan money over the limit, disability pensions before retirement age, and strike pay",
    );
    let types = [(extra, "Excess deferrals"), (disability, "Disability pension"), (strike, "Strike benefits")];
    let note: Vec<String> =
        types.iter().filter(|(amount, _)| *amount > Decimal::ZERO).map(|(amount, name)| format!("{name} {}", money(*amount))).collect();
    f.text("1h_note", "Type and amount of other earned income", note.join(", "));
}

/// State and local income tax paid during the year, for Schedule A line 5a.
pub fn state_tax_paid(facts: &Return, wages: &Wages, income: &Income) -> Decimal {
    let ca = &facts.california;
    let in_2026 = |date: &str| DateYmd::parse(date).is_some_and(|date| date.year() == facts.tax_year);
    let paid_california = if ca.status.files() {
        ca.estimated.iter().filter(|payment| in_2026(&payment.date)).map(|payment| payment.amount.v()).sum::<Decimal>()
            + ca.prior_overpayment.v()
            + ca.withheld_592b.v()
            + ca.other_withheld.v()
    } else {
        Decimal::ZERO
    };
    wages.state_income_tax + wages.california_sdi + income.state_withheld + paid_california + facts.itemized.other_state_income_tax.v()
}

/// Answers printed at the top of Form 1040.
#[allow(clippy::too_many_arguments)]
fn header(
    facts: &Return,
    residency: &Determination,
    people: &People,
    income: &Income,
    capital: &CapitalResult,
    business: &business::BusinessResult,
    f: &mut Form,
    issues: &mut Issues,
) {
    let filing = &facts.filing;
    let status = filing.status;
    let joint = status == FilingStatus::MarriedJoint;
    for (id, value) in [
        ("fs_single", FilingStatus::Single),
        ("fs_joint", FilingStatus::MarriedJoint),
        ("fs_separate", FilingStatus::MarriedSeparate),
        ("fs_head", FilingStatus::HeadOfHousehold),
        ("fs_survivor", FilingStatus::SurvivingSpouse),
    ] {
        f.check(id, value.label(), status == value);
    }
    f.text("first_name", "First name", facts.you.first_name.trim());
    f.text("last_name", "Last name", facts.you.last_name.trim());
    if joint {
        f.text("spouse_first_name", "Spouse's first name", facts.spouse.first_name.trim());
        f.text("spouse_last_name", "Spouse's last name", facts.spouse.last_name.trim());
    }
    if status == FilingStatus::MarriedSeparate {
        f.text("spouse_full_name", "Spouse's full name", facts.spouse.name());
        if facts.spouse.name().is_empty() {
            issues.fix("filing.spouse_name", "filing", "Enter your spouse's name", "Form 1040 asks for it when you file separately.");
        }
    }
    if let Some(day) = crate::people::spouse_death(facts) {
        f.check("deceased", "Deceased", true);
        f.text("spouse_death_month", "Month your spouse died", format!("{:02}", day.month()));
        f.text("spouse_death_day", "Day your spouse died", format!("{:02}", day.day()));
        f.text("spouse_death_year", "Year your spouse died", day.year().to_string());
    }
    if matches!(status, FilingStatus::HeadOfHousehold | FilingStatus::SurvivingSpouse) {
        f.text("qualifying_child", "Qualifying child who is not a dependent", people.status_child.clone());
    }
    f.check("us_home", "Main home in the United States for more than half of 2026", filing.us_home_over_half.yes());
    f.check("presidential_you", "Presidential Election Campaign", filing.presidential_fund_you);
    f.check("presidential_spouse", "Presidential Election Campaign, spouse", joint && filing.presidential_fund_spouse);
    f.check("spouse_election", "Nonresident spouse treated as a resident", residency.elected());
    if residency.elected() {
        let people = [(residency.elected_you, &facts.you), (residency.elected_spouse, &facts.spouse)];
        let names: Vec<String> = people.iter().filter(|(elected, _)| *elected).map(|(_, person)| person.name()).collect();
        f.text("spouse_election_name", "Name of the nonresident spouse", names.join(" and "));
    }

    // Digital asset question. Income or sales force the answer.
    let must_be_yes = income.digital > Decimal::ZERO || capital.digital_sales || business.digital_receipts;
    match facts.digital_asset_answer {
        YesNo::Unanswered => issues.fix("digital.question", "digital_income", "Answer the digital asset question", "Every filer has to answer it on page 1 of Form 1040. Buying with dollars, holding, or moving tokens between your own wallets alone is a No. Getting tokens as pay or rewards, selling them, trading them, spending them or paying a fee with them is a Yes."),
        YesNo::No if must_be_yes => issues.fix("digital.question", "digital_income", "Your entries mean the digital asset answer is Yes", "You reported digital asset sales, income or payments."),
        YesNo::Yes if !must_be_yes => digital_without_an_entry(issues),
        _ => {}
    }
    f.check("digital_yes", "Digital assets: Yes", facts.digital_asset_answer.yes());
    f.check("digital_no", "Digital assets: No", facts.digital_asset_answer.no());

    // Work authorization on the day of filing.
    let permanent = matches!(facts.residency.group, ImmigrationGroup::Citizen)
        || (facts.residency.group == ImmigrationGroup::GreenCard && facts.residency.all_year.yes());
    let you = if permanent { YesNo::Yes } else { facts.residency.work_authorized };
    if you.unanswered() {
        issues.fix(
            "residency.work_authorized",
            "residency",
            "Say whether you will be authorized to work in the United States when you file",
            "Form 1040 asks this for 2026. It covers citizens, nationals and people with work authorization.",
        );
    }
    f.check("work_you_yes", "Citizen, national or authorized to work: you, yes", you.yes());
    f.check("work_you_no", "Citizen, national or authorized to work: you, no", you.no());
    if joint {
        let spouse = facts.residency.spouse_work_authorized;
        if spouse.unanswered() {
            issues.fix(
                "residency.spouse_work_authorized",
                "residency",
                "Say whether your spouse is a citizen, national or authorized to work",
                "Form 1040 asks about both spouses on a joint return.",
            );
        }
        f.check("work_spouse_yes", "Citizen, national or authorized to work: spouse, yes", spouse.yes());
        f.check("work_spouse_no", "Citizen, national or authorized to work: spouse, no", spouse.no());
    }

    let listed: Vec<_> = people.dependents.iter().filter(|d| d.claimable).collect();
    for (row, d) in listed.iter().enumerate() {
        let person = &facts.dependents[d.index];
        f.text(&format!("dep.{row}.first"), "Dependent's first name", person.first_name.trim());
        f.text(&format!("dep.{row}.last"), "Dependent's last name", person.last_name.trim());
        f.text(&format!("dep.{row}.index"), "Dependent number", d.index.to_string());
        f.text(&format!("dep.{row}.relationship"), "Relationship", d.relationship.clone());
        f.check(&format!("dep.{row}.lived"), "Lived with you more than half of 2026", d.lived_with_you);
        f.check(&format!("dep.{row}.us"), "And in the United States", d.lived_with_you && d.months_in_us > 6);
        f.check(&format!("dep.{row}.student"), "Full-time student", d.full_time_student);
        f.check(&format!("dep.{row}.disabled"), "Permanently and totally disabled", person.disabled);
        let taxpayer_ssn = people.you_ssn || (joint && people.spouse_ssn);
        f.check(&format!("dep.{row}.child_credit"), "Child tax credit", d.child_tax_credit && taxpayer_ssn);
        f.check(
            &format!("dep.{row}.other_credit"),
            "Credit for other dependents",
            d.other_dependent_credit || (d.child_tax_credit && !taxpayer_ssn),
        );
    }
    f.check("dep_more", "More than four dependents", listed.len() > 4);
    if listed.len() > 4 {
        issues.review(
            "dependents.more",
            "dependents",
            "Dependents after the fourth go on an attached statement",
            "The packet adds a statement that lists the fifth and later dependents. Keep it with the return.",
            "Instructions for Form 1040 (2026), Dependents",
        );
    }
    f.check("separated", "Lived apart from your spouse for the last 6 months", filing.separated());
    f.check("12a_you", "Someone can claim you as a dependent", facts.you.claimed_as_dependent.yes());
    f.check("12a_spouse", "Someone can claim your spouse as a dependent", joint && facts.spouse.claimed_as_dependent.yes());
    f.check("12b", "Spouse itemizes on a separate return", status == FilingStatus::MarriedSeparate && filing.spouse_itemizes.yes());
    f.check("12d_you_65", "You were born before January 2, 1962", people.you_65);
    f.check("12d_you_blind", "You are blind", people.you_blind);
    f.check("12d_spouse_65", "Spouse was born before January 2, 1962", joint && people.spouse_65);
    f.check("12d_spouse_blind", "Spouse is blind", joint && people.spouse_blind);
}

/// Runs the return from line 12 to the end for one kind of deduction.
fn finish(
    facts: &Return,
    rules: &Rules,
    residency: &Determination,
    people: &People,
    base: &Base,
    itemize: bool,
    issues: &mut Issues,
) -> FederalReturn {
    let status = facts.filing.status;
    let joint = status == FilingStatus::MarriedJoint;
    let agi = base.agi;
    let mut f = base.f1040.clone();
    let mut worksheets = base.worksheets.clone();
    let earned_total = base.earned.total();

    // Deductions.
    let gambling = base.income.gambling;
    let mut schedule_a = deductions::schedule_a(
        facts,
        rules,
        status,
        &ItemizedInputs { agi, state_income_tax: base.state_income_tax, gambling_winnings: gambling },
        issues,
    );
    // Taxable scholarships count as earned income for this deduction, and for nothing else here.
    let standard = deductions::standard(facts, rules, status, people, earned_total + base.scholarship);
    let additional = deductions::schedule_1a(facts, rules, status, people, &base.wages, agi, issues);
    let line_13a = additional.get("44");
    let line_12f = if itemize { Decimal::ZERO } else { deductions::non_itemizer_gifts(facts, rules, status) };
    if !itemize {
        deductions::ask_about_gifts(facts, issues);
    }
    if line_12f > Decimal::ZERO {
        issues.review("charity.receipts", "itemized", "Check that your cash gifts qualify", format!("Only charities in the United States count, not a person, a fundraiser for a person, a political group or a charity abroad. Gifts to donor-advised funds, supporting organizations and private foundations do not count here. Every gift needs a bank record or receipt, and any single gift of {} or more needs a letter from the charity.", money(rules.federal.charity.receipt_threshold)), "Instructions for Form 1040 (2026), line 12f");
    }
    let itemized_before_limit: Decimal = ["4", "7", "10", "15", "17z"].iter().map(|line| schedule_a.get(line)).sum();
    let before_qbi = agi - line_13a - if itemize { itemized_before_limit } else { standard.get("total") + line_12f };

    let net_capital_gain = base.capital.preferential;
    let qbi_reductions = base.half_se_you + base.half_se_spouse + base.sep + base.health;
    let form_8995 = business::form_8995(
        rules,
        status,
        &QbiInputs {
            net_profit: base.business.net_total,
            reductions: qbi_reductions,
            reit_dividends: base.income.reit_dividends,
            loss_carryover: base.business.qbi_loss_carryover,
            taxable_income: pos(before_qbi),
            capital_gain: base.income.qualified_dividends + net_capital_gain,
        },
        &base.business.trades(facts),
        issues,
    );
    let line_13b = form_8995.as_ref().map_or(Decimal::ZERO, |form| form.get("17"));
    let line_12e = if itemize {
        let total = deductions::finish_schedule_a(&mut schedule_a, rules, status, agi - line_13a - line_13b);
        schedule_a.check("19", "Itemizing even though the standard deduction is larger", total < standard.get("total"));
        total
    } else {
        standard.get("total")
    };
    f.set(
        "12e",
        if itemize { "Itemized deductions" } else { "Standard deduction" },
        line_12e,
        if itemize { "Schedule A, line 18" } else { "Published amount, plus extra for age 65 or blindness" },
    );
    f.set(
        "12f",
        "Gifts to charity without itemizing",
        line_12f,
        if itemize { "Only for people who do not itemize" } else { "Cash gifts, up to $1,000, or $2,000 on a joint return" },
    );
    f.set("13a", "Additional deductions", line_13a, "Schedule 1-A, line 44");
    f.set("13b", "Qualified business income deduction", line_13b, "Form 8995, line 17");
    f.sum("14", "Total deductions", &["12e", "12f", "13a", "13b"]);
    let taxable = f.minus_floor("15", "Taxable income", "11b", "14");
    let taxable_before_floor = agi - f.get("14");

    // Tax.
    let result = tax::line_16(
        rules,
        status,
        TaxInputs {
            taxable_income: taxable,
            qualified_dividends: base.income.qualified_dividends,
            net_capital_gain,
            collectibles: base.capital.collectibles,
            section_1250: base.capital.section_1250,
        },
    );
    f.set("16", "Tax", result.tax, result.how.clone());

    // Health insurance reconciliation comes before the AMT.
    let untaxed_benefits = pos(base.income.benefits - base.taxable_benefits);
    let household = agi + base.income.exempt_interest + untaxed_benefits;
    let premium = credits::premium_credit(facts, rules, status, people, household, issues);
    credits::premiums_of_an_owner(facts, base.business.net_you + base.business.net_spouse > Decimal::ZERO, &premium, issues);

    // Foreign tax credit without Form 1116.
    let foreign = &rules.federal.foreign_tax_credit;
    let foreign_max = if joint { foreign.no_form_1116_max_joint } else { foreign.no_form_1116_max };
    let foreign_tax = base.income.foreign_tax;
    let claimed = foreign_tax > Decimal::ZERO && !facts.choices.skip_foreign_tax_credit;
    if claimed && foreign_tax <= foreign_max && facts.choices.foreign_income_on_forms.unanswered() {
        issues.fix(
            "choices.foreign_income_on_forms",
            "credits",
            "Say whether your tax papers show all of your foreign income",
            "Only then can the foreign tax credit go on the return without Form 1116, even when it is small.",
        );
    }
    let foreign_credit = if !claimed {
        Decimal::ZERO
    } else if facts.choices.foreign_income_on_forms.no() {
        issues.unsupported(
            "foreign.form_1116",
            "credits",
            format!("Foreign tax of {} needs Form 1116", money(foreign_tax)),
            "A credit without that form is only for people whose whole foreign income is interest and dividends on Forms 1099 or like papers.",
            "Use full tax software, or skip the credit on the Choices page.",
        );
        Decimal::ZERO
    } else if foreign_tax > foreign_max {
        issues.unsupported(
            "foreign.form_1116",
            "dividends",
            format!("Foreign tax of {} needs Form 1116", money(foreign_tax)),
            format!("Above {} the credit has to be figured on Form 1116.", money(foreign_max)),
            "Use full tax software, or skip the credit on the Choices page.",
        );
        Decimal::ZERO
    } else {
        foreign_tax.min(result.tax + premium.repayment)
    };
    if facts.choices.skip_foreign_tax_credit && foreign_tax > Decimal::ZERO {
        issues.opportunity(
            "foreign.skipped",
            "dividends",
            format!("You are giving up a foreign tax credit of up to {}", money(foreign_tax)),
            "Form 1116 can claim it. You can also deduct foreign tax on Schedule A, which TaxVault does not do.",
            "Instructions for Form 1116",
        );
    }

    let taxes_or_standard = if itemize { schedule_a.get("7") } else { line_12e };
    let mut form_6251 = tax::form_6251(
        rules,
        status,
        AmtInputs {
            agi,
            total_deductions: f.get("14"),
            senior_deduction: additional.get("43"),
            taxes_or_standard,
            state_refund: base.income.state_refund,
            private_activity_interest: base.income.private_activity,
            regular_tax: result.tax,
            premium_repayment: premium.repayment,
            foreign_tax_credit: foreign_credit,
            section_1250: base.capital.section_1250,
            result: &result,
        },
    );
    let amt = form_6251.get("11");
    if amt > Decimal::ZERO {
        form_6251.attach_because("You owe the alternative minimum tax");
        issues.review("tax.amt", "credits", format!("You owe {} of alternative minimum tax", money(amt)), "TaxVault adjusts for state taxes, the standard deduction, state refunds and private activity bonds. Stock options and other adjustments are not covered.", "Form 6251 (2026)");
    } else if form_6251.get("7") > form_6251.get("10") {
        form_6251.attach_because("Required because line 7 is more than line 10");
    }

    // Schedule 2, Part I.
    let mut s2 = Form::new("f1040s2", "Schedule 2", "Additional Taxes", "02");
    s2.set("1a", "Repayment of advance premium tax credit", premium.repayment, "Form 8962, line 27");
    s2.set("1z", "Additions to tax", s2.get("1a"), "Line 1a");
    s2.set("2", "Alternative minimum tax", amt, "Form 6251, line 11");
    s2.sum("3", "Total for Form 1040, line 17", &["1z", "2"]);
    f.set("17", "Additional tax", s2.get("3"), "Schedule 2, line 3");
    let line_18 = f.sum("18", "Tax before credits", &["16", "17"]);

    // Nonrefundable credits, each limited by the tax the earlier ones leave.
    let mut s3 = Form::new("f1040s3", "Schedule 3", "Additional Credits and Payments", "03");
    s3.set("1", "Foreign tax credit", foreign_credit, "Forms 1099-INT box 6 and 1099-DIV box 7. Form 1116 is not required at this amount.");
    let mut care = credits::CareResult { form: base.care.form.clone(), ..base.care };
    let care_credit = credits::finish_care(rules, &mut care, agi, joint, line_18 - s3.get("1"));
    s3.set("2", "Child and dependent care credit", care_credit, "Form 2441, line 11");
    let mut education = credits::education(facts, rules, status, people, agi, issues);
    let education_credit = credits::finish_education(&mut education, line_18 - s3.get("1") - s3.get("2"));
    s3.set("3", "Education credits", education_credit, "Form 8863, line 19");
    let (savers, form_8880) = credits::savers(
        facts,
        rules,
        status,
        people,
        &base.wages,
        agi,
        line_18 - s3.get("1") - s3.get("2") - s3.get("3"),
        base.income.withdrawn,
        issues,
    );
    s3.set("4", "Saver's credit", savers, "Form 8880, line 12");
    s3.sum("8", "Nonrefundable credits", &["1", "2", "3", "4"]);
    let mut schedule_8812 = credits::child_credit(rules, status, people, agi, line_18 - s3.get("8"));
    f.set("19", "Child and other dependent credits", schedule_8812.get("14"), "Schedule 8812, line 14");
    f.set("20", "Other credits", s3.get("8"), "Schedule 3, line 8");
    f.sum("21", "Total credits", &["19", "20"]);
    f.minus_floor("22", "Tax after credits", "18", "21");

    // Schedule 2, Part II.
    let form_8959 = credits::additional_medicare(rules, status, &base.wages, base.se_income);
    let profit = base.business.net_total;
    let form_8960 = credits::net_investment_income(facts, rules, status, &base.income, profit, base.capital.line_7a, agi, issues);
    // For this tax the two of them are apart, so losses of one do not lower the income of the other.
    // Neither can have more than the couple had before any loss.
    let gains = base.income.capital_gain_distributions + base.capital.gains.iter().map(|sale| pos(sale.gain)).sum::<Decimal>();
    let investments = form_8960.get("1") + form_8960.get("2") + form_8960.get("3") + gains;
    let lost: Decimal = base.business.schedules.iter().map(|schedule| pos(-schedule.get("31"))).sum();
    let most = f.get("9") - base.capital.line_7a + gains + lost;
    // On a separate return, a citizen or resident owes it by the ordinary rules.
    let joint = status == FilingStatus::MarriedJoint;
    if (residency.elected_you || (joint && residency.elected_spouse))
        && investments > Decimal::ZERO
        && most > rules.federal.net_investment_income.threshold.for_status(FilingStatus::MarriedSeparate)
    {
        issues.unsupported(
            "niit.spouse_election",
            "residency",
            "The net investment income tax works differently with a nonresident spouse",
            "For this tax, the spouse who is a citizen or resident is treated as filing separately, with a lower limit, unless a second choice is made on Form 8960. That choice lasts for later years.",
            "Use a preparer who works with nonresident spouses.",
        );
    }
    s2.set("4", "Self-employment tax", base.se_tax, "Schedule SE, line 12");
    s2.set(
        "5",
        "Tax on early retirement distributions",
        base.early_tax,
        if !base.forms_5329.is_empty() { "Form 5329, line 4" } else { "10% of early distributions. Form 5329 is not required." },
    );
    s2.check("5_not_required", "Form 5329 not required", base.early_tax > Decimal::ZERO && base.forms_5329.is_empty());
    s2.set("6", "Net investment income tax", form_8960.get("17"), "Form 8960, line 17");
    s2.set("11", "Additional Medicare tax on self-employment", form_8959.get("18"), "Form 8959, line 18");
    s2.set("13c", "Additional tax on HSA withdrawals", base.hsa.penalty, "Form 8889, line 17b");
    s2.set("14", "Other additional income taxes", s2.get("13c"), "Line 13c");
    s2.sum("15", "Additional income taxes", &["4", "5", "6", "11", "14"]);
    s2.set("17b", "Additional Medicare tax on wages", form_8959.get("12"), "Form 8959, line 12");
    s2.set("17d", "Other employment taxes", s2.get("17b"), "Line 17b");
    s2.set("20", "Additional employment taxes", s2.get("17d"), "Line 17d");
    let line_23 = s2.sum("21", "Total additional taxes", &["15", "20"]);
    if s2.get("3") + line_23 > Decimal::ZERO {
        s2.attach_because("You owe a tax that Form 1040 does not list itself");
    }
    f.set("23", "Other taxes, including self-employment tax", line_23, "Schedule 2, line 21");
    let total_tax = f.sum("24a", "Total tax", &["22", "23"]);
    f.set("24c", "Total tax", total_tax, "Line 24a plus line 24b (none)");

    // Payments.
    f.set("25a", "Withheld from wages", base.wages.federal_withheld, "Forms W-2, box 2");
    let from_1099 = base.income.withheld_1099 + base.capital.federal_withheld + base.business.federal_withheld;
    f.set("25b", "Withheld on Forms 1099", from_1099, "Federal tax withheld on every Form 1099");
    f.set(
        "25c",
        "Other withholding",
        form_8959.get("24") + base.income.withheld_other + base.income.withheld_1042s,
        "Form 8959, line 24, and Forms W-2G and 1042-S",
    );
    let withheld = f.sum("25d", "Total withheld", &["25a", "25b", "25c"]);
    estimated_payments(&facts.payments.estimated, facts.tax_year, "payments", issues);
    let estimated: Decimal = facts.payments.estimated.iter().map(|p| p.amount.v()).sum::<Decimal>() + facts.payments.prior_overpayment.v();
    f.set("26", "Estimated payments", estimated, "Payments for 2026 plus any 2025 refund applied to 2026");

    let excess_social_security =
        base.wages.you.excess_social_security + if joint { base.wages.spouse.excess_social_security } else { Decimal::ZERO };
    s3.set("9", "Net premium tax credit", premium.net_credit, "Form 8962, line 26");
    s3.set("10", "Paid with an extension", facts.payments.extension.v(), "Amount sent with Form 4868");
    s3.set("11", "Excess Social Security tax", excess_social_security, "More than one employer withheld over the yearly maximum");
    s3.sum("15", "Other payments and refundable credits", &["9", "10", "11"]);
    if s3.get("8") + s3.get("15") > Decimal::ZERO {
        s3.attach_because("You have credits or payments that Form 1040 does not list itself");
    }

    let investment =
        base.income.taxable_interest + base.income.exempt_interest + base.income.ordinary_dividends + pos(base.capital.line_7a);
    let input = EicInputs { earned: earned_total, agi, investment_income: investment, self_employed: !facts.businesses.is_empty() };
    let credits::EicResult { credit: eic, forms: eic_forms, box_27c } =
        credits::earned_income(facts, rules, status, people, &input, issues);
    f.set(
        "27a",
        "Earned income credit",
        eic,
        if eic.is_zero() { "Not eligible, or not claimed" } else { "Earned Income Credit Worksheet and table" },
    );
    f.check("27c", "No earned income credit", box_27c);
    let payroll_withheld =
        base.wages.you.social_security_withheld + base.wages.spouse.social_security_withheld + base.wages.medicare_withheld;
    let actc = credits::additional_child_credit(
        &mut schedule_8812,
        rules,
        earned_total,
        payroll_withheld,
        base.half_se_you + base.half_se_spouse,
        eic,
        excess_social_security,
    );
    f.set("28", "Additional child tax credit", actc, "Schedule 8812, line 27");
    f.set("29", "Refundable American Opportunity Credit", education.refundable, "Form 8863, line 8");
    credits::denied_before(facts, eic + f.get("19") + actc + education.refundable + education.nonrefundable_aotc, issues);
    f.set("31", "Other payments", s3.get("15"), "Schedule 3, line 15");
    f.sum("32a", "Refundable credits and other payments", &["27a", "28", "29", "31"]);
    let schedule_3a = federal_public_benefit(facts, &mut f, s2.get("20"), issues);
    f.minus("32c", "After Schedule 3-A", "32a", "32b");
    let payments = f.sum("33", "Total payments", &["25d", "26", "32c"]);

    // Refund or balance.
    let overpaid = pos(payments - total_tax);
    let owed = pos(total_tax - payments);
    let applied = facts.payments.apply_to_next_year.v().min(overpaid);
    f.set("34", "Overpaid", overpaid, "Line 33 minus line 24c, when payments are more");
    f.set("35a", "Refund", overpaid - applied, "Line 34 minus line 36");
    f.set("36", "Applied to 2027", applied, "Amount you chose");
    f.set("37", "Amount you owe", owed, "Line 24c minus line 33, when tax is more");
    let refundable = f.get("27a") + f.get("28") + f.get("29") + premium.net_credit;
    let withheld = withheld + excess_social_security;
    penalty_check(facts, rules, &Paid { current_tax: total_tax - refundable, withheld, estimated, owed, from_april: true }, issues);

    // Carryforwards.
    let mut carryforwards = Vec::new();
    let (short, long) = capital::carry_forward(&base.capital, taxable_before_floor);
    for (label, amount) in [("Short-term capital loss", short), ("Long-term capital loss", long)] {
        if amount > Decimal::ZERO {
            carryforwards.push(Carry { label: label.into(), amount, note: "Enter it on your 2027 Schedule D.".into() });
        }
    }
    if base.business.net_total + base.wages.box1 < Decimal::ZERO {
        issues.opportunity("business.nol", "business", "Part of your business loss may carry to later years", "The loss is larger than your pay, so there may be a net operating loss. It can lower your income in 2027 and later. The worksheet is in the Form 172 instructions. TaxVault does not figure it, so ask a preparer for the amount.", "Instructions for Form 172; Instructions for Form 1040 (2026), Schedule 1 line 8a");
    }
    if let Some(form) = &form_8995 {
        if form.get("18") < Decimal::ZERO {
            carryforwards.push(Carry {
                label: "Business loss for the qualified business income deduction".into(),
                amount: -form.get("18"),
                note: "Enter it on your 2027 Form 8995, line 3.".into(),
            });
        }
    }

    let total_income = f.get("9");
    let summary = Summary {
        total_income,
        adjustments: f.get("10"),
        agi,
        deduction_kind: if itemize { "itemized" } else { "standard" }.into(),
        deduction: line_12e,
        other_deductions: line_12f + line_13a + line_13b,
        taxable_income: taxable,
        tax_method: result.method.into(),
        income_tax: line_18,
        nonrefundable_credits: f.get("18") - f.get("22"),
        other_taxes: line_23,
        total_tax,
        withheld,
        estimated,
        refundable_credits: f.get("32c"),
        total_payments: payments,
        refund: overpaid - applied,
        applied_to_next_year: applied,
        owed,
        effective_rate: if total_income > Decimal::ZERO { (total_tax / total_income).round_dp(4) } else { Decimal::ZERO },
        marginal_rate: tax::marginal_rate(rules, status, result.ordinary_part),
    };
    let filing_need = filing_need(facts, rules, people, base, &s2, issues);
    let basis = state_basis(base, &f, earned_total);

    // Packet order.
    worksheets.extend(result.worksheet.clone());
    let mut forms = vec![f, base.schedule_1.clone(), additional, s2, s3];
    forms.extend(schedule_3a);
    if itemize {
        forms.push(schedule_a);
    } else {
        schedule_a.attach = false;
        worksheets.push(standard);
        worksheets.push(schedule_a);
    }
    forms.extend(base.income.schedule_b.clone());
    forms.extend(base.business.schedules.iter().cloned());
    forms.extend(base.capital.schedule_d.clone());
    forms.extend(base.capital.forms_8949.iter().cloned());
    forms.extend(base.schedule_se.iter().cloned());
    forms.extend(care.form);
    forms.extend(base.forms_5329.clone());
    forms.push(form_6251);
    for form in eic_forms {
        if form.attach {
            forms.push(form)
        } else {
            worksheets.push(form)
        }
    }
    forms.push(schedule_8812);
    forms.extend(education.form);
    forms.extend(base.hsa.forms.iter().cloned());
    forms.extend(form_8880);
    forms.extend(form_8995);
    forms.push(form_8959);
    forms.push(form_8960);
    forms.extend(premium.form);
    forms.extend(base.form_8843.clone());
    forms.extend(worksheets);
    let statements = base.income.statements.iter().cloned().chain(business::small_equipment_election(facts)).collect();
    FederalReturn { forms, summary, comparison: None, carryforwards, filing_need, statements, basis }
}

/// Schedule 3-A, new for 2026: refunded credits are a "federal public benefit".
fn federal_public_benefit(facts: &Return, f: &mut Form, employment_taxes: Decimal, issues: &mut Issues) -> Option<Form> {
    let claimed = f.get("27a") + f.get("28") + f.get("29");
    f.set("32b", "Refundable credits not paid out", Decimal::ZERO, "Schedule 3-A does not apply");
    if claimed.is_zero() {
        return None;
    }
    let mut s = Form::new("f1040s3a", "Schedule 3-A", "Federal Public Benefit", "3A");
    s.attach_because("You claim a refundable credit");
    s.set("1a", "Refundable credits and other payments", f.get("32a"), "Form 1040, line 32a");
    s.set("1b", "Other payments", f.get("31"), "Form 1040, line 31");
    s.minus("2", "Refundable credits", "1a", "1b");
    s.set("3", "Total tax", f.get("24a"), "Form 1040, line 24a");
    s.set("4", "Employment taxes", employment_taxes, "Schedule 2, line 20");
    s.minus("5", "Tax the credits can offset", "3", "4");
    let benefit = s.minus_floor("6", "Federal public benefit", "2", "5");
    if benefit.is_zero() {
        return Some(s);
    }
    let r = &facts.residency;
    let settled = r.group == ImmigrationGroup::Citizen || (r.group == ImmigrationGroup::GreenCard && r.all_year.yes());
    let eligible = if settled { YesNo::Yes } else { r.public_benefit_eligible };
    let want = !facts.choices.decline_public_benefit;
    s.check("7_yes", "You want the benefit", want);
    s.check("7_no", "You do not want the benefit", !want);
    let denied = if !want {
        benefit
    } else {
        match eligible {
            YesNo::Unanswered => {
                issues.fix("residency.public_benefit", "residency", "Say whether you or your spouse is a citizen, national or 'qualified alien'", "New for 2026: the part of refundable credits paid out as a refund needs this. Permanent residents, refugees and asylees usually qualify. Most temporary visas, such as F-1, J-1 and H-1B, do not.");
                Decimal::ZERO
            }
            YesNo::Yes => Decimal::ZERO,
            YesNo::No => benefit,
        }
    };
    if want {
        s.check("8_yes", "Citizen, national or qualified alien", eligible.yes());
        s.check("8_no", "Not a citizen, national or qualified alien", eligible.no());
        s.set("8", "Amount not paid out", denied, "Zero when eligible, otherwise line 6");
    }
    f.set("32b", "Refundable credits not paid out", denied, "Schedule 3-A, line 8, or line 6 when you decline");
    if denied > Decimal::ZERO {
        issues.review("credits.public_benefit", "credits", format!("{} of refundable credits will not be paid", money(denied)), "The credits still lower your tax to zero. Only the part above your tax is held back. If you may soon become a permanent resident or qualify another way, think before you file: once you claim these credits without a qualifying status, the held back part is lost for 2026, even if you amend the return later.", "Instructions for Schedule 3-A (Form 1040) 2026, Timing of Determination of Eligibility");
    }
    Some(s)
}

/// Only a few things make the answer Yes without an amount on the return.
pub fn digital_without_an_entry(issues: &mut Issues) {
    issues.review(
        "digital.no_entry",
        "digital_income",
        "You answered yes about digital assets, and none is entered",
        "A sale, a trade, a payment or a fee in tokens goes under Sales of investments, also when a wallet took the fee by itself. Rewards go under Digital asset income. Only a gift to a person or a charity has no entry.",
        "Instructions for Form 1040 (2026), Digital Assets; Digital asset FAQs on IRS.gov",
    );
}

/// What the underpayment rules look at.
#[derive(Default)]
pub struct Paid {
    pub current_tax: Decimal,
    pub withheld: Decimal,
    pub estimated: Decimal,
    pub owed: Decimal,
    /// Nonresidents without wages start paying in June.
    pub from_april: bool,
}

pub fn penalty_check(facts: &Return, rules: &Rules, paid: &Paid, issues: &mut Issues) {
    safe_harbors(facts, rules, paid, issues);
    joint_in_one_year(facts, rules, paid, issues);
}

/// Form 2210, box E: a joint return for only one of two years, and last year's tax (line 8) below 90%
/// of this year's (line 5). Then page 1 goes with the return, whether or not enough was paid.
fn joint_in_one_year(facts: &Return, rules: &Rules, paid: &Paid, issues: &mut Issues) {
    let r = &rules.federal.penalty;
    let ninety = paid.current_tax * r.current_year_share;
    let (tax, agi) = (facts.payments.prior_year_tax, facts.payments.prior_year_agi);
    // Line 7 leaves estimated payments out.
    if paid.current_tax - paid.withheld < r.minimum_due || (!tax.is_blank() && tax.v() >= ninety) {
        return;
    }
    let joint = facts.filing.status == FilingStatus::MarriedJoint;
    if facts.payments.joint_last_year.unanswered() {
        issues.fix(
            "payments.joint_last_year",
            "payments",
            "Say whether your 2025 return was a joint one",
            "After a marriage, a divorce or a death, the IRS may need one more page with this return, even if you paid enough during the year.",
        );
    }
    if facts.payments.joint_last_year.unanswered() || facts.payments.joint_last_year.yes() == joint {
        return;
    }
    let asked = |code: &str| issues.0.iter().any(|issue| issue.code == code);
    let separate = facts.filing.status == FilingStatus::MarriedSeparate;
    let high = if separate { r.high_income_agi / dollars(2) } else { r.high_income_agi };
    let could_be_enough = tax.v() * r.high_income_share >= ninety;
    let why = "You filed jointly for only one of the years 2025 and 2026. If your 2025 tax is below 90% of this year's, page 1 of Form 2210 has to go with this return.";
    if tax.is_blank() {
        if !asked("payments.prior_tax") {
            issues.fix("payments.prior_tax", "payments", "Enter the total tax from your 2025 return", why);
        }
    } else if agi.is_blank() && could_be_enough {
        if !asked("payments.prior_agi") {
            issues.fix("payments.prior_agi", "payments", "Enter the adjusted gross income from your 2025 return", why);
        }
    } else if !(agi.v() > high && could_be_enough) {
        issues.unsupported(
            "payments.form_2210",
            "payments",
            "Page 1 of Form 2210 has to go with your return",
            "You filed jointly for only one of the years 2025 and 2026, and your 2025 tax is below 90% of this year's. The form reports that with box E, even if you owe no penalty. TaxVault does not prepare it.",
            "Use a preparer or full tax software.",
        );
    }
}

/// Compares payments with the safe harbors. The IRS figures the penalty when line 38 is
/// left blank, so this is a warning and not a number on the return.
fn safe_harbors(facts: &Return, rules: &Rules, paid: &Paid, issues: &mut Issues) {
    let Paid { current_tax, withheld, estimated, owed, .. } = *paid;
    let r = &rules.federal.penalty;
    if owed < r.minimum_due {
        return late_payments(facts, rules, paid, issues);
    }
    let total = withheld + estimated;
    let ninety = current_tax * r.current_year_share;
    let high = if facts.filing.status == FilingStatus::MarriedSeparate { r.high_income_agi / dollars(2) } else { r.high_income_agi };
    let prior = facts.payments.prior_year_tax;
    if total >= ninety {
        return late_payments(facts, rules, paid, issues);
    }
    if prior.is_blank() {
        issues.fix("payments.prior_tax", "payments", "Enter the total tax from your 2025 return", "You owe $1,000 or more, so an underpayment penalty is possible. Last year's tax decides whether a safe harbor protects you. Use line 24 of your 2025 Form 1040 or 1040-NR.");
        return;
    }
    if facts.payments.prior_year_agi.is_blank() && total >= prior.v() && total < prior.v() * r.high_income_share {
        issues.fix(
            "payments.prior_agi",
            "payments",
            "Enter the adjusted gross income from your 2025 return",
            format!("With more than {} of income in 2025, the safe harbor is 110% of last year's tax instead of 100%. Use line 11a of your 2025 return.", money(high)),
        );
        return;
    }
    let share = if facts.payments.prior_year_agi.v() > high { r.high_income_share } else { Decimal::ONE };
    if total >= prior.v() * share {
        issues.note(
            "payments.safe_harbor",
            "payments",
            "Last year's tax protects you from the underpayment penalty",
            format!(
                "You paid at least {} of your 2025 tax during 2026. It only works if you filed a return for all 12 months of 2025, and each estimated payment has to be on time.",
                if share == Decimal::ONE { "100%" } else { "110%" }
            ),
            "Form 2210 instructions",
        );
        return late_payments(facts, rules, paid, issues);
    }
    let last_year = if share == Decimal::ONE { "last year's tax" } else { "110% of last year's tax" };
    issues.review("payments.penalty", "payments", "An underpayment penalty is likely", format!("You owe $1,000 or more and paid less than 90% of this year's tax and less than {last_year}. Leave line 38 blank and the IRS will figure the penalty and send a bill. If your income came late in the year, Form 2210 can lower it."), "Instructions for Form 1040 (2026), line 38");
}

/// Paying enough by the end does not help when it came late. A quarter of the year's tax is due on
/// each payment date, and withholding counts as paid evenly over the year.
fn late_payments(facts: &Return, rules: &Rules, paid: &Paid, issues: &mut Issues) {
    let Paid { current_tax, withheld, .. } = *paid;
    let r = &rules.federal.penalty;
    let prior = facts.payments.prior_year_tax;
    let mut required = current_tax * r.current_year_share;
    if !prior.is_blank() {
        let half = facts.filing.status == FilingStatus::MarriedSeparate;
        let high = if half { r.high_income_agi / dollars(2) } else { r.high_income_agi };
        let share = if facts.payments.prior_year_agi.v() > high { r.high_income_share } else { Decimal::ONE };
        required = required.min(prior.v() * share);
    }
    if current_tax - withheld < r.minimum_due || withheld >= required {
        return;
    }
    for (index, date) in r.payment_dates.iter().enumerate().skip(usize::from(!paid.from_april)) {
        let due = DateYmd::parse(date).expect("the rules hold real dates");
        let on_time = |payment: &&taxvault_core::DatedAmount| DateYmd::parse(&payment.date).is_some_and(|day| day <= due);
        let quarters = Decimal::from(index + 1) / dollars(4);
        let paid = withheld * quarters
            + facts.payments.prior_overpayment.v()
            + facts.payments.estimated.iter().filter(on_time).map(|payment| payment.amount.v()).sum::<Decimal>();
        // A few dollars of rounding are not worth a warning.
        if paid + dollars(4) < required * quarters {
            let clear = if prior.is_blank() { "Enter your 2025 tax on this page first, because it can clear this. " } else { "" };
            issues.review("payments.late", "payments", "Some of your tax for 2026 was paid late", format!("{clear}By {}, {} had to be paid through withholding and estimated payments, and you had paid {}. This can bring a penalty even when you get a refund. Leave line 38 blank and the IRS will figure it and send a bill. If your income came late in the year, Form 2210 can lower it.", due.us(), money(required * quarters), money(paid)), "Instructions for Form 1040 (2026), line 38; Instructions for Form 2210");
            return;
        }
    }
}

/// Each estimated payment needs its amount and a date that fits the tax year.
pub fn estimated_payments(list: &[taxvault_core::DatedAmount], year: u16, section: &str, issues: &mut Issues) {
    for (index, payment) in list.iter().enumerate() {
        let key = |code: &str| format!("{section}.estimated.{index}.{code}");
        let day = DateYmd::parse(&payment.date);
        let (Some(day), false) = (day, payment.amount.is_blank()) else {
            issues.fix(
                &key("open"),
                section,
                format!("Finish estimated payment {}", index + 1),
                "Enter the date and the amount from your bank record. Remove the row if you do not need it.",
            );
            continue;
        };
        if (day.year(), day.month()) == (year, 1) {
            issues.review(
                &key("january"),
                section,
                format!("Check that your payment of {} was for 2026", day.us()),
                if section == "california" {
                    "The payment due on January 15, 2026 was the last one for 2025. It belongs on that California return and not here. You paid it in 2026, so it still counts on the federal Schedule A: add it under Itemized deductions as other state income tax."
                } else {
                    "The payment due on January 15, 2026 was the last one for 2025. It belongs on that return."
                },
                "Form 1040-ES (2026)",
            );
        } else if !(day.year() == year || (day.year() == year + 1 && (day.month(), day.day()) <= (4, 15))) {
            issues.fix(
                &key("date"),
                section,
                format!("Check the date of estimated payment {}", index + 1),
                "Payments for 2026 are made between January 2026 and April 2027.",
            );
        }
    }
}

fn filing_need(facts: &Return, rules: &Rules, people: &People, base: &Base, s2: &Form, issues: &mut Issues) -> FilingNeed {
    let r = &rules.federal.standard_deduction;
    let status = facts.filing.status;
    // A broker's total has its losses taken off already, and gross income counts the gains alone.
    let net = |sale: &taxvault_core::Sale| pos(sale.proceeds.v() - sale.basis.v());
    let totals = || facts.sales.iter().enumerate().filter(|(_, sale)| sale.summary && !sale.basis.is_blank());
    let hidden_gains: Decimal = totals().map(|(_, sale)| pos(sale.gains_only.v() - net(sale))).sum();
    let gross = base.f1040.get("1z")
        + hidden_gains
        + base.income.taxable_interest
        + base.income.ordinary_dividends
        + base.capital.gains.iter().map(|g| pos(g.gain)).sum::<Decimal>()
        + base.income.capital_gain_distributions
        + base.business.gross_receipts
        + base.income.unemployment
        + base.income.family_leave
        + base.income.ira_taxable
        + base.income.pension_taxable
        + base.taxable_benefits
        + base.income.gambling
        + base.income.prizes
        + base.income.jury_duty
        + base.income.alaska_fund
        + base.income.hobby
        + base.income.scholarship
        + base.income.other
        + base.income.digital
        + base.income.state_refund;
    let mut need = FilingNeed::default();
    let joint = status == FilingStatus::MarriedJoint;
    let older = i64::from(people.you_65) + if joint { i64::from(people.spouse_65) } else { 0 };
    let separate = status == FilingStatus::MarriedSeparate;
    let each = if separate || joint || status == FilingStatus::SurvivingSpouse { r.extra_married } else { r.extra_unmarried };
    // Chart B, for dependents, says "more than" and counts blindness too. Chart A says "at least".
    let dependent = facts.you.claimed_as_dependent.yes() && !(separate && facts.filing.spouse_itemizes.yes());
    let limit = if dependent {
        let earned = pos(base.earned.total() + base.scholarship);
        let blind = i64::from(people.you_blind) + if joint { i64::from(people.spouse_blind) } else { 0 };
        (earned + r.dependent_earned_plus).max(r.dependent_minimum).min(r.amount.for_status(status)) + each * dollars(older + blind)
    } else if separate || (joint && facts.filing.together_at_year_end.no()) {
        rules.federal.filing.separate_gross
    } else {
        r.amount.for_status(status) + each * dollars(older)
    };
    if dependent && gross > limit {
        need.reasons.push(format!("Your gross income of {} is above the filing limit of {}.", money(gross), money(limit)));
    } else if !dependent && gross >= limit {
        need.reasons.push(format!("Your gross income of {} is at or above the filing limit of {}.", money(gross), money(limit)));
    }
    if !base.schedule_se.is_empty() {
        need.reasons.push("Your net self-employment earnings are $400 or more.".into());
    }
    if s2.get("5") + s2.get("2") + s2.get("13c") + s2.get("17b") > Decimal::ZERO {
        need.reasons.push("You owe a special tax listed on Schedule 2.".into());
    }
    if facts.hsa.iter().any(|h| h.distributions.v() > Decimal::ZERO) {
        need.reasons.push("You took money out of a health savings account.".into());
    }
    if facts.marketplace.iter().any(|m| m.advance.iter().any(|a| a.v() > Decimal::ZERO)) {
        need.reasons.push("Advance premium tax credit was paid for you.".into());
    }
    need.required = !need.reasons.is_empty();
    // Asked only where the answer decides.
    if !need.required
        && joint
        && !dependent
        && gross >= rules.federal.filing.separate_gross
        && facts.filing.together_at_year_end.unanswered()
    {
        issues.fix(
            "filing.together_at_year_end",
            "filing",
            "Say whether you and your spouse shared a home at the end of 2026",
            "A couple with two homes has to file a return from $5 of income on. A couple with one home can have much more before that.",
        );
    }
    let open: Vec<usize> = totals().filter(|(_, sale)| sale.gains_only.is_blank()).map(|(index, _)| index).collect();
    let most: Decimal = totals().filter(|(_, sale)| sale.gains_only.is_blank()).map(|(_, sale)| sale.proceeds.v() - net(sale)).sum();
    if !need.required && gross + most >= limit {
        for index in open {
            issues.fix(
                &format!("sale.{index}.gains_only"),
                "sales",
                "Enter the gains inside your broker's total",
                "Whether you have to file depends on your gains alone, before any losses. Add up the sales with a gain on the broker's list.",
            );
        }
    }
    need
}

fn state_basis(base: &Base, f: &Form, earned: Decimal) -> StateBasis {
    StateBasis {
        agi: base.agi,
        wages: f.get("1z"),
        interest: base.income.taxable_interest,
        us_obligations: base.income.us_obligations,
        us_dividends: base.income.us_dividends,
        scholarship: base.scholarship,
        early_withdrawals: base.income.early.iter().map(|early| pos(early.taxable - early.exception)).sum(),
        dividends: base.income.ordinary_dividends,
        business: base.business.net_total,
        capital_gain: base.capital.line_7a,
        retirement: base.income.ira_taxable + base.income.pension_taxable,
        taxable_benefits: base.taxable_benefits,
        unemployment: base.income.unemployment,
        family_leave_california: base.income.california_exempt_other,
        state_refund: base.income.state_refund,
        hsa_deduction: base.hsa.deduction,
        hsa_employer: base.hsa.employer,
        hsa_taxable: base.hsa.taxable,
        educator: base.educator,
        ira: base.schedule_1.get("20"),
        half_se: base.half_se_you + base.half_se_spouse,
        earned,
        federal_nonresident: false,
        treaty_exempt: base.treaty.total,
        pay_abroad: Decimal::ZERO,
        adjustments: f.get("10"),
        other: base.income.gambling
            + base.income.prizes
            + base.income.jury_duty
            + base.income.alaska_fund
            + base.income.hobby
            + base.scholarship
            + base.income.other
            + base.income.digital,
        digital: base.income.digital,
        care_benefits_excluded: base.wages.dependent_care_benefits - base.care.taxable_benefits,
    }
}

/// Screening answers that stop the return.
pub fn screening(facts: &Return, track: Track, issues: &mut Issues) {
    let s = &facts.screening;
    let nonresident = track == Track::Nonresident;
    if !s.answered {
        issues.fix(
            "screening.answered",
            "screening",
            "Go through the list of situations TaxVault does not cover",
            "This takes a minute and tells you early if you need other software or a preparer.",
        );
    }
    let stops = [
        (s.rental, "rental", "You had rental property", "Rental income, expenses and depreciation go on Schedule E."),
        (
            s.k1,
            "k1",
            "You received a Schedule K-1",
            "Partnership, S corporation, estate and trust income goes on Schedule E with extra limits.",
        ),
        (s.farm, "farm", "You had farm income", "Farm income goes on Schedule F."),
        (
            s.farm_cooperative,
            "farm_cooperative",
            "Your business sells or buys through a farm cooperative and shares in its profit",
            "The deduction for business income then goes on Form 8995-A. TaxVault has only Form 8995, which is not for patrons of such a cooperative.",
        ),
        (
            s.home_sale,
            "home_sale",
            "You sold a home or other real estate, or its buyer pays you interest",
            "The home sale exclusion and depreciation recapture need their own worksheets. Interest from a buyer goes on Schedule B with the buyer's name, address and Social Security number.",
        ),
        (
            s.stock_options,
            "stock_options",
            "You exercised incentive stock options or sold employer stock with special rules",
            "Incentive stock options can trigger the alternative minimum tax, and basis needs Form 3921 or 3922.",
        ),
        (
            s.alimony,
            "alimony",
            "You paid or received alimony under an agreement from before 2019",
            "It is deductible for one side and taxable for the other.",
        ),
        (
            s.foreign_income && !nonresident,
            "foreign_income",
            "You earned income by working outside the United States, or paid tax abroad beyond your 1099 forms",
            "This can need Form 2555 or Form 1116.",
        ),
        (s.household_employee, "household_employee", "You paid a household employee", "Nanny and housekeeper taxes go on Schedule H."),
        (s.clergy, "clergy", "You had pay from a church with its own rules", "Housing allowance and self-employment rules are different."),
        (
            s.trust_or_estate,
            "trust",
            "You are filing for a trust, an estate or someone who died",
            "These returns have their own forms and signatures. A joint return with a spouse who died in 2026 is fine here.",
        ),
        (s.casualty, "casualty", "You had a disaster loss", "Casualty losses go on Form 4684."),
        (s.adoption, "adoption", "You adopted a child", "The adoption credit goes on Form 8839."),
        (
            s.energy_or_vehicle_credit,
            "energy",
            "You claim a clean energy or vehicle credit",
            "Several of these credits ended during 2025 and 2026, and the rest need Forms 5695, 8936 or 8911.",
        ),
        (
            s.business_credit,
            "business_credit",
            "You claim a tax credit for a business or the deduction for an energy-efficient commercial building",
            "The credits go on Form 3800 and the deduction on Form 7205. Some of the credits also lower the costs on Schedule C.",
        ),
        (
            s.registered_domestic_partner,
            "rdp",
            "You are in a registered domestic partnership",
            "California taxes partners as spouses while the IRS does not, so two sets of federal numbers are needed.",
        ),
        (
            s.foreign_trust,
            "foreign_trust",
            "You had dealings with a foreign trust, or own part of a company or other investments abroad",
            "These need Form 3520, 3520-A, 5471, 8865, 8858 or 8938, with penalties of $10,000 and more for missing them.",
        ),
        (
            s.opportunity_fund,
            "opportunity_fund",
            "You had an investment in a qualified opportunity fund",
            "The gain you put off is income for 2026 even if you still hold the fund. It goes on Forms 8949 and 8997.",
        ),
        (
            s.canceled_debt,
            "canceled_debt",
            "You had a debt that was canceled or forgiven",
            "It is usually income. The exceptions, for bankruptcy, insolvency and some student loans, need Form 982 or a statement.",
        ),
        (
            s.unusual_investment,
            "investment",
            "You had one of the less common investments",
            "Each has its own form and rates, such as Form 6781, 6252, 8824 or 2439.",
        ),
        (
            s.unusual_pay,
            "pay",
            "You had one of the less common kinds of pay",
            "Each has its own line, its own form, or its own rule about Social Security tax.",
        ),
        (
            s.unusual_account,
            "account",
            "You took money from one of the less common accounts or policies",
            "Part of it can be taxed, with an extra tax on Form 5329 or 8853.",
        ),
        (
            s.earlier_year,
            "earlier_year",
            "Something from an earlier year changes this return",
            "Losses, credits and repayments that carry over have their own worksheets.",
        ),
        (s.other_complex, "other", "You have another situation on the list", "TaxVault does not prepare it."),
    ];
    for (flag, code, title, detail) in stops {
        if flag {
            issues.unsupported(
                &format!("screening.{code}"),
                "screening",
                title,
                detail,
                "Use a preparer or full tax software for this return. You can still use TaxVault to organize your documents.",
            );
        }
    }

    if s.foreign_income && nonresident {
        issues.note("screening.foreign_work", "screening", "Your work abroad is not on this return", "Form 1040-NR leaves out pay for work you did outside the United States, and tax you paid abroad does not matter for it. Pay for a U.S. job on days you worked abroad has its own question under Nonresident details.", "Publication 519, chapter 2, Personal Services");
    }

    if facts.you.number_kind == NumberKind::SsnNoWork {
        issues.note("people.ssn_not_valid", "people", "A Social Security card marked 'Not Valid for Employment' blocks several credits", "The child tax credit, the earned income credit, the college credits and the deductions for tips, overtime and seniors need a number that is valid for work.", "Instructions for Form 1040 (2026)");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;
    use taxvault_core::{Amt, DatedAmount};

    /// Codes raised for a tax of $20,000, with some withheld and some facts about 2025.
    fn penalty(paid: i64, prior_tax: Option<i64>, prior_agi: Option<i64>) -> Vec<String> {
        let mut facts = Return::default();
        facts.filing.status = FilingStatus::Single;
        facts.payments.prior_year_tax = prior_tax.map_or_else(Amt::default, Amt::from);
        facts.payments.prior_year_agi = prior_agi.map_or_else(Amt::default, Amt::from);
        let mut issues = Issues::default();
        let paid = Paid {
            current_tax: dollars(20_000),
            withheld: dollars(paid),
            estimated: Decimal::ZERO,
            owed: dollars(20_000 - paid),
            from_april: true,
        };
        safe_harbors(&facts, rules(), &paid, &mut issues);
        issues.0.into_iter().map(|issue| issue.code).collect()
    }

    /// Form 2210 with a tax of $20,000, so line 5 is $18,000.
    #[test]
    fn a_joint_return_in_one_of_two_years() {
        let check = |withheld: i64, joint: YesNo, prior_tax: Option<i64>, prior_agi: Option<i64>| {
            let mut facts = Return::default();
            facts.filing.status = FilingStatus::MarriedJoint;
            facts.payments.joint_last_year = joint;
            facts.payments.prior_year_tax = prior_tax.map_or_else(Amt::default, Amt::from);
            facts.payments.prior_year_agi = prior_agi.map_or_else(Amt::default, Amt::from);
            let mut issues = Issues::default();
            let paid = Paid { current_tax: dollars(20_000), withheld: dollars(withheld), from_april: true, ..Paid::default() };
            joint_in_one_year(&facts, rules(), &paid, &mut issues);
            issues.0.into_iter().map(|issue| issue.code).collect::<Vec<_>>()
        };
        assert!(check(19_001, YesNo::Unanswered, None, None).is_empty(), "line 7 is less than $1,000");
        assert_eq!(
            check(19_000, YesNo::Unanswered, None, None),
            ["payments.joint_last_year"],
            "enough was withheld, and box E still counts"
        );
        assert!(check(5_000, YesNo::Yes, None, None).is_empty());
        assert_eq!(check(5_000, YesNo::No, None, None), ["payments.prior_tax"]);
        assert_eq!(check(5_000, YesNo::No, Some(17_999), Some(100_000)), ["payments.form_2210"]);
        assert!(check(5_000, YesNo::Unanswered, Some(18_000), None).is_empty(), "line 8 is not smaller than line 5");
        // With more than $150,000 of income, line 8 is 110% of last year's tax.
        assert_eq!(check(5_000, YesNo::No, Some(16_500), None), ["payments.prior_agi"]);
        assert!(check(5_000, YesNo::No, Some(16_500), Some(160_000)).is_empty());
        assert_eq!(check(5_000, YesNo::No, Some(16_500), Some(150_000)), ["payments.form_2210"]);
        assert_eq!(check(5_000, YesNo::No, Some(16_000), Some(160_000)), ["payments.form_2210"]);
    }

    #[test]
    fn underpayment_safe_harbors() {
        assert!(penalty(19_100, None, None).is_empty(), "less than $1,000 is owed");
        assert!(penalty(18_000, None, None).is_empty(), "90% of this year's tax");
        assert_eq!(penalty(10_000, None, None), ["payments.prior_tax"]);
        assert_eq!(penalty(10_000, Some(9_000), Some(100_000)), ["payments.safe_harbor"]);
        assert_eq!(penalty(10_000, Some(9_500), Some(160_000)), ["payments.penalty"], "110% above $150,000");
        assert_eq!(penalty(10_000, Some(9_000), Some(160_000)), ["payments.safe_harbor"]);
        // Between 100% and 110%, last year's income decides, so it has to be asked.
        assert_eq!(penalty(10_000, Some(9_500), None), ["payments.prior_agi"]);
        assert_eq!(penalty(10_000, Some(15_000), None), ["payments.penalty"]);
    }

    /// A tax of $20,000 needs $18,000 in four parts of $4,500.
    #[test]
    fn payments_have_to_be_on_time() {
        let late = |withheld: i64, payments: &[(&str, i64)], prior_tax: Option<i64>| {
            let mut facts = Return::default();
            facts.payments.prior_year_tax = prior_tax.map_or_else(Amt::default, Amt::from);
            facts.payments.estimated =
                payments.iter().map(|(date, amount)| DatedAmount { date: (*date).into(), amount: Amt::from(*amount) }).collect();
            let mut issues = Issues::default();
            let paid = Paid { current_tax: dollars(20_000), withheld: dollars(withheld), from_april: true, ..Paid::default() };
            late_payments(&facts, rules(), &paid, &mut issues);
            !issues.0.is_empty()
        };
        let quarters = [("2026-04-15", 4_500), ("2026-06-15", 4_500), ("2026-09-15", 4_500), ("2027-01-15", 4_500)];
        assert!(!late(0, &quarters, None));
        assert!(late(0, &quarters[1..], None), "nothing by April 15");
        assert!(late(0, &[("2027-01-15", 20_000)], None), "everything in January");
        assert!(!late(18_000, &[], None), "withholding counts as paid evenly");
        assert!(!late(19_001, &[("2027-01-15", 999)], None), "less than $1,000 after withholding");
        assert!(late(8_000, &[("2027-01-15", 12_000)], None));
        assert!(!late(8_000, &[("2027-01-15", 12_000)], Some(7_500)), "last year's tax was covered by withholding");
    }

    #[test]
    fn estimated_payments_need_a_date_that_fits() {
        let run = |date: &str, amount: Amt| {
            let mut issues = Issues::default();
            estimated_payments(&[DatedAmount { date: date.into(), amount }], 2026, "payments", &mut issues);
            issues.0.into_iter().map(|issue| issue.code).collect::<Vec<_>>()
        };
        assert!(run("2026-04-15", Amt::from(500)).is_empty());
        assert!(run("2027-01-15", Amt::from(500)).is_empty());
        assert_eq!(run("", Amt::from(500)), ["payments.estimated.0.open"]);
        assert_eq!(run("2026-04-15", Amt::default()), ["payments.estimated.0.open"]);
        assert_eq!(run("2026-01-15", Amt::from(500)), ["payments.estimated.0.january"]);
        assert_eq!(run("2025-09-15", Amt::from(500)), ["payments.estimated.0.date"]);
        assert_eq!(run("2027-06-15", Amt::from(500)), ["payments.estimated.0.date"]);
    }
}
