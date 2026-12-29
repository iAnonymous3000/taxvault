//! Standard deduction, Schedule A and Schedule 1-A.

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, FilingStatus, Return};

use crate::form::Form;
use crate::issues::Issues;
use crate::people::{head_and_still_married, People};
use crate::rules::Rules;
use crate::wages::Wages;

/// Standard deduction with the age, blindness and dependent rules.
pub fn standard(facts: &Return, rules: &Rules, status: FilingStatus, people: &People, earned: Decimal) -> Form {
    let r = &rules.federal.standard_deduction;
    let joint = status == FilingStatus::MarriedJoint;
    let basic = r.amount.for_status(status);
    let mut w = Form::new("ws_standard", "Worksheet", "Standard Deduction", "");
    let dependent = facts.you.claimed_as_dependent.yes() || (joint && facts.spouse.claimed_as_dependent.yes());
    let start = if dependent {
        let allowed = (earned + r.dependent_earned_plus).max(r.dependent_minimum).min(basic);
        w.set(
            "basic",
            "Basic amount for a dependent",
            allowed,
            format!(
                "The larger of {} and earned income plus {}, up to {}",
                money(r.dependent_minimum),
                money(r.dependent_earned_plus),
                money(basic)
            ),
        )
    } else {
        w.set("basic", "Basic amount", basic, format!("Published amount for {}", status.label().to_lowercase()))
    };
    let mut boxes = i64::from(people.you_65) + i64::from(people.you_blind);
    if joint {
        boxes += i64::from(people.spouse_65) + i64::from(people.spouse_blind);
    }
    let married = matches!(status, FilingStatus::MarriedJoint | FilingStatus::MarriedSeparate | FilingStatus::SurvivingSpouse);
    let each = if married { r.extra_married } else { r.extra_unmarried };
    w.set("extra", "Extra for age 65 or blindness", each * dollars(boxes), format!("{boxes} box(es) times {}", money(each)));
    let total =
        if status == FilingStatus::MarriedSeparate && facts.filing.spouse_itemizes.yes() { Decimal::ZERO } else { start + w.get("extra") };
    w.set(
        "total",
        "Standard deduction",
        total,
        if total.is_zero() { "Not allowed because your spouse itemizes" } else { "Basic amount plus the extra amounts" },
    );
    w
}

/// Cash gifts a non-itemizer can deduct on line 12f.
pub fn non_itemizer_gifts(facts: &Return, rules: &Rules, status: FilingStatus) -> Decimal {
    let r = &rules.federal.charity;
    let cap = if status == FilingStatus::MarriedJoint { r.non_itemizer_max_joint } else { r.non_itemizer_max };
    pos(facts.itemized.cash_gifts.v() - facts.itemized.gifts_to_dafs.v()).min(cap)
}

/// Which gifts do not count there. It decides nothing for someone who itemizes.
pub fn ask_about_gifts(facts: &Return, issues: &mut Issues) {
    if facts.itemized.cash_gifts.v() > Decimal::ZERO && facts.itemized.gifts_to_dafs.is_blank() {
        issues.fix(
            "gifts.kind",
            "itemized",
            "Say how much of your cash gifts went to special kinds of charities",
            "Without itemizing, gifts to donor-advised funds, supporting organizations and private foundations do not count. Type 0 if there were none.",
        );
    }
}

pub struct ItemizedInputs {
    pub agi: Decimal,
    pub state_income_tax: Decimal,
    pub gambling_winnings: Decimal,
}

pub fn has_mortgage(facts: &Return) -> bool {
    let i = &facts.itemized;
    [i.mortgage_interest, i.mortgage_not_on_1098, i.points, i.points_not_on_1098, i.mortgage_insurance]
        .iter()
        .any(|amount| amount.v() > Decimal::ZERO)
}

