//! Reads Forms W-2: totals, plus checks that catch typing mistakes before they become
//! wrong returns.

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, Owner, Return, W2};

use crate::issues::Issues;
use crate::rules::Rules;

const SECTION: &str = "wages";

/// States with no tax on wages.
const NO_WAGE_TAX: [&str; 9] = ["AK", "FL", "NV", "NH", "SD", "TN", "TX", "WA", "WY"];

pub fn state_taxes_wages(code: &str) -> bool {
    !NO_WAGE_TAX.contains(&code.trim().to_ascii_uppercase().as_str())
}

#[derive(Clone, Copy, Debug, Default)]
pub struct PerPerson {
    pub social_security_wages: Decimal,
    pub social_security_withheld: Decimal,
    pub medicare_wages: Decimal,
    /// Social Security tax above the yearly maximum, which several employers withheld together.
    pub excess_social_security: Decimal,
    /// Pretax and Roth elective deferrals, for the saver's credit.
    pub deferrals: Decimal,
    /// Deferrals over the yearly limit. They are income on line 1h.
    pub excess_deferrals: Decimal,
    pub hsa_through_payroll: Decimal,
    pub covered_by_plan: bool,
    pub wages: Decimal,
}

#[derive(Clone, Debug, Default)]
pub struct Wages {
    pub you: PerPerson,
    pub spouse: PerPerson,
    pub box1: Decimal,
    pub federal_withheld: Decimal,
    pub medicare_wages: Decimal,
    pub medicare_withheld: Decimal,
    pub tips_code_tp: Decimal,
    pub overtime_code_tt: Decimal,
    pub dependent_care_benefits: Decimal,
    pub state_income_tax: Decimal,
    /// California wages, withholding and SDI.
    pub california_wages: Decimal,
    pub california_withheld: Decimal,
    pub california_sdi: Decimal,
    /// Payroll tax that a nonresident in F, J, M or Q status should not have paid.
    pub payroll_tax_in_error: Decimal,
}

impl Wages {
    pub fn person(&self, owner: Owner) -> &PerPerson {
        if owner.is_spouse() {
            &self.spouse
        } else {
            &self.you
        }
    }
}

/// Codes with nothing to do on the federal return beyond what box 1 already reflects.
const INFORMATION_CODES: &[&str] = &["C", "J", "L", "P", "V", "Y", "DD"];
/// Money that went into a workplace plan. Box 13 is always marked with these.
const PLAN_CODES: &[&str] = &["D", "E", "F", "H", "S", "AA", "BB"];
const DEFERRAL_CODES: &[&str] = &["D", "E", "F", "G", "S", "AA", "BB", "EE"];
/// These share one yearly limit. Section 457(b) plans, codes G and EE, have their own.
const LIMITED_CODES: &[&str] = &["D", "E", "F", "S", "AA", "BB"];
const HANDLED_CODES: &[&str] = &["W", "TP", "TT", "TA", "FF"];

