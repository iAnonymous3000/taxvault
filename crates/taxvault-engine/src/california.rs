//! California worksheet for full-year residents (Form 540) and for part-year residents
//! and nonresidents (Form 540NR). Uses the published 2026 rates, table and indexed amounts
//! with the 2025 line layout, because the final 2026 forms are not out yet.

use rust_decimal::{Decimal, RoundingStrategy};
use serde::Serialize;
use taxvault_core::{dollars, money, pos, round_dollar, CaliforniaStatus, DateYmd, FilingStatus, Return};

use crate::federal::StateBasis;
use crate::form::Form;
use crate::issues::{Issues, Level};
use crate::people::{spouse_death, People};
use crate::rules::Rules;
use crate::wages::{state_taxes_wages, Wages};

const SECTION: &str = "california";

/// These states give a California resident the credit for tax paid twice, on their own return for
/// nonresidents. In turn, their residents claim it in California. With every other state it is the
/// state of residence that gives the credit.
const CREDIT_ELSEWHERE: [(&str, &str); 3] = [("AZ", "Arizona"), ("OR", "Oregon"), ("VA", "Virginia")];

#[derive(Clone, Debug, Default, Serialize)]
pub struct StateSummary {
    pub form: String,
    pub agi: Decimal,
    pub deduction: Decimal,
    pub taxable_income: Decimal,
    pub tax: Decimal,
    pub credits: Decimal,
    pub total_tax: Decimal,
    pub payments: Decimal,
    /// Neither is there while a California question is open or a part is not covered.
    pub refund: Option<Decimal>,
    pub owed: Option<Decimal>,
    pub ready_to_file: bool,
    pub why_not_ready: String,
    /// What this return has that CalFile, the state's free site, does not accept.
    pub calfile_blockers: Vec<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
pub struct OtherState {
    pub state: String,
    pub wages: Decimal,
    pub withheld: Decimal,
    pub has_income_tax: bool,
}

pub struct CaliforniaReturn {
    pub forms: Vec<Form>,
    pub summary: StateSummary,
}

fn column(status: FilingStatus) -> usize {
    match status {
        FilingStatus::MarriedJoint | FilingStatus::SurvivingSpouse => 1,
        FilingStatus::HeadOfHousehold => 2,
        _ => 0,
    }
}

/// The tax table for every amount in it, the rate schedule above that.
pub fn regular_tax(rules: &Rules, status: FilingStatus, income: Decimal) -> Decimal {
    let income = round_dollar(income);
    if income <= Decimal::ZERO {
        return Decimal::ZERO;
    }
    if income <= rules.california_table.end() {
        return rules.california_table.closed(income, column(status)).expect("the published table covers every amount up to its end");
    }
    let b = &rules.california.brackets;
    let starts = match column(status) {
        1 => &b.joint,
        2 => &b.head,
        _ => &b.single,
    };
    round_dollar(rate_schedule(income, starts, &b.rates))
}

/// The published schedules work in cents. Each range starts with a tax in cents, the part over it is
/// rounded to cents, and only the sum of both is rounded to dollars.
fn rate_schedule(income: Decimal, starts: &[Decimal], rates: &[Decimal]) -> Decimal {
    let part = |(index, start): (usize, &Decimal)| {
        let top = starts.get(index + 1).map_or(income, |next| income.min(*next));
        (pos(top - *start) * rates[index]).round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
    };
    starts.iter().enumerate().map(part).sum()
}

/// Other states where someone lived, or where Forms W-2 or 1099-R show wages or withholding.
pub fn other_states(facts: &Return) -> Vec<OtherState> {
    let mut states: Vec<OtherState> = Vec::new();
    let mut add = |state: &str, wages: Decimal, withheld: Decimal| {
        let code = state.trim().to_ascii_uppercase();
        if code.is_empty() || code == "CA" || code == "OUTSIDE" {
            return;
        }
        match states.iter_mut().find(|s| s.state == code) {
            Some(existing) => {
                existing.wages += wages;
                existing.withheld += withheld;
            }
            None => states.push(OtherState { has_income_tax: state_taxes_wages(&code), state: code, wages, withheld }),
        }
    };
    for w2 in &facts.w2 {
        for state in &w2.states {
            add(&state.state, state.wages.v(), state.withheld.v() + state.local_withheld.v());
        }
    }
    for item in facts.retirement.iter().filter(|item| item.state_withheld.v() > Decimal::ZERO) {
        add(&item.state, Decimal::ZERO, item.state_withheld.v());
    }
    if lived_elsewhere(facts.california.status) {
        add(&facts.california.other_state, Decimal::ZERO, Decimal::ZERO);
    }
    states
}

fn lived_elsewhere(status: CaliforniaStatus) -> bool {
    matches!(status, CaliforniaStatus::PartYear | CaliforniaStatus::Nonresident | CaliforniaStatus::None)
}

pub fn compute(
    facts: &Return,
    rules: &Rules,
    people: &People,
    wages: &Wages,
    california_withheld_1099: Decimal,
    basis: &StateBasis,
    issues: &mut Issues,
) -> Option<CaliforniaReturn> {
    let ca = &facts.california;
    let c = &rules.california;
    let status = facts.filing.status;
    match ca.status {
        CaliforniaStatus::Unanswered => {
            issues.fix(
                "california.status",
                SECTION,
                "Say whether you lived in California in 2026",
                "Choose full-year resident, part-year resident, nonresident with California income, or no California return.",
            );
            return None;
        }
        CaliforniaStatus::None => {
            home_state(facts, issues);
            business_split(facts, issues);
            let from_a_job = wages.california_wages + wages.california_withheld > Decimal::ZERO;
            if from_a_job || california_withheld_1099 > Decimal::ZERO {
                issues.review(
                    "california.none",
                    SECTION,
                    if from_a_job { "A Form W-2 shows California wages or withholding" } else { "A Form 1099-R shows California tax withheld" },
                    if from_a_job {
                        "You may need a California return even if you did not live there, and you need one to get the withholding back."
                    } else {
                        "California does not tax the retirement income of people who live elsewhere. To get this tax back you still need its return for nonresidents, Form 540NR. Choose 'I lived elsewhere and had California income' to see the amount."
                    },
                    "FTB, Part-year and nonresident",
                );
            }
            return None;
        }
        _ => {}
    }
    home_state(facts, issues);
    business_split(facts, issues);
    if status == FilingStatus::MarriedJoint {
        if ca.spouse_same.unanswered() {
            issues.fix(
                "california.spouse_same",
                SECTION,
                "Say whether your spouse has the same California status and dates",
                "A joint return goes on Form 540NR when one of you did not live in California all year, even if the other did.",
            );
        } else if ca.spouse_same.no() {
            issues.unsupported(
                "california.spouse",
                SECTION,
                "The two of you did not live in California on the same dates",
                "A joint return then goes on Form 540NR, and the income of each of you is divided by your own dates. TaxVault does not do that.",
                "Use tax software that covers Form 540NR for the state return. Your federal return is not affected.",
            );
        }
    }
    let full_year = ca.status == CaliforniaStatus::FullYear;
    let joint_rates = column(status) == 1;
    let mut f = Form::new(
        if full_year { "ca540" } else { "ca540nr" },
        if full_year { "California Form 540 (worksheet)" } else { "California Form 540NR (worksheet)" },
        if full_year { "Resident income tax, 2025 line numbers" } else { "Part-year or nonresident income tax, 2025 line numbers" },
        "CA",
    );

    // Exemption credits, lines 7 to 11.
    let claimed = facts.you.claimed_as_dependent.yes();
    let joint = status == FilingStatus::MarriedJoint;
    let mut personal: i64 = if joint_rates { 2 } else { 1 };
    if claimed {
        personal -= 1;
    }
    if joint && facts.spouse.claimed_as_dependent.yes() {
        personal -= 1;
    }
    let personal = personal.max(0);
    // Nobody gets these credits for a person someone else can claim.
    let (you_count, spouse_counts) = (!facts.you.claimed_as_dependent.yes(), joint && !facts.spouse.claimed_as_dependent.yes());
    let both = |you: bool, spouse: bool| i64::from(you && you_count) + i64::from(spouse && spouse_counts);
    let blind = both(people.you_blind, people.spouse_blind);
    let senior = both(people.you_65, people.spouse_65);
    let dependents = people.count(|d| d.claimable) as i64;
    let personal_count = personal + blind + senior;
    let personal_dollars = dollars(personal_count) * c.credits.personal;
    let dependent_dollars = dollars(dependents) * c.credits.dependent;
    f.set(
        "7",
        "Personal exemption credit",
        dollars(personal) * c.credits.personal,
        format!("{personal} times {}", money(c.credits.personal)),
    );
    f.set("8", "Blind exemption credit", dollars(blind) * c.credits.personal, format!("{blind} times {}", money(c.credits.personal)));
    f.set("9", "Senior exemption credit", dollars(senior) * c.credits.personal, format!("{senior} times {}", money(c.credits.personal)));
    f.set("10", "Dependent exemption credit", dependent_dollars, format!("{dependents} times {}", money(c.credits.dependent)));
    f.sum("11", "Exemption credits", &["7", "8", "9", "10"]);

    // Income, starting from the federal return.
    f.set("12", "California wages", wages.california_wages, "Forms W-2, box 16, for California");
    f.set("13", "Federal adjusted gross income", basis.agi, "Federal return, line 11b");
    let mut s = Form::new("ca_schca", "Schedule CA (worksheet)", "California adjustments", "CA1");
    s.set("6B", "Social Security benefits", basis.taxable_benefits, "California does not tax them");
    s.set(
        "7B",
        "Unemployment and paid family leave",
        basis.unemployment + basis.family_leave_california,
        "California does not tax unemployment, its own paid family leave or California Lottery prizes",
    );
    s.set("1B", "State tax refund", basis.state_refund, "California does not tax its own refund");
    s.set("2B", "Interest on U.S. Treasury obligations", basis.us_obligations, "Federal bonds are exempt from state tax");
    s.set(
        "3B",
        "Fund dividends from U.S. Treasury interest",
        basis.us_dividends,
        "Exempt when at least half of the fund is in such securities",
    );
    s.set("8fB", "Taxable HSA withdrawals", basis.hsa_taxable, "California taxed the money when it went in");
    let subtractions = s.sum("27B", "Total subtractions", &["6B", "7B", "1B", "2B", "3B", "8fB"]);
    let (bond_interest, bond_dividends) = bonds_of_other_states(facts);
    s.set("2C", "Interest from bonds of other states", bond_interest + bond_dividends, "Only California bonds are exempt here");
    s.set(
        "1C",
        "HSA money from payroll and employers",
        basis.hsa_employer,
        "Form W-2, box 12, code W. California does not recognize HSAs.",
    );
    s.set("13C", "HSA deduction", basis.hsa_deduction, "Allowed only on the federal return");
    let has_hsa = has_hsa(facts, wages);
    let earned_inside = if has_hsa { ca.hsa_earnings.v() } else { Decimal::ZERO };
    s.set("hsaC", "Income earned inside an HSA", earned_inside, "Interest, dividends and gains in the account");
    s.set("11C", "Educator expenses", basis.educator, "Allowed only on the federal return");
    let care_limit =
        if status == FilingStatus::MarriedSeparate { c.differences.care_exclusion_separate } else { c.differences.care_exclusion };
    s.set(
        "1eC",
        "Dependent care benefits over the state limit",
        pos(basis.care_benefits_excluded - care_limit),
        format!("The federal limit rose to $7,500 for 2026. California law still uses {}.", money(care_limit)),
    );
    let mut additions = vec!["2C", "1C", "13C", "hsaC", "11C", "1eC"];
    if basis.treaty_exempt > Decimal::ZERO {
        s.set("treatyC", "Treaty-exempt income", basis.treaty_exempt, "California does not follow federal tax treaties");
        additions.push("treatyC");
    }
    if basis.federal_nonresident {
        // The federal return was Form 1040-NR, which leaves out income California taxes.
        s.set(
            "investC",
            "Interest, dividends and gains",
            basis.interest + basis.dividends + basis.capital_gain,
            "Taxed by California but not on the main part of Form 1040-NR",
        );
        s.set("digitalC", "Digital asset income", basis.digital, "Taxed by California but not on the main part of Form 1040-NR");
        s.set("abroadC", "Pay for work abroad", basis.pay_abroad, "California taxes its residents on it");
        let other_foreign = pos(ca.foreign_income.v() - basis.pay_abroad);
        s.set("8zC", "Other income from outside the United States", other_foreign, "Amount you entered, without the pay for work abroad");
        additions.extend(["abroadC", "investC", "digitalC", "8zC"]);
        if ca.foreign_income.is_blank() {
            issues.fix(
                "california.foreign_income",
                SECTION,
                "Enter your income from outside the United States",
                "Form 1040-NR leaves it out, but California starts from all of your income in 2026. What you earned abroad before you moved to California is not taxed there, but it raises your rate. Type 0 if there was none.",
            );
        } else if ca.foreign_income.v() > Decimal::ZERO && ca.foreign_income.v() < basis.pay_abroad {
            issues.fix(
                "california.foreign_income_low",
                SECTION,
                "Your income from outside the United States is less than your pay for work abroad",
                format!("The amount has to include the {} of pay for work abroad that you entered. It counts only once. Type 0 if you had no other income from abroad.", money(basis.pay_abroad)),
            );
        }
    }
    let additions_total = s.sum("27C", "Total additions", &additions);
    if has_hsa && ca.hsa_earnings.is_blank() {
        issues.fix(
            "california.hsa_earnings",
            SECTION,
            "Enter the income earned inside your HSA",
            "California taxes interest, dividends and gains in the account every year. Enter 0 if there were none.",
        );
    }
    f.set("14", "California subtractions", subtractions, "Schedule CA worksheet, column B");
    f.minus("15", "Federal income after subtractions", "13", "14");
    f.set("16", "California additions", additions_total, "Schedule CA worksheet, column C");
    let agi =
        f.sum("17", if full_year { "California adjusted gross income" } else { "Adjusted gross income from all sources" }, &["15", "16"]);

    // Deduction.
    let standard = {
        let basic = c.deductions.standard.for_status(status);
        if claimed {
            (basis.earned + basis.scholarship + c.deductions.dependent_earned_plus).max(c.deductions.dependent_minimum).min(basic)
        } else {
            basic
        }
    };
    let itemized = itemized(facts, rules, status, basis, issues, &mut s);
    let spouse_itemizes = status == FilingStatus::MarriedSeparate && facts.filing.spouse_itemizes.yes();
    let use_itemized = itemized > standard || spouse_itemizes;
    let deduction = f.set(
        "18",
        if use_itemized { "Itemized deductions" } else { "Standard deduction" },
        if use_itemized { itemized } else { standard },
        format!("The larger of the standard deduction ({}) and California itemized deductions ({})", money(standard), money(itemized)),
    );
    let taxable_all = f.minus_floor("19", if full_year { "Taxable income" } else { "Total taxable income" }, "17", "18");
    let tax_all = f.set(
        "31",
        "Tax",
        regular_tax(rules, status, taxable_all),
        if taxable_all <= rules.california_table.end() { "2026 California Tax Table" } else { "2026 California Tax Rate Schedule" },
    );

    // Exemption credits shrink for high incomes.
    let start = c.deductions.high_income.for_status(status);
    let size = if status == FilingStatus::MarriedSeparate { c.credits.exemption_step_separate } else { c.credits.exemption_step };
    let steps = (pos(basis.agi - start) / size).ceil() * c.credits.exemption_reduction;
    let exemption = pos(personal_dollars - steps * dollars(personal_count)) + pos(dependent_dollars - steps * dollars(dependents));
    let exemption_how =
        if steps.is_zero() { "Line 11".to_string() } else { format!("Line 11, reduced because federal income is over {}", money(start)) };

    let (california_agi, california_taxable, tax_after_exemption);
    if full_year {
        f.set("32", "Exemption credits", exemption, exemption_how);
        tax_after_exemption = f.minus_floor("33", "Tax after exemption credits", "31", "32");
        f.set("35", "Tax before other credits", tax_after_exemption, "Line 33 plus line 34 (none)");
        california_agi = agi;
        california_taxable = taxable_all;
    } else {
        california_agi = part_year_income(facts, crate::capital::loss_limit(rules, status), wages, basis, &mut s, issues);
        f.set(
            "32",
            "California adjusted gross income",
            california_agi,
            "Income while a California resident, plus California income while living elsewhere",
        );
        let share = if agi > Decimal::ZERO { (pos(california_agi) / agi).min(Decimal::ONE).round_dp(4) } else { Decimal::ZERO };
        f.ratio("32_share", "Share of the deduction", share, "California income divided by income from all sources");
        california_taxable = f.set(
            "35",
            "California taxable income",
            pos(california_agi - round_dollar(deduction * share)),
            "Line 32 minus the prorated deduction",
        );
        let rate = if taxable_all > Decimal::ZERO { (tax_all / taxable_all).round_dp(4) } else { Decimal::ZERO };
        f.ratio("36", "California tax rate", rate, "Line 31 divided by line 19");
        f.set("37", "California tax before exemption credits", california_taxable * rate, "Line 35 times line 36");
        let percentage =
            if taxable_all > Decimal::ZERO { (california_taxable / taxable_all).min(Decimal::ONE).round_dp(4) } else { Decimal::ZERO };
        f.ratio("38", "Exemption credit percentage", percentage, "Line 35 divided by line 19");
        f.set("39", "Prorated exemption credits", exemption * percentage, exemption_how);
        tax_after_exemption = f.minus_floor("40", "Tax after exemption credits", "37", "39");
        f.set("42", "Tax before other credits", tax_after_exemption, "Line 40 plus line 41 (none)");
    }

    // Renter's credit.
    let renter_limit = if column(status) == 0 { c.credits.renter_agi_single } else { c.credits.renter_agi_joint };
    let mut renter = Decimal::ZERO;
    if !ca.status.resident() {
        // Only residents can get it.
    } else if ca.renter.unanswered() {
        issues.fix(
            "california.renter",
            SECTION,
            "Answer the renter question",
            "Paying rent for at least half of 2026 on your main home in California can give a credit of $60 or $120.",
        );
    } else if ca.renter.yes() {
        if !full_year && ca.renter_months.is_none() {
            issues.fix(
                "california.renter_months",
                SECTION,
                "Enter the full months you lived in California and paid rent",
                "Part-year residents need at least 6 months, and the credit is prorated.",
            );
        }
        if agi <= renter_limit {
            let months = if full_year { 12 } else { ca.renter_months.unwrap_or(0).min(12) };
            if months >= 6 && ca.renter_exempt_home.unanswered() {
                issues.fix(
                    "california.renter_home",
                    SECTION,
                    "Answer the question about property tax on your rented home",
                    "The renter's credit does not cover homes that pay no property tax, such as college dormitories, or people who had a homeowner's exemption during the year.",
                );
            }
            if months >= 6 && ca.renter_exempt_home.no() {
                let full = if column(status) == 0 { c.credits.renter_single } else { c.credits.renter_joint };
                renter = full * Decimal::from(months) / dollars(12);
            }
        } else {
            issues.note(
                "california.renter_income",
                SECTION,
                "Your income is too high for the renter's credit",
                format!("The limit is {} for your filing status.", money(renter_limit)),
                "FTB indexing memorandum for 2026",
            );
        }
    }
    let (credit_line, after_line, health_line, early_line, total_line) =
        if full_year { ("46", "48", "62", "63", "64") } else { ("61", "63", "72", "73", "74") };
    f.set(credit_line, "Renter's credit", renter, "For your filing status and months");
    f.set(after_line, "Tax after credits", pos(tax_after_exemption - f.get(credit_line)), "Not less than zero");
    let health_tax = pos(california_taxable - c.brackets.behavioral_health_start) * c.brackets.behavioral_health_rate;
    f.set(health_line, "Behavioral Health Services Tax", health_tax, "1% of taxable income over $1 million");
    let early = if full_year { basis.early_withdrawals } else { early_part(facts, basis, issues) };
    f.set(
        early_line,
        "Tax on early retirement withdrawals",
        early * c.early_withdrawals.rate,
        "2.5% of the early withdrawals, Form FTB 3805P",
    );
    if early > Decimal::ZERO {
        issues.review(
            "california.early",
            SECTION,
            "California adds 2.5% on early retirement withdrawals",
            "File Form FTB 3805P with the state return. California accepts most federal exceptions, but not all of them.",
            "Instructions for Form FTB 3805P, 2026",
        );
    }
    let total_tax = f.sum(total_line, "Total tax", &[after_line, health_line, early_line]);

    // Payments.
    crate::federal::estimated_payments(&ca.estimated, facts.tax_year, SECTION, issues);
    let estimated: Decimal = ca.estimated.iter().map(|p| p.amount.v()).sum::<Decimal>() + ca.prior_overpayment.v() + ca.extension.v();
    let (withheld_line, estimated_line, paid_592b_line, payments_line) =
        if full_year { ("71", "72", "73", "78") } else { ("81", "82", "83", "88") };
    f.set(
        withheld_line,
        "California tax withheld",
        wages.california_withheld + california_withheld_1099 + ca.other_withheld.v(),
        "Forms W-2 box 17 and 1099-R for California, and other withholding you entered",
    );
    f.set(estimated_line, "Estimated and other payments", estimated, "Estimated payments, 2025 overpayment and extension payment");
    f.set(
        paid_592b_line,
        "Withholding on Forms 592-B and 593",
        ca.withheld_592b.v(),
        "Amount you entered. A copy of each form goes with the state return.",
    );
    let payments = f.sum(payments_line, "Total payments", &[withheld_line, estimated_line, paid_592b_line]);
    if ca.bought_without_tax.unanswered() || (ca.bought_without_tax.yes() && ca.use_tax.is_blank()) {
        issues.fix(
            "california.use_tax",
            SECTION,
            "Answer the use tax question",
            "Line 91 cannot be left blank. Use tax is due on things you used in California and bought without its sales tax. The Form 540 instructions have a table by income for small purchases.",
        );
    }
    let use_tax = if ca.bought_without_tax.yes() { ca.use_tax.v() } else { Decimal::ZERO };
    let use_tax = f.set("91", "Use tax", use_tax, "Amount you entered");
    if !ca.status.resident() {
        // The duty to have coverage is for residents.
    } else if ca.health_coverage_all_year.unanswered() {
        issues.fix(
            "california.coverage",
            SECTION,
            "Say whether everyone in your household had qualifying health coverage while living in California",
            "California charges residents a penalty for months without minimum essential coverage, unless an exemption applies. Ask the insurer if you are not sure that yours counts.",
        );
    } else if ca.health_coverage_all_year.no() {
        issues.unsupported("california.coverage_penalty", SECTION, "The California health coverage penalty is not figured", format!("A year without coverage can cost {} or more for each adult and {} for each child. Form FTB 3853 lists the exemptions and figures the amount.", money(c.filing.coverage_penalty_adult), money(c.filing.coverage_penalty_child)), "Use tax software with Form FTB 3853 for the state return. Your federal return is not affected.");
    }
    hints(facts, rules, basis, status, agi, taxable_all, tax_all, issues);

    // A balance from half of the answers would look like a result.
    let complete = !issues.0.iter().any(|issue| issue.section == SECTION && matches!(issue.level, Level::Fix | Level::Unsupported));
    let balance = payments - use_tax - total_tax;
    let (refund, owed) = (pos(balance), pos(-balance));
    if complete {
        let (refund_line, owed_line) = if full_year { ("115", "111") } else { ("125", "121") };
        f.set(refund_line, "Refund", refund, "Payments minus use tax and total tax");
        f.set(owed_line, "Amount you owe", owed, "Total tax and use tax minus payments");
    }
    let why = "The Franchise Tax Board has not published the final 2026 Form 540, Form 540NR and Schedule CA. TaxVault follows the 2025 forms. The rates and amounts are the final ones for 2026, but lines and rules can still change.";
    issues.review(
        "california.forms",
        SECTION,
        "The 2026 California forms are not final yet",
        "Use this worksheet to plan, and to check the return you file. The forms and most software come out in January.",
        "FTB Forms and Publications, checked December 28, 2026",
    );
    if basis.federal_nonresident {
        issues.review("california.federal_nonresident", SECTION, "You can be a California resident even as a federal nonresident", "California uses its own residency test and taxes residents on worldwide income, including foreign income and treaty-exempt pay. Many students stay residents of their home country instead. Read FTB Publication 1031.", "FTB Publication 1031; Schedule CA (540) 2025 instructions");
    }
    let summary = StateSummary {
        form: if full_year { "Form 540" } else { "Form 540NR" }.into(),
        agi: california_agi,
        deduction,
        taxable_income: california_taxable,
        tax: tax_after_exemption,
        credits: f.get(credit_line),
        total_tax,
        payments,
        refund: complete.then_some(refund),
        owed: complete.then_some(owed),
        ready_to_file: c.meta.forms_published,
        why_not_ready: if c.meta.forms_published { String::new() } else { why.into() },
        calfile_blockers: calfile_blockers(facts, full_year, basis, wages, basis.agi > c.deductions.high_income.for_status(status)),
    };
    f.attach_because("You lived in California or had California income");
    s.attach_because("Shows how California income differs from federal income");
    Some(CaliforniaReturn { forms: vec![f, s], summary })
}

fn has_hsa(facts: &Return, wages: &Wages) -> bool {
    !facts.hsa.is_empty() || wages.you.hsa_through_payroll + wages.spouse.hsa_through_payroll > Decimal::ZERO
}

/// Tax-exempt interest, then fund dividends, without the part from California bonds on each paper.
/// All that a fund pays is taxed when less than half of it is in bonds that California does not tax.
fn bonds_of_other_states(facts: &Return) -> (Decimal, Decimal) {
    let exempt = |item: &taxvault_core::Dividend| if item.california_half.yes() { item.tax_exempt_california.v() } else { Decimal::ZERO };
    (
        facts.interest.iter().map(|item| pos(item.tax_exempt.v() - item.tax_exempt_california.v())).sum(),
        facts.dividends.iter().map(|item| pos(item.tax_exempt.v() - exempt(item))).sum(),
    )
}

/// The states with an income tax where someone who lived in California all year had wages: first those
/// for which California gives the credit, then those that give it themselves.
fn taxed_twice(facts: &Return) -> (Vec<OtherState>, Vec<OtherState>) {
    if facts.california.status != CaliforniaStatus::FullYear {
        return (Vec::new(), Vec::new());
    }
    let states = other_states(facts).into_iter().filter(|other| other.has_income_tax && other.wages > Decimal::ZERO);
    states.partition(|other| !CREDIT_ELSEWHERE.iter().any(|(code, _)| *code == other.state))
}

/// The common reasons on the FTB page "CalFile Qualifications 2025", updated March 16, 2026.
fn calfile_blockers(facts: &Return, full_year: bool, basis: &StateBasis, wages: &Wages, high_income: bool) -> Vec<&'static str> {
    let gains = has_gains_or_losses(facts);
    let bonds = bonds_of_other_states(facts);
    let uninsured = facts.california.status.resident() && facts.california.health_coverage_all_year.no();
    [
        (!full_year, "part-year and nonresident returns"),
        (spouse_death(facts).is_some(), "a return for someone who died"),
        (!facts.businesses.is_empty(), "self-employment income"),
        (gains, "capital gains or losses"),
        (has_hsa(facts, wages), "health savings accounts"),
        (wages.dependent_care_benefits > Decimal::ZERO, "dependent care benefits from an employer"),
        (uninsured, "the penalty for months without health coverage"),
        (basis.treaty_exempt > Decimal::ZERO, "treaty-exempt income"),
        (basis.early_withdrawals > Decimal::ZERO, "the tax on early retirement withdrawals"),
        (bonds.0 + bonds.1 > Decimal::ZERO, "tax-exempt interest from other states"),
        (basis.educator > dollars(300), "teacher costs over $300"),
        (
            facts.california.other_withheld.v() + facts.california.withheld_592b.v() > Decimal::ZERO,
            "withholding on papers other than Forms W-2, W-2G and 1099-R",
        ),
        (!taxed_twice(facts).0.is_empty(), "a credit for tax paid to another state"),
        (high_income, "income this high"),
    ]
    .into_iter()
    .filter_map(|(applies, why)| applies.then_some(why))
    .collect()
}

