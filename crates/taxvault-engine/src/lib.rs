//! Tax year 2026 calculations. Everything runs from the facts the person entered and the
//! rules compiled into this build. Nothing here reads a network, a clock or a file.

mod adjustments;
mod business;
mod california;
mod capital;
mod credits;
mod deductions;
mod federal;
mod form;
mod form_1042s;
mod income;
mod issues;
mod nonresident;
mod people;
mod residency;
mod rules;
mod tax;
mod treaty;
mod wages;

use std::collections::HashSet;

use serde::Serialize;
use taxvault_core::{DocumentState, FilingStatus, OtherIncomeKind, Owner, Return};

pub use california::{OtherState, StateSummary};
pub use federal::{Carry, Comparison, FilingNeed, Summary};
pub use form::{Form, Line, Statement, Val};
pub use issues::{Issue, Issues, Level};
pub use people::DependentResult;
pub use residency::{Determination, Track};
pub use treaty::Help as TreatyHelp;

#[derive(Debug, Serialize)]
pub struct Federal {
    /// `f1040` or `f1040nr`.
    pub main_form: String,
    pub summary: Summary,
    /// Every form and worksheet. The ones with `attach` go in the packet, in this order.
    pub forms: Vec<Form>,
    pub comparison: Option<Comparison>,
    pub carryforwards: Vec<Carry>,
    pub filing_need: FilingNeed,
    /// Pages of words that go behind the forms.
    pub statements: Vec<Statement>,
}

#[derive(Debug, Serialize)]
pub struct California {
    pub summary: StateSummary,
    pub forms: Vec<Form>,
}

#[derive(Debug, Serialize)]
pub struct Evaluation {
    pub tax_year: u16,
    pub rules_version: String,
    pub rules_checked_on: String,
    pub residency: Determination,
    pub dependents: Vec<DependentResult>,
    pub issues: Vec<Issue>,
    /// Present once the filing status and the federal form are known.
    pub federal: Option<Federal>,
    pub california: Option<California>,
    pub other_states: Vec<OtherState>,
    /// What the IRS lists for the person's country, for the hints next to the questions.
    pub treaty: Option<TreatyHelp>,
}

impl Evaluation {
    pub fn form(&self, id: &str) -> Option<&Form> {
        self.federal.as_ref()?.forms.iter().find(|form| form.id == id)
    }
}

/// Runs the whole return. `Err` means the document itself could not be used.
pub fn evaluate(facts: &Return) -> Result<Evaluation, String> {
    let rules = rules::rules();
    let year = rules.federal.meta.tax_year;
    if facts.tax_year != year {
        return Err(format!("This build prepares tax year {year}. The file is for {}.", facts.tax_year));
    }
    if !(rules.tax_table.allows_compute() && rules.eic_table.allows_compute() && rules.treaty_table.allows_compute()) {
        return Err("The tax tables in this build have not been checked, so nothing is calculated.".into());
    }
    let mut issues = Issues::default();
    let residency = residency::determine(facts, rules, &mut issues);
    federal::screening(facts, residency.track, &mut issues);
    completeness(facts, residency.track, &mut issues);

    let computed = match residency.track {
        Track::Resident if facts.filing.status != FilingStatus::Unanswered => Some(federal::compute(facts, rules, &residency, &mut issues)),
        Track::Nonresident if facts.filing.status != FilingStatus::Unanswered => {
            Some(nonresident::compute(facts, rules, &residency, &mut issues))
        }
        _ => {
            // The person can still see what is missing before a form is known.
            people::read(facts, rules, residency.track, &mut issues);
            None
        }
    };
    let quiet = &mut Issues::default();
    let people = people::read(facts, rules, residency.track, quiet);
    let state = computed.as_ref().and_then(|federal| {
        let joint = facts.filing.status == FilingStatus::MarriedJoint;
        let wages = wages::read(facts, rules, residency.payroll_tax_exempt, joint, quiet);
        let withheld = income::read(facts, rules, false, quiet).california_withheld;
        california::compute(facts, rules, &people, &wages, withheld, &federal.basis, &mut issues)
    });

    Ok(Evaluation {
        tax_year: year,
        rules_version: rules.federal.meta.version.clone(),
        rules_checked_on: rules.federal.meta.checked_on.clone(),
        dependents: people.dependents,
        issues: issues.sorted(),
        federal: computed.map(|federal| Federal {
            main_form: federal.forms[0].id.clone(),
            summary: federal.summary,
            forms: federal.forms,
            comparison: federal.comparison,
            carryforwards: federal.carryforwards,
            filing_need: federal.filing_need,
            statements: federal.statements,
        }),
        california: state.map(|state| California { summary: state.summary, forms: state.forms }),
        other_states: california::other_states(facts),
        treaty: (residency.track == Track::Nonresident).then(|| treaty::help(facts)),
        residency,
    })
}