pub fn read(facts: &Return, rules: &Rules, payroll_exempt: bool, joint: bool, issues: &mut Issues) -> Wages {
    let mut totals = Wages::default();
    let payroll = &rules.federal.payroll;
    let wage_base = rules.federal.self_employment.wage_base;

    for (index, w2) in facts.w2.iter().enumerate() {
        let name =
            if w2.employer.trim().is_empty() { format!("W-2 number {}", index + 1) } else { format!("W-2 from {}", w2.employer.trim()) };
        let key = |code: &str| format!("w2.{index}.{code}");
        if w2.employer.trim().is_empty() {
            issues.fix(
                &key("employer"),
                SECTION,
                format!("Name the employer on {name}"),
                "The name goes on your document checklist and helps you match the form.",
            );
        }
        if w2.box1.is_blank() {
            issues.fix(&key("box1"), SECTION, format!("Enter box 1 on {name}"), "Type 0 if the box is empty on the form.");
        }
        if w2.owner == Owner::Unanswered && joint {
            issues.fix(
                &key("whose"),
                SECTION,
                format!("Say whose job the {name} is for"),
                "Each of you has your own Social Security limit.",
            );
        }
        consistency_checks(w2, &name, index, rules, issues);
        blank_boxes(w2, &name, index, payroll_exempt, issues);

        let withheld_social = w2.box4.v();
        let person = if w2.owner == Owner::Spouse { &mut totals.spouse } else { &mut totals.you };
        person.wages += w2.box1.v();
        person.social_security_wages += w2.box3.v() + w2.box7.v();
        person.social_security_withheld += withheld_social;
        person.medicare_wages += w2.box5.v();
        person.covered_by_plan |= w2.retirement_plan || PLAN_CODES.iter().any(|code| w2.code(code) > Decimal::ZERO);
        for code in DEFERRAL_CODES {
            person.deferrals += w2.code(code);
        }
        person.hsa_through_payroll += w2.code("W");

        totals.box1 += w2.box1.v();
        totals.federal_withheld += w2.box2.v();
        totals.medicare_wages += w2.box5.v();
        totals.medicare_withheld += w2.box6.v();
        totals.tips_code_tp += w2.code("TP");
        totals.overtime_code_tt += w2.code("TT");
        totals.dependent_care_benefits += w2.box10.v();
        let in_california = |state: &&taxvault_core::W2State| state.state.trim().eq_ignore_ascii_case("CA");
        if w2.states.iter().any(|state| in_california(&state)) {
            totals.california_sdi += w2.ca_sdi.v();
        }
        for state in &w2.states {
            totals.state_income_tax += state.withheld.v() + state.local_withheld.v();
        }
        for state in w2.states.iter().filter(in_california) {
            totals.california_wages += state.wages.v();
            totals.california_withheld += state.withheld.v();
        }

        if payroll_exempt && w2.student_job && (withheld_social > Decimal::ZERO || w2.box6.v() > Decimal::ZERO) {
            totals.payroll_tax_in_error += withheld_social + w2.box6.v();
        }
        unsupported_items(w2, &name, index, issues);
    }

    totals.you.excess_deferrals = excess_deferrals(facts, rules, false, issues);
    if joint {
        totals.spouse.excess_deferrals = excess_deferrals(facts, rules, true, issues);
    }
    let trump =
        |spouse: bool| -> Decimal { facts.w2.iter().filter(|w2| (w2.owner == Owner::Spouse) == spouse).map(|w2| w2.code("TA")).sum() };
    let most = rules.federal.deferrals.trump_account_limit;
    if trump(false) > most || trump(true) > most {
        issues.unsupported(
            "w2.trump_account",
            SECTION,
            "Box 12 shows more than $2,500 with code TA",
            "The limit for employer money in Trump accounts is $2,500 a year for all jobs of one person together. The part above it is income on Form 1040, line 1h, unless the employer already added it to box 1.",
            "Use a preparer or full tax software.",
        );
    }
    if facts.w2.iter().any(|w2| w2.code("FF") > Decimal::ZERO) {
        if facts.marketplace.is_empty() {
            issues.review(
                "w2.health_arrangement",
                SECTION,
                "Check the health money behind code FF",
                "It is what a small employer offers for medical costs under a QSEHRA. What you got is tax-free only for months when you had health insurance.",
                "General Instructions for Forms W-2 and W-3 (2026), code FF; Notice 2017-67",
            );
        } else {
            issues.unsupported(
                "w2.health_arrangement",
                SECTION,
                "Code FF lowers the premium tax credit",
                "A small employer's health arrangement, called QSEHRA, takes away or reduces the credit for a Marketplace plan month by month. TaxVault does not figure that.",
                "Use a preparer or full tax software.",
            );
        }
    }
    for (owner, spouse) in [("You", false), ("Your spouse", true)] {
        let employers = social_security_by_employer(facts, spouse);
        let person = if spouse { &mut totals.spouse } else { &mut totals.you };
        // Only the employer can pay back what one employer withheld above the maximum.
        let most = payroll.max_social_security;
        let claimed: Decimal = employers.iter().map(|sum| (*sum).min(most)).sum();
        person.excess_social_security = pos(claimed - most);
        if employers.iter().any(|sum| *sum > most + Decimal::ONE) {
            issues.review(
                &format!("w2.box4_over.{owner}"),
                SECTION,
                format!("One employer withheld more than {} in Social Security tax", money(most)),
                "Check box 4. If the form really shows that, ask the employer to pay the extra back. It cannot be claimed on your return, so TaxVault leaves it out. If the employer does not pay, Form 843 is for that. If box c of the forms says 'Agent for' and names different employers, type box c as it is printed, with the words 'Agent for'. TaxVault then counts them apart.",
                "Instructions for Form 1040 (2026), Schedule 3, line 11",
            );
        }
        if person.social_security_wages > wage_base && employers.len() <= 1 {
            issues.review(
                &format!("w2.box3_over.{owner}"),
                SECTION,
                format!("Boxes 3 and 7 add up to more than {}", money(wage_base)),
                "One employer never reports more than the Social Security wage base. Check the boxes. If the form really shows that, ask the employer for a corrected one.",
                "General Instructions for Forms W-2 and W-3 (2026), box 3",
            );
        }
    }
    totals
}