/// California itemized deductions, rebuilt from the amounts paid.
fn itemized(facts: &Return, rules: &Rules, status: FilingStatus, basis: &StateBasis, issues: &mut Issues, s: &mut Form) -> Decimal {
    let i = &facts.itemized;
    let c = &rules.california.deductions;
    let agi = basis.agi;
    let medical = pos(i.medical.v() - pos(agi) * rules.federal.itemized.medical_floor_rate);
    s.set("II_4", "Medical over 7.5% of federal income", medical, "Same rule as the federal return");
    s.set(
        "II_5",
        "Property taxes",
        i.real_estate_tax.v() + i.personal_property_tax.v(),
        "No cap in California. State income tax does not count.",
    );
    s.set(
        "II_8",
        "Home mortgage interest",
        i.mortgage_interest.v() + i.mortgage_not_on_1098.v() + i.points.v() + i.points_not_on_1098.v(),
        "Interest on Form 1098 and points. Mortgage insurance does not count.",
    );
    if s.get("II_8") > Decimal::ZERO && i.mortgage_within_limit.no() {
        issues.unsupported("california.mortgage_limit", SECTION, "California has its own limit on mortgage interest", "It allows interest on up to $1 million of debt used to buy, build or improve your home, plus $100,000 of other debt on it. Separate returns get half.", "Work out the deductible part with the instructions for Schedule CA, line 8, or use a preparer.");
    }
    let gifts = i.cash_gifts.v() + i.noncash_gifts.v() + i.gift_carryover.v();
    s.set(
        "II_14",
        "Gifts to charity",
        gifts.min(pos(agi) * rules.california.deductions.gift_limit_rate),
        "No 0.5% floor. Limited to half of federal income.",
    );
    let winnings: Decimal = facts
        .other_income
        .iter()
        .filter(|o| o.kind == taxvault_core::OtherIncomeKind::Gambling && !o.california_lottery)
        .map(|o| o.amount.v())
        .sum();
    let gambling = i.gambling_losses.v().min(winnings);
    s.set("II_16", "Gambling losses", gambling, "Up to winnings, without the federal 90% limit or lottery losses");
    let job = pos(i.ca_job_expenses.v() - pos(agi) * c.job_expense_floor);
    s.set("II_25", "Job expenses over 2% of federal income", job, "California still allows them");
    let total = s.sum("II_28", "Itemized deductions before the limit", &["II_4", "II_5", "II_8", "II_14", "II_16", "II_25"]);
    let reducible = pos(total - s.get("II_4") - s.get("II_16"));
    let over = pos(agi - c.high_income.for_status(status));
    let cut = (reducible * c.itemized_reduction_cap).min(over * c.itemized_reduction_rate);
    s.set(
        "II_29",
        "California itemized deductions",
        total - cut,
        if cut.is_zero() { "Line 28" } else { "Reduced because federal income is over the limit" },
    )
}