/// Compares what the person said happened with what was entered.
fn completeness(facts: &Return, track: Track, issues: &mut Issues) {
    let s = &facts.situations;
    if !s.answered {
        issues.fix(
            "situations.answered",
            "situations",
            "Mark what happened in 2026",
            "It decides which questions you see, and TaxVault checks it against your entries at the end.",
        );
    }
    let i = &facts.itemized;
    let a = &facts.adjustments;
    let p = &facts.payments;
    let any = |amounts: &[taxvault_core::Amt]| amounts.iter().any(|amount| !amount.is_blank());
    let checks = [
        (s.job, facts.w2.is_empty(), "wages", "a job", "Form W-2"),
        (s.business, facts.businesses.is_empty(), "business", "contract or freelance work", "business"),
        (s.interest, facts.interest.is_empty(), "interest", "interest", "Form 1099-INT"),
        (s.dividends, facts.dividends.is_empty(), "dividends", "dividends", "Form 1099-DIV"),
        (
            s.sales,
            facts.sales.is_empty() && !facts.carryover.had_losses.yes(),
            "sales",
            "sales of investments, or losses left over from 2025",
            "sale or loss",
        ),
        (s.digital_income, facts.digital_income.is_empty(), "digital_income", "digital asset income", "entry"),
        (s.government, facts.government_payments.is_empty(), "government", "a government payment", "Form 1099-G"),
        (s.benefits, facts.social_security.is_empty(), "benefits", "Social Security benefits", "Form SSA-1099"),
        (s.retirement, facts.retirement.is_empty(), "retirement", "money from a retirement plan", "Form 1099-R"),
        (s.other_income, facts.other_income.is_empty() && facts.personal_1099k.is_blank(), "other_income", "other income", "entry"),
        (s.form_1042s, facts.form_1042s.is_empty(), "form_1042s", "a Form 1042-S", "Form 1042-S"),
        (s.hsa, facts.hsa.is_empty(), "hsa", "a health savings account", "HSA entry"),
        (
            s.adjustments,
            !any(&[a.student_loan_interest, a.educator_you, a.educator_spouse, a.ira_you, a.ira_spouse, a.roth_you, a.roth_spouse]),
            "adjustments",
            "student loan interest, an IRA or teacher costs",
            "amount",
        ),
        (s.car_loan, facts.car_loans.is_empty(), "car_loan", "a loan on a new car", "loan"),
        (
            s.itemized,
            !any(&[
                i.medical,
                i.real_estate_tax,
                i.personal_property_tax,
                i.mortgage_interest,
                i.cash_gifts,
                i.noncash_gifts,
                i.other_state_income_tax,
                i.sales_tax,
                i.gambling_losses,
                i.mortgage_not_on_1098,
                i.points,
                i.gift_carryover,
            ]),
            "itemized",
            "home, medical or charity costs",
            "amount",
        ),
        (s.care, facts.care.people.is_empty(), "care", "child or dependent care", "expense"),
        (s.education, facts.education.is_empty(), "education", "college costs", "student"),
        (s.marketplace, facts.marketplace.is_empty(), "marketplace", "Marketplace health insurance", "Form 1095-A"),
        (s.payments, p.estimated.is_empty() && !any(&[p.prior_overpayment, p.extension]), "payments", "estimated tax payments", "payment"),
    ];
    for (said, empty, section, what, item) in checks {
        if said && empty {
            issues.fix(
                &format!("situations.{section}"),
                section,
                format!("You said you had {what}, but no {item} is entered"),
                "Enter it, or go back to the first list and take the mark off.",
            );
        }
    }
    papers_of_a_spouse(facts, issues);
    entered_twice(facts, issues);
    // Form 1040-NR has no line for mortgage interest, but California does.
    let state = facts.california.status.files();
    if deductions::has_mortgage(facts) && facts.itemized.mortgage_within_limit.unanswered() && (track != Track::Nonresident || state) {
        issues.fix(
            "itemized.mortgage",
            "itemized",
            "Answer the mortgage limit question",
            "Interest is fully deductible only when the loan is within the debt limit and paid for buying, building or improving the home.",
        );
    }
    let waiting: Vec<&str> = facts.documents.iter().filter(|d| d.state == DocumentState::Waiting).map(|d| d.form.as_str()).collect();
    if !waiting.is_empty() {
        issues.fix(
            "documents.waiting",
            "documents",
            if waiting.len() == 1 {
                "One document has not arrived yet".into()
            } else {
                format!("{} documents have not arrived yet", waiting.len())
            },
            format!("Still waiting for: {}. Filing without them is a common reason for IRS letters.", waiting.join(", ")),
        );
    }
    // Other papers can be replaced by a person's own records. These two need a form of their own.
    let replaced = facts.documents.iter().find(|document| {
        let form = document.form.to_ascii_uppercase();
        document.state == DocumentState::NotComing && ((form.contains("W-2") && !form.contains("W-2G")) || form.contains("1099-R"))
    });
    if let Some(document) = replaced {
        issues.unsupported(
            "documents.form_4852",
            "documents",
            format!("A missing {} has to be replaced by Form 4852", document.form.trim()),
            "It explains where your numbers come from and goes with the return. TaxVault does not prepare it.",
            "Ask the payer again, then call the IRS at 800-829-1040. If no paper was ever due, remove it from the list.",
        );
    }
    if !facts.choices.income_complete {
        let foreign = if track == Track::Nonresident { "" } else { " foreign income," };
        issues.fix("documents.complete", "documents", "Confirm that all of your income is entered", format!("Include cash,{foreign} app and gig payments, and digital assets, with or without a tax form. The IRS gets copies of most forms and compares them."));
    }
}

