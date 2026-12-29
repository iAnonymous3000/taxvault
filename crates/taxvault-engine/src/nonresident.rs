//! Form 1040-NR for individuals with wages, self-employment and simple investments.

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, round_dollar, DateYmd, FilingStatus, NonresidentInterest, Owner, Return, YesNo};

use crate::adjustments;
use crate::business::{self, QbiInputs};
use crate::capital;
use crate::credits;
use crate::deductions;
use crate::federal::{penalty_check, state_tax_paid, FederalReturn, FilingNeed, Paid, StateBasis, Summary};
use crate::form::{percent, Form};
use crate::income;
use crate::issues::Issues;
use crate::people;
use crate::residency::{Determination, Track};
use crate::rules::Rules;
use crate::tax::{self, AmtInputs, TaxInputs};
use crate::treaty;
use crate::wages;

const SECTION: &str = "nonresident";
const I1040NR: &str = "Instructions for Form 1040-NR (2026)";

pub fn compute(facts: &Return, rules: &Rules, residency: &Determination, issues: &mut Issues) -> FederalReturn {
    let status = facts.filing.status;
    let nr = &facts.nonresident;
    let people = people::read(facts, rules, Track::Nonresident, issues);
    let wages = wages::read(facts, rules, residency.payroll_tax_exempt, false, issues);
    wages::student_payroll_tax(&wages, facts, residency.payroll_tax_exempt, issues);
    let income = income::read(facts, rules, true, issues);
    let capital = capital::read(facts, rules, status, issues);
    let business = business::schedule_c(facts, rules, false, issues);
    let hsa = adjustments::hsa(facts, rules, &people, &wages, status, issues);
    stops(facts, &income, issues);
    let married = status == FilingStatus::MarriedSeparate;

    // Treaty-exempt pay leaves line 1a when the employer left it in box 1, and an exempt
    // scholarship leaves Schedule 1, line 8r.
    let treaty = treaty::claims(facts, wages.box1, &income, false, issues);
    let taxed_pay = pos(wages.box1 - treaty.in_w2) + treaty.taxed_pay;
    let scholarship = pos(income.scholarship - treaty.scholarship());
    if treaty.not_left_untaxed > Decimal::ZERO {
        issues.review(
            "treaty.statement",
            "treaty",
            format!("Attach a statement about the {} that a treaty exempts", money(treaty.in_w2 + treaty.not_left_untaxed)),
            "No paper shows that the payer applied the treaty. The return then needs a statement with what the form for such a claim asks for: who you are, the country where you are a tax resident, the treaty article, the amount and why you qualify. For a scholarship that is Form W-8BEN, and for pay it is Form 8233. You can leave out income for which you did give the payer that form before the payment, but not pay that is still in box 1 of a Form W-2.",
            "Instructions for Form 1040-NR (2026), Schedule OI, item L, and Amounts Exempt Under a Treaty; Instructions for Form W-8BEN, line 10",
        );
    } else if treaty.in_w2 > Decimal::ZERO {
        issues.review(
            "treaty.statement",
            "treaty",
            "Attach a statement about the treaty-exempt pay",
            "Your employer left the exempt pay in box 1 of Form W-2, so the return needs a statement with what Form 8233 would have said: your visa, your school or employer, the dates, the treaty article and why you qualify. Publication 519 has a sample for each country, in Appendix A for students and Appendix B for teachers and researchers.",
            "Instructions for Form 1040-NR (2026), Amounts Exempt Under a Treaty",
        );
    }

    let pay_abroad = pay_abroad(facts, taxed_pay, issues);

    let mut f = Form::new("f1040nr", "Form 1040-NR", "U.S. Nonresident Alien Income Tax Return", "00");
    f.attach_because("Your main tax return");
    header(facts, &income, &capital, &business, &mut f, issues);
    f.set(
        "1a",
        "Wages",
        taxed_pay - pay_abroad,
        match [(treaty.in_w2, "treaty-exempt pay"), (pay_abroad, "pay for work abroad")]
            .iter()
            .filter(|(amount, _)| *amount > Decimal::ZERO)
            .map(|(amount, what)| format!(" minus {what} ({})", money(*amount)))
            .collect::<String>()
        {
            less if less.is_empty() && treaty.taxed_pay.is_zero() => format!("Box 1 of {} Form(s) W-2", facts.w2.len()),
            less if treaty.taxed_pay.is_zero() => format!("Box 1 of Forms W-2 ({}){less}", money(wages.box1)),
            less => {
                format!("Box 1 of Forms W-2 ({}), and taxed pay on Forms 1042-S ({}){less}", money(wages.box1), money(treaty.taxed_pay))
            }
        },
    );
    f.set("1b", "Household pay without a Form W-2", income.household_pay.iter().sum(), "Amount you entered under Other income");
    f.set("1k", "Income exempt by treaty", treaty.total, "Schedule OI, item L");
    crate::federal::set_other_pay(&wages, &income, &mut f);
    let line_1z = f.sum("1z", "Total wages", &["1a", "1b", "1h"]);

    let mut s1 = Form::new("f1040s1", "Schedule 1", "Additional Income and Adjustments to Income", "01");
    s1.set("1099k", "Forms 1099-K for personal things sold at a loss, or sent by mistake", facts.personal_1099k.v(), "Amount you entered");
    s1.set("1", "Taxable state tax refund", income.state_refund, "Form 1099-G, box 2, taxable part");
    s1.set("3", "Business income or loss", business.net_total, "Schedule C, line 31");
    s1.set("7", "Unemployment", income.unemployment, "Form 1099-G, box 1, minus what you repaid in 2026");
    let repaid = income.unemployment_repaid > Decimal::ZERO;
    s1.check("7_repaid", "Repaid a 2026 overpayment", repaid);
    if repaid {
        s1.set("7_repaid_amount", "Unemployment repaid", income.unemployment_repaid, "Amount you entered");
    }
    s1.set("8f", "Income from an HSA", hsa.taxable, "Form 8889, line 16");
    s1.set(
        "8r",
        "Taxable scholarships not on Form W-2",
        scholarship,
        "Forms 1042-S with income code 16, and other income you entered, without what a treaty exempts",
    );
    s1.sum("9", "Total other income", &["8f", "8r"]);
    let additional = s1.sum("10", "Additional income", &["1", "3", "7", "9"]);
    f.set("8", "Additional income", additional, "Schedule 1, line 10");
    let total_income = f.sum("9", "Total effectively connected income", &["1z", "8"]);
    // Form 8615 covers nonresidents too, for unearned income connected with a U.S. business.
    crate::people::kiddie_tax_check(facts, rules, &people, total_income - line_1z - business.net_total, issues);

    if !facts.businesses.is_empty() {
        issues.review("nonresident.business_source", SECTION, "Count only the contract work you did in the United States", "Pay for work done in another country is foreign income, even from a U.S. client. Leave that part and its costs out of your entries. California still taxes its residents on it, so add it to the state return yourself.", "Publication 519, chapter 2, Personal Services");
    }
    // Adjustments. Nonresidents owe no self-employment tax, so there is no half to deduct.
    if business.net_total > Decimal::ZERO {
        issues.review("nonresident.se_tax", SECTION, "No self-employment tax for most nonresidents", "Nonresident aliens do not pay U.S. self-employment tax unless a totalization agreement brings them into Social Security. Check your own country's rules, and check that your visa allows this work.", "Publication 519, chapter 4, Self-Employment Tax");
    }
    let profits: Vec<Decimal> = business.schedules.iter().map(|s| s.get("31")).collect();
    let mine = adjustments::self_employed(facts, rules, Owner::You, &profits, Decimal::ZERO, issues);
    let educator = adjustments::educator(facts, rules, false, issues).allowed;
    let first = educator + hsa.deduction + mine.sep + mine.health;
    let a = &facts.adjustments;
    let covered = wages.you.covered_by_plan || mine.sep > Decimal::ZERO;
    let spouse_covered = adjustments::spouse_plan(facts, covered, issues);
    let pay = f.get("1a") + f.get("1b") + pos(business.net_you - mine.sep);
    let (ira, sheet) = adjustments::ira(
        rules,
        status,
        "you",
        &adjustments::IraInputs {
            contribution: a.ira_you.v(),
            roth: a.roth_you.v(),
            age: people.your_age,
            covered,
            spouse_covered,
            compensation: pay + adjustments::stipend_as_pay(facts, scholarship, pay, issues),
            modified_agi: total_income - first,
            lived_apart: facts.filing.lived_apart_all_year.yes(),
        },
        issues,
    );
    let mut worksheets: Vec<Form> = sheet.into_iter().collect();
    let (student_loan, sheet) = adjustments::student_loan(facts, rules, status, total_income - first - ira, issues);
    worksheets.extend(sheet);
    s1.set("11", "Educator expenses", educator, "Up to $350");
    s1.set("13", "HSA deduction", hsa.deduction, "Form 8889, line 13");
    s1.set("16", "SEP contributions", mine.sep, "Limited to 20% of net self-employment earnings");
    s1.set("17", "Self-employed health insurance", mine.health, "Premiums, up to the profit of the business");
    s1.set("20", "IRA deduction", ira, "IRA Deduction Worksheet");
    s1.check(
        "20_apart",
        "Married filing separately and lived apart all year",
        married && facts.filing.lived_apart_all_year.yes() && ira > Decimal::ZERO,
    );
    s1.set("21", "Student loan interest", student_loan, "Student Loan Interest Deduction Worksheet");
    let total_adjustments = s1.sum("26", "Adjustments to income", &["11", "13", "16", "17", "20", "21"]);
    if !additional.is_zero() || repaid || !total_adjustments.is_zero() || !business.net_total.is_zero() || !s1.get("1099k").is_zero() {
        s1.attach_because("You have income or adjustments that do not fit on Form 1040-NR itself");
    }
    f.set("10", "Adjustments to income", total_adjustments, "Schedule 1, line 26");
    let agi = f.minus("11a", "Adjusted gross income", "9", "10");
    f.set("11b", "Adjusted gross income", agi, "Line 11a");

    // Deductions.
    let state_tax = state_tax_paid(facts, &wages, &income);
    // State tax on treaty-exempt income relates to exempt income, so that share is left out.
    let state_tax_allowed = if treaty.taxed_by_state.is_zero() || state_tax.is_zero() {
        state_tax
    } else {
        let taxable = pos(total_income);
        round_dollar(state_tax * taxable / (taxable + treaty.taxed_by_state))
    };
    let mut schedule_a = schedule_a(facts, rules, status, agi, (state_tax, state_tax_allowed), issues);
    let additional_deductions = deductions::schedule_1a(facts, rules, status, &people, &wages, agi, issues);
    let line_13a = additional_deductions.get("44");
    // Article 21(2) covers students and apprentices from India for as long as they study or train.
    // It does not depend on the exempt years.
    let r = &facts.residency;
    let from_india = residency.payroll_tax_exempt
        && [&r.tax_residence, &r.citizenship, &nr.passport_country].iter().any(|country| treaty::is_india(country));
    if from_india && r.india_article_21.unanswered() {
        issues.fix(
            "nonresident.india_open",
            SECTION,
            "Say whether Article 21(2) of the India treaty covers you",
            "Students and business apprentices from India can take the standard deduction. No one else who files Form 1040-NR can.",
        );
    }
    let india = from_india && r.india_article_21.yes();
    if india {
        issues.review("nonresident.india", SECTION, "Check that you qualify under Article 21(2) of the India treaty", "It covers students and business apprentices who were residents of India just before coming to the United States and are here mainly for study or training. It is what allows the standard deduction on Form 1040-NR.", "Publication 519, chapter 5; Instructions for Form 1040-NR (2026), line 12a");
    }
    if india && married && facts.filing.spouse_itemizes.unanswered() {
        issues.fix(
            "filing.spouse_itemizes",
            "filing",
            "Say whether your spouse itemizes deductions",
            "If one spouse itemizes, the other cannot take the standard deduction.",
        );
    }
    let standard = if india && !(married && facts.filing.spouse_itemizes.yes()) {
        Some(deductions::standard(facts, rules, status, &people, line_1z + pos(business.net_total) + scholarship))
    } else {
        None
    };
    let itemized_total = finish_schedule_a(&mut schedule_a, rules, status, agi - line_13a);
    let standard_total = standard.as_ref().map_or(Decimal::ZERO, |s| s.get("total"));
    let gifts_without_itemizing = deductions::non_itemizer_gifts(facts, rules, status);
    let itemize = match facts.choices.deduction {
        taxvault_core::DeductionChoice::Itemize => true,
        taxvault_core::DeductionChoice::Standard if standard.is_some() => false,
        _ => itemized_total > standard_total + gifts_without_itemizing,
    };
    if !itemize {
        deductions::ask_about_gifts(facts, issues);
    }
    let (line_12a, line_12b) = if itemize { (itemized_total, Decimal::ZERO) } else { (standard_total, gifts_without_itemizing) };
    if standard.is_none() {
        issues.note("nonresident.no_standard", SECTION, "Nonresidents do not get the standard deduction", "You can deduct state income tax and gifts to U.S. charities instead. Students and apprentices covered by Article 21(2) of the India treaty are the exception.", I1040NR);
    }

    let form_8995 = business::form_8995(
        rules,
        status,
        &QbiInputs {
            net_profit: business.net_total,
            reductions: mine.sep + mine.health,
            reit_dividends: Decimal::ZERO,
            loss_carryover: business.qbi_loss_carryover,
            taxable_income: pos(agi - line_12a - line_12b - line_13a),
            capital_gain: Decimal::ZERO,
        },
        &business.trades(facts),
        issues,
    );
    let line_13b = form_8995.as_ref().map_or(Decimal::ZERO, |form| form.get("17"));
    f.set(
        "12a",
        if itemize { "Itemized deductions" } else { "Standard deduction for students from India" },
        line_12a,
        if itemize {
            "Schedule A (Form 1040-NR), line 9"
        } else if standard.is_some() {
            "Article 21(2) of the United States-India treaty"
        } else {
            "None"
        },
    );
    f.check("12a_india", "United States-India treaty standard deduction", !itemize && standard.is_some());
    f.set("12b", "Gifts to charity without itemizing", line_12b, "Cash gifts to U.S. charities, up to $1,000");
    f.set("13a", "Additional deductions", line_13a, "Schedule 1-A, line 44");
    f.set("13b", "Qualified business income deduction", line_13b, "Form 8995, line 17");
    f.sum("14", "Total deductions", &["12a", "12b", "13a", "13b"]);
    let taxable = f.minus_floor("15", "Taxable income", "11b", "14");
    let result = tax::line_16(rules, status, TaxInputs { taxable_income: taxable, ..TaxInputs::default() });
    f.set("16", "Tax", result.tax, result.how.clone());
    let mut form_6251 = tax::form_6251(
        rules,
        status,
        AmtInputs {
            agi,
            total_deductions: f.get("14"),
            senior_deduction: additional_deductions.get("43"),
            taxes_or_standard: if itemize { schedule_a.get("1b") } else { line_12a },
            state_refund: income.state_refund,
            private_activity_interest: Decimal::ZERO,
            regular_tax: result.tax,
            premium_repayment: Decimal::ZERO,
            foreign_tax_credit: Decimal::ZERO,
            section_1250: Decimal::ZERO,
            result: &result,
        },
    );
    if form_6251.get("11") > Decimal::ZERO {
        form_6251.attach_because("You owe the alternative minimum tax");
    }

    let mut s2 = Form::new("f1040s2", "Schedule 2", "Additional Taxes", "02");
    s2.set("2", "Alternative minimum tax", form_6251.get("11"), "Form 6251, line 11");
    s2.sum("3", "Total for Form 1040-NR, line 17", &["2"]);
    f.set("17", "Additional tax", s2.get("3"), "Schedule 2, line 3");
    let line_18 = f.sum("18", "Tax before credits", &["16", "17"]);
    let (savers, form_8880) = credits::savers(facts, rules, status, &people, &wages, agi, line_18, income.withdrawn, issues);
    let mut s3 = Form::new("f1040s3", "Schedule 3", "Additional Credits and Payments", "03");
    s3.set("4", "Saver's credit", savers, "Form 8880, line 12");
    s3.sum("8", "Nonrefundable credits", &["4"]);
    f.set("20", "Other credits", s3.get("8"), "Schedule 3, line 8");
    f.sum("21", "Total credits", &["20"]);
    f.minus_floor("22", "Tax after credits", "18", "21");

    let nec = schedule_nec(facts, rules, &income, &capital, issues);
    if married && nec.get("13") > Decimal::ZERO {
        issues.review("nonresident.community", SECTION, "Check whether half of your investment income belongs to your spouse", "Pay belongs to the one who earned it. But Arizona, California, Idaho, Louisiana, Nevada, New Mexico, Texas, Washington, Wisconsin and some countries divide income from property that a couple owns together. Each of you then reports half on a separate return, with Form 8958, which TaxVault does not prepare.", "Instructions for Form 1040-NR (2026), Community Income");
    }
    f.set("23a", "Tax on other U.S. income", nec.get("15"), "Schedule NEC, line 15");
    let form_8959 = credits::additional_medicare(rules, status, &wages, Decimal::ZERO);
    s2.set("13c", "Additional tax on HSA withdrawals", hsa.penalty, "Form 8889, line 17b");
    s2.set("14", "Other additional income taxes", s2.get("13c"), "Line 13c");
    s2.sum("15", "Additional income taxes", &["14"]);
    s2.set("17b", "Additional Medicare tax on wages", form_8959.get("12"), "Form 8959, line 12");
    s2.set("17d", "Other employment taxes", s2.get("17b"), "Line 17b");
    s2.set("20", "Additional employment taxes", s2.get("17d"), "Line 17d");
    s2.sum("21", "Total additional taxes", &["15", "20"]);
    if s2.get("3") + s2.get("21") > Decimal::ZERO {
        s2.attach_because("You owe a tax that Form 1040-NR does not list itself");
    }
    f.set("23b", "Other taxes", s2.get("21"), "Schedule 2, line 21");
    f.sum("23d", "Taxes besides income tax", &["23a", "23b"]);
    let total_tax = f.sum("24a", "Total tax", &["22", "23d"]);
    f.set("24c", "Total tax", total_tax, "Line 24a plus line 24b (none)");

    f.set("25a", "Withheld from wages", wages.federal_withheld, "Forms W-2, box 2");
    f.set(
        "25b",
        "Withheld on Forms 1099",
        income.withheld_1099 + capital.federal_withheld + business.federal_withheld,
        "Federal tax withheld on every Form 1099",
    );
    f.set("25c", "Other withholding", form_8959.get("24"), "Form 8959, line 24");
    f.sum("25d", "Total of lines 25a to 25c", &["25a", "25b", "25c"]);
    f.set("25g", "Withheld on Forms 1042-S", income.withheld_1042s, "Forms 1042-S, box 10");
    crate::federal::estimated_payments(&facts.payments.estimated, facts.tax_year, "payments", issues);
    let estimated: Decimal = facts.payments.estimated.iter().map(|p| p.amount.v()).sum::<Decimal>() + facts.payments.prior_overpayment.v();
    f.set("26", "Estimated payments", estimated, "Payments for 2026 plus any 2025 refund applied to 2026");
    s3.set("10", "Paid with an extension", facts.payments.extension.v(), "Amount sent with Form 4868");
    s3.set("11", "Excess Social Security tax", wages.you.excess_social_security, "More than one employer withheld over the yearly maximum");
    s3.sum("15", "Other payments", &["10", "11"]);
    if s3.get("8") + s3.get("15") > Decimal::ZERO {
        s3.attach_because("You have credits or payments that Form 1040-NR does not list itself");
    }
    f.set("31", "Other payments", s3.get("15"), "Schedule 3, line 15");
    f.sum("32a", "Refundable credits and other payments", &["31"]);
    f.set("32b", "Refundable credits not paid out", Decimal::ZERO, "Schedule 3-A does not apply");
    f.minus("32c", "After Schedule 3-A", "32a", "32b");
    let payments = f.sum("33", "Total payments", &["25d", "25g", "26", "32c"]);
    let overpaid = pos(payments - total_tax);
    let owed = pos(total_tax - payments);
    let applied = facts.payments.apply_to_next_year.v().min(overpaid);
    f.set("34", "Overpaid", overpaid, "Line 33 minus line 24c, when payments are more");
    f.set("35a", "Refund", overpaid - applied, "Line 34 minus line 36");
    f.set("36", "Applied to 2027", applied, "Amount you chose");
    f.set("37", "Amount you owe", owed, "Line 24c minus line 33, when tax is more");
    let withheld = f.get("25d") + f.get("25g") + s3.get("11");
    penalty_check(facts, rules, &Paid { current_tax: total_tax, withheld, estimated, owed, from_april: !facts.w2.is_empty() }, issues);

    // Each kind of income counts by itself, so a business loss does not take anything away.
    let gross = line_1z + (additional - business.net_total) + business.gross_receipts + nec.get("13") + treaty.total;
    let mut need = FilingNeed::default();
    if gross > Decimal::ZERO {
        need.required = true;
        need.reasons.push("Nonresidents with U.S. wages, business income or taxable investments file Form 1040-NR, even when a treaty makes the income tax-free. There is no minimum amount, except for some students from India.".into());
    }
    if facts.hsa.iter().any(|account| account.distributions.v() > Decimal::ZERO) {
        need.required = true;
        need.reasons.push("You took money out of a health savings account. Form 8889 shows it, and goes with Form 1040-NR even when all of it paid for medical care.".into());
    }
    if !need.required && f.get("33") > Decimal::ZERO {
        need.required = true;
        need.reasons.push("Tax was taken from your income, and only a return brings it back.".into());
    }
    if residency.needs_8843 && !need.required {
        need.reasons.push("With no U.S. income you only send Form 8843, by June 15, 2027.".into());
    }

    let income_shown = total_income + nec.get("13");
    let summary = Summary {
        total_income: income_shown,
        adjustments: total_adjustments,
        agi,
        deduction_kind: if itemize { "itemized" } else { "standard" }.into(),
        deduction: line_12a,
        other_deductions: line_12b + line_13a + line_13b,
        taxable_income: taxable,
        tax_method: result.method.into(),
        income_tax: line_18,
        nonrefundable_credits: f.get("18") - f.get("22"),
        other_taxes: f.get("23d"),
        total_tax,
        withheld,
        estimated,
        refundable_credits: f.get("32c"),
        total_payments: payments,
        refund: overpaid - applied,
        applied_to_next_year: applied,
        owed,
        effective_rate: if income_shown > Decimal::ZERO { (total_tax / income_shown).round_dp(4) } else { Decimal::ZERO },
        marginal_rate: tax::marginal_rate(rules, status, result.ordinary_part),
    };
    let basis = StateBasis {
        federal_nonresident: true,
        agi,
        // California taxes residents on worldwide income, so amounts left off the federal
        // return come back here.
        wages: line_1z + treaty.total + pay_abroad,
        interest: income.taxable_interest,
        us_obligations: income.us_obligations,
        us_dividends: income.us_dividends,
        scholarship,
        dividends: income.ordinary_dividends,
        business: business.net_total,
        capital_gain: capital.line_7a,
        unemployment: income.unemployment,
        family_leave_california: income.california_exempt_other,
        state_refund: income.state_refund,
        hsa_deduction: hsa.deduction,
        hsa_employer: hsa.employer,
        hsa_taxable: hsa.taxable,
        educator,
        ira,
        earned: line_1z + treaty.total + pay_abroad + business.net_total,
        treaty_exempt: treaty.total,
        pay_abroad,
        adjustments: total_adjustments,
        other: scholarship + income.digital,
        digital: income.digital,
        ..StateBasis::default()
    };

    let mut forms = vec![f, s1, additional_deductions, s2, s3];
    if itemize && itemized_total > Decimal::ZERO {
        schedule_a.attach_because("You deduct state income tax or gifts to U.S. charities");
        forms.push(schedule_a);
    } else {
        worksheets.push(schedule_a);
    }
    worksheets.extend(standard);
    forms.push(nec);
    // Item K asks about all pay, before any treaty and with what went into plans and accounts.
    let compensation = wages.box1
        + wages.you.deferrals
        + wages.you.hsa_through_payroll
        + income.exempt_pay_1042s
        + income.household_pay.iter().sum::<Decimal>()
        + income.strike_pay.iter().sum::<Decimal>();
    forms.push(schedule_oi(facts, rules, compensation, treaty.total, issues));
    if residency.needs_8843 {
        forms.push(form_8843(facts, true, issues));
    }
    forms.extend(business.schedules);
    forms.push(form_6251);
    forms.extend(hsa.forms);
    forms.extend(form_8880);
    forms.extend(form_8995);
    forms.push(form_8959);
    forms.extend(worksheets);
    let statements = income.statements.iter().cloned().chain(business::small_equipment_election(facts)).collect();
    FederalReturn { forms, summary, comparison: None, carryforwards: vec![], filing_need: need, statements, basis }
}