/// Schedule CA (540NR), Part I, asks for these dates.
fn residency_dates(facts: &Return, s: &mut Form, issues: &mut Issues) {
    let ca = &facts.california;
    let (Some(from), Some(to)) = (DateYmd::parse(&ca.resident_from), DateYmd::parse(&ca.resident_to)) else {
        issues.fix(
            "california.dates",
            SECTION,
            "Enter the dates you lived in California in 2026",
            "The split between resident and nonresident income depends on them. Use January 1 or December 31 if you already lived there, or still did.",
        );
        return;
    };
    s.text("I_from", "California resident from", from.us());
    s.text("I_to", "California resident to", to.us());
    if from.year() != facts.tax_year || to.year() != facts.tax_year || from.ordinal() > to.ordinal() {
        issues.fix(
            "california.dates_order",
            SECTION,
            "Check the dates you lived in California",
            "Both have to be in 2026, and the first cannot be after the second.",
        );
    } else if from.ordinal() == 1 && to.month() == 12 && to.day() == 31 {
        issues.fix(
            "california.dates_full",
            SECTION,
            "These dates cover the whole year",
            "Choose 'I lived in California all year', or correct the dates.",
        );
    } else if ca.renter.yes() && ca.renter_months.is_some_and(|months| u32::from(months) > u32::from(to.month() - from.month() + 1)) {
        issues.fix(
            "california.renter_months_high",
            SECTION,
            "You entered more months of rent than months in California",
            "Count only the months in which you rented a home there as a resident.",
        );
    }
}