/// Social Security tax that each employer of one person withheld. Several forms can come from one
/// employer. The number in box b tells, or the name where a number is missing. An agent uses its own
/// number on the forms of every employer it pays for, and names the employer in box c.
fn social_security_by_employer(facts: &Return, spouse: bool) -> Vec<Decimal> {
    let number = |w2: &W2| w2.ein.chars().filter(char::is_ascii_digit).collect::<String>();
    let name = |w2: &W2| w2.employer.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    let agent = |w2: &W2| name(w2).contains("agent for");
    let same = |a: &W2, b: &W2| {
        let numbers = (number(a), number(b));
        let known = numbers.0.len() == 9 && numbers.1.len() == 9 && !agent(a) && !agent(b);
        if known {
            numbers.0 == numbers.1
        } else {
            name(a) == name(b)
        }
    };
    let mut employers: Vec<(&W2, Decimal)> = Vec::new();
    for w2 in facts.w2.iter().filter(|w2| w2.owner.is_spouse() == spouse && w2.box4.v() > Decimal::ZERO) {
        match employers.iter_mut().find(|(known, _)| same(known, w2)) {
            Some((_, sum)) => *sum += w2.box4.v(),
            None => employers.push((w2, w2.box4.v())),
        }
    }
    employers.into_iter().map(|(_, sum)| sum).collect()
}

fn consistency_checks(w2: &W2, name: &str, index: usize, rules: &Rules, issues: &mut Issues) {
    let payroll = &rules.federal.payroll;
    let key = |code: &str| format!("w2.{index}.{code}");
    if w2.box2.v() > w2.box1.v() {
        issues.fix(
            &key("box2_high"),
            SECTION,
            format!("{name}: box 2 is larger than box 1"),
            "Federal withholding cannot be more than the wages. The boxes may be swapped.",
        );
    }
    let near = |actual: Decimal, expected: Decimal| (actual - expected).abs() <= dollars(1).max(expected * Decimal::new(1, 3));
    let social = (w2.box3.v() + w2.box7.v()) * payroll.social_security_rate;
    if !near(w2.box4.v(), social) {
        issues.review(
            &key("box4"),
            SECTION,
            format!("{name}: box 4 does not match box 3"),
            format!("Box 4 is normally 6.2% of boxes 3 and 7, which would be {}. You entered {}. Check for a typing mistake first, then ask the employer.", money(social), money(w2.box4.v())),
            "General Instructions for Forms W-2 and W-3 (2026)",
        );
    }
    let over = (w2.box5.v() - payroll.extra_withholding_start).max(Decimal::ZERO) * payroll.additional_medicare_rate;
    let medicare = w2.box5.v() * payroll.medicare_rate + over;
    if !near(w2.box6.v(), medicare) {
        issues.review(
            &key("box6"),
            SECTION,
            format!("{name}: box 6 does not match box 5"),
            format!("Box 6 is normally 1.45% of box 5, which would be {}. You entered {}.", money(medicare), money(w2.box6.v())),
            "General Instructions for Forms W-2 and W-3 (2026)",
        );
    }
    for state in &w2.states {
        if state.state.trim().is_empty() && !(state.wages.is_zero() && state.withheld.is_zero()) {
            issues.fix(
                &key("state"),
                SECTION,
                format!("{name}: enter the state in box 15"),
                "TaxVault needs it to place the wages and withholding on the right state return.",
            );
        }
    }
    if w2.box12.iter().any(|entry| entry.code.trim().is_empty() && !entry.amount.is_zero()) {
        issues.fix(
            &key("box12"),
            SECTION,
            format!("{name}: a box 12 amount has no code"),
            "Every box 12 amount has a one or two letter code in front of it.",
        );
    }
}