/// Only a joint return holds what belongs to a spouse. Entries can be left from before the filing
/// status was changed.
fn papers_of_a_spouse(facts: &Return, issues: &mut Issues) {
    if facts.filing.status == FilingStatus::MarriedJoint {
        return;
    }
    let mut check = |owner: Owner, page: &str, code: String, name: &str, paper: &str| {
        if owner.is_spouse() {
            let name = if name.trim().is_empty() { paper.to_string() } else { format!("{paper} from {}", name.trim()) };
            issues.fix(
                &code,
                page,
                format!("{name} belongs to your spouse"),
                "Only a joint return includes it. Change the filing status, say that it is yours, or remove it.",
            );
        }
    };
    for (index, item) in facts.w2.iter().enumerate() {
        check(item.owner, "wages", format!("w2.{index}.owner"), &item.employer, "A Form W-2");
    }
    for (index, item) in facts.businesses.iter().enumerate() {
        check(item.owner, "business", format!("business.{index}.owner"), "", "A business");
    }
    for (index, item) in facts.retirement.iter().enumerate() {
        check(item.owner, "retirement", format!("retirement.{index}.owner"), &item.payer, "A Form 1099-R");
    }
    for (index, item) in facts.hsa.iter().enumerate() {
        check(item.owner, "hsa", format!("hsa.{index}.owner"), "", "A health savings account");
    }
    let pay = |kind| matches!(kind, OtherIncomeKind::Household | OtherIncomeKind::Strike);
    for (index, item) in facts.other_income.iter().enumerate().filter(|(_, item)| pay(item.kind)) {
        check(item.owner, "other_income", format!("other.{index}.owner"), "", "An entry of other income");
    }
    if facts.nonresident.treaty_claim.yes() {
        for (index, item) in facts.nonresident.treaty.iter().enumerate() {
            check(item.owner, "treaty", format!("treaty.{index}.owner"), "", "A treaty benefit");
        }
    }
}