/// A freelancer has no paper that names a state, so the person has to.
fn home_state(facts: &Return, issues: &mut Issues) {
    let ca = &facts.california;
    if !lived_elsewhere(ca.status) || !ca.other_state.trim().is_empty() {
        return;
    }
    if ca.status == CaliforniaStatus::PartYear {
        issues.fix(
            "california.other_state",
            SECTION,
            "Choose the other state where you lived in 2026",
            "It may want a part-year return too. Choose the state you spent the most time in, or 'Outside the United States'.",
        );
    } else {
        issues.fix(
            "california.other_state",
            SECTION,
            "Choose the state where you lived on December 31, 2026",
            "Most states have an income tax and want their own return. TaxVault does not work it out, but it shows the federal numbers that return asks for.",
        );
    }
}

/// California taxes a service where the customer uses it, so a business in another state can have
/// California income without anyone ever working there.
fn business_split(facts: &Return, issues: &mut Issues) {
    let ca = &facts.california;
    if facts.businesses.is_empty() || ca.status == CaliforniaStatus::FullYear {
        return;
    }
    let files = ca.status.files();
    if !files && ca.customers_there.unanswered() {
        issues.fix(
            "california.customers_there",
            SECTION,
            "Say whether a customer in California used the work of your business",
            "California taxes profit from a service where the customer uses it, even when all of the work was done in another state.",
        );
    }
    if files || ca.customers_there.yes() {
        issues.review(
            "california.business_split",
            SECTION,
            if files { "Check how much of your business profit belongs to California" } else { "You may need a California return for your business" },
            format!(
                "Profit from a service counts where the customer uses it, not where you worked. A business with customers in several states divides its profit on Schedule R, which TaxVault does not figure.{}",
                if files { "" } else { " Choose 'I lived elsewhere and had California income' to estimate the tax on Form 540NR." }
            ),
            "California Code of Regulations, title 18, sections 17951-4 and 25136-2",
        );
    }
}