/// What one person put into workplace plans beyond the yearly limit.
fn excess_deferrals(facts: &Return, rules: &Rules, spouse: bool, issues: &mut Issues) -> Decimal {
    let r = &rules.federal.deferrals;
    let (person, who) = if spouse { (&facts.spouse, "Your spouse") } else { (&facts.you, "You") };
    let total = |codes: &[&str]| -> Decimal {
        let own = facts.w2.iter().filter(|w2| (w2.owner == Owner::Spouse) == spouse);
        own.map(|w2| codes.iter().map(|code| w2.code(code)).sum::<Decimal>()).sum()
    };
    let (catch_up, simple_catch_up) = match person.dob().map(|dob| dob.age_at_year_end(rules.federal.meta.tax_year)) {
        Some(60..=63) => (r.catch_up_60_to_63, r.simple_catch_up_60_to_63),
        Some(age) if age >= 50 => (r.catch_up, r.simple_catch_up),
        _ => (Decimal::ZERO, Decimal::ZERO),
    };
    let limit = r.limit + catch_up;
    let simple = r.simple_limit + simple_catch_up;
    let most = if simple_catch_up == r.simple_catch_up { simple_catch_up.min(r.simple_catch_up_higher) } else { simple_catch_up };
    if total(&["S"]) > r.simple_limit_higher + most {
        issues.unsupported(
            &format!("w2.simple.{who}"),
            SECTION,
            format!("{who} put more than {} into a SIMPLE plan", money(simple)),
            "That is over the limit of every SIMPLE plan at this age. The extra is taxed for 2026.",
            "Ask the plan for the extra back by April 15, 2027, and use a preparer or full tax software.",
        );
        return Decimal::ZERO;
    }
    if total(&["S"]) > simple {
        issues.review(
            &format!("w2.simple.{who}"),
            SECTION,
            format!("{who} put more than {} into a SIMPLE plan", money(simple)),
            format!("Some plans allow up to {} at this age, and TaxVault takes it that yours does. Ask the plan. If it does not, the extra is taxed for 2026 and this return is not right.", money(r.simple_limit_higher + most)),
            "Instructions for Form 1040 (2026), line 1h",
        );
    }
    let extra = pos(total(LIMITED_CODES) - limit);
    if total(&["G", "EE"]) > limit || (extra > Decimal::ZERO && total(&["E", "AA", "BB"]) > Decimal::ZERO) {
        issues.unsupported(
            &format!("w2.deferrals.{who}"),
            SECTION,
            format!("{who} put more than {} into workplace plans", money(limit)),
            "How the extra is taxed depends on the plan. Roth money is taxed only once, and some 403(b) and 457(b) plans allow more.",
            "Ask the plans to return the extra by April 15, 2027, and use a preparer or full tax software.",
        );
        return Decimal::ZERO;
    }
    if extra > Decimal::ZERO {
        issues.review(
            &format!("w2.deferrals.{who}"),
            SECTION,
            format!("{who} put {} too much into workplace plans", money(extra)),
            format!("The 2026 limit at this age is {} for all jobs together. The extra is taxed for 2026, so TaxVault adds it on line 1h. Ask a plan to pay it back with its earnings by April 15, 2027. If it stays in, it is taxed a second time when you take it out.", money(limit)),
            "Instructions for Form 1040 (2026), line 1h",
        );
    }
    extra
}

/// An empty box is not a zero until the person says so.
fn blank_boxes(w2: &W2, name: &str, index: usize, payroll_exempt: bool, issues: &mut Issues) {
    let key = |code: &str| format!("w2.{index}.{code}");
    if w2.box2.is_blank() {
        issues.fix(
            &key("box2"),
            SECTION,
            format!("Enter box 2 on {name}"),
            "This is federal tax you already paid. Type 0 if the box is empty on the form.",
        );
    }
    if !payroll_exempt && (w2.box3.is_blank() || w2.box5.is_blank()) {
        issues.review(
            &key("payroll_blank"),
            SECTION,
            format!("{name}: box 3 or box 5 is empty"),
            "Most jobs report wages for Social Security in box 3 and for Medicare in box 5. Some government and student jobs do not. Look at the form again.",
            "General Instructions for Forms W-2 and W-3 (2026)",
        );
    }
    if w2.box12.iter().any(|entry| !entry.code.trim().is_empty() && entry.amount.is_blank()) {
        issues.fix(
            &key("box12_amount"),
            SECTION,
            format!("{name}: a box 12 code has no amount"),
            "Enter the amount next to the code, or remove the row.",
        );
    }
    let open = |state: &taxvault_core::W2State| {
        !state.state.trim().is_empty() && state_taxes_wages(&state.state) && (state.wages.is_blank() || state.withheld.is_blank())
    };
    if w2.states.iter().any(open) {
        issues.fix(
            &key("state_blank"),
            SECTION,
            format!("{name}: finish boxes 16 and 17"),
            "State wages and state tax withheld. Type 0 if a box is empty on the form.",
        );
    }
}