/// Schedule A through line 17z. Line 18 needs the other deductions, so it comes later.
pub fn schedule_a(facts: &Return, rules: &Rules, status: FilingStatus, input: &ItemizedInputs, issues: &mut Issues) -> Form {
    let r = &rules.federal.itemized;
    let i = &facts.itemized;
    let separate = status == FilingStatus::MarriedSeparate;
    let half = if separate { dollars(2) } else { Decimal::ONE };
    let mut a = Form::new("f1040sa", "Schedule A", "Itemized Deductions", "07");
    a.attach_because("Itemizing gives a lower tax than the standard deduction");

    if i.medical.v() > Decimal::ZERO {
        a.set("1", "Medical and dental", i.medical.v(), "Amount you paid that nobody reimbursed");
        a.set("2", "Adjusted gross income", input.agi, "Form 1040, line 11b");
        a.set("3", "7.5% of line 2", pos(input.agi) * r.medical_floor_rate, "Line 2 times 7.5%");
        a.minus_floor("4", "Deductible medical", "1", "3");
    }

    let sales_tax = i.sales_tax.v() > input.state_income_tax;
    a.check("5a_sales", "General sales tax used", sales_tax);
    a.set(
        "5a",
        "State income tax or sales tax",
        if sales_tax { i.sales_tax.v() } else { input.state_income_tax },
        if sales_tax {
            "Sales tax, because it is more than your state income tax"
        } else {
            "State and local income tax withheld and paid in 2026, including California SDI"
        },
    );
    a.set("5b", "Real estate tax", i.real_estate_tax.v(), "Tax on your home and land, without fees for services");
    a.set(
        "5c",
        "Personal property tax",
        i.personal_property_tax.v(),
        "Only the part based on value, such as the vehicle license fee in California",
    );
    a.sum("5d", "State and local taxes", &["5a", "5b", "5c"]);
    // State and Local Tax Deduction Worksheet. The separate-return halving is its last step.
    let start = r.salt_phaseout_start / half;
    let cap = pos(r.salt_cap - pos(input.agi - start) * r.salt_phaseout_rate).max(r.salt_floor) / half;
    a.set(
        "5e",
        "State and local taxes, limited",
        a.get("5d").min(cap),
        if input.agi > start {
            format!("Limited to {}. The cap shrinks above {} of income.", money(cap), money(start))
        } else {
            format!("The smaller of line 5d and {}", money(cap))
        },
    );
    let owns_home = i.real_estate_tax.v() + i.mortgage_interest.v() + i.mortgage_not_on_1098.v() > Decimal::ZERO;
    if owns_home && input.state_income_tax.is_zero() && i.sales_tax.is_blank() && a.get("5d") < cap {
        issues.opportunity("itemized.sales_tax", "itemized", "You can deduct state sales tax", "You entered no state income tax. People who itemize can deduct sales tax instead, from receipts or from the IRS Sales Tax Deduction Calculator.", "Instructions for Schedule A (Form 1040), line 5a");
    }
    a.set("6", "Other taxes", Decimal::ZERO, "None");
    a.sum("7", "Total taxes", &["5e", "6"]);

    if has_mortgage(facts) && i.mortgage_within_limit.no() {
        issues.unsupported("itemized.mortgage_limit", "itemized", "Your mortgage interest is limited", "Interest counts only on up to $750,000 of debt used to buy, build or improve your home ($1 million for older loans, half on separate returns). Publication 936 has the worksheet.", "Work out the deductible part with Publication 936, or use a preparer.");
    }
    if i.mortgage_not_on_1098.v() > Decimal::ZERO && i.mortgage_other_person.unanswered() {
        issues.fix(
            "itemized.mortgage_person",
            "itemized",
            "Say who got your mortgage interest without a Form 1098",
            "When you bought the home from that person, or when someone else got the Form 1098, the return has to name them.",
        );
    }
    if i.mortgage_not_on_1098.v() > Decimal::ZERO && i.mortgage_other_person.yes() {
        issues.review("itemized.mortgage_statement", "itemized", "Name the person behind line 8b of Schedule A", "If you paid the person who sold you the home, write that person's name, taxpayer number and address next to line 8b, and give them your number. If someone else got the Form 1098, add a statement with that person's name and address.", "Instructions for Schedule A (2026), line 8b");
    }
    a.set("8a", "Mortgage interest and points on Form 1098", i.mortgage_interest.v() + i.points.v(), "Form 1098, boxes 1 and 6");
    a.set("8b", "Mortgage interest not on Form 1098", i.mortgage_not_on_1098.v(), "Amount you entered");
    a.set("8c", "Points not on Form 1098", i.points_not_on_1098.v(), "Amount you entered");
    let premium = i.mortgage_insurance.v();
    let (step, width) = (r.mortgage_insurance_step / half, r.mortgage_insurance_range / half);
    let excess = pos(input.agi - r.mortgage_insurance_phaseout_start / half);
    let lost = ((excess / step).ceil() * step / width).min(Decimal::ONE);
    a.set("8d", "Mortgage insurance premiums", premium * (Decimal::ONE - lost), "Shrinks by 10% for each step of income over the limit");
    a.sum("8e", "Total home interest", &["8a", "8b", "8c", "8d"]);
    a.set("9", "Investment interest", Decimal::ZERO, "Not supported");
    a.sum("10", "Total interest", &["8e", "9"]);

    a.set("11", "Gifts by cash or check", i.cash_gifts.v(), "Amount you entered");
    a.set("12", "Gifts of goods", i.noncash_gifts.v(), "Fair market value you entered");
    a.set("14", "Gifts carried from 2025", i.gift_carryover.v(), "From your 2025 records");
    let gifts = a.get("11") + a.get("12") + a.get("14");
    let floor = pos(input.agi) * rules.federal.charity.itemizer_floor_rate;
    a.set("15", "Deductible gifts", pos(gifts - floor), format!("{} of gifts minus 0.5% of income ({})", money(gifts), money(floor)));
    if gifts > Decimal::ZERO && gifts > pos(input.agi) * rules.federal.charity.limits_start_rate {
        issues.unsupported("itemized.gift_limits", "itemized", "Your gifts are more than 20% of your income", "Yearly limits of 20% to 60% of income apply, depending on the type of gift and charity. The rest carries over. Publication 526 has the worksheet.", "Use a preparer or full tax software.");
    }
    if i.noncash_gifts.v() > rules.federal.charity.form_8283_threshold {
        issues.unsupported(
            "itemized.form_8283",
            "itemized",
            "Gifts of goods over $500 need Form 8283",
            "TaxVault does not prepare Form 8283. Items over $5,000, including digital assets, also need an appraisal.",
            "Use a preparer or full tax software, or leave the extra amount out.",
        );
    }
    if gifts > Decimal::ZERO {
        issues.review("itemized.receipts", "itemized", "Check the gifts and their records", format!("Only gifts to charities in the United States count, not to a person, a fundraiser for a person, a political group or a charity abroad. Every cash gift needs a bank record or receipt. Any single gift of {} or more needs a letter from the charity, in hand before you file.", money(rules.federal.charity.receipt_threshold)), "Publication 526; Instructions for Schedule A (2026), lines 11 to 13");
    }

    let losses = i.gambling_losses.v() * r.gambling_loss_rate;
    a.set("17a", "Gambling losses", losses.min(input.gambling_winnings), "The smaller of 90% of your losses and your winnings");
    a.set("17z", "Other itemized deductions", a.get("17a"), "Line 17a");
    a
}