/// Early withdrawals in the California part of the retirement income. The yearly totals cannot tell
/// which withdrawal belongs to which part.
fn early_part(facts: &Return, basis: &StateBasis, issues: &mut Issues) -> Decimal {
    let early = facts.california.part_early;
    let most = basis.early_withdrawals.min(pos(facts.california.part_retirement.v()));
    if most.is_zero() {
        return most;
    }
    if early.is_blank() {
        issues.fix(
            "california.part_early",
            SECTION,
            "Say how much of your California retirement income came out early",
            format!("California adds 2.5% to withdrawals before age 59½ that no exception covers. You had {} of them in the whole year. Count those you took while living in California. Type 0 if none.", money(basis.early_withdrawals)),
        );
    } else if early.v() > most + Decimal::ONE {
        issues.fix(
            "california.part_early_high",
            SECTION,
            "The early withdrawals do not fit your California retirement income",
            format!("Enter an amount from $0 to {}.", money(most)),
        );
    }
    early.v().min(most)
}

/// What to enter when a California part does not fit the yearly total.
fn allowed_range(label: &str, all: Decimal) -> String {
    if all.is_zero() {
        format!("Your {label} for the whole year came to $0. Enter 0.")
    } else {
        format!("Enter an amount from $0 to {}, the total for the year.", money(all))
    }
}