/// A paper that was typed or imported twice counts twice.
fn entered_twice(facts: &Return, issues: &mut Issues) {
    fn copies<T: std::fmt::Debug>(list: &[T], filled: impl Fn(&T) -> bool) -> usize {
        let mut seen = HashSet::new();
        list.iter().filter(|entry| filled(entry) && !seen.insert(format!("{entry:?}"))).count()
    }
    let mut seen = HashSet::new();
    let sales = facts
        .sales
        .iter()
        .filter(|sale| !sale.proceeds.is_blank())
        .filter(|sale| !seen.insert((&sale.description, &sale.acquired, &sale.sold, sale.proceeds.v(), sale.basis.v())))
        .count();
    for (section, paper, count) in [
        ("wages", "Form W-2", copies(&facts.w2, |item| !item.box1.is_blank())),
        ("interest", "interest", copies(&facts.interest, |item| !item.taxable.is_blank())),
        ("dividends", "Form 1099-DIV", copies(&facts.dividends, |item| !item.ordinary.is_blank())),
        ("sales", "sale", sales),
        ("digital_income", "digital asset income", copies(&facts.digital_income, |item| !item.amount.is_blank())),
        (
            "government",
            "Form 1099-G",
            copies(&facts.government_payments, |item| {
                [item.unemployment, item.state_refund, item.family_leave].iter().any(|amount| !amount.is_blank())
            }),
        ),
        ("benefits", "Form SSA-1099", copies(&facts.social_security, |item| !item.net_benefits.is_blank())),
        ("retirement", "Form 1099-R", copies(&facts.retirement, |item| !item.gross.is_blank())),
        ("other_income", "income", copies(&facts.other_income, |item| !item.amount.is_blank())),
        ("form_1042s", "Form 1042-S", copies(&facts.form_1042s, |item| !item.income.is_blank())),
    ] {
        if count > 0 {
            issues.review(
                &format!("twice.{section}"),
                section,
                format!("The same {paper} is entered more than once"),
                format!("On this page, {} an exact copy of another one. If you typed or imported it twice, remove the extra one, or it counts twice.", if count == 1 { "one entry is".into() } else { format!("{count} entries are each") }),
                "Your own records",
            );
        }
    }
}

pub fn evaluate_json(input: &str) -> String {
    let result = serde_json::from_str::<Return>(input)
        .map_err(|error| format!("The saved return has a field this version does not understand: {error}"))
        .and_then(|facts| evaluate(&facts));
    match result {
        Ok(evaluation) => serde_json::to_string(&evaluation).expect("an evaluation is always valid JSON"),
        Err(message) => serde_json::json!({ "error": message }).to_string(),
    }
}

/// Every rule group with its source and status, the state of each table, and the IRS list
/// of business codes.
pub fn rule_sources_json() -> String {
    let rules = rules::rules();
    let (federal, california) = rules::raw_rules();
    let tables: Vec<serde_json::Value> = [
        ("Federal tax table", &rules.tax_table),
        ("Earned income credit table", &rules.eic_table),
        ("Premium tax credit figures", &rules.premium_table),
        ("California tax table", &rules.california_table),
        ("Tax treaty benefits by country", &rules.treaty_table),
    ]
    .iter()
    .map(|(name, table)| {
        serde_json::json!({
            "name": name, "rows": table.len(), "status": table.status, "method": table.method,
            "source": table.source, "reviewed_by": table.reviewed_by,
        })
    })
    .collect();
    let codes: Vec<_> = rules::business_codes().collect();
    serde_json::json!({ "federal": federal, "california": california, "tables": tables, "business_codes": codes }).to_string()
}