/// Pay for days worked in another country is foreign income, which Form 1040-NR leaves out.
fn pay_abroad(facts: &Return, pay: Decimal, issues: &mut Issues) -> Decimal {
    let nr = &facts.nonresident;
    let mut fix = |code: &str, title: &str, detail: &str| issues.fix(&format!("nonresident.{code}"), SECTION, title, detail);
    if pay.is_zero() || nr.worked_abroad.no() {
        return Decimal::ZERO;
    }
    if nr.worked_abroad.unanswered() {
        fix(
            "worked_abroad",
            "Say whether you worked any day of 2026 outside the United States",
            "Only pay for days worked in the United States goes on Form 1040-NR. Remote work during a trip home counts as work abroad.",
        );
        return Decimal::ZERO;
    }
    let part = nr.pay_abroad.v();
    if nr.pay_abroad.is_blank() || part > pay {
        let title =
            if part > pay { "The pay for work abroad is more than your wages" } else { "Enter the pay for the days you worked abroad" };
        fix(
            "pay_abroad",
            title,
            "Take your pay for the job, multiply it by the days you worked abroad, and divide by all the days you worked.",
        );
        return Decimal::ZERO;
    }
    if part > Decimal::ZERO {
        issues.review(
            "nonresident.pay_split",
            SECTION,
            format!("Explain why {} of your pay is not on line 1a", money(part)),
            "Your Forms W-2 show more than line 1a, so add a statement with the days you worked in each country and the calculation. Keep proof, such as travel records and a work calendar. Housing and similar benefits follow other rules.",
            "Instructions for Form 1040-NR (2026), Services Performed Partly Within and Partly Outside the United States",
        );
    }
    part
}