fn has_gains_or_losses(facts: &Return) -> bool {
    !facts.sales.is_empty() || facts.carryover.had_losses.yes() || facts.dividends.iter().any(|d| !d.capital_gain.is_zero())
}

/// Income taxed by California for someone who lived there for part of the year.
fn part_year_income(facts: &Return, loss_limit: Decimal, wages: &Wages, basis: &StateBasis, s: &mut Form, issues: &mut Issues) -> Decimal {
    let ca = &facts.california;
    if ca.status == CaliforniaStatus::PartYear {
        residency_dates(facts, s, issues);
    }
    // A profit or gain can be larger in one part of the year than over the whole year, when the
    // other part had a loss. Every other kind of income can only be split.
    let (bond_interest, bond_dividends) = bonds_of_other_states(facts);
    // Without such money the box is not on screen.
    let part_hsa = if basis.hsa_employer.is_zero() { Default::default() } else { ca.part_hsa };
    let parts = [
        ("wages", "wages", ca.part_wages, basis.wages, false),
        ("interest", "interest", ca.part_interest, pos(basis.interest - basis.us_obligations) + bond_interest, false),
        ("dividends", "dividends", ca.part_dividends, pos(basis.dividends - basis.us_dividends) + bond_dividends, false),
        ("business", "business profit", ca.part_business, basis.business, !facts.businesses.is_empty()),
        ("gains", "capital gains", ca.part_gains, basis.capital_gain, has_gains_or_losses(facts)),
        ("retirement", "retirement income", ca.part_retirement, basis.retirement, false),
        ("other", "other income", ca.part_other, basis.other + s.get("8zC"), false),
        ("hsa", "HSA money from payroll", part_hsa, basis.hsa_employer, false),
    ];
    let mut total = Decimal::ZERO;
    for (code, label, amount, all, can_offset) in parts {
        if amount.is_blank() && (!all.is_zero() || can_offset) {
            let from_there = if code == "business" {
                "profit from customers who used your work in California"
            } else {
                "pay for work done in California"
            };
            issues.fix(&format!("california.part_{code}"), SECTION, format!("Enter the California part of your {label}"), format!("You had {} in total for the year. Enter what you received while living in California, plus {from_there} at any time. Type 0 if none.", money(all)));
        }
        let outside = amount.v() > pos(all) + Decimal::ONE || amount.v() < all.min(Decimal::ZERO) - Decimal::ONE;
        if outside && can_offset {
            issues.review(
                &format!("california.part_{code}_high"),
                SECTION,
                format!("Check the California part of your {label}"),
                format!(
                    "You entered {}, and the whole year came to {}. That is right only if the rest of the year made up the difference.",
                    money(amount.v()),
                    money(all)
                ),
                "Schedule CA (540NR) 2025 instructions, column E",
            );
        } else if outside {
            let left_out = match code {
                "interest" => " This includes interest from bonds of other states, which California taxes, and leaves out interest from U.S. savings bonds and Treasury securities, which states do not tax.",
                "dividends" if bond_dividends > Decimal::ZERO => " This includes tax-exempt dividends from bonds of other states, which California taxes.",
                "other" => " This leaves out unemployment pay and state tax refunds, which California does not tax.",
                _ => "",
            };
            issues.fix(
                &format!("california.part_{code}_high"),
                SECTION,
                format!("The California part of your {label} does not fit the total"),
                allowed_range(label, all) + left_out,
            );
        }
        s.set(&format!("E_{code}"), &format!("California part: {label}"), amount.v(), "Amount you entered");
        total += s.get(&format!("E_{code}"));
    }
    if ca.part_gains.v() < -loss_limit {
        issues.fix(
            "california.part_gains_limit",
            SECTION,
            "The California loss is over the yearly limit",
            format!("Only {} of capital losses counts in one year. Enter the loss up to that limit.", money(loss_limit)),
        );
    }
    // Box 16 is not always the amount that California taxes, so the person decides about a difference.
    let entered = ca.part_wages.v() + part_hsa.v();
    if !ca.part_wages.is_blank() && (entered - wages.california_wages).abs() > dollars(100) && !ca.part_wages_differ.yes() {
        issues.fix(
            "california.part_wages_differ",
            SECTION,
            "Compare your California wages with your Forms W-2",
            format!(
                "You entered {}, and box 16 for California comes to {}. Both can be right, for example when you lived in California and worked for an employer in another state. Say so, or correct the amount.",
                money(entered),
                money(wages.california_wages)
            ),
        );
    }
    let adjustments = pos(basis.adjustments - basis.hsa_deduction - basis.educator - basis.ira);
    if ca.part_adjustments.is_blank() && adjustments > Decimal::ZERO {
        issues.fix("california.part_adjustments", SECTION, "Enter the California part of your adjustments", "Half of self-employment tax and student loan interest belong to California in the same proportion as the related income. TaxVault works out the part for an IRA itself. Type 0 if none.");
    } else if ca.part_adjustments.v() > adjustments + Decimal::ONE {
        issues.fix(
            "california.part_adjustments_high",
            SECTION,
            "The California part of your adjustments does not fit the total",
            allowed_range("adjustments", adjustments) + " This leaves out an IRA, which TaxVault works out itself, and HSA and educator deductions, which California does not allow.",
        );
    }
    s.set("E_adjustments", "California part: adjustments", ca.part_adjustments.v(), "Amount you entered");
    // The IRA deduction is not divided. It is limited by the pay for the California part, which for a
    // business is the profit without half of the self-employment tax.
    let profit = pos(ca.part_business.v());
    let half_se = if basis.business > Decimal::ZERO { basis.half_se * (profit / basis.business).min(Decimal::ONE) } else { Decimal::ZERO };
    let stipend = if facts.adjustments.graduate_stipend.yes() { ca.part_other.v().min(basis.scholarship) } else { Decimal::ZERO };
    let pay = pos(ca.part_wages.v() + profit - half_se + stipend);
    s.set(
        "E_ira",
        "California part: IRA contributions",
        basis.ira.min(pay),
        "The smaller of the federal deduction and your California pay",
    );
    let result = total - s.get("E_adjustments") - s.get("E_ira");
    s.set("27E", "California adjusted gross income", result, "Adds the California parts, minus adjustments")
}