/// Schedule A line 18: the overall limit for high incomes.
pub fn finish_schedule_a(a: &mut Form, rules: &Rules, status: FilingStatus, income_after_other_deductions: Decimal) -> Decimal {
    let r = &rules.federal.itemized;
    let total = ["4", "7", "10", "15", "17z"].iter().map(|line| a.get(line)).sum::<Decimal>();
    let start = r.overall_limit_start.for_status(status);
    let excess = pos(income_after_other_deductions - start);
    let cut = total.min(excess) * r.overall_limit_rate;
    // The printed question uses the lowest threshold, so "Yes" can still mean no reduction.
    let over = income_after_other_deductions > r.overall_limit_question;
    a.check("18_no", "Income is not over the amount in the question", !over);
    a.check("18_yes", "Income is over the amount in the question", over);
    a.set(
        "18",
        "Total itemized deductions",
        total - cut,
        if cut.is_zero() {
            "Adds lines 4, 7, 10, 15 and 17z".to_string()
        } else {
            format!("{} minus 5.4% of the smaller of that total and the income over {}", money(total), money(start))
        },
    )
}

/// Schedule 1-A: tips, overtime, car loan interest and the senior deduction.
pub fn schedule_1a(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    people: &People,
    wages: &Wages,
    agi: Decimal,
    issues: &mut Issues,
) -> Form {
    let r = &rules.federal.additional_deductions;
    let joint = status == FilingStatus::MarriedJoint;
    let separate = status == FilingStatus::MarriedSeparate || head_and_still_married(facts, people);
    let mut f = Form::new("f1040s1a", "Schedule 1-A", "Additional Deductions", "1A");
    f.set("1", "Adjusted gross income", agi, "Form 1040, line 11b");
    f.set("2e", "Excluded foreign and territory income", Decimal::ZERO, "None");
    f.sum("3", "Modified adjusted gross income", &["1", "2e"]);
    let steps = |excess: Decimal| (excess / r.income_step).floor();

    // Only wages of a person with a Social Security number valid for work count.
    let counts = |spouse: bool| {
        if spouse {
            joint && people.spouse_ssn
        } else {
            people.you_ssn
        }
    };
    let mut code_total = |code: &str, prefix: &str| {
        let mut total = Decimal::ZERO;
        let mut row = 0;
        for w2 in &facts.w2 {
            let amount = w2.code(code);
            if amount > Decimal::ZERO && counts(w2.owner.is_spouse()) && !separate {
                f.text(&format!("{prefix}.{row}.name"), "Employer", w2.employer.trim());
                f.text(&format!("{prefix}.{row}.ein"), "Employer number", w2.ein.trim());
                f.set(&format!("{prefix}.{row}.amount"), "Amount", amount, format!("Form W-2, box 12, code {code}"));
                total += amount;
                row += 1;
            }
        }
        total
    };
    let tips = code_total("TP", "4");
    let overtime = code_total("TT", "16");
    if separate && (people.you_65 || wages.tips_code_tp + wages.overtime_code_tt > Decimal::ZERO) {
        issues.note(
            "schedule1a.separate",
            "filing",
            "No tips, overtime or senior deduction without a joint return",
            "Married people have to file jointly to claim these.",
            "Schedule 1-A (2026)",
        );
    }
    if tips > Decimal::ZERO {
        issues.review(
            "schedule1a.tips",
            "wages",
            "Check that your tips qualify",
            "The deduction is for voluntary tips in an occupation on the Treasury list, which is at irs.gov/TippedOccupations.",
            "Schedule 1-A (2026), Part II",
        );
    }

    // Each part is filled out only by people who claim that deduction.
    let threshold = if joint { r.tips_overtime_threshold_joint } else { r.tips_overtime_threshold };
    if tips > Decimal::ZERO {
        f.set("5", "Tips on Forms W-2", tips, "Box 12, code TP");
        f.set("7", "Tips from self-employment", Decimal::ZERO, "Not supported");
        f.sum("8", "Total qualified tips", &["5", "7"]);
        f.set("9", "Tips, up to the maximum", f.get("8").min(r.tips_max), format!("The smaller of line 8 and {}", money(r.tips_max)));
        f.set("10", "Modified adjusted gross income", f.get("3"), "Line 3");
        f.set("11", "Phaseout starts at", threshold, "Set by law for your filing status");
        f.minus_floor("12", "Income over the start", "10", "11");
        f.count("13", "Thousands over, rounded down", steps(f.get("12")).try_into().unwrap_or(0), "Line 12 divided by $1,000");
        f.set("14", "Reduction", f.get("13") * r.tips_overtime_step, "$100 for each full $1,000");
        f.minus_floor("15", "Qualified tips deduction", "9", "14");
    }

    if overtime > Decimal::ZERO {
        f.set("17", "Overtime on Forms W-2", overtime, "Box 12, code TT");
        f.set("19", "Overtime on Forms 1099", Decimal::ZERO, "Not supported");
        f.sum("20", "Total qualified overtime", &["17", "19"]);
        let overtime_max = if joint { r.overtime_max_joint } else { r.overtime_max };
        f.set(
            "21",
            "Overtime, up to the maximum",
            f.get("20").min(overtime_max),
            format!("The smaller of line 20 and {}", money(overtime_max)),
        );
        f.set("22", "Modified adjusted gross income", f.get("3"), "Line 3");
        f.set("23", "Phaseout starts at", threshold, "Set by law for your filing status");
        f.minus_floor("24", "Income over the start", "22", "23");
        f.count("25", "Thousands over, rounded down", steps(f.get("24")).try_into().unwrap_or(0), "Line 24 divided by $1,000");
        f.set("26", "Reduction", f.get("25") * r.tips_overtime_step, "$100 for each full $1,000");
        f.minus_floor("27", "Qualified overtime deduction", "21", "26");
    }

    let mut car = Decimal::ZERO;
    let mut row = 0;
    let claimed: Decimal = facts.businesses.iter().map(|b| b.vehicle_interest.v()).sum();
    let split: Decimal = facts.car_loans.iter().map(|loan| loan.deducted_in_business.v()).sum();
    for (index, loan) in facts.car_loans.iter().enumerate() {
        let key = format!("car_loan.{index}");
        if loan.interest.is_blank() {
            issues.fix(
                &key,
                "car_loan",
                format!("Enter the interest you paid on car loan {}", index + 1),
                "Form 1098-VLI, box 1. Type 0 if you paid none in 2026.",
            );
            continue;
        }
        if loan.interest.v().is_zero() {
            continue;
        }
        let answers = [loan.new_vehicle, loan.us_assembled, loan.personal_use, loan.loan_after_2024, loan.lender_unrelated];
        if answers.iter().any(|answer| answer.unanswered()) || loan.vin.trim().len() != 17 {
            issues.fix(&key, "car_loan", format!("Finish the questions about car loan {}", index + 1), "The deduction needs the 17-character VIN and a new vehicle, assembled in the United States, for personal use, with a loan from 2025 or later that does not come from your family.");
            continue;
        }
        if answers.iter().any(|answer| answer.no()) {
            issues.note(&key, "car_loan", format!("Car loan {} does not qualify", index + 1), "The vehicle must be new to you as its first owner, assembled in the United States and for personal use. The loan must have started after 2024, and the lender cannot be a relative or a company or trust of your family.", "Schedule 1-A (2026), Part IV; section 163(h)(4)");
            continue;
        }
        let business = loan.deducted_in_business.v();
        if (claimed > Decimal::ZERO && loan.deducted_in_business.is_blank()) || business > loan.interest.v() || split > claimed {
            issues.fix(
                &format!("{key}.business"),
                "car_loan",
                format!("Enter the part of car loan {} that you deducted as a business cost", index + 1),
                "The same interest cannot be deducted twice. All loans together cannot have more than the car loan interest under Self-employment. Type 0 if it was another car.",
            );
        }
        f.text(&format!("28.{row}.vin"), "Vehicle identification number", loan.vin.trim().to_ascii_uppercase());
        f.set(&format!("28.{row}.business"), "Deducted on Schedule C", business, "Amount you entered");
        let personal = f.set(
            &format!("28.{row}.amount"),
            "Loan interest",
            pos(loan.interest.v() - business),
            if business.is_zero() { "Form 1098-VLI, box 1" } else { "Form 1098-VLI, box 1, minus the part on Schedule C" },
        );
        car += personal;
        row += 1;
    }
    if car > Decimal::ZERO {
        f.set("29", "Car loan interest", car, "Total of line 28");
        f.set(
            "30",
            "Interest, up to the maximum",
            car.min(r.car_loan_max),
            format!("The smaller of line 29 and {}", money(r.car_loan_max)),
        );
        f.set("31", "Modified adjusted gross income", f.get("3"), "Line 3");
        f.set(
            "32",
            "Phaseout starts at",
            if joint { r.car_loan_threshold_joint } else { r.car_loan_threshold },
            "Set by law for your filing status",
        );
        f.minus_floor("33", "Income over the start", "31", "32");
        f.count(
            "34",
            "Thousands over, rounded up",
            (f.get("33") / r.income_step).ceil().try_into().unwrap_or(0),
            "Line 33 divided by $1,000",
        );
        f.set("35", "Reduction", f.get("34") * r.car_loan_step, "$200 for each $1,000 or part of it");
        if f.minus_floor("36", "Car loan interest deduction", "30", "35") > Decimal::ZERO {
            issues.review("car_loan.check", "car_loan", "Check that your car loan qualifies", "It has to be your own loan, used to buy the car and secured by a first lien on it. Leases do not count, and neither does interest on debt from an older car that was rolled into the loan.", "Instructions for Schedule 1-A (Form 1040) 2026, Part IV");
        }
    }

    let you = !separate && people.you_65 && people.you_ssn;
    let spouse = joint && people.spouse_65 && people.spouse_ssn;
    if you || spouse {
        f.set("37", "Modified adjusted gross income", f.get("3"), "Line 3");
        f.set(
            "38",
            "Phaseout starts at",
            if joint { r.senior_threshold_joint } else { r.senior_threshold },
            "Set by law for your filing status",
        );
        f.minus_floor("39", "Income over the start", "37", "38");
        f.times("40", "6% of line 39", "39", r.senior_rate);
        f.set(
            "41",
            "Senior deduction for each person",
            pos(r.senior_amount - f.get("40")),
            format!("{} minus line 40", money(r.senior_amount)),
        );
        f.set(
            "42a",
            "Your senior deduction",
            if you { f.get("41") } else { Decimal::ZERO },
            if you {
                "Age 65 or older with a Social Security number"
            } else {
                "Not 65, no Social Security number valid for work, or a separate return"
            },
        );
        f.set(
            "42b",
            "Spouse's senior deduction",
            if spouse { f.get("41") } else { Decimal::ZERO },
            if spouse { "Age 65 or older with a Social Security number" } else { "Does not apply" },
        );
        f.sum("43", "Enhanced deduction for seniors", &["42a", "42b"]);
    }
    // Lines 4 and 16 print the number of each employer in a column of its own.
    for (index, w2) in facts.w2.iter().enumerate() {
        let used = |code: &str, line: &str| w2.code(code) > Decimal::ZERO && f.get(line) > Decimal::ZERO && counts(w2.owner.is_spouse());
        if (used("TP", "15") || used("TT", "27")) && w2.ein.chars().filter(char::is_ascii_digit).count() != 9 {
            issues.fix(
                &format!("w2.{index}.ein"),
                "wages",
                format!("Enter the employer number of {}", if w2.employer.trim().is_empty() { "this job" } else { w2.employer.trim() }),
                "Schedule 1-A lists the employer's nine-digit number next to your tips or overtime. It is in box b of Form W-2.",
            );
        }
    }
    let total = f.sum("44", "Total additional deductions", &["15", "27", "36", "43"]);
    if total > Decimal::ZERO {
        f.attach_because("You qualify for a tips, overtime, car loan or senior deduction");
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;
    use taxvault_core::{Amt, Box12, YesNo, W2};

    fn people() -> People {
        People { you_ssn: true, ..People::default() }
    }

    #[test]
    fn standard_deduction_for_a_dependent() {
        let mut facts = Return::default();
        facts.you.claimed_as_dependent = YesNo::Yes;
        let at = |earned: i64| standard(&facts, rules(), FilingStatus::Single, &people(), dollars(earned)).get("total");
        assert_eq!(at(0), dollars(1_350));
        assert_eq!(at(900), dollars(1_350));
        assert_eq!(at(5_000), dollars(5_450));
        assert_eq!(at(40_000), dollars(16_100));
    }

    #[test]
    fn older_and_blind_boxes() {
        let facts = Return::default();
        let both = People { you_65: true, you_blind: true, spouse_65: true, ..People::default() };
        assert_eq!(standard(&facts, rules(), FilingStatus::Single, &both, Decimal::ZERO).get("total"), dollars(20_200));
        assert_eq!(standard(&facts, rules(), FilingStatus::MarriedJoint, &both, Decimal::ZERO).get("total"), dollars(37_150));
    }

    fn salt(status: FilingStatus, agi: i64, paid: i64) -> Decimal {
        let mut issues = Issues::default();
        schedule_a(
            &Return::default(),
            rules(),
            status,
            &ItemizedInputs { agi: dollars(agi), state_income_tax: dollars(paid), gambling_winnings: Decimal::ZERO },
            &mut issues,
        )
        .get("5e")
    }

    #[test]
    fn state_tax_cap_shrinks_for_high_incomes() {
        assert_eq!(salt(FilingStatus::Single, 200_000, 60_000), dollars(40_400));
        // 40,400 - 30% x 45,000 = 26,900.
        assert_eq!(salt(FilingStatus::Single, 550_000, 60_000), dollars(26_900));
        assert_eq!(salt(FilingStatus::Single, 900_000, 60_000), dollars(10_000));
        assert_eq!(salt(FilingStatus::MarriedSeparate, 100_000, 60_000), dollars(20_200));
        assert_eq!(salt(FilingStatus::MarriedSeparate, 400_000, 60_000), dollars(5_000));
    }

    #[test]
    fn overtime_and_seniors_phase_out() {
        let mut facts = Return::default();
        facts.w2.push(W2 { box12: vec![Box12 { code: "TT".into(), amount: Amt::from(15_000) }], ..W2::default() });
        let mut issues = Issues::default();
        let senior = People { you_ssn: true, you_65: true, ..People::default() };
        let f = schedule_1a(&facts, rules(), FilingStatus::Single, &senior, &Wages::default(), dollars(152_500), &mut issues);
        assert_eq!(f.get("27"), dollars(12_300)); // 12,500 - 2 x 100
        assert_eq!(f.get("43"), dollars(1_350)); // 6,000 - 6% of 77,500
        let f = schedule_1a(&facts, rules(), FilingStatus::MarriedSeparate, &senior, &Wages::default(), dollars(50_000), &mut issues);
        assert_eq!(f.get("44"), Decimal::ZERO);
    }

    #[test]
    fn itemized_total_is_cut_above_the_top_bracket() {
        let mut a = Form::new("f1040sa", "", "", "");
        a.set("7", "", dollars(40_000), "");
        // 40,000 - 5.4% x min(40,000, 100,000)
        assert_eq!(finish_schedule_a(&mut a, rules(), FilingStatus::Single, dollars(740_600)), dollars(37_840));
    }
}