/// Items with special nonresident rules that TaxVault does not cover.
fn stops(facts: &Return, income: &income::Income, issues: &mut Issues) {
    let mut stop = |flag: bool, code: &str, title: &str, detail: &str| {
        if flag {
            issues.unsupported(
                &format!("nonresident.{code}"),
                SECTION,
                title,
                detail,
                "Use a preparer who handles Form 1040-NR, or software made for nonresidents.",
            );
        }
    };
    let strike_pay: Decimal = income.strike_pay.iter().sum();
    stop(
        !facts.retirement.is_empty(),
        "retirement",
        "Retirement income on Form 1040-NR",
        "The rate depends on where the work was done and on the treaty.",
    );
    stop(
        !facts.social_security.is_empty(),
        "benefits",
        "Social Security benefits on Form 1040-NR",
        "85% of the benefits are taxed at 30%, unless a treaty says otherwise.",
    );
    stop(
        !facts.marketplace.is_empty(),
        "marketplace",
        "Marketplace health insurance on Form 1040-NR",
        "The premium tax credit has extra limits for nonresidents.",
    );
    stop(
        !facts.care.people.is_empty() || facts.w2.iter().any(|w2| w2.box10.v() > Decimal::ZERO),
        "care",
        "Child care costs or benefits on Form 1040-NR",
        "Form 2441 has extra conditions for nonresidents. When they are not met, the benefits in box 10 of Form W-2 are taxed as pay.",
    );
    stop(
        income.gambling > Decimal::ZERO,
        "gambling",
        "Gambling winnings on Form 1040-NR",
        "The tax depends on the game, on your country and on its treaty.",
    );
    stop(
        income.prizes + income.other + income.hobby + income.jury_duty + income.alaska_fund + strike_pay > Decimal::ZERO,
        "other",
        "Prizes, strike pay and other income on Form 1040-NR",
        "It has to be decided whether the income is connected with work in the United States.",
    );
    if !facts.education.is_empty() {
        issues.note(
            "nonresident.education",
            SECTION,
            "No education credits on Form 1040-NR",
            "Nonresidents cannot claim them unless they are married to a citizen or resident and elect to be taxed as residents.",
            "Form 8863 (2026) instructions",
        );
    }
    let amount = |i: &taxvault_core::Interest| i.taxable.v() + i.us_obligations.v();
    let any = |kind: NonresidentInterest| facts.interest.iter().any(|i| i.nonresident_kind == kind && amount(i) > Decimal::ZERO);
    if any(NonresidentInterest::Unanswered) {
        issues.fix("interest.nonresident_kind", "interest", "Say where your interest came from", "Nonresidents pay no U.S. tax on interest from banks, Treasury securities and most bonds. Other interest is taxed at 30%, or at a treaty rate.");
    }
    if any(NonresidentInterest::Deposit) {
        issues.note(
            "nonresident.interest",
            SECTION,
            "Bank interest is left off Form 1040-NR",
            "Interest on U.S. bank deposits is not taxed for nonresidents.",
            "Publication 519, chapter 3, Interest Income",
        );
    }
    if any(NonresidentInterest::Bond) {
        issues.review("nonresident.bond_interest", SECTION, "Check that your bond interest is free of U.S. tax", "Interest on U.S. Treasury securities and on most U.S. bonds held through a broker is not taxed for nonresidents, so it is left off the return. It is different when you own 10% or more of the company, or when the interest depends on its profits.", "Publication 519, chapter 3, Portfolio interest");
    }
}