#[allow(clippy::too_many_arguments)]
fn hints(
    facts: &Return,
    rules: &Rules,
    basis: &StateBasis,
    status: FilingStatus,
    agi: Decimal,
    taxable: Decimal,
    tax: Decimal,
    issues: &mut Issues,
) {
    let c = &rules.california;
    // Not for anyone who was a nonresident alien during the year. Part-year residents need more than half of it.
    let here = |ca: &taxvault_core::California| match (DateYmd::parse(&ca.resident_from), DateYmd::parse(&ca.resident_to)) {
        (Some(from), Some(to)) => 2 * (to.ordinal() + 1) > 2 * from.ordinal() + DateYmd::year_end(facts.tax_year).ordinal(),
        _ => false,
    };
    let lived_there = facts.california.status == CaliforniaStatus::FullYear
        || (facts.california.status == CaliforniaStatus::PartYear && here(&facts.california));
    if basis.earned > Decimal::ZERO && agi <= c.credits.eitc_agi && lived_there && !basis.federal_nonresident {
        issues.opportunity("california.eitc", SECTION, "You may get the California Earned Income Tax Credit", "It is a cash credit for lower earnings, with extra for children under 6 and former foster youth. TaxVault does not figure Form FTB 3514.", "FTB 3514 (2026)");
    }
    if facts.california.status == CaliforniaStatus::PartYear {
        issues.opportunity("california.moving", SECTION, "California still lets you deduct moving costs", "It applies when you moved for work and the new job is at least 50 miles farther from your old home than the old job was. The federal return no longer allows it. TaxVault does not figure Form FTB 3913.", "Instructions for Form FTB 3913, 2025");
    }
    if facts.retirement.iter().any(|item| item.is_ira.no() && item.gross.v() > Decimal::ZERO) {
        issues.opportunity("california.military", SECTION, "Military retirement pay is partly free of California tax", "Up to $20,000 of pay from the uniformed services can be left out when federal income is at most $125,000, or $250,000 on a joint return. TaxVault does not subtract it.", "FTB Publication 1032; Schedule CA (540) 2025 instructions, line 5b");
    }
    if !facts.care.people.is_empty() && basis.agi <= c.differences.care_credit_agi {
        issues.opportunity("california.care", SECTION, "You may get the California child care credit", "It is a share of the federal credit for care given in California, up to $100,000 of federal income. TaxVault does not figure Form FTB 3506.", "FTB 3506");
    }
    let (credit_here, credit_there) = taxed_twice(facts);
    if !credit_here.is_empty() {
        issues.opportunity("california.other_state_credit", SECTION, "You may get a credit for tax paid to another state", "California taxes all income of residents, so income taxed twice can earn a credit on Schedule S. Finish the other state's return first. TaxVault does not figure Schedule S.", "Schedule S (540)");
    }
    let home = CREDIT_ELSEWHERE
        .iter()
        .find(|(code, _)| facts.california.status == CaliforniaStatus::Nonresident && *code == facts.california.other_state.trim());
    if let Some((_, home)) = home {
        issues.opportunity("california.other_state_credit", SECTION, format!("You may get a credit in California for tax you pay to {home}"), format!("When both states tax the same income, people who live in {home} claim the credit on the California return, with Schedule S. TaxVault does not figure Schedule S."), "Schedule S (540NR)");
    }
    for (_, name) in CREDIT_ELSEWHERE.iter().filter(|(code, _)| credit_there.iter().any(|other| other.state == *code)) {
        issues.opportunity("california.credit_elsewhere", SECTION, format!("Look for the credit on your {name} return"), format!("California and {name} both tax your wages for work in {name}. {name} gives California residents the credit, on its own return for nonresidents. Do not claim Schedule S in California for these wages."), "Publication OR-17 (2025), Income taxes paid to another state; Arizona Form 309 instructions (2025); Virginia Tax, Credit for Taxes Paid to Another State");
    }
    if status == FilingStatus::HeadOfHousehold {
        issues.review(
            "california.hoh",
            SECTION,
            "California needs a head of household form too",
            "Attach FTB 3532 to the state return.",
            "FTB 3532; FTB Publication 1540, also for a spouse who was a nonresident",
        );
    }
    // Rough alternative minimum tax check with the amounts TaxVault knows about.
    let add_back = facts.itemized.real_estate_tax.v() + facts.itemized.personal_property_tax.v() + facts.itemized.ca_job_expenses.v();
    let base = taxable + add_back;
    let exemption = pos(c.amt.exemption.for_status(status) - pos(base - c.amt.phaseout_start.for_status(status)) * c.amt.phaseout_rate);
    if pos(base - exemption) * c.amt.rate > tax {
        issues.unsupported(
            "california.amt",
            SECTION,
            "California alternative minimum tax may apply",
            "TaxVault does not prepare Schedule P (540).",
            "Use tax software or a preparer for the state return. Your federal return is not affected.",
        );
    }
    if facts.carryover.had_losses.yes() {
        issues.review("california.carryover", SECTION, "Check your California capital loss carryover", "California carryovers can differ from the federal ones if you moved or had different basis. TaxVault uses the federal amounts.", "Schedule D (540)");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;

    #[test]
    fn matches_published_rate_schedule_bases() {
        // Schedule X: at $384,109 the tax is $32,039.70; the next dollar is taxed at 10.3%.
        assert_eq!(regular_tax(rules(), FilingStatus::Single, dollars(384_109)), dollars(32_040));
        // Schedule Y base at $768,218 is twice Schedule X.
        assert_eq!(regular_tax(rules(), FilingStatus::MarriedJoint, dollars(768_218)), dollars(64_079));
        assert_eq!(regular_tax(rules(), FilingStatus::Single, Decimal::ZERO), Decimal::ZERO);
    }

    #[test]
    fn starts_every_range_with_the_published_tax() {
        // FTB 2026 California Tax Rate Schedules X, Y and Z: the tax at the start of each range, in cents.
        let b = &rules().california.brackets;
        let printed = [
            (&b.single, [0, 11_456, 42_858, 105_674, 205_496, 331_088, 3_203_970, 3_995_195, 7_467_527]),
            (&b.joint, [0, 22_912, 85_716, 211_348, 410_992, 662_176, 6_407_939, 7_990_390, 14_935_054]),
            (&b.head, [0, 22_927, 85_705, 148_513, 248_329, 373_945, 4_280_215, 5_356_349, 10_078_698]),
        ];
        for (starts, cents) in printed {
            for (start, cents) in starts.iter().zip(cents) {
                assert_eq!(rate_schedule(*start, starts, &b.rates), Decimal::new(cents, 2), "at {start}");
            }
        }
    }

    #[test]
    fn rounds_the_marginal_part_to_cents_first() {
        // $3,310.88 plus 9.3% of $25,383, which is $2,360.619, gives $5,671.50.
        assert_eq!(regular_tax(rules(), FilingStatus::Single, dollars(100_580)), dollars(5_672));
        // $6,621.76 plus 9.3% of $8,379 gives $7,401.007, and $3,739.45 plus 9.3% of $6,039 gives $4,301.077.
        assert_eq!(regular_tax(rules(), FilingStatus::MarriedJoint, dollars(158_773)), dollars(7_401));
        assert_eq!(regular_tax(rules(), FilingStatus::HeadOfHousehold, dollars(108_395)), dollars(4_301));
    }

    #[test]
    fn table_and_schedule_meet_at_100_000() {
        let table = regular_tax(rules(), FilingStatus::Single, dollars(100_000));
        let schedule = regular_tax(rules(), FilingStatus::Single, dollars(100_001));
        assert!((schedule - table).abs() <= dollars(5), "{table} {schedule}");
    }
}