fn unsupported_items(w2: &W2, name: &str, index: usize, issues: &mut Issues) {
    let key = |code: &str| format!("w2.{index}.{code}");
    if w2.statutory {
        issues.unsupported(
            &key("statutory"),
            SECTION,
            format!("{name} is marked statutory employee"),
            "Statutory wages go on Schedule C, which TaxVault does not support for this case.",
            "Use a preparer or full tax software.",
        );
    }
    if w2.box8.v() > Decimal::ZERO {
        issues.unsupported(
            &key("allocated"),
            SECTION,
            format!("{name} shows allocated tips in box 8"),
            "Allocated tips need Form 4137 to figure Social Security and Medicare tax.",
            "Use a preparer or full tax software.",
        );
    }
    for entry in &w2.box12 {
        let code = entry.code.trim().to_ascii_uppercase();
        if code.is_empty() || entry.amount.is_zero() {
            continue;
        }
        if INFORMATION_CODES.contains(&code.as_str()) || DEFERRAL_CODES.contains(&code.as_str()) || HANDLED_CODES.contains(&code.as_str()) {
            continue;
        }
        let why = match code.as_str() {
            "A" | "B" | "M" | "N" => "Uncollected payroll tax has to be added to your return.",
            "H" | "K" | "Q" | "R" | "T" | "Z" | "GG" | "HH" | "II" => "This code needs a form or election that TaxVault does not prepare.",
            _ => {
                issues.fix(
                    &key(&format!("code_{code}")),
                    SECTION,
                    format!("{name}: box 12 code {code} is not a 2026 code"),
                    "Check the letters on the form.",
                );
                continue;
            }
        };
        issues.unsupported(
            &key(&format!("code_{code}")),
            SECTION,
            format!("{name} has box 12 code {code}"),
            why,
            "Use a preparer or full tax software.",
        );
    }
}

/// Payroll tax withheld in error is not claimed on the income tax return, so it gets its
/// own explanation.
pub fn student_payroll_tax(wages: &Wages, facts: &Return, payroll_exempt: bool, issues: &mut Issues) {
    if !payroll_exempt {
        return;
    }
    if wages.payroll_tax_in_error > Decimal::ZERO {
        issues.opportunity(
            "w2.student_fica",
            SECTION,
            format!("{} in Social Security and Medicare tax may have been withheld by mistake", money(wages.payroll_tax_in_error)),
            format!(
                "While you are a nonresident in F, J, M or Q status, authorized work such as a campus job, CPT, OPT, STEM OPT or a J-1 program is generally outside Social Security and Medicare.{} This is not claimed on your tax return. Ask the employer to refund it and correct your Form W-2. If the employer will not, send Form 843 with Form 8316 and the listed documents to the IRS in Ogden, Utah.",
                if facts.residency.exempt_all_year.no() { " Tax on pay after you changed to another status is right, so ask back only the part before." } else { "" }
            ),
            "Publication 519, chapter 8, Social Security and Medicare Taxes",
        );
    }
    if facts.w2.iter().any(|w2| !w2.student_job && w2.box4.v() > Decimal::ZERO) {
        issues.note(
            "w2.student_job_question",
            SECTION,
            "Check whether each job was authorized through your student status",
            "Mark the jobs that were campus work, CPT, OPT, STEM OPT or part of a J-1 program. TaxVault uses this to spot payroll tax withheld by mistake.",
            "Publication 519, chapter 8",
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use taxvault_core::Amt;

    #[test]
    fn forms_are_added_up_by_employer() {
        let withheld = |forms: &[(&str, &str)]| {
            let w2 = |(ein, employer): &(&str, &str)| W2 {
                ein: (*ein).into(),
                employer: (*employer).into(),
                box4: Amt::from(6_000),
                ..Default::default()
            };
            social_security_by_employer(&Return { w2: forms.iter().map(w2).collect(), ..Default::default() }, false).len()
        };
        assert_eq!(withheld(&[("12-3456789", "Acme"), ("123456789", "Acme Inc.")]), 1);
        assert_eq!(withheld(&[("12-3456789", "Acme"), ("98-7654321", "Acme")]), 2);
        assert_eq!(withheld(&[("", "Acme  Inc."), ("12-3456789", "ACME Inc.")]), 1);
        // One agent pays for two employers and uses its own number on both forms.
        assert_eq!(withheld(&[("12-3456789", "Pay Co Agent for Acme"), ("12-3456789", "Pay Co Agent for Birch")]), 2);
        assert_eq!(withheld(&[("12-3456789", "Pay Co Agent for Acme"), ("12-3456789", "Pay Co  agent for acme")]), 1);
    }
}