fn header(
    facts: &Return,
    income: &income::Income,
    capital: &capital::CapitalResult,
    business: &business::BusinessResult,
    f: &mut Form,
    issues: &mut Issues,
) {
    let status = facts.filing.status;
    f.check("fs_single", "Single", status == FilingStatus::Single);
    f.check("fs_separate", "Married filing separately", status == FilingStatus::MarriedSeparate);
    f.check("fs_survivor", "Qualifying surviving spouse", status == FilingStatus::SurvivingSpouse);
    if status == FilingStatus::SurvivingSpouse {
        issues.unsupported(
            "nonresident.survivor",
            "filing",
            "Qualifying surviving spouse on Form 1040-NR has extra conditions",
            "It only works for residents of a few countries, and you must have been a resident or citizen in the year your spouse died.",
            "Use a preparer who handles Form 1040-NR.",
        );
    }
    f.text("first_name", "First name", facts.you.first_name.trim());
    f.text("last_name", "Last name", facts.you.last_name.trim());
    let must = income.digital > Decimal::ZERO || capital.digital_sales || business.digital_receipts;
    match facts.digital_asset_answer {
        YesNo::Unanswered => issues.fix("digital.question", "digital_income", "Answer the digital asset question", "Every filer has to answer it on page 1. Buying with dollars, holding, or moving tokens between your own wallets alone is a No. Paying a fee with tokens is a Yes."),
        YesNo::No if must => issues.fix("digital.question", "digital_income", "Your entries mean the digital asset answer is Yes", "You reported digital asset sales, income or payments."),
        YesNo::Yes if !must => crate::federal::digital_without_an_entry(issues),
        _ => {}
    }
    f.check("digital_yes", "Digital assets: Yes", facts.digital_asset_answer.yes());
    f.check("digital_no", "Digital assets: No", facts.digital_asset_answer.no());
    let work = facts.residency.work_authorized;
    if work.unanswered() {
        issues.fix(
            "residency.work_authorized",
            "residency",
            "Say whether you will be authorized to work in the United States when you file",
            "Form 1040-NR asks this for 2026.",
        );
    }
    f.check("work_you_yes", "Authorized to work: yes", work.yes());
    f.check("work_you_no", "Authorized to work: no", work.no());
}

/// Schedule A (Form 1040-NR) through line 8z.
fn schedule_a(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    agi: Decimal,
    (paid, allowed): (Decimal, Decimal),
    issues: &mut Issues,
) -> Form {
    let r = &rules.federal.itemized;
    let i = &facts.itemized;
    let half = if status == FilingStatus::MarriedSeparate { dollars(2) } else { Decimal::ONE };
    let mut a = Form::new("f1040nra", "Schedule A (Form 1040-NR)", "Itemized Deductions", "7A");
    let how = if allowed < paid {
        issues.review("nonresident.exempt_state_tax", SECTION, format!("Only {} of your {} state income tax is deducted", money(allowed), money(paid)), "Deductions that relate to exempt income are not allowed. Your state also taxes the pay that the treaty exempts, so TaxVault leaves out that share of the state tax.", "Instructions for Form 1040-NR (2026), Schedule A");
        format!("State income tax of {}, without the share on treaty-exempt income", money(paid))
    } else {
        "State income tax withheld and paid in 2026, including California SDI".to_string()
    };
    a.set("1a", "State and local income tax", allowed, how);
    let cap = pos(r.salt_cap - pos(agi - r.salt_phaseout_start / half) * r.salt_phaseout_rate).max(r.salt_floor) / half;
    a.set("1b", "State and local income tax, limited", a.get("1a").min(cap), format!("The smaller of line 1a and {}", money(cap)));
    a.set("2", "Cash gifts to U.S. charities", i.cash_gifts.v(), "Amount you entered");
    a.set("3", "Gifts of goods to U.S. charities", i.noncash_gifts.v(), "Fair market value you entered");
    // The 2026 instructions reserve line 4 and send the worksheet result to line 6. The draft
    // form still prints the older layout. The deduction is the same.
    a.set("5", "Gifts carried from 2025", i.gift_carryover.v(), "From your 2025 records");
    let gifts = a.get("2") + a.get("3") + a.get("5");
    let floor = pos(agi) * rules.federal.charity.itemizer_floor_rate;
    a.set("6", "Deductible gifts", pos(gifts - floor), format!("{} of gifts minus 0.5% of income ({})", money(gifts), money(floor)));
    let charity = &rules.federal.charity;
    if gifts > pos(agi) * charity.limits_start_rate || i.noncash_gifts.v() > charity.form_8283_threshold {
        issues.unsupported(
            "nonresident.gifts",
            "itemized",
            "Your gifts need limits or forms that TaxVault does not prepare",
            "Gifts over 20% of income have yearly limits, and gifts of goods over $500 need Form 8283.",
            "Use a preparer, or leave the extra amount out.",
        );
    }
    if gifts > Decimal::ZERO {
        issues.review("nonresident.gift_records", "itemized", "Check that you have the right records for gifts", format!("Only U.S. charities count. Every gift needs a bank record or receipt, and any single gift of {} or more needs a letter from the charity.", money(rules.federal.charity.receipt_threshold)), "Publication 526");
    }
    a.set("8z", "Other itemized deductions", Decimal::ZERO, "None");
    a
}

fn finish_schedule_a(a: &mut Form, rules: &Rules, status: FilingStatus, income: Decimal) -> Decimal {
    let r = &rules.federal.itemized;
    let total = a.get("1b") + a.get("6") + a.get("8z");
    let excess = pos(income - r.overall_limit_start.for_status(status));
    let cut = total.min(excess) * r.overall_limit_rate;
    let over = income > r.overall_limit_question;
    a.check("9_no", "Income is not over the amount in the question", !over);
    a.check("9_yes", "Income is over the amount in the question", over);
    a.set(
        "9",
        "Total itemized deductions",
        total - cut,
        if cut.is_zero() {
            "Adds lines 1b, 6 and 8z"
        } else {
            "Total minus 5.4% of the smaller of the total and the income over the limit"
        },
    )
}

/// Schedule NEC: U.S. investment income taxed at a flat rate.
fn schedule_nec(facts: &Return, rules: &Rules, income: &income::Income, capital: &capital::CapitalResult, issues: &mut Issues) -> Form {
    let r = &rules.federal.nonresident;
    let nr = &facts.nonresident;
    let mut n = Form::new("f1040nrn", "Schedule NEC", "Tax on Income Not Effectively Connected With a U.S. Trade or Business", "7B");
    let mut dividend_rate = r.flat_rate;
    let share = |percent: u8| Decimal::from(percent) / dollars(100);
    let dividends = income.ordinary_dividends - income.exempt_dividends;
    if dividends > Decimal::ZERO {
        match nr.dividend_rate {
            None => issues.fix(
                "nonresident.dividend_rate",
                SECTION,
                "Enter the tax rate on your dividends",
                format!("{} Table 1 of the IRS Tax Treaty Tables has the conditions.", treaty::dividend_help(facts)),
            ),
            Some(rate) if share(rate) > r.flat_rate => issues.fix(
                "nonresident.dividend_rate",
                SECTION,
                "The dividend rate cannot be more than 30%",
                "Enter a whole percent from 0 to 30.",
            ),
            Some(rate) => {
                dividend_rate = share(rate);
                if dividend_rate < r.flat_rate {
                    issues.review("nonresident.dividend_treaty", SECTION, format!("Check the {rate}% treaty rate on dividends"), "You must be a resident of the treaty country for tax purposes, which can end if you live in the United States for several years.", "Publication 901; Tax Treaty Tables on IRS.gov, Table 1");
                }
            }
        }
    }
    let column = |rate: Decimal| match r.column_rates.iter().position(|of| *of == rate) {
        Some(0) => "a",
        Some(1) => "b",
        Some(2) => "c",
        _ => "d",
    };
    let dividend_column = column(dividend_rate);
    n.set(
        &format!("1a.{dividend_column}"),
        "Dividends from U.S. companies",
        dividends,
        if income.exempt_dividends > Decimal::ZERO {
            format!(
                "Forms 1099-DIV, box 1a, or Forms 1042-S, without {} that nonresidents are not taxed on",
                money(income.exempt_dividends)
            )
        } else {
            "Forms 1099-DIV, box 1a, or Forms 1042-S".into()
        },
    );
    let other = facts.interest.iter().filter(|i| i.nonresident_kind == NonresidentInterest::Other);
    let taxed_interest = income.taxed_interest_1042s + other.map(|i| i.taxable.v() + i.us_obligations.v()).sum::<Decimal>();
    let mut interest_rate = r.flat_rate;
    if taxed_interest > Decimal::ZERO {
        match nr.interest_rate {
            None => issues.fix(
                "nonresident.interest_rate",
                SECTION,
                "Enter the tax rate on your other interest",
                "It is 30% unless your country has a treaty with a lower rate. Check Table 1 of the IRS Tax Treaty Tables.",
            ),
            Some(rate) if share(rate) > r.flat_rate => issues.fix(
                "nonresident.interest_rate",
                SECTION,
                "The interest rate cannot be more than 30%",
                "Enter a whole percent from 0 to 30.",
            ),
            Some(0) => issues.unsupported(
                "nonresident.interest_exempt",
                SECTION,
                "Interest that a treaty makes fully exempt",
                "It goes on Schedule OI, item L, with the treaty article. TaxVault does that for pay and scholarships only.",
                "Use software made for nonresidents, or a preparer who handles Form 1040-NR.",
            ),
            Some(rate) => {
                interest_rate = share(rate);
                if interest_rate < r.flat_rate {
                    issues.review("nonresident.interest_treaty", SECTION, format!("Check the {rate}% treaty rate on interest"), "You must be a resident of the treaty country for tax purposes, which can end if you live in the United States for several years.", "Publication 901; Tax Treaty Tables on IRS.gov, Table 1");
                }
            }
        }
    }
    let interest_column = column(interest_rate);
    n.set(&format!("2c.{interest_column}"), "Other U.S. interest", taxed_interest, "Interest that is not from a bank or a registered bond");
    if dividend_column == "d"
        && interest_column == "d"
        && dividends > Decimal::ZERO
        && taxed_interest > Decimal::ZERO
        && dividend_rate != interest_rate
    {
        issues.unsupported(
            "nonresident.two_rates",
            SECTION,
            "Two different treaty rates need more room",
            "Schedule NEC has one column for rates other than 10%, 15% and 30%.",
            "Use software made for nonresidents.",
        );
    }
    let other_rate = if dividend_column == "d" && dividends > Decimal::ZERO { dividend_rate } else { interest_rate };

    // Capital gains are taxed only with 183 or more days in the United States in 2026.
    let days = facts.residency.days_current.unwrap_or(0);
    let long_stay = days >= r.gain_presence_days;
    let mut net_gain = Decimal::ZERO;
    if !capital.gains.is_empty() || income.capital_gain_distributions > Decimal::ZERO {
        if !facts.sales.is_empty() && nr.us_tax_home.unanswered() {
            issues.fix(
                "nonresident.tax_home",
                SECTION,
                "Say whether your main place of work or study was in the United States",
                "It decides whether your gains count as U.S. income.",
            );
        }
        let us_source = nr.us_tax_home.yes();
        if long_stay {
            let (mut gains, mut losses) = (Decimal::ZERO, Decimal::ZERO);
            let mut row = 0;
            if us_source {
                for gain in &capital.gains {
                    let sign_gain = gain.gain >= Decimal::ZERO;
                    n.text(&format!("16.{row}.a"), "Property", gain.description.clone());
                    n.text(&format!("16.{row}.b"), "Date acquired", gain.acquired.clone());
                    n.text(&format!("16.{row}.c"), "Date sold", gain.sold.clone());
                    n.set(&format!("16.{row}.d"), "Sales price", gain.proceeds, "Amount you entered");
                    n.set(&format!("16.{row}.e"), "Cost", gain.basis - gain.adjustment, "Cost after adjustments");
                    n.set(
                        &format!("16.{row}.{}", if sign_gain { "g" } else { "f" }),
                        if sign_gain { "Gain" } else { "Loss" },
                        gain.gain.abs(),
                        "Sales price minus cost",
                    );
                    if sign_gain {
                        gains += gain.gain
                    } else {
                        losses += -gain.gain
                    }
                    row += 1;
                }
            }
            if income.capital_gain_distributions > Decimal::ZERO {
                n.text(&format!("16.{row}.a"), "Property", "Capital gain distributions (Form 1099-DIV)");
                n.set(&format!("16.{row}.g"), "Gain", income.capital_gain_distributions, "Forms 1099-DIV, box 2a");
                gains += income.capital_gain_distributions;
            }
            n.set("17f", "Total losses", losses, "Column (f)");
            n.set("17g", "Total gains", gains, "Column (g)");
            net_gain = n.set("18", "Net capital gain", pos(gains - losses), "Gains minus losses, not less than zero");
            if net_gain > Decimal::ZERO {
                gains_treaty(facts, net_gain, issues);
            }
            issues.review("nonresident.gains", SECTION, format!("Your 2026 gains are taxed at 30% because you were here {days} days"), "Nonresidents present 183 days or more in the year pay a flat 30% on net U.S. gains, with no long-term rates. Losses only offset gains from the same year. This day count includes days as an exempt student.", "Publication 519, chapter 4, Sales or Exchanges of Capital Assets");
            if us_source && capital.gains.iter().any(|gain| gain.summary) {
                issues.review("nonresident.sales_list", SECTION, "Attach the broker's list of sales", "Schedule NEC asks for each sale. You entered a broker's total, so attach the pages of Form 1099-B or 1099-DA that list the sales behind it.", "Schedule NEC (Form 1040-NR) 2026, line 16");
            }
            if !us_source && !capital.gains.is_empty() {
                issues.review(
                    "nonresident.foreign_gains",
                    SECTION,
                    "Your gains are left out because your main workplace was abroad",
                    "Gains of a person whose tax home is outside the United States are usually foreign income.",
                    "Publication 519, chapter 2",
                );
            }
        } else {
            issues.note("nonresident.no_gain_tax", SECTION, "Your investment gains are not taxed", format!("You were in the United States {days} days in 2026, fewer than 183, and the gains are not connected with a U.S. business."), "Publication 519, chapter 4");
        }
    }
    n.set("9.c", "Capital gain", net_gain, "Line 18");
    n.set("12.c", "Other income: digital asset rewards", income.digital, "Taxed at 30% to be safe");
    if income.digital > Decimal::ZERO {
        n.text("12_note", "Type of other income", "Digital asset rewards");
        issues.review("nonresident.digital", SECTION, "Digital asset rewards of a nonresident are an open question", "The IRS has not said where staking and reward income comes from. TaxVault uses the cautious answer: U.S. income taxed at 30%. Ask a preparer if the amount matters.", "Notice 2014-21; Rev. Rul. 2023-14");
    }
    let mut total = Decimal::ZERO;
    let mut base = Decimal::ZERO;
    let [ten, fifteen, thirty] = r.column_rates;
    for (col, rate) in [("a", ten), ("b", fifteen), ("c", thirty), ("d", other_rate)] {
        let sum: Decimal = ["1a", "2c", "9", "12"].iter().map(|line| n.get(&format!("{line}.{col}"))).sum();
        if sum > Decimal::ZERO {
            n.set(&format!("13.{col}"), "Column total", sum, "Adds lines 1a to 12 in this column");
            total += n.set(&format!("14.{col}"), "Column tax", sum * rate, format!("Line 13 times {}", percent(rate)));
            base += sum;
        }
    }
    if n.get("13.d") > Decimal::ZERO {
        n.text("d_rate", "Other rate", percent(other_rate).trim_end_matches('%').to_string());
    }
    n.set("13", "Total income taxed at flat rates", base, "All columns of line 13");
    n.set("15", "Tax on this income", total, "Adds the columns of line 14");
    if base > Decimal::ZERO {
        n.attach_because("You had U.S. dividends, gains or other income taxed at a flat rate");
    }
    n
}

/// Most treaties exempt these gains, so taxing them without asking could overstate the tax.
fn gains_treaty(facts: &Return, gain: Decimal, issues: &mut Issues) {
    match facts.nonresident.gains_treaty {
        YesNo::Unanswered => issues.fix(
            "nonresident.gains_treaty",
            SECTION,
            "Say whether you claim that a tax treaty exempts your investment gains",
            format!("TaxVault taxes your net gain of {} at 30%. {}", money(gain), treaty::gains_help(facts)),
        ),
        YesNo::Yes => issues.unsupported(
            "nonresident.gains_treaty",
            SECTION,
            "TaxVault cannot leave out gains that a treaty exempts",
            "The claim goes on line 1k and on Schedule OI, item L, and can need Form 8833. TaxVault would tax the gains at 30%, which is too much if the treaty covers you.",
            "Use a preparer who handles Form 1040-NR, or software made for nonresidents. Publication 519, chapter 9, explains treaty benefits.",
        ),
        YesNo::No => {}
    }
}

/// Days in the United States in 2026 from the travel dates, counting arrival and departure
/// days once. `None` when the dates are missing, out of order or not in 2026.
fn stays(facts: &Return) -> Option<u16> {
    let year = facts.tax_year;
    let trips = &facts.nonresident.trips;
    let year_end = DateYmd::new(year, 12, 31)?.ordinal();
    let mut days = 0;
    let mut last = 0;
    for (row, trip) in trips.iter().enumerate() {
        let read = |text: &str| DateYmd::parse(text).filter(|day| day.year() == year).map(|day| day.ordinal());
        let entered = if trip.entered.trim().is_empty() && row == 0 { 1 } else { read(&trip.entered)? };
        let left = if trip.left.trim().is_empty() && row + 1 == trips.len() { year_end } else { read(&trip.left)? };
        if left < entered || entered < last {
            return None;
        }
        // Leaving and coming back on the same day is one day.
        days += left - entered + 1 - u16::from(row > 0 && entered == last);
        last = left;
    }
    (!trips.is_empty()).then_some(days)
}

fn schedule_oi(facts: &Return, rules: &Rules, compensation: Decimal, treaty_total: Decimal, issues: &mut Issues) -> Form {
    let r = &facts.residency;
    let nr = &facts.nonresident;
    let whole_year = DateYmd::year_end(facts.tax_year).ordinal();
    let mut o = Form::new("f1040nro", "Schedule OI", "Other Information", "7C");
    o.attach_because("Required with every Form 1040-NR");
    person(facts, issues);
    let mut need = |empty: bool, code: &str, title: &str, detail: &str| {
        if empty {
            issues.fix(&format!("oi.{code}"), SECTION, title, detail);
        }
    };
    need(r.tax_residence.trim().is_empty(), "tax_residence", "Enter the country where you claimed tax residence", "Schedule OI, item B.");
    need(
        nr.ever_applied_green_card.unanswered(),
        "green_card_applied",
        "Say whether you ever applied for a green card",
        "Schedule OI, item C.",
    );
    need(
        nr.ever_citizen.unanswered() || nr.ever_green_card.unanswered(),
        "ever",
        "Say whether you were ever a U.S. citizen or green card holder",
        "Schedule OI, item D. A yes can bring expatriation rules.",
    );
    need(nr.filed_before.unanswered(), "filed_before", "Say whether you filed a U.S. tax return before", "Schedule OI, item I.");
    need(
        nr.filed_before.yes() && nr.last_return.trim().is_empty(),
        "last_return",
        "Enter your latest U.S. return",
        "Give the year and form number, for example '2025 Form 1040-NR'.",
    );
    need(
        nr.trips.is_empty() && r.days_current.unwrap_or(0) < whole_year,
        "trips",
        "List the dates you entered and left the United States in 2026",
        "Schedule OI, item G.",
    );
    let stays = stays(facts);
    need(
        !nr.trips.is_empty() && stays.is_none(),
        "trip_dates",
        "Check the travel dates",
        "Each row needs real 2026 dates in the order you traveled. Leave the first date empty only if you were already here on January 1, and the last one only if you stayed past December 31.",
    );
    // The same days decide the form, the gains tax and Form 8843, so the two answers have to agree.
    if let (Some(days), Some(counted)) = (r.days_current, stays) {
        need(
            counted != days,
            "trip_days",
            &format!("Your travel dates add up to {counted} days, but you entered {days}"),
            "Count the day you arrived and the day you left. Correct the dates or the number of days in 2026 on the first page.",
        );
    }
    if nr.ever_citizen.yes() || nr.ever_green_card.yes() {
        issues.unsupported(
            "oi.expatriate",
            SECTION,
            "Former citizens and green card holders may face expatriation tax",
            "Form 8854 and special rules can apply.",
            "Use a preparer with expatriation experience.",
        );
    }

    o.text("A", "Citizenship", r.citizenship.trim());
    o.text("B", "Tax residence", r.tax_residence.trim());
    let mut answer = |id: &str, label: &str, value: YesNo| {
        o.check(&format!("{id}_yes"), label, value.yes());
        o.check(&format!("{id}_no"), label, value.no());
    };
    answer("C", "Applied for a green card", nr.ever_applied_green_card);
    answer("D1", "Ever a U.S. citizen", nr.ever_citizen);
    answer("D2", "Ever a green card holder", nr.ever_green_card);
    answer("F", "Ever changed visa type", nr.changed_status);
    answer("I", "Filed a U.S. return before", nr.filed_before);
    answer("J", "Return for a trust", YesNo::No);
    let well_paid = compensation >= rules.federal.nonresident.high_pay;
    answer("K", "Compensation of $250,000 or more", if well_paid { YesNo::Yes } else { YesNo::No });
    if well_paid {
        answer("K2", "Alternative method for the source of pay", YesNo::No);
        issues.review("nonresident.pay_source", SECTION, "Check the source of your pay, because it was $250,000 or more", "TaxVault answers No to the second question of item K. That is right if all of your work was in the United States, or if you split the pay by workdays. With any other method, use a preparer.", "Instructions for Form 1040-NR (2026), Schedule OI, item K");
    }
    o.text("E", "Visa type", r.visa_type.trim());
    if nr.changed_status.yes() {
        o.text("F_note", "Change of status", nr.status_change_note.trim());
    }
    if nr.filed_before.yes() {
        o.text("I_note", "Latest return", nr.last_return.trim());
    }
    // Someone already here on January 1 enters that date. Someone still here on December 31
    // leaves the last box empty.
    let day = |text: &str| DateYmd::parse(text).map_or_else(String::new, |d| d.us());
    let new_year = format!("01/01/{}", facts.tax_year);
    if nr.trips.is_empty() && r.days_current == Some(whole_year) {
        o.text("G.0.in", "Entered", new_year.clone());
    }
    for (row, trip) in nr.trips.iter().enumerate() {
        let entered = if row == 0 && trip.entered.trim().is_empty() { new_year.clone() } else { day(&trip.entered) };
        o.text(&format!("G.{row}.in"), "Entered", entered);
        o.text(&format!("G.{row}.out"), "Left", day(&trip.left));
    }
    o.text("H_2024", "Days in 2024", r.days_prior2.unwrap_or(0).to_string());
    o.text("H_2025", "Days in 2025", r.days_prior1.unwrap_or(0).to_string());
    o.text("H_2026", "Days in 2026", r.days_current.unwrap_or(0).to_string());
    let claims = if treaty_total > Decimal::ZERO { nr.treaty.as_slice() } else { &[] };
    for (row, claim) in claims.iter().enumerate() {
        o.text(&format!("L.{row}.a"), "Treaty country", claim.country.trim());
        o.text(&format!("L.{row}.b"), "Treaty article", claim.article.trim());
        o.text(&format!("L.{row}.c"), "Months claimed before", claim.months_claimed_before.unwrap_or(0).to_string());
        o.set(&format!("L.{row}.d"), "Exempt income", claim.amount.v(), "Amount you entered");
    }
    if treaty_total > Decimal::ZERO {
        o.set("L_total", "Total exempt income", treaty_total, "Carried to Form 1040-NR, line 1k");
        let abroad = claims.iter().any(|claim| claim.taxed_abroad.yes());
        o.check("L2_yes", "Taxed in a foreign country", abroad);
        o.check("L2_no", "Not taxed in a foreign country", !abroad);
        o.check("L3_no", "No Competent Authority determination", true);
    }
    o.check("M2", "Earlier choice for income from U.S. real estate, still in effect", nr.property_election);
    o
}

/// What both Schedule OI and Form 8843 ask.
fn person(facts: &Return, issues: &mut Issues) {
    let r = &facts.residency;
    let nr = &facts.nonresident;
    let mut need = |empty: bool, code: &str, title: &str, detail: &str| {
        if empty {
            issues.fix(&format!("oi.{code}"), SECTION, title, detail);
        }
    };
    need(
        r.citizenship.trim().is_empty(),
        "citizenship",
        "Enter your country of citizenship",
        "Schedule OI, item A, and Form 8843, line 2.",
    );
    need(
        r.visa_type.trim().is_empty(),
        "visa",
        "Enter your visa type on December 31, 2026",
        "Schedule OI, item E, and Form 8843, line 1b, for example F-1, J-1 or H-1B. Without a visa, enter your immigration status.",
    );
    need(
        nr.changed_status.unanswered(),
        "changed",
        "Say whether you ever changed your visa or immigration status",
        "Schedule OI, item F, and Form 8843, line 1b.",
    );
    need(
        nr.changed_status.yes() && nr.status_change_note.trim().is_empty(),
        "changed_note",
        "Describe your change of status",
        "Give the date and the change, for example 'F-1 to H-1B, 10/01/2026'.",
    );
    need(
        r.days_prior1.is_none() || r.days_prior2.is_none(),
        "days",
        "Enter your days in the United States in 2025 and 2024",
        "Schedule OI, item H, and Form 8843, line 4a, ask for all three years. Enter 0 if you were not here.",
    );
}

/// Form 8843, which explains why days in the United States do not count. It goes with Form 1040 too,
/// for someone whom only the choice with a spouse makes a resident. The trips are part of Schedule OI,
/// which goes with Form 1040-NR alone.
pub fn form_8843(facts: &Return, with_schedule_oi: bool, issues: &mut Issues) -> Form {
    let r = &facts.residency;
    let nr = &facts.nonresident;
    if !with_schedule_oi {
        person(facts, issues);
    }
    let student = r.exempt_group == taxvault_core::ExemptGroup::Student;
    let mut f = Form::new("f8843", "Form 8843", "Statement for Exempt Individuals", "102");
    f.attach_because("You exclude days in the United States as a student, teacher or trainee");
    let mut need = |empty: bool, code: &str, title: &str, detail: &str| {
        if empty {
            issues.fix(&format!("f8843.{code}"), SECTION, title, detail);
        }
    };
    need(
        nr.school.trim().is_empty(),
        "school",
        "Enter your school or program with its address and phone number",
        "Form 8843, line 5 or 9.",
    );
    need(
        nr.school_contact.trim().is_empty(),
        "contact",
        "Enter the director of your program with an address and phone number",
        "Form 8843, line 6 or 10. For most students this is the international student adviser (DSO or RO).",
    );
    need(
        nr.passport_country.trim().is_empty(),
        "passport",
        "Enter the country that issued your passport",
        "Form 8843, line 3a. You will type the passport number on the last step.",
    );
    need(
        DateYmd::parse(&nr.entry_date).is_none(),
        "entry",
        "Enter the date you last entered the United States",
        "Form 8843, line 1a, asks for the most recent entry. Your I-94 record shows it, at i94.cbp.dhs.gov.",
    );
    let trips = if with_schedule_oi { nr.trips.as_slice() } else { &[] };
    let last_trip = trips.iter().filter_map(|trip| DateYmd::parse(&trip.entered)).max();
    need(
        DateYmd::parse(&nr.entry_date).zip(last_trip).is_some_and(|(entry, trip)| entry < trip),
        "entry_trips",
        "Your list of trips shows a later entry",
        "Form 8843, line 1a, asks for the last time you entered the United States. Correct the date or the trips.",
    );
    // After a change of status, the visa of the last entry is an older one.
    let changed = nr.changed_status.yes();
    need(
        changed && nr.entry_visa.trim().is_empty(),
        "entry_visa",
        "Enter the visa type you used the last time you entered",
        "Form 8843, line 1a, asks for the visa of that entry. Your status on December 31 goes on line 1b.",
    );
    // The list starts with 2020. The days are known for the last two years of it.
    let no_visa = |index: usize| nr.visa_history.get(index).is_none_or(|visa| visa.trim().is_empty());
    let here = |days: Option<u16>| days.unwrap_or(0) > 0;
    need(
        (here(r.days_prior2) && no_visa(4))
            || (here(r.days_prior1) && no_visa(5))
            || ((0..6).all(no_visa) && (r.exempt_years_before.unwrap_or(0) > 0 || r.exempt_years_in_last_six.unwrap_or(0) > 0)),
        "history",
        "Enter the visa you held in each earlier year",
        "Form 8843, line 7 or 11, covers 2020 to 2025. Leave a year empty only if you were not here on any day of it. For a year with another visa, such as B-2, enter that one.",
    );
    need(
        student && r.took_green_card_steps.unanswered(),
        "steps",
        "Say whether you took steps toward a green card in 2026",
        "Form 8843, line 13.",
    );
    f.text(
        "1a",
        "Visa and entry date",
        format!(
            "{} {}",
            if changed { nr.entry_visa.trim() } else { r.visa_type.trim() },
            DateYmd::parse(&nr.entry_date).map_or_else(String::new, |d| d.us())
        )
        .trim()
        .to_string(),
    );
    f.text(
        "1b",
        "Current status",
        if changed { format!("{}; {}", r.visa_type.trim(), nr.status_change_note.trim()) } else { r.visa_type.trim().to_string() },
    );
    f.text("2", "Citizenship", r.citizenship.trim());
    f.text("3a", "Passport country", nr.passport_country.trim());
    let days = r.days_current.unwrap_or(0);
    f.text("4a_2026", "Days in 2026", days.to_string());
    f.text("4a_2025", "Days in 2025", r.days_prior1.unwrap_or(0).to_string());
    f.text("4a_2024", "Days in 2024", r.days_prior2.unwrap_or(0).to_string());
    let other_status = if r.exempt_all_year.no() { r.nonexempt_days.unwrap_or(0).min(days) } else { 0 };
    let excluded = days - other_status;
    f.text("4b", "Days excluded in 2026", excluded.to_string());
    let held: Vec<&str> = nr.visa_history.iter().map(|visa| visa.trim()).filter(|visa| !visa.is_empty()).collect();
    // The number of these years decides the form, and here is the same thing a second time.
    let counted = if student { r.exempt_years_before } else { r.exempt_years_in_last_six }.unwrap_or(0);
    let listed = held.iter().filter(|visa| visa.to_ascii_uppercase().starts_with(['F', 'J', 'M', 'Q']) && !visa.ends_with('2')).count();
    if listed > usize::from(counted) {
        issues.review(
            "f8843.years",
            SECTION,
            format!("You list {listed} years in F, J, M or Q status, but counted {counted}"),
            "The number of years decides which return you file, and one too few can make it the wrong form. Correct the list, or the number on the page about which return you file. Both can be right when you held the visa before you first came, or when your exempt years were used up.",
            "Form 8843 (2026), Parts II and III; Instructions for Form 1040-NR (2026), Exempt individual",
        );
    }
    if held.windows(2).any(|pair| !pair[0].eq_ignore_ascii_case(pair[1])) {
        issues.review(
            "f8843.visa_change",
            SECTION,
            "Attach a statement about your visa change",
            "Your visa type changed between 2020 and 2025. Form 8843, line 7 or 11, asks for a page with the new visa type and the date you got it.",
            "Form 8843 (2026), lines 7 and 11",
        );
    }
    let years = ["2020", "2021", "2022", "2023", "2024", "2025"];
    let prefix = if student { "11" } else { "7" };
    for (index, year) in years.iter().enumerate() {
        f.text(&format!("{prefix}_{year}"), "Visa held", nr.visa_history.get(index).map_or("", |v| v.trim()));
    }
    if student {
        f.text("9", "School", nr.school.trim());
        f.text("10", "Program director", nr.school_contact.trim());
        let over_five = r.exempt_years_before.unwrap_or(0) + 1 > 5;
        f.check("12_yes", "Exempt for more than 5 calendar years", over_five);
        f.check("12_no", "Not exempt for more than 5 calendar years", !over_five);
        f.check("13_yes", "Took steps toward a green card", r.took_green_card_steps.yes());
        f.check("13_no", "Took no steps toward a green card", r.took_green_card_steps.no());
        if r.took_green_card_steps.yes() {
            issues.review(
                "f8843.explain",
                SECTION,
                "Explain your green card steps on Form 8843, line 14",
                "Applying for a green card can end the student exemption. A preparer can tell you whether it changes your form.",
                "Form 8843 (2026) instructions",
            );
        }
    } else {
        f.text("5", "Institution", nr.school.trim());
        f.text("6", "Program director", nr.school_contact.trim());
        let two = r.exempt_years_in_last_six.unwrap_or(0) >= 2;
        f.check("8_yes", "Exempt in 2 of the last 6 years", two);
        f.check("8_no", "Not exempt in 2 of the last 6 years", !two);
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::issues::Level;
    use taxvault_core::Trip;

    fn days(trips: &[(&str, &str)]) -> Option<u16> {
        let mut facts = Return { tax_year: 2026, ..Return::default() };
        facts.nonresident.trips = trips.iter().map(|(entered, left)| Trip { entered: (*entered).into(), left: (*left).into() }).collect();
        stays(&facts)
    }

    #[test]
    fn travel_dates_count_arrival_and_departure_days() {
        assert_eq!(days(&[("", "")]), Some(365));
        assert_eq!(days(&[("2026-01-06", "")]), Some(360));
        // January 1 to March 10 is 69 days, March 20 to December 31 is 287.
        assert_eq!(days(&[("", "2026-03-10"), ("2026-03-20", "")]), Some(356));
        // Leaving and returning on the same day is one day.
        assert_eq!(days(&[("", "2026-03-10"), ("2026-03-10", "")]), Some(365));
        assert_eq!(days(&[("2026-05-01", "2026-05-01")]), Some(1));
    }

    /// Gains that a treaty may exempt are never taxed without asking.
    #[test]
    fn a_treaty_claim_for_gains_is_asked_and_stopped() {
        let level = |claim| {
            let mut issues = Issues::default();
            let mut facts = Return::default();
            facts.nonresident.gains_treaty = claim;
            gains_treaty(&facts, dollars(100), &mut issues);
            issues.0.first().map(|issue| issue.level)
        };
        assert_eq!(level(YesNo::Unanswered), Some(Level::Fix));
        assert_eq!(level(YesNo::Yes), Some(Level::Unsupported));
        assert_eq!(level(YesNo::No), None);
    }

    #[test]
    fn unusable_travel_dates_are_refused() {
        assert_eq!(days(&[]), None);
        assert_eq!(days(&[("2026-03-20", "2026-03-10")]), None, "left before arriving");
        assert_eq!(days(&[("2026-06-01", "2026-07-01"), ("2026-03-01", "2026-04-01")]), None, "out of order");
        assert_eq!(days(&[("2025-12-20", "2026-02-01")]), None, "another year");
        assert_eq!(days(&[("", ""), ("2026-03-01", "")]), None, "a gap in the middle");
        assert_eq!(days(&[("", "2026-02-01"), ("", "")]), None, "a second trip with no arrival");
    }
}
