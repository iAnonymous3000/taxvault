//! Credits, in the order the law applies them, and the two high-income taxes.

use std::cmp::Reverse;

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, round_dollar, CareProvider, DateYmd, FilingStatus, Return, StudentWho};

use crate::form::{percent, Form};
use crate::income::Income;
use crate::issues::Issues;
use crate::people::{claimed_by_other, head_and_still_married, People};
use crate::rules::Rules;
use crate::wages::Wages;

const SECTION: &str = "credits";

/// Earned income of each spouse, used by several credits.
#[derive(Clone, Copy, Debug, Default)]
pub struct Earned {
    pub you: Decimal,
    pub spouse: Decimal,
}

impl Earned {
    pub fn total(&self) -> Decimal {
        self.you + self.spouse
    }
}

/// Decimal on Form 2441, line 8. It falls in two stages, by one point for each step of income.
pub fn care_rate(rules: &Rules, agi: Decimal, joint: bool) -> Decimal {
    let r = &rules.federal.dependent_care;
    let points = |start: Decimal, step: Decimal| (pos(agi - start) / step).ceil() / dollars(100);
    let (start, step) = if joint { (r.second_start_joint, r.second_step_joint) } else { (r.second_start, r.second_step) };
    let first = (r.first_rate - points(r.first_start, r.first_step)).max(r.first_lowest);
    (first - points(start, step)).max(r.lowest_rate)
}

/// Someone whose care was paid for.
struct Cared {
    /// Number of the dependent.
    index: usize,
    name: String,
    expenses: Decimal,
    disabled: bool,
}

pub struct CareResult {
    pub form: Option<Form>,
    /// Form 1040, line 1e.
    pub taxable_benefits: Decimal,
    /// The credit is finished once AGI is known.
    pub allowed: bool,
}

/// Form 2441, Part III first, because taxable benefits are part of wages.
pub fn dependent_care(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    people: &People,
    wages: &Wages,
    earned: Earned,
    issues: &mut Issues,
) -> CareResult {
    let r = &rules.federal.dependent_care;
    let care = &facts.care;
    let joint = status == FilingStatus::MarriedJoint;
    let separate = status == FilingStatus::MarriedSeparate;
    let benefits = wages.dependent_care_benefits;
    // Someone who lived apart and kept up the home counts as unmarried for this form.
    let filing = &facts.filing;
    let apart = separate && filing.separated();
    let alone = filing.separated() && filing.paid_over_half_of_home.yes();
    let separated = separate && alone;
    if apart && filing.paid_over_half_of_home.unanswered() && !(care.people.is_empty() && benefits.is_zero()) {
        issues.fix(
            "care.home",
            "care",
            "Say whether you paid more than half the cost of keeping up your home",
            "If so, you count as unmarried for care costs, and you may be able to use head of household.",
        );
    }
    let year = rules.federal.meta.tax_year;
    let dob = |index: usize| facts.dependents[index].dob();
    let over_12 = |index: usize| dob(index).is_some_and(|day| day.age_at_year_end(year) > 12);
    let unable = |index: usize| facts.dependents[index].unable_to_self_care;
    let disabled = |index: usize| unable(index).yes() && over_12(index);
    // Being disabled for work is another test than being unable to care for oneself.
    let ask_about = |index: usize, issues: &mut Issues| {
        issues.fix(
            &format!("dependent.{index}.unable_to_self_care"),
            "dependents",
            format!("Say whether {} was unable to care for themselves", people.dependents[index].name),
            "Care for someone over 12 counts only for a person who cannot dress, wash or feed themselves, or who needs someone there all the time to stay safe. Being unable to work does not decide it. A second person who qualifies also raises the limit, even without costs.",
        );
    };
    let turned_13 =
        |index: usize| dob(index).filter(|day| day.year() + 13 == year).and_then(|day| DateYmd::new(year, day.month(), day.day()));
    let mut persons: Vec<Cared> = Vec::new();
    for (index, person) in care.people.iter().enumerate() {
        let Some(dependent) = person.dependent else {
            issues.fix(&format!("care.{index}.person"), "care", "Choose who the care was for", "Pick one of the dependents on this return. Care for a disabled spouse has income rules of its own, and TaxVault does not cover it.");
            continue;
        };
        match people.dependents.get(dependent) {
            Some(d) if d.care_person => {
                // Two entries for one child, such as two providers, are still one person.
                if let Some(same) = persons.iter_mut().find(|cared| cared.index == dependent) {
                    same.expenses += person.expenses.v();
                    continue;
                }
                persons.push(Cared { index: dependent, name: d.name.clone(), expenses: person.expenses.v(), disabled: disabled(dependent) });
                let birthday = turned_13(dependent);
                if let Some(day) = birthday.filter(|_| person.expenses.v() > Decimal::ZERO && !disabled(dependent)) {
                    issues.review(
                        &format!("care.{index}.turned_13"),
                        "care",
                        format!("Count only care for {} before {}", d.name, day.us()),
                        "From the 13th birthday on, care no longer counts unless the child cannot care for themselves. TaxVault uses the whole amount you entered.",
                        "Instructions for Form 2441 (2026), Qualifying Person(s)",
                    );
                }
            }
            Some(d) if d.care_if_unable && unable(dependent).unanswered() => ask_about(dependent, issues),
            Some(d) => issues.fix(&format!("care.{index}.person"), "care", format!("{} does not qualify for the care credit", d.name), "The person has to be your dependent child under 13, or a dependent who cannot care for themselves, who lived with you for more than half the year."),
            None => issues.fix(&format!("care.{index}.person"), "care", "Choose who the care was for", "Pick one of the dependents on this return."),
        }
    }
    if care.people.iter().any(|person| person.expenses.is_blank()) {
        issues.fix(
            "care.expenses",
            "care",
            "Enter the cost of care for each person",
            "Form 2441, lines 2 and 16. Enter the whole cost, also what your employer or a dependent care account paid. Type 0 only for someone whose care cost nothing.",
        );
    }
    let expenses: Decimal = persons.iter().map(|cared| cared.expenses).sum();
    if expenses.is_zero() && benefits.is_zero() {
        return CareResult { form: None, taxable_benefits: Decimal::ZERO, allowed: false };
    }
    for d in people.dependents.iter().filter(|d| d.care_if_unable && facts.dependents[d.index].disabled && over_12(d.index)) {
        // Anyone on the list who does not count so far was asked about above.
        let listed = !d.care_person && care.people.iter().any(|person| person.dependent == Some(d.index));
        if unable(d.index).unanswered() && !listed {
            ask_about(d.index, issues);
        }
    }
    // Two people double the limit, even when only one of them had costs. The others are listed with 0.
    for d in people.dependents.iter().filter(|d| d.care_person) {
        if persons.iter().all(|cared| cared.index != d.index) {
            persons.push(Cared { index: d.index, name: d.name.clone(), expenses: Decimal::ZERO, disabled: disabled(d.index) });
        }
    }
    // The form has room for three. The largest amounts go on it and the rest on a page of their own.
    let mut providers: Vec<&CareProvider> = care.providers.iter().collect();
    if providers.len() > 3 {
        providers.sort_by_key(|provider| Reverse(provider.amount.v()));
    }
    if persons.len() > 3 {
        persons.sort_by_key(|cared| Reverse(cared.expenses));
    }
    if care.providers.is_empty()
        || care.providers.iter().any(|p| {
            [&p.name, &p.address, &p.city, &p.state, &p.zip].iter().any(|part| part.trim().is_empty())
                || p.household_employee.unanswered()
                || p.related.unanswered()
                || p.amount.is_blank()
        })
    {
        issues.fix("care.providers", "care", "Finish the list of care providers", "Form 2441 needs each provider's name, address and amount paid. The two questions decide whether the cost counts. You will type their taxpayer number on the last step.");
    } else if care.providers.iter().map(|p| p.amount.v()).sum::<Decimal>() + Decimal::ONE < expenses {
        // A dollar of slack for costs that were split between children by hand.
        issues.fix("care.unpaid", "care", "The cost of care is more than the providers got", "Line 1 of Form 2441 shows what each provider was paid, and line 2 the part that counts for each person. The second total cannot be higher. Check both lists.");
    }
    for (index, provider) in care.providers.iter().enumerate().filter(|(_, provider)| provider.related.yes()) {
        issues.fix(
            &format!("care.{index}.related"),
            "care",
            format!("Money paid to {} does not count", if provider.name.trim().is_empty() { "this provider" } else { provider.name.trim() }),
            "Care by your spouse, the child's parent, your dependent or your own child under 19 brings no credit. Neither does a center for more than six people that breaks state or local rules. Remove this provider, and take the cost out for the person cared for.",
        );
    }
    if care.providers.iter().any(|p| p.household_employee.yes()) {
        issues.unsupported(
            "care.household",
            "care",
            "A household employee brings employer taxes",
            "If you paid a nanny or sitter more than the yearly limit, Schedule H is required.",
            "Use a preparer or full tax software that includes Schedule H.",
        );
    }
    if care.paid_last_year_expenses.unanswered() {
        issues.fix("care.last_year_open", "care", "Say whether you paid in 2026 for care given in 2025", "It can add to the credit.");
    }
    if care.paid_last_year_expenses.yes() {
        issues.opportunity(
            "care.last_year",
            "care",
            "Care from 2025 that you paid in 2026 may add credit",
            "Worksheet A in the Form 2441 instructions covers it. TaxVault leaves it out.",
            "Instructions for Form 2441, line 9b",
        );
    }

    // Months as a full-time student or disabled count as some earnings, for one spouse at a time.
    // They only matter for someone who earned less than the costs that count.
    let max = if persons.len() > 1 { r.two_people } else { r.one_person };
    let exclusion = if separate && !separated { r.benefit_exclusion_separate } else { r.benefit_exclusion };
    let needed = expenses.min(max).max(benefits.min(expenses).min(exclusion));
    let two = joint || (separate && !separated);
    if separate && !separated && benefits > Decimal::ZERO && care.spouse_earned.is_blank() {
        issues.fix("care.spouse_earned", "care", "Enter what your spouse earned in 2026", "On a separate return, care money from an employer is tax-free only up to the lower of your earnings and your spouse's. Type 0 if your spouse earned nothing.");
    }
    let each = if persons.len() > 1 { r.student_month_two } else { r.student_month };
    let own = [earned.you, if joint { earned.spouse } else { care.spouse_earned.v() }];
    let short = [own[0] < needed, two && own[1] < needed];
    let answers = [care.your_student_months, care.spouse_student_months];
    // Study takes five months to count, and a disability counts from the first one.
    let few = answers.map(|given| given.is_some_and(|given| (1..5).contains(&given)));
    let disability = [care.your_disability, care.spouse_disability];
    let months =
        [0, 1].map(|index| if short[index] && (!few[index] || disability[index].yes()) { answers[index].unwrap_or(0).min(12) } else { 0 });
    let during = [&care.your_student_earnings, &care.spouse_student_earnings];
    // The amount for a month replaces lower earnings in that month and leaves higher ones alone.
    let low_answers = [care.your_low_months, care.spouse_low_months];
    let low =
        [0, 1].map(|index| if own[index] > Decimal::ZERO { low_answers[index].unwrap_or(0).min(months[index]) } else { months[index] });
    for (index, code, title) in [
        (0, "you", "Say how many months you were a full-time student or disabled"),
        (1, "spouse", "Say how many months your spouse was a full-time student or disabled"),
    ] {
        if !short[index] {
            continue;
        }
        if answers[index].is_none() {
            issues.fix(
                &format!("care.months.{code}"),
                "care",
                title,
                "Care only counts up to the lower of your earnings, and each of these months counts as some earnings. Type 0 if there were none.",
            );
        } else if few[index] && disability[index].unanswered() {
            issues.fix(
                &format!("care.disability.{code}"),
                "care",
                if index == 0 { "Say whether those months were a disability" } else { "Say whether your spouse's months were a disability" },
                "Full-time study counts as earnings only for someone who studied in 5 or more months of 2026. A disability counts from the first month.",
            );
        } else if months[index] > 0 && own[index] > Decimal::ZERO {
            let inside = during[index].v();
            if low_answers[index].is_none() {
                issues.fix(
                    &format!("care.low.{code}"),
                    "care",
                    format!(
                        "Say in how many of those months {} earned less than {}",
                        if index == 0 { "you" } else { "your spouse" },
                        money(each)
                    ),
                    format!(
                        "Each of them counts as {} of earnings. A month with more counts with what was earned. Type 0 if there was none.",
                        money(each)
                    ),
                );
            } else if low[index] > 0 && during[index].is_blank() {
                issues.fix(
                    &format!("care.during.{code}"),
                    "care",
                    if index == 0 { "Enter what you earned in the months with low earnings" } else { "Enter what your spouse earned in the months with low earnings" },
                    "Earnings from the other months count on top of the student or disability amount. Type 0 if everything was earned in the other months.",
                );
            } else if low_answers[index].is_some_and(|given| given > months[index])
                || (low[index] > 0 && inside >= each * Decimal::from(low[index]))
                || own[index] - inside < each * Decimal::from(months[index] - low[index])
            {
                issues.fix(
                    &format!("care.low_fit.{code}"),
                    "care",
                    if index == 0 { "Check your months with low earnings" } else { "Check your spouse's months with low earnings" },
                    format!("The numbers do not fit together. Every month with low earnings brought less than {limit}, and each of the other months as a student or disabled at least {limit}. The earnings to enter are only those from the low months.", limit = money(each)),
                );
            }
        }
    }
    let shared = if low[0] > 0 && low[1] > 0 {
        if care.both_student_months.is_none() {
            issues.fix(
                "care.months.both",
                "care",
                "Say how many of those months were the same for both of you",
                "In one month, only one of you can count as earning the student or disability amount.",
            );
        }
        care.both_student_months.unwrap_or(0).min(low[0]).min(low[1])
    } else {
        0
    };
    let counted = |index: usize, given: u8| {
        if given == 0 {
            return own[index];
        }
        let inside = during[index].v().min(own[index]);
        own[index] - inside + inside.max(each * Decimal::from(given))
    };
    let split = |yours: u8| [counted(0, low[0] - shared + yours), counted(1, low[1] - yours)];
    let best = (0..=shared).map(split).max_by_key(|pair| pair[0].min(pair[1])).unwrap_or(own);
    let you = best[0];
    let spouse = if two { best[1] } else { you };
    // Which of the shared months the low earnings fell in is not known, so the least they can bring counts.
    if shared > 0
        && you.min(spouse) < needed
        && [0, 1].iter().any(|index| own[*index] > Decimal::ZERO && during[*index].v() > Decimal::ZERO)
    {
        issues.review(
            "care.both_low",
            "care",
            "The care credit can be a little higher",
            "Both of you were students or disabled in the same months and earned something then. TaxVault counts the least that these months can bring. Work out each month with the Form 2441 instructions if you want the exact amount.",
            "Instructions for Form 2441 (2026), Student or Disabled",
        );
    }

    let mut f = Form::new("f2441", "Form 2441", "Child and Dependent Care Expenses", "21");
    let used_deemed = you > own[0] || (two && spouse > own[1]);
    f.check("A", "Separate return, treated as unmarried", separated);
    f.check("B", "Deemed income used", used_deemed);
    f.check("many_providers", "More than three care providers", providers.len() > 3);
    f.check("many_people", "More than three qualifying persons", persons.len() > 3);
    for (index, provider) in providers.iter().enumerate() {
        let number = care.providers.iter().position(|entry| std::ptr::eq(entry, *provider)).unwrap_or(index);
        f.text(&format!("1a.{index}"), "Provider", provider.name.trim());
        f.text(&format!("1a.{index}.index"), "Provider number", number.to_string());
        f.text(&format!("1b.{index}.street"), "Street", provider.address.trim());
        f.text(&format!("1b.{index}.city"), "City", provider.city.trim());
        f.text(&format!("1b.{index}.state"), "State", provider.state.trim());
        f.text(&format!("1b.{index}.zip"), "ZIP", provider.zip.trim());
        f.check(&format!("1d.{index}_no"), "Not a household employee", provider.household_employee.no());
        f.set(&format!("1e.{index}"), "Amount paid", provider.amount.v(), "Amount you entered");
    }
    f.check("benefits_yes", "Received dependent care benefits", benefits > Decimal::ZERO);
    f.check("benefits_no", "No dependent care benefits", benefits.is_zero());

    let mut line3 = expenses.min(max);
    let mut taxable = Decimal::ZERO;
    if benefits > Decimal::ZERO {
        f.set("12", "Dependent care benefits", benefits, "Form W-2, box 10");
        f.set("15", "Benefits to account for", benefits, "Line 12 (no carryover or forfeited amounts)");
        f.set("16", "Qualified expenses", expenses, "Care you paid for in 2026");
        f.smaller("17", "Smaller of line 15 or line 16", "15", "16");
        f.set(
            "18",
            "Your earned income",
            you,
            if used_deemed { "Wages and self-employment, or the student amount" } else { "Wages and self-employment" },
        );
        f.set("19", "Spouse's earned income, or line 18", spouse, if two { "Your spouse's earned income" } else { "Line 18" });
        f.set(
            "20",
            "Smallest of lines 17, 18 and 19",
            pos(f.get("17").min(f.get("18")).min(f.get("19"))),
            "Benefits cannot be more than either spouse earned",
        );
        f.set("21", "Most that can be tax-free", exclusion, "Set by law for your filing status");
        f.check("22_no", "No benefits from your own business", true);
        f.set("22", "Benefits from your own business", Decimal::ZERO, "None");
        f.minus("23", "Benefits from an employer", "15", "22");
        f.set("24", "Deductible benefits", Decimal::ZERO, "None");
        f.smaller("25", "Tax-free benefits", "20", "21");
        taxable = f.minus_floor("26", "Taxable benefits", "23", "25");
        if taxable > Decimal::ZERO {
            issues.review(
                "care.benefits_taxed",
                "care",
                format!("{} of your dependent care benefits is taxed as pay", money(taxable)),
                format!("Box 10 stays tax-free only up to what the care cost, up to {} a year, and up to the earnings of the one of you who earned less. You entered {} as the cost. It has to be the whole cost, also what your employer or a dependent care account paid.", money(exclusion), money(expenses)),
                "Instructions for Form 2441 (2026), lines 16 to 26",
            );
        }
        f.set("27", "Expense limit", max, format!("{} qualifying person(s)", persons.len()));
        f.sum("28", "Benefits already used", &["24", "25"]);
        f.minus_floor("29", "Expenses left for the credit", "27", "28");
        f.set("30", "Expenses not paid with benefits", pos(expenses - f.get("28")), "Your expenses minus line 28");
        line3 = f.smaller("31", "Expenses for the credit", "29", "30");
        issues.review(
            "care.benefits",
            "care",
            "Check the dependent care account balance",
            "TaxVault assumes that you used the whole amount in box 10, that none of it came from your own business, and that your employer's plan allows the full 2026 limit. If you forfeited money or carried it over, lines 13 and 14 change. If your plan kept a lower limit, or the employer already added part of box 10 to box 1, enter only what is left.",
            "Form 2441 (2026), Part III",
        );
        f.attach_because("You received dependent care benefits");
    }
    let reduced = |amount: Decimal| {
        if benefits > Decimal::ZERO && expenses > Decimal::ZERO {
            amount * f.get("30") / expenses
        } else {
            amount
        }
    };
    if expenses > Decimal::ZERO {
        issues.review(
            "care.check",
            "care",
            "Check what is in the cost of care",
            "It counts only for hours when you worked or looked for work, and on a joint return when both of you did. A full-time student, or a spouse who cannot care for themselves, counts as working. Kindergarten and higher grades, summer school, tutoring and overnight camps do not count. Day camps and care before and after school do.",
            "Instructions for Form 2441 (2026), Qualified Expenses",
        );
    }
    let columns: Vec<Decimal> = persons.iter().map(|cared| reduced(cared.expenses)).collect();
    for (index, cared) in persons.iter().enumerate() {
        f.text(&format!("2a.{index}"), "Person cared for", cared.name.clone());
        f.text(&format!("2a.{index}.index"), "Dependent number", cared.index.to_string());
        f.check(&format!("2c.{index}"), "Over age 12 and disabled", cared.disabled);
        f.set(&format!("2d.{index}"), "Expenses", columns[index], "Care you paid for this person");
    }
    f.set("3", "Expenses that count", line3, format!("Up to {} for {} person(s), after benefits", money(max), persons.len()));
    f.set("4", "Your earned income", you, "Wages and self-employment");
    f.set("5", "Spouse's earned income, or line 4", spouse, if two { "Your spouse's earned income" } else { "Line 4" });
    let earned_limit =
        f.set("6", "Smallest of lines 3, 4 and 5", pos(line3.min(you).min(spouse)), "The credit needs earned income from both spouses");
    let mut allowed = earned_limit > Decimal::ZERO;
    if allowed && (separate || filing.head_with_nonresident_spouse()) && !alone {
        allowed = false;
        issues.note(
            "care.separate",
            "care",
            "No care credit without a joint return",
            "Married people have to file jointly for it. The exception is for spouses who lived apart for the last six months of 2026, when you paid more than half the cost of the home where the person cared for lived.",
            "Instructions for Form 2441 (2026), Married Persons Filing Separately; Publication 503",
        );
    }
    CareResult { form: Some(f), taxable_benefits: taxable, allowed }
}

/// Form 2441, lines 7 to 11, once AGI and the tax limit are known.
pub fn finish_care(rules: &Rules, care: &mut CareResult, agi: Decimal, joint: bool, tax_limit: Decimal) -> Decimal {
    let Some(f) = care.form.as_mut() else {
        return Decimal::ZERO;
    };
    if !care.allowed {
        return Decimal::ZERO;
    }
    f.set("7", "Adjusted gross income", agi, "Form 1040, line 11a");
    let rate = care_rate(rules, agi, joint);
    f.ratio("8", "Credit rate", rate, format!("{} at this income, from the table in the instructions", percent(rate)));
    f.set("9a", "Line 6 times line 8", f.get("6") * rate, "Expenses times the credit rate");
    f.set("9b", "2025 expenses paid in 2026", Decimal::ZERO, "Not supported");
    f.sum("9c", "Credit before the tax limit", &["9a", "9b"]);
    f.set("10", "Tax limit", pos(tax_limit), "Form 1040 line 18 minus the foreign tax credit");
    let credit = f.smaller("11", "Child and dependent care credit", "9c", "10");
    if credit > Decimal::ZERO {
        f.attach_because("You paid for care so you could work");
    }
    credit
}

pub struct EducationResult {
    pub form: Option<Form>,
    pub refundable: Decimal,
    pub nonrefundable_aotc: Decimal,
    lifetime: Decimal,
}

/// One student and the entries for their schools.
struct Student {
    /// "you", "spouse" or the number of the dependent.
    who: String,
    name: String,
    ssn: bool,
    schools: Vec<usize>,
}

/// Form 8863 up to the tax limit.
pub fn education(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    people: &People,
    agi: Decimal,
    issues: &mut Issues,
) -> EducationResult {
    let none = EducationResult { form: None, refundable: Decimal::ZERO, nonrefundable_aotc: Decimal::ZERO, lifetime: Decimal::ZERO };
    if facts.education.is_empty() {
        return none;
    }
    let r = &rules.federal.education_credits;
    let joint = status == FilingStatus::MarriedJoint;
    let blocked = if status == FilingStatus::MarriedSeparate {
        Some("Married people have to file jointly to claim education credits.")
    } else if facts.filing.head_with_nonresident_spouse() {
        Some("Your spouse was a nonresident, and you two did not choose to be treated as residents on a joint return.")
    } else if claimed_by_other(facts, issues) {
        Some("Someone who is claimed as a dependent cannot claim them. The person who claims you may be able to.")
    } else if !(people.you_ssn || (joint && people.spouse_ssn)) {
        Some("From 2026 the credits need a Social Security number that is valid for work.")
    } else {
        None
    };
    if let Some(reason) = blocked {
        issues.note("education.blocked", "education", "No education credit on this return", reason, "Form 8863 (2026) and instructions");
        return none;
    }
    // A student can have two schools, with a Form 1098-T from each. The limits are for the student.
    let mut students: Vec<Student> = Vec::new();
    for (index, e) in facts.education.iter().enumerate() {
        let mut fix = |title: &str| {
            issues.fix(
                &format!("education.{index}.student"),
                "education",
                title,
                "Only you, your spouse on a joint return, or a dependent you claim can be the student.",
            );
        };
        // One of the two on a joint return needs the number, and it need not be the student.
        let (who, name, ssn) = match e.who {
            StudentWho::You => ("you".to_string(), facts.you.name(), true),
            StudentWho::Spouse if joint => ("spouse".to_string(), facts.spouse.name(), true),
            StudentWho::Dependent => match e.dependent.and_then(|d| people.dependents.get(d)) {
                Some(d) if d.claimable => {
                    (d.index.to_string(), d.name.clone(), facts.dependents[d.index].number_kind == taxvault_core::NumberKind::SsnWork)
                }
                _ => {
                    fix("Choose a student who is a dependent on this return");
                    continue;
                }
            },
            _ => {
                fix("Choose who the student was");
                continue;
            }
        };
        match students.iter_mut().find(|student| student.who == who) {
            Some(student) => student.schools.push(index),
            None => students.push(Student { who, name, ssn, schools: vec![index] }),
        }
    }
    let end = if joint { r.phaseout_end_joint } else { r.phaseout_end };
    let width = if joint { r.phaseout_range_joint } else { r.phaseout_range };
    let share = (pos(end - agi) / width).min(Decimal::ONE).round_dp(3);
    let mut f = Form::new("f8863", "Form 8863", "Education Credits", "50");
    let (mut aotc_total, mut llc_total) = (Decimal::ZERO, Decimal::ZERO);
    let mut row = 0;
    for Student { who, name, ssn, schools } in &students {
        let key = |code: &str| format!("education.{}.{code}", schools[0]);
        if !ssn {
            issues.note(
                &key("ssn"),
                "education",
                format!("{name} does not have the number this credit needs"),
                "A dependent who studied needs a Social Security number that is valid for work.",
                "Form 8863 (2026)",
            );
            continue;
        }
        if schools.len() > 2 {
            issues.unsupported(
                &key("schools"),
                "education",
                format!("{name} has more than two schools"),
                "A third school needs an extra page of Form 8863.",
                "Use full tax software.",
            );
            continue;
        }
        // The first entry holds the answers about the student.
        let e = &facts.education[schools[0]];
        let about = [e.aotc_claimed_four_years, e.at_least_half_time, e.finished_four_years, e.felony];
        let mut open = about.iter().any(|answer| answer.unanswered()).then_some(schools[0]);
        for index in schools {
            let school = &facts.education[*index];
            if school.got_1098t.unanswered()
                || school.got_1098t_last_year_box7.unanswered()
                || school.qualified_expenses.is_blank()
                || school.school.trim().is_empty()
            {
                open = open.or(Some(*index));
            }
        }
        if let Some(index) = open {
            issues.fix(
                &format!("education.{index}.answers"),
                "education",
                format!("Finish the education questions for {name}"),
                "They decide between the American Opportunity Credit and the Lifetime Learning Credit.",
            );
            continue;
        }
        let aotc = e.aotc_claimed_four_years.no() && e.at_least_half_time.yes() && e.finished_four_years.no() && e.felony.no();
        f.text(&format!("20.{row}"), "Student", name.clone());
        f.text(&format!("20.{row}.index"), "Student number", who.clone());
        let (mut expenses, mut books) = (Decimal::ZERO, Decimal::ZERO);
        for (index, column) in schools.iter().zip(["22a", "22b"]) {
            let school = &facts.education[*index];
            let key = |code: &str| format!("education.{index}.{code}");
            expenses += school.qualified_expenses.v();
            books += school.books.v();
            f.text(&format!("{column}.{row}.name"), "School", school.school.trim());
            f.text(&format!("{column}.{row}.address"), "School address", school.school_address.trim());
            f.text(&format!("{column}.{row}.ein"), "School number", school.school_ein.trim());
            for (id, about, answer) in [
                ("2", "Form 1098-T for 2026", school.got_1098t),
                ("3", "2025 Form 1098-T with box 7 checked", school.got_1098t_last_year_box7),
            ] {
                f.check(&format!("{column}{id}.{row}_yes"), about, answer.yes());
                f.check(&format!("{column}{id}.{row}_no"), &format!("No {about}"), answer.no());
            }
            if school.got_1098t.no() {
                issues.review(&key("1098t"), "education", format!("No Form 1098-T for {name}"), "The credit normally needs Form 1098-T. There are exceptions, for example when the school does not have to send one and you can prove payment.", "Instructions for Form 8863");
            }
            if school.school_address.trim().is_empty() {
                issues.fix(
                    &key("address"),
                    "education",
                    format!("Enter the school's address for {name}"),
                    "Form 8863, line 22, asks for it. It is on Form 1098-T.",
                );
            }
            let needs_ein = aotc || school.got_1098t.yes() || school.got_1098t_last_year_box7.yes();
            if needs_ein && school.school_ein.trim().is_empty() {
                issues.fix(
                    &key("ein"),
                    "education",
                    format!("Enter the school's EIN for {name}"),
                    "It is on Form 1098-T. The American Opportunity Credit is refused without it.",
                );
            }
        }
        f.check(&format!("23.{row}_yes"), "Credit already claimed for 4 years", e.aotc_claimed_four_years.yes());
        f.check(&format!("23.{row}_no"), "Credit not claimed for 4 years", e.aotc_claimed_four_years.no());
        if e.aotc_claimed_four_years.no() {
            f.check(&format!("24.{row}_yes"), "At least half-time", e.at_least_half_time.yes());
            f.check(&format!("24.{row}_no"), "Not half-time", e.at_least_half_time.no());
            if e.at_least_half_time.yes() {
                f.check(&format!("25.{row}_yes"), "First four years finished before 2026", e.finished_four_years.yes());
                f.check(&format!("25.{row}_no"), "First four years not finished", e.finished_four_years.no());
                if e.finished_four_years.no() {
                    f.check(&format!("26.{row}_yes"), "Drug felony", e.felony.yes());
                    f.check(&format!("26.{row}_no"), "No drug felony", e.felony.no());
                }
            }
        }
        if aotc {
            let most = r.opportunity_expenses;
            if expenses + books < most && !share.is_zero() {
                let taxed = if who.parse::<usize>().is_ok() {
                    "That part becomes income of the student, often without any tax."
                } else {
                    "That part becomes income on this return. Enter it under Other income as a scholarship."
                };
                issues.opportunity(
                    &key("aid"),
                    "education",
                    format!("A grant or scholarship may be lowering the credit for {name}"),
                    format!("The costs that count are {}, and this credit looks at up to {}. If a Pell grant or scholarship paid the tuition and its terms also allow living costs, the student can choose to count part of it as spent on room and food. The same amount of tuition then counts here. {taxed}", money(expenses + books), money(most)),
                    "Instructions for Form 8863 (2026), Coordination with Pell grants and other scholarships",
                );
            }
            let line27 = f.set(
                &format!("27.{row}"),
                "Qualified expenses, up to $4,000",
                (expenses + books).min(most),
                "Tuition, fees and course books, minus tax-free help",
            );
            let line28 = f.set(&format!("28.{row}"), "Over $2,000", pos(line27 - r.opportunity_full), "Line 27 minus $2,000");
            let line29 = f.set(&format!("29.{row}"), "25% of line 28", line28 * r.opportunity_rate, "Line 28 times 25%");
            aotc_total += f.set(
                &format!("30.{row}"),
                "American Opportunity Credit",
                if line28.is_zero() { line27 } else { r.opportunity_full + line29 },
                "100% of the first $2,000 and 25% of the next $2,000",
            );
        } else {
            llc_total +=
                f.set(&format!("31.{row}"), "Lifetime Learning expenses", expenses, "Tuition and required fees, minus tax-free help");
        }
        row += 1;
    }
    if row == 0 {
        return none;
    }
    let phase = |f: &mut Form, ids: [&str; 5]| {
        f.set(ids[0], "Income where the credit ends", end, "Set by law for your filing status");
        f.set(ids[1], "Adjusted gross income", agi, "Form 1040, line 11a");
        f.minus_floor(ids[2], "Room under the limit", ids[0], ids[1]);
        f.set(ids[3], "Phaseout range", width, "Set by law for your filing status");
        f.ratio(ids[4], "Share of the credit allowed", share, "Room under the limit divided by the range, at most 1");
    };
    f.set("1", "American Opportunity Credit before limits", aotc_total, "Total of line 30 for every student");
    if aotc_total > Decimal::ZERO {
        phase(&mut f, ["2", "3", "4", "5", "6"]);
        f.set("7", "After the income limit", aotc_total * share, "Line 1 times line 6");
        // Students under 24 who are supported by parents cannot get the refundable part.
        let young = !joint && crate::people::young(facts, people, issues);
        let blocked = young && !facts.filing.kiddie_exempt.yes();
        if young && facts.filing.kiddie_exempt.unanswered() {
            issues.fix(
                "education.support",
                "education",
                "Answer the question about your own support",
                "Students under 24 whose parents support them cannot get the refundable part of the American Opportunity Credit.",
            );
        }
        f.check("7_box", "Refundable part not allowed", blocked);
        f.set(
            "8",
            "Refundable part",
            if blocked { Decimal::ZERO } else { f.get("7") * r.refundable_rate },
            if blocked { "Not allowed for a student under 24 supported by parents" } else { "40% of line 7" },
        );
    }
    f.minus("9", "Nonrefundable American Opportunity Credit", "7", "8");
    f.set("10", "Lifetime Learning expenses", llc_total, "Total of line 31 for every student");
    if llc_total > Decimal::ZERO {
        f.set("11", "Up to $10,000", llc_total.min(r.lifetime_expenses), "The smaller of line 10 and $10,000");
        f.times("12", "20% of line 11", "11", r.lifetime_rate);
        phase(&mut f, ["13", "14", "15", "16", "17"]);
        f.set("18", "After the income limit", f.get("12") * share, "Line 12 times line 17");
    } else {
        f.set("18", "Lifetime Learning Credit", Decimal::ZERO, "No Lifetime Learning expenses");
    }
    if aotc_total + llc_total > Decimal::ZERO && share.is_zero() {
        issues.note(
            "education.income",
            "education",
            "Your income is too high for an education credit",
            format!("The credits end at {} of income.", money(end)),
            "Form 8863 (2026)",
        );
        return none;
    }
    issues.review(
        "education.check",
        "education",
        "Check your education expenses",
        "Subtract scholarships, grants and money from a 529 plan first. The same dollars cannot be used twice. A grant that you count as spent on living costs instead is income of the student.",
        "Publication 970",
    );
    EducationResult { refundable: f.get("8"), nonrefundable_aotc: f.get("9"), lifetime: f.get("18"), form: Some(f) }
}

pub fn finish_education(e: &mut EducationResult, tax_limit: Decimal) -> Decimal {
    let Some(f) = e.form.as_mut() else {
        return Decimal::ZERO;
    };
    let credit = f.set(
        "19",
        "Nonrefundable education credits",
        (e.lifetime + e.nonrefundable_aotc).min(pos(tax_limit)),
        "Lines 9 and 18, up to the tax left after the credits above",
    );
    if credit + e.refundable > Decimal::ZERO {
        f.attach_because("You claim an education credit");
    }
    credit
}

/// Someone who was once refused one of these credits has to ask for it back on Form 8862.
pub fn denied_before(facts: &Return, credits: Decimal, issues: &mut Issues) {
    if credits <= Decimal::ZERO {
        return;
    }
    if facts.choices.credit_denied.unanswered() {
        issues.fix(
            "credits.denied",
            SECTION,
            "Say whether the IRS ever denied you one of these credits",
            "This return claims a credit for children, the earned income credit or the American Opportunity Credit. After a denial, the IRS refuses it again unless Form 8862 is attached.",
        );
    }
    if facts.choices.credit_denied.yes() {
        issues.unsupported(
            "credits.form_8862",
            SECTION,
            "Form 8862 has to be attached",
            "TaxVault does not prepare it. A credit denied for careless or false claims can also be blocked for 2 or 10 years.",
            "Use a preparer or full tax software.",
        );
    }
}

/// Form 8880, the saver's credit.
#[allow(clippy::too_many_arguments)]
pub fn savers(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    people: &People,
    wages: &Wages,
    agi: Decimal,
    tax_limit: Decimal,
    withdrawn_this_year: Decimal,
    issues: &mut Issues,
) -> (Decimal, Option<Form>) {
    let r = &rules.federal.savers_credit;
    let joint = status == FilingStatus::MarriedJoint;
    let a = &facts.adjustments;
    let accounts = [a.ira_you.v() + a.roth_you.v() + a.able_you.v(), a.ira_spouse.v() + a.roth_spouse.v() + a.able_spouse.v()];
    let at_work = [wages.you.deferrals + a.after_tax_you.v(), wages.spouse.deferrals + a.after_tax_spouse.v()];
    let you_total = accounts[0] + at_work[0];
    let spouse_total = if joint { accounts[1] + at_work[1] } else { Decimal::ZERO };
    if agi > r.tenth.joint_return_only(status) || tax_limit <= Decimal::ZERO {
        return (Decimal::ZERO, None);
    }
    // Someone who turns 18 on January 1, 2027 has a birth year of 2009 and is too young.
    let mut counted = |person: &taxvault_core::Person, who: &str, age: Option<i32>, total: Decimal| {
        let grown = total > Decimal::ZERO && age.is_some_and(|age| age >= 18) && !claimed_by_other(facts, issues);
        if grown && !crate::people::full_time_student(person, who, issues) {
            total
        } else {
            Decimal::ZERO
        }
    };
    let you = counted(&facts.you, "you", people.your_legal_age, you_total);
    let spouse = counted(&facts.spouse, "spouse", people.spouse_legal_age, spouse_total);
    if you + spouse <= Decimal::ZERO {
        return (Decimal::ZERO, None);
    }
    let rate = if agi <= r.half.joint_return_only(status) {
        r.rates[0]
    } else if agi <= r.fifth.joint_return_only(status) {
        r.rates[1]
    } else {
        r.rates[2]
    };
    let withdrawals = if a.recent_distributions.is_blank() { withdrawn_this_year } else { a.recent_distributions.v() };
    // Both people's withdrawals lower both columns, except in the column of the other person for a
    // year without a joint return.
    let apart = if joint && withdrawals > Decimal::ZERO { withdrawn_apart(a, withdrawals, issues) } else { [Decimal::ZERO; 2] };
    let mut f = Form::new("f8880", "Form 8880", "Credit for Qualified Retirement Savings Contributions", "54");
    let sums = [("a", accounts[0], at_work[0], you, apart[1]), ("b", accounts[1], at_work[1], spouse, apart[0])];
    for (column, ira, deferral, counted, not_shared) in sums {
        if column == "b" && !joint {
            continue;
        }
        let zero = counted.is_zero();
        f.set(
            &format!("1{column}"),
            "IRA contributions",
            if zero { Decimal::ZERO } else { ira },
            "Traditional and Roth, and your own ABLE account",
        );
        f.set(
            &format!("2{column}"),
            "Workplace plan contributions",
            if zero { Decimal::ZERO } else { deferral },
            "Form W-2, box 12, codes D, E, F, G, S, AA, BB and EE, and voluntary after-tax money",
        );
        f.sum(&format!("3{column}"), "Total contributions", &[&format!("1{column}"), &format!("2{column}")]);
        f.set(
            &format!("4{column}"),
            "Recent withdrawals",
            pos(withdrawals - not_shared),
            "Taken after 2023 and before the due date of this return",
        );
        f.minus_floor(&format!("5{column}"), "Contributions minus withdrawals", &format!("3{column}"), &format!("4{column}"));
        f.set(&format!("6{column}"), "Up to $2,000", f.get(&format!("5{column}")).min(r.contribution_cap), "Limit for each person");
    }
    f.sum("7", "Total that counts", &["6a", "6b"]);
    f.set("8", "Adjusted gross income", agi, "Form 1040, line 11a");
    f.ratio("9", "Credit rate", rate, format!("{} at this income and filing status", percent(rate)));
    f.set("10", "Credit before the tax limit", f.get("7") * rate, "Line 7 times line 9");
    f.set("11", "Tax limit", pos(tax_limit), "Form 1040 line 18 minus the credits on Schedule 3, lines 1 to 3");
    let credit = f.smaller("12", "Saver's credit", "10", "11");
    if a.recent_distributions.is_blank() {
        // Asked even when this year's Forms 1099-R would use up the credit, because some do not count.
        let most = ((you.min(r.contribution_cap) + spouse.min(r.contribution_cap)) * rate).min(tax_limit);
        issues.fix(
            "savers.withdrawals",
            "adjustments",
            "Enter what you took out of retirement and ABLE accounts since January 1, 2024",
            format!("You may get a saver's credit of up to {}. Money taken from IRAs, workplace plans or ABLE accounts in 2024, 2025, 2026, or in 2027 before the return is due, lowers it. Military pensions, rollovers and IRAs inherited from someone other than your spouse do not count. Enter 0 if there was none.", money(round_dollar(most))),
        );
    }
    if credit > Decimal::ZERO {
        f.attach_because("You saved for retirement and your income is under the limit");
        if a.recent_distributions.is_blank() {
            // Asked above.
        } else if a.recent_distributions.v() < withdrawn_this_year {
            issues.review(
                "savers.withdrawals_low",
                "adjustments",
                "Your Forms 1099-R show more than the withdrawals you entered",
                format!("They show {} for 2026 alone, and the amount covers 2024, 2025, 2026, and 2027 until the return is due. Less is right only if you left out a military pension, an IRA inherited from someone other than your spouse, a loan from a plan, or contributions that came back.", money(withdrawn_this_year)),
                "Form 8880 (2026), line 4",
            );
        } else {
            issues.review(
                "savers.check",
                "adjustments",
                "Check your retirement withdrawals since 2024",
                "Count every IRA, workplace plan and ABLE account, and on a joint return both spouses. Money from an ABLE account counts even when it paid for disability costs. Leave out rollovers, conversions to a Roth IRA, military pensions, and IRAs inherited from someone other than your spouse.",
                "Form 8880 (2026), line 4",
            );
        }
    }
    (credit, Some(f))
}

/// What you and your spouse each took out in a year for which the two of you did not file together.
/// Form 8880, line 4, leaves it out of the other person's column.
fn withdrawn_apart(a: &taxvault_core::Adjustments, total: Decimal, issues: &mut Issues) -> [Decimal; 2] {
    if a.withdrawn_on_joint_returns.unanswered() {
        issues.fix(
            "savers.joint_years",
            "adjustments",
            "Say whether you filed together for the years of the withdrawals",
            "A withdrawal lowers the saver's credit of both of you, unless it came from a year for which you did not file a joint return. Then it counts only for the one who took it.",
        );
    }
    if !a.withdrawn_on_joint_returns.no() {
        return [Decimal::ZERO; 2];
    }
    let apart = [a.withdrawn_apart_you.v(), a.withdrawn_apart_spouse.v()];
    if a.withdrawn_apart_you.is_blank() || a.withdrawn_apart_spouse.is_blank() {
        issues.fix(
            "savers.apart",
            "adjustments",
            "Enter what each of you took out in a year without a joint return",
            "Type 0 for the one who took nothing in such a year.",
        );
    } else if apart[0] + apart[1] > total {
        issues.fix(
            "savers.apart_high",
            "adjustments",
            "The withdrawals from years without a joint return are more than all of them",
            format!("Together they cannot be more than the {} that came out since January 1, 2024.", money(total)),
        );
    }
    apart
}

/// Schedule 8812, Part I.
pub fn child_credit(rules: &Rules, status: FilingStatus, people: &People, agi: Decimal, tax_limit: Decimal) -> Form {
    let r = &rules.federal.child_credit;
    let joint = status == FilingStatus::MarriedJoint;
    let taxpayer_ssn = people.you_ssn || (joint && people.spouse_ssn);
    let children = if taxpayer_ssn { people.count(|d| d.child_tax_credit) } else { 0 };
    // Without a work-valid number for a taxpayer, the children count as other dependents.
    let others = people.count(|d| d.other_dependent_credit) + if taxpayer_ssn { 0 } else { people.count(|d| d.child_tax_credit) };
    let mut f = Form::new("f1040s8", "Schedule 8812", "Credits for Qualifying Children and Other Dependents", "47");
    f.set("1", "Adjusted gross income", agi, "Form 1040, line 11b");
    f.set("2d", "Excluded foreign and territory income", Decimal::ZERO, "None");
    f.sum("3", "Income for the limit", &["1", "2d"]);
    f.count("4", "Children under 17 with a Social Security number", children as i64, "From the dependents list");
    f.set("5", "Child tax credit", dollars(children as i64) * r.child, format!("{} for each child", money(r.child)));
    f.count("6", "Other dependents", others as i64, "From the dependents list");
    f.set(
        "7",
        "Credit for other dependents",
        dollars(others as i64) * r.other_dependent,
        format!("{} for each person", money(r.other_dependent)),
    );
    f.sum("8", "Total before the income limit", &["5", "7"]);
    f.set("9", "Income limit", if joint { r.phaseout_start_joint } else { r.phaseout_start }, "Set by law for your filing status");
    let over = pos(f.get("3") - f.get("9"));
    f.set("10", "Income over the limit", (over / r.phaseout_step).ceil() * r.phaseout_step, "Rounded up to the next $1,000");
    f.times("11", "Reduction", "10", r.phaseout_rate);
    f.minus_floor("12", "Credit after the income limit", "8", "11");
    if f.get("12") > Decimal::ZERO {
        f.set("13", "Tax limit", pos(tax_limit), "Form 1040 line 18 minus the credits on Schedule 3, lines 1 to 4");
        f.smaller("14", "Credit against tax", "12", "13");
        f.attach_because("You have a child or another dependent");
    }
    f
}

/// Schedule 8812, Part II: the refundable part.
#[allow(clippy::too_many_arguments)]
pub fn additional_child_credit(
    f: &mut Form,
    rules: &Rules,
    earned: Decimal,
    payroll_withheld: Decimal,
    half_se_tax: Decimal,
    eic: Decimal,
    excess_social_security: Decimal,
) -> Decimal {
    let r = &rules.federal.child_credit;
    if f.get("12") <= Decimal::ZERO {
        return Decimal::ZERO;
    }
    if f.minus("16a", "Credit not used against tax", "12", "14").is_zero() || f.get("4").is_zero() {
        return Decimal::ZERO;
    }
    f.set(
        "16b",
        "Most that can be refunded",
        f.get("4") * r.refundable_per_child,
        format!("{} for each child", money(r.refundable_per_child)),
    );
    f.smaller("17", "Smaller of line 16a or line 16b", "16a", "16b");
    f.set("18a", "Earned income", pos(earned), "Wages plus self-employment profit minus half of self-employment tax");
    f.set("19", "Earned income over $2,500", pos(earned - r.earned_income_floor), "Line 18a minus $2,500");
    f.times("20", "15% of line 19", "19", r.earned_income_rate);
    let three = f.get("4") >= dollars(3);
    let credit = if three && f.get("20") < f.get("17") {
        f.set("21", "Social Security and Medicare withheld", payroll_withheld, "Forms W-2, boxes 4 and 6");
        f.set("22", "Half of self-employment tax", half_se_tax, "Schedule 1, line 15");
        f.sum("23", "Payroll taxes", &["21", "22"]);
        f.set(
            "24",
            "Earned income credit and excess Social Security",
            eic + excess_social_security,
            "Form 1040 line 27a plus Schedule 3 line 11",
        );
        f.minus_floor("25", "Payroll taxes not already returned", "23", "24");
        f.larger("26", "Larger of line 20 or line 25", "20", "25");
        f.get("17").min(f.get("26"))
    } else {
        f.get("17").min(f.get("20"))
    };
    f.set(
        "27",
        "Additional child tax credit",
        credit,
        if three {
            "The refundable amount, using the method for three or more children when it helps"
        } else {
            "The smaller of line 17 and line 20"
        },
    )
}

pub struct EicInputs {
    pub earned: Decimal,
    pub agi: Decimal,
    pub investment_income: Decimal,
    pub self_employed: bool,
}

#[derive(Default)]
pub struct EicResult {
    pub credit: Decimal,
    pub forms: Vec<Form>,
    /// The instructions for line 27a say to mark the box on line 27c.
    pub box_27c: bool,
}

/// Earned income credit: Schedule EIC, the worksheet and the published table. The questions come in
/// the order of the instructions, because some refusals also mark the box on line 27c.
pub fn earned_income(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    people: &People,
    input: &EicInputs,
    issues: &mut Issues,
) -> EicResult {
    let refused = |box_27c: bool| EicResult { box_27c, ..EicResult::default() };
    let r = &rules.federal.eic;
    let joint = status == FilingStatus::MarriedJoint;
    let children = people.count(|d| d.earned_income_child).min(3);
    // Someone with a child skips the rules on age and being claimed, even if the child has no number.
    let a_child = children > 0 || people.count(|d| d.earned_income_child_without_number) > 0;
    let column = if joint { 4 + children } else { children };
    let end = if joint { r.end_joint[children] } else { r.end_other[children] };
    let start = if joint { r.start_joint[children] } else { r.start_other[children] };
    if facts.choices.skip_eic {
        return refused(true);
    }
    if input.agi >= end {
        return refused(false);
    }
    // Explains a refusal only to someone whose pay could have brought the credit.
    let explain = input.earned > Decimal::ZERO && input.earned < end;
    if !(people.you_ssn && (!joint || people.spouse_ssn)) {
        if explain {
            issues.note(
                "eic.ssn",
                SECTION,
                "No earned income credit without the right Social Security numbers",
                "You, and your spouse on a joint return, need numbers that are valid for work.",
                "Publication 596",
            );
        }
        return refused(true);
    }
    if facts.filing.head_with_nonresident_spouse() && !facts.filing.separated() {
        if explain {
            issues.note("eic.married", SECTION, "No earned income credit while you are married", "Head of household is open to you because your spouse was a nonresident. This credit still needs a joint return, unless you lived apart for the last 6 months of 2026.", "Publication 596, Rule 3");
        }
        return refused(true);
    }
    if input.investment_income > r.investment_income_limit {
        if explain {
            issues.note(
                "eic.investment",
                SECTION,
                "No earned income credit because of investment income",
                format!(
                    "Interest, dividends and net gains of {} are over the limit of {}.",
                    money(input.investment_income),
                    money(r.investment_income_limit)
                ),
                "Publication 596",
            );
        }
        return refused(false);
    }
    if status == FilingStatus::MarriedSeparate && !facts.filing.separated() {
        if explain && a_child {
            issues.opportunity("eic.agreement", SECTION, "The earned income credit can be open on a separate return", "It takes a child who lived with you, and either 6 months apart at the end of 2026, or a written separation agreement or court decree and separate homes on December 31. TaxVault only figures the first. If the second fits you, use other software.", "Publication 596, Rule 3");
        }
        return refused(false);
    }
    if a_child {
        if !joint && explain && lives_with_own_parent(facts, people, issues) {
            issues.note(
                "eic.own_parent",
                SECTION,
                "No earned income credit for someone who could be a qualifying child",
                "You lived with a parent or another relative who has to file, so you could be that person's qualifying child. It does not matter whether they claim you.",
                "Instructions for Form 1040 (2026), line 27a, step 3; Publication 596",
            );
            return refused(true);
        }
    } else {
        let fits = |plain: Option<i32>, legal: Option<i32>| {
            legal.is_some_and(|age| age >= r.minimum_age) && plain.is_some_and(|age| age <= r.maximum_age)
        };
        if facts.filing.married_without_joint_return() && !facts.filing.unmarried()
            || !(fits(people.your_age, people.your_legal_age) || (joint && fits(people.spouse_age, people.spouse_legal_age)))
        {
            return refused(false);
        }
        if !facts.filing.us_home_over_half.yes() {
            return refused(true);
        }
        if !joint && facts.you.claimed_as_dependent.yes() {
            return refused(false);
        }
    }
    if input.earned <= Decimal::ZERO || input.earned >= end {
        return refused(input.self_employed || input.earned < end);
    }
    let table = &rules.eic_table;
    let mut w = Form::new("ws_eic", "Worksheet", "Earned Income Credit Worksheet", "");
    w.set("1", "Earned income", input.earned, "Wages plus self-employment profit minus half of self-employment tax");
    let from_earned = table.half_open(w.get("1"), column).unwrap_or_default();
    w.set("2", "Credit for that income", from_earned, format!("EIC Table, {children} qualifying child(ren)"));
    if from_earned.is_zero() {
        return refused(true);
    }
    w.set("3", "Adjusted gross income", input.agi, "Form 1040, line 11b");
    let mut credit = from_earned;
    if w.get("3") != w.get("1") && w.get("3") >= start {
        let from_agi = table.half_open(w.get("3"), column).unwrap_or_default();
        w.set("5", "Credit for adjusted gross income", from_agi, "EIC Table, used when AGI is above the start of the phaseout");
        credit = credit.min(from_agi);
    }
    w.set("6", "Earned income credit", credit, "The smaller of the two table amounts");
    if credit.is_zero() {
        return refused(false);
    }
    let mut forms = vec![w];
    let listed: Vec<_> =
        people.dependents.iter().filter(|d| d.earned_income_child || d.earned_income_child_without_number).take(3).collect();
    if !listed.is_empty() {
        let mut s = Form::new("f1040sei", "Schedule EIC", "Earned Income Credit", "43");
        s.attach_because("You claim the earned income credit and have a qualifying child");
        for (index, d) in listed.iter().enumerate() {
            let child = &facts.dependents[d.index];
            let year = child.dob().map_or(0, |dob| dob.year());
            s.text(&format!("1.{index}.first"), "Child's first name", child.first_name.trim());
            s.text(&format!("1.{index}.last"), "Child's last name", child.last_name.trim());
            s.text(&format!("1.{index}.index"), "Dependent number", d.index.to_string());
            s.text(&format!("3.{index}"), "Year of birth", year.to_string());
            // Question 4 is only for a child who was 19 or older.
            if year <= rules.federal.meta.tax_year - 19 {
                let student = d.full_time_student;
                s.check(&format!("4a.{index}_yes"), "Under 24 and a student", student);
                s.check(&format!("4a.{index}_no"), "Not a student under 24", !student);
                if !student {
                    s.check(&format!("4b.{index}_yes"), "Permanently disabled", child.disabled);
                    s.check(&format!("4b.{index}_no"), "Not disabled", !child.disabled);
                }
            }
            s.text(&format!("5.{index}"), "Relationship", d.relationship.clone());
            s.text(&format!("6.{index}"), "Months lived with you in the United States", d.months_in_us.to_string());
        }
        forms.push(s);
    }
    issues.review(
        "eic.check",
        SECTION,
        "Check the earned income credit rules",
        if joint {
            "Refunds with this credit are not sent before mid-February. A careless claim can block the credit for two years."
        } else {
            "It is not open to someone of any age who is permanently disabled and lives with a parent or another relative who has to file. Refunds with this credit are not sent before mid-February. A careless claim can block the credit for two years."
        },
        "Publication 596",
    );
    EicResult { credit, forms, box_27c: false }
}

/// Someone under 19, or under 24 and a full-time student, who lives with a relative that has to file
/// could be that person's qualifying child.
fn lives_with_own_parent(facts: &Return, people: &People, issues: &mut Issues) -> bool {
    let young = match people.your_age {
        Some(age) if age < 19 => true,
        Some(age) if age < 24 => crate::people::full_time_student(&facts.you, "you", issues),
        _ => false,
    };
    if young && facts.filing.lived_with_relative.unanswered() {
        issues.fix(
            "eic.relative",
            "people",
            "Say whether you lived with a parent or another relative who has to file",
            "Someone who could be the qualifying child of another person cannot take the earned income credit, even with a child of their own.",
        );
    }
    young && !facts.filing.lived_with_relative.no()
}

pub struct PremiumResult {
    pub form: Option<Form>,
    /// Schedule 3, line 9.
    pub net_credit: Decimal,
    /// Schedule 2, line 1a.
    pub repayment: Decimal,
}

/// Form 8962. For 2026 there is no cap on repayment and no credit above 400% of poverty.
pub fn premium_credit(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    people: &People,
    household_income: Decimal,
    issues: &mut Issues,
) -> PremiumResult {
    let none = PremiumResult { form: None, net_credit: Decimal::ZERO, repayment: Decimal::ZERO };
    if facts.marketplace.is_empty() {
        return none;
    }
    // Section 36B(c)(1)(D). The person who claims you brings the policy onto their own return.
    if facts.you.claimed_as_dependent.yes() || (status == FilingStatus::MarriedJoint && facts.spouse.claimed_as_dependent.yes()) {
        let title = "Someone who can be claimed as a dependent cannot take the premium tax credit";
        if facts.marketplace.iter().any(|policy| policy.advance.iter().any(|paid| paid.v() > Decimal::ZERO)) {
            issues.unsupported("marketplace.claimed", "marketplace", title, "If someone claims you, that person reports the policy on their Form 8962, and you take it out here. If nobody claims you, the advance payments have to be paid back, and TaxVault does not figure that.", "Ask the person who can claim you, or use a preparer.");
        } else {
            issues.fix(
                "marketplace.claimed",
                "marketplace",
                title,
                "Take the policy out. If someone claims you, that person reports it on their own Form 8962.",
            );
        }
        return none;
    }
    let r = &rules.federal.premium_credit;
    let mut months = vec![(Decimal::ZERO, Decimal::ZERO, Decimal::ZERO); 12];
    for (index, policy) in facts.marketplace.iter().enumerate() {
        if policy.premiums.len() != 12 || policy.benchmark.len() != 12 || policy.advance.len() != 12 {
            issues.fix(
                &format!("marketplace.{index}"),
                "marketplace",
                format!("Enter all twelve months from Form 1095-A number {}", index + 1),
                "Lines 21 to 32, columns A, B and C. Type 0 for months without coverage.",
            );
            return none;
        }
        if policy.shared.unanswered() || policy.alaska_or_hawaii.unanswered() {
            issues.fix(
                &format!("marketplace.{index}.questions"),
                "marketplace",
                "Answer the questions about your Marketplace policy",
                "Shared policies and the state you lived in change the calculation.",
            );
        }
        if policy.shared.yes() {
            issues.unsupported(
                "marketplace.shared",
                "marketplace",
                "A shared Marketplace policy has to be split",
                "When a policy covers someone who is not on this return, Form 8962, Part IV, divides the amounts.",
                "Use a preparer or full tax software.",
            );
        }
        if policy.alaska_or_hawaii.yes() {
            issues.unsupported(
                "marketplace.region",
                "marketplace",
                "Alaska and Hawaii use different poverty lines",
                "TaxVault only has the table for the other 48 states and the District of Columbia.",
                "Use full tax software.",
            );
        }
        for (month, sums) in months.iter_mut().enumerate() {
            sums.0 += policy.premiums[month].v();
            let (seen, here) = (sums.1, policy.benchmark[month].v());
            if seen > Decimal::ZERO && here > Decimal::ZERO && seen != here {
                issues.unsupported("marketplace.benchmarks", "marketplace", "Your policies show different benchmark premiums for the same month", "Column B should be the same on every Form 1095-A for one household. When it is not, Publication 974 has you work out the right amount.", "Check for a corrected Form 1095-A, or use full tax software.");
            }
            sums.1 = seen.max(here);
            sums.2 += policy.advance[month].v();
            if policy.premiums[month].v() > Decimal::ZERO && policy.benchmark[month].v().is_zero() {
                issues.fix(
                    &format!("marketplace.{index}.benchmark"),
                    "marketplace",
                    "Column B is empty for a month with a premium",
                    "The benchmark premium is required. Healthcare.gov and Covered California have lookup tools when the form shows 0.",
                );
            }
        }
    }
    let theirs = if facts.dependents.is_empty() { Decimal::ZERO } else { facts.payments.household_dependents_income.v() };
    if !facts.dependents.is_empty() && facts.payments.household_dependents_income.is_blank() {
        issues.fix(
            "marketplace.dependents_income",
            "payments",
            "Enter the income of dependents who have to file a return",
            "It counts toward the household income on Form 8962, line 2b. Enter 0 if none of them has to file.",
        );
    }
    let advance_total: Decimal = months.iter().map(|m| m.2).sum();
    let family = 1 + usize::from(status == FilingStatus::MarriedJoint) + people.count(|d| d.claimable);
    let mut f = Form::new("f8962", "Form 8962", "Premium Tax Credit (PTC)", "73");
    f.attach_because("You had health insurance through a Marketplace");
    f.count("1", "Tax family size", family as i64, "You, your spouse on a joint return, and your dependents");
    f.set("2a", "Modified AGI", household_income, "AGI plus tax-exempt interest and untaxed Social Security benefits");
    f.set("2b", "Dependents' modified AGI", theirs, "Only dependents who have to file a return");
    f.set("3", "Household income", pos(f.get("2a") + f.get("2b")), "Lines 2a and 2b together, not less than zero");
    let poverty = r.poverty_first + r.poverty_each * dollars(family.saturating_sub(1) as i64);
    f.set("4", "Poverty line", poverty, format!("2025 poverty line for {family} person(s) in the 48 states and DC"));
    f.check("4c", "Other 48 states and DC", true);
    let ratio = (f.get("3") * dollars(100) / poverty).floor();
    // The instructions cap the entry at 401, and anything above exactly 400% is 401.
    let over = f.get("3") * dollars(100) > poverty * r.highest_percent;
    let line5 = if over { r.highest_percent + Decimal::ONE } else { ratio };
    f.count("5", "Income as a percent of the poverty line", line5.try_into().unwrap_or(0), "Line 3 divided by line 4, rounded down");
    // Someone married without a joint return goes from line 5 to line 9.
    let still_married = head_and_still_married(facts, people);
    let separate = status == FilingStatus::MarriedSeparate || still_married;
    if !separate {
        f.check("6_no", "Not over 400%", !over);
        f.check("6_yes", "Over 400%", over);
    }
    let too_low = line5 < r.lowest_percent;
    let mut credit_total = Decimal::ZERO;
    let eligible = !over && !separate && !(too_low && advance_total.is_zero());
    if too_low && !separate {
        issues.review("marketplace.low", "marketplace", "Household income is below 100% of the poverty line", "The credit is normally not allowed. It can still apply when the Marketplace estimated a higher income and paid the credit in advance.", "Instructions for Form 8962 (2026), line 6");
    }
    if separate {
        issues.note(
            "marketplace.separate",
            "marketplace",
            "No premium tax credit while you are married, without a joint return",
            "There is an exception for victims of domestic abuse or abandonment. Otherwise all advance payments have to be repaid.",
            "Instructions for Form 8962 (2026)",
        );
    }
    if eligible {
        issues.review("marketplace.months", "marketplace", "Check that every month of coverage counts", "A month does not count if the person could have joined an affordable employer plan, Medicare or Medicaid, if an employer paid the premium back through an individual coverage HRA, or if the coverage ended because the premium was not paid. New for 2026: no month counts when you could only join because of a special enrollment period for people with low income.", "Instructions for Form 8962 (2026), What's New and Coverage month");
        // The table holds ten-thousandths.
        let figure = rules.premium_table.half_open(line5, 0).expect("the table covers everything up to 400%") / dollars(10_000);
        f.ratio("7", "Applicable figure", figure, "Table 2 in the instructions");
        f.set("8a", "Your yearly share", f.get("3") * figure, "Line 3 times line 7");
        f.set("8b", "Your monthly share", f.get("8a") / dollars(12), "Line 8a divided by 12");
    }
    f.check("9_no", "No shared policy or marriage-year calculation", true);
    // Above the income limit or without a joint return, only column (f) is filled.
    let only_advance = over || separate;
    let uniform = months.windows(2).all(|pair| pair[0] == pair[1]) && months[0].0 > Decimal::ZERO;
    if uniform {
        f.check("10_yes", "Full-year coverage with no changes", true);
        let (premium, benchmark, advance) = months[0];
        let (a, b) = if only_advance {
            (Decimal::ZERO, Decimal::ZERO)
        } else {
            (
                f.set("11a", "Yearly premiums", premium * dollars(12), "Form 1095-A, line 33, column A"),
                f.set("11b", "Yearly benchmark premiums", benchmark * dollars(12), "Form 1095-A, line 33, column B"),
            )
        };
        if eligible {
            let c = f.set("11c", "Your yearly share", f.get("8a"), "Line 8a");
            let d = f.set("11d", "Most that can be paid", pos(b - c), "Column (b) minus column (c)");
            credit_total = f.set("11e", "Credit", a.min(d), "The smaller of column (a) and column (d)");
        }
        f.set("11f", "Paid in advance", advance * dollars(12), "Form 1095-A, line 33, column C");
    } else {
        f.check("10_no", "Coverage or amounts changed during the year", true);
        for (index, (premium, benchmark, advance)) in months.iter().enumerate() {
            let line = 12 + index;
            if premium.is_zero() && advance.is_zero() {
                continue;
            }
            let (a, b) = if only_advance {
                (Decimal::ZERO, Decimal::ZERO)
            } else {
                (
                    f.set(&format!("{line}a"), "Premium", *premium, "Form 1095-A, column A"),
                    f.set(&format!("{line}b"), "Benchmark premium", *benchmark, "Form 1095-A, column B"),
                )
            };
            if eligible {
                let c = f.set(&format!("{line}c"), "Your monthly share", f.get("8b"), "Line 8b");
                let d = f.set(&format!("{line}d"), "Most that can be paid", pos(b - c), "Column (b) minus column (c)");
                credit_total += f.set(&format!("{line}e"), "Credit", a.min(d), "The smaller of column (a) and column (d)");
            }
            f.set(&format!("{line}f"), "Paid in advance", *advance, "Form 1095-A, column C");
        }
    }
    let total = f.set(
        "24",
        "Total premium tax credit",
        credit_total,
        if eligible { "Total of column (e)" } else { "No credit at this income or filing status" },
    );
    let advance = f.set("25", "Paid in advance", advance_total, "Total of column (f)");
    let (net_credit, repayment) = (pos(total - advance), pos(advance - total));
    if total >= advance {
        f.set("26", "Net premium tax credit", net_credit, "Line 24 minus line 25");
    } else {
        f.set("27", "Advance payments to repay", repayment, "Line 25 minus line 24. For 2026 there is no limit on repayment.");
        let why = if separate {
            "There is no credit without a joint return, so every advance payment has to be paid back, and the caps on repayment ended after 2025. Compare a joint return if one is open to you.".to_string()
        } else {
            format!("The caps on repayment ended after 2025, and the credit now stops completely above 400% of the poverty line. Small changes in income near that line matter. A deductible IRA or HSA contribution made by April 15, 2027 can lower your income.{}", if status == FilingStatus::MarriedJoint { " If you married during 2026, Part V of Form 8962 has another calculation that can lower the repayment. TaxVault does not do it." } else { "" })
        };
        issues.review(
            "marketplace.repay",
            "marketplace",
            format!("You have to repay {} of health insurance credit", money(repayment)),
            why,
            "Form 8962 (2026) and instructions",
        );
    }
    if net_credit.is_zero() && advance_total.is_zero() {
        // Nothing to reconcile and nothing to claim, so the form is not needed.
        return none;
    }
    PremiumResult { form: Some(f), net_credit, repayment }
}

/// The premiums of a business owner with a Marketplace plan. The deduction and the credit change each other.
pub fn premiums_of_an_owner(facts: &Return, profit: bool, premium: &PremiumResult, issues: &mut Issues) {
    let credit = premium.form.is_some();
    let deducted = facts.businesses.iter().any(|b| b.health_is_marketplace.yes() && b.health_premiums.v() > Decimal::ZERO);
    if credit && deducted {
        issues.unsupported(
            "adjustments.health_circular",
            "business",
            "Marketplace premiums and self-employment need a circular calculation",
            "The health insurance deduction and the premium tax credit change each other. Publication 974 has the method, and TaxVault does not run it.",
            "Use full tax software, which does this automatically. If you type 0 for the premiums under Self-employment, TaxVault finishes without the deduction, and you pay more tax than you have to.",
        );
    }
    if !profit || facts.marketplace.is_empty() || facts.businesses.iter().any(|b| b.health_premiums.v() > Decimal::ZERO) {
        return;
    }
    if credit || facts.businesses.iter().any(|b| !b.health_premiums.is_blank()) {
        issues.opportunity(
            "marketplace.owner",
            "marketplace",
            "Premiums that the credit does not cover may be deductible",
            "That holds for months when a business owner could not join a health plan that an employer pays for in part. The deduction and the credit change each other, and TaxVault does not run that calculation. Full tax software does.",
            "Publication 974, Self-Employed Health Insurance Deduction and PTC",
        );
    } else {
        issues.fix(
            "adjustments.health_blank",
            "business",
            "Enter the health premiums you paid yourself",
            "You have a Form 1095-A and a business with a profit. The premiums are deductible for months when you could not join a health plan that an employer pays for in part. Type 0 if none count.",
        );
    }
}

/// Form 8959. Returns the form and its tax on wages, tax on self-employment and withholding.
pub fn additional_medicare(rules: &Rules, status: FilingStatus, wages: &Wages, se_income: Decimal) -> Form {
    let r = &rules.federal.payroll;
    let threshold = r.additional_medicare_threshold.joint_return_only(status);
    let mut f = Form::new("f8959", "Form 8959", "Additional Medicare Tax", "71");
    f.set("1", "Medicare wages", wages.medicare_wages, "Forms W-2, box 5");
    f.set("4", "Total wages", f.get("1"), "Line 1");
    f.set("5", "Threshold", threshold, "Set by law for your filing status");
    f.minus_floor("6", "Wages over the threshold", "4", "5");
    f.times("7", "Tax on wages", "6", r.additional_medicare_rate);
    f.set("12", "Total on wages", f.get("7"), "Line 7");
    if se_income > Decimal::ZERO {
        f.set("13", "Self-employment income", se_income, "Schedule SE, line 6");
        f.set("14", "Threshold", threshold, "Set by law for your filing status");
        f.set("15", "Wages from line 4", f.get("4"), "Line 4");
        f.minus_floor("16", "Threshold left after wages", "14", "15");
        f.minus_floor("17", "Self-employment income over it", "13", "16");
        f.times("18", "Tax on self-employment", "17", r.additional_medicare_rate);
    }
    f.set("19", "Medicare tax withheld", wages.medicare_withheld, "Forms W-2, box 6");
    f.set("20", "Medicare wages", f.get("1"), "Line 1");
    f.times("21", "Regular Medicare tax", "20", r.medicare_rate);
    f.minus_floor("22", "Additional Medicare tax withheld", "19", "21");
    f.set("24", "Total additional withholding", f.get("22"), "Line 22");
    // The form is only filed when tax is due or an employer withheld the extra 0.9%.
    // A one-dollar difference on line 22 is rounding, not extra withholding.
    let extra_withheld = f.get("22") > dollars(1) && wages.medicare_wages > r.extra_withholding_start;
    if f.get("12") + f.get("18") > Decimal::ZERO || extra_withheld {
        f.attach_because("Wages or self-employment income are above the Additional Medicare Tax threshold");
    } else {
        f.set("24", "Total additional withholding", Decimal::ZERO, "Form not required");
    }
    f
}

/// Form 8960. Investment expenses are left out, which can only overstate the tax.
#[allow(clippy::too_many_arguments)]
pub fn net_investment_income(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    income: &Income,
    profit: Decimal,
    gain: Decimal,
    agi: Decimal,
    issues: &mut Issues,
) -> Form {
    let r = &rules.federal.net_investment_income;
    let mut f = Form::new("f8960", "Form 8960", "Net Investment Income Tax", "72");
    f.set("1", "Taxable interest", income.taxable_interest, "Form 1040, line 2b");
    f.set("2", "Ordinary dividends", income.ordinary_dividends, "Form 1040, line 3b");
    f.set("3", "Annuities", income.annuities, "Forms 1099-R with code D, taxable part");
    if !profit.is_zero() {
        f.set("4a", "Business income or loss", profit, "Schedule 1, line 3");
        f.set("4b", "Business income that is not investment income", -profit, "All of it, because it comes from your own work");
        f.sum("4c", "Business income that counts here", &["4a", "4b"]);
    }
    f.set("5a", "Net gain or loss", gain, "Form 1040, line 7a");
    f.set("5d", "Net gain", f.get("5a"), "Line 5a");
    f.sum("8", "Total investment income", &["1", "2", "3", "4c", "5d"]);
    f.set("11", "Deductions", Decimal::ZERO, "None claimed");
    f.minus_floor("12", "Net investment income", "8", "11");
    f.set("13", "Modified adjusted gross income", agi, "Form 1040, line 11b");
    f.set("14", "Threshold", r.threshold.for_status(status), "Set by law for your filing status");
    f.minus_floor("15", "Income over the threshold", "13", "14");
    f.smaller("16", "Smaller of line 12 or line 15", "12", "15");
    let tax = f.times("17", "Net investment income tax", "16", r.rate);
    if tax > Decimal::ZERO {
        f.attach_because("Investment income and total income are above the threshold");
        if facts.itemized.mortgage_interest.v() + facts.itemized.real_estate_tax.v() > Decimal::ZERO
            || !facts.california.status.eq(&taxvault_core::CaliforniaStatus::None)
        {
            issues.opportunity(
                "niit.deductions",
                SECTION,
                "State income tax on investments can lower the net investment income tax",
                "If you itemize, part of your state income tax can go on Form 8960, line 9b. TaxVault claims nothing there.",
                "Instructions for Form 8960, line 9b",
            );
        }
        if !facts.digital_income.is_empty() {
            issues.review(
                "niit.digital",
                SECTION,
                "Staking and lending income is not in the net investment income tax",
                "The IRS has not said how digital asset income fits Form 8960. Interest from lending tokens likely belongs there.",
                "Instructions for Form 8960",
            );
        }
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;
    use taxvault_core::YesNo;

    #[test]
    fn care_rate_follows_the_2026_table() {
        let rate = |agi: i64, joint| (care_rate(rules(), dollars(agi), joint) * dollars(100)).normalize();
        assert_eq!(rate(15_000, false), dollars(50));
        assert_eq!(rate(15_001, false), dollars(49));
        assert_eq!(rate(43_000, false), dollars(36));
        assert_eq!(rate(43_001, false), dollars(35));
        assert_eq!(rate(75_000, false), dollars(35));
        assert_eq!(rate(75_001, false), dollars(34));
        assert_eq!(rate(103_001, false), dollars(20));
        assert_eq!(rate(500_000, false), dollars(20));
        assert_eq!(rate(150_000, true), dollars(35));
        assert_eq!(rate(206_001, true), dollars(20));
    }

    #[test]
    fn savers_credit_counts_withdrawals_since_2024() {
        // Contributions of $2,000 at an income where the credit is 10%.
        let run = |since_2024: Option<i64>, on_forms_1099r: i64| {
            let mut facts = Return::default();
            facts.filing.status = FilingStatus::Single;
            facts.you.full_time_student = YesNo::No;
            facts.adjustments.recent_distributions = since_2024.map_or_else(taxvault_core::Amt::default, taxvault_core::Amt::from);
            let mut wages = Wages::default();
            wages.you.deferrals = dollars(2_000);
            let mut issues = Issues::default();
            let limits = (dollars(30_000), dollars(1_000), dollars(on_forms_1099r));
            let (credit, form) =
                savers(&facts, rules(), FilingStatus::Single, &family(0), &wages, limits.0, limits.1, limits.2, &mut issues);
            (credit, form.unwrap().get("4a"), issues.0.into_iter().map(|issue| issue.code).collect::<Vec<_>>())
        };
        assert_eq!(run(None, 0), (dollars(200), dollars(0), vec!["savers.withdrawals".to_string()]));
        assert_eq!(run(Some(0), 0), (dollars(200), dollars(0), vec!["savers.check".to_string()]));
        assert_eq!(run(Some(0), 500), (dollars(200), dollars(0), vec!["savers.withdrawals_low".to_string()]));
        assert_eq!(run(None, 500).0, dollars(150));
        // A military pension on a Form 1099-R does not count, so the question comes up here too.
        assert_eq!(run(None, 12_000), (dollars(0), dollars(12_000), vec!["savers.withdrawals".to_string()]));
        assert_eq!(run(Some(1_500), 500), (dollars(50), dollars(1_500), vec!["savers.check".to_string()]));
        assert_eq!(run(Some(2_500), 0).0, dollars(0));
    }

    fn family(children: usize) -> People {
        let mut people = People { you_ssn: true, spouse_ssn: true, your_age: Some(35), your_legal_age: Some(35), ..People::default() };
        for index in 0..children {
            people.dependents.push(crate::people::DependentResult {
                index,
                claimable: true,
                qualifying_child: true,
                child_tax_credit: true,
                earned_income_child: true,
                ..Default::default()
            });
        }
        people
    }

    #[test]
    fn child_credit_phases_out_in_whole_thousands() {
        // $400,001 joint is one step: 2 x 2,200 - 50 = 4,350.
        let f = child_credit(rules(), FilingStatus::MarriedJoint, &family(2), dollars(400_001), dollars(100_000));
        assert_eq!(f.get("14"), dollars(4_350));
        // A surviving spouse uses the $200,000 limit.
        let f = child_credit(rules(), FilingStatus::SurvivingSpouse, &family(1), dollars(210_000), dollars(100_000));
        assert_eq!(f.get("14"), dollars(1_700));
    }

    #[test]
    fn refundable_child_credit_depends_on_earnings() {
        let mut f = child_credit(rules(), FilingStatus::HeadOfHousehold, &family(1), dollars(12_500), Decimal::ZERO);
        let credit = additional_child_credit(&mut f, rules(), dollars(12_500), Decimal::ZERO, Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
        assert_eq!(credit, dollars(1_500)); // 15% of 10,000
        let mut f = child_credit(rules(), FilingStatus::HeadOfHousehold, &family(1), dollars(20_000), Decimal::ZERO);
        let credit = additional_child_credit(&mut f, rules(), dollars(20_000), Decimal::ZERO, Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
        assert_eq!(credit, dollars(1_700));
    }

    #[test]
    fn earned_income_credit_uses_the_smaller_table_amount() {
        let mut facts = Return::default();
        facts.filing.us_home_over_half = taxvault_core::YesNo::Yes;
        facts.dependents = vec![taxvault_core::Dependent::default(); 3];
        let mut issues = Issues::default();
        let mut run = |children: usize, earned: i64, agi: i64, investment: i64| {
            earned_income(
                &facts,
                rules(),
                FilingStatus::Single,
                &family(children),
                &EicInputs { earned: dollars(earned), agi: dollars(agi), investment_income: dollars(investment), self_employed: false },
                &mut issues,
            )
            .credit
        };
        assert_eq!(run(0, 9_000, 9_000, 0), dollars(664));
        assert_eq!(run(3, 20_000, 20_000, 0), dollars(8_231));
        assert!(run(1, 20_000, 40_000, 0) < run(1, 20_000, 20_000, 0));
        assert_eq!(run(1, 20_000, 20_000, 12_201), Decimal::ZERO);
        assert_eq!(run(0, 19_540, 19_540, 0), Decimal::ZERO);
    }

    #[test]
    fn premium_credit_stops_above_four_hundred_percent() {
        use taxvault_core::{Amt, Marketplace, YesNo};
        let policy = Marketplace {
            premiums: vec![Amt::from(600); 12],
            benchmark: vec![Amt::from(650); 12],
            advance: vec![Amt::from(300); 12],
            shared: YesNo::No,
            alaska_or_hawaii: YesNo::No,
            ..Marketplace::default()
        };
        let facts = Return { marketplace: vec![policy], ..Return::default() };
        let mut issues = Issues::default();
        // 400% of 15,650 is 62,600: still eligible. One dollar more is not.
        let at = premium_credit(&facts, rules(), FilingStatus::Single, &family(0), dollars(62_600), &mut issues);
        let f = at.form.unwrap();
        assert_eq!(f.get("5"), dollars(400));
        assert_eq!(f.get("8a"), dollars(6_235)); // 62,600 x 9.96%
        assert_eq!(f.get("11e"), dollars(1_565)); // 7,800 - 6,235
        assert_eq!(at.repayment, dollars(2_035));
        let above = premium_credit(&facts, rules(), FilingStatus::Single, &family(0), dollars(62_601), &mut issues);
        assert_eq!(above.repayment, dollars(3_600));
    }

    #[test]
    fn additional_medicare_uses_the_single_amount_for_a_surviving_spouse() {
        let wages = Wages { medicare_wages: dollars(260_000), medicare_withheld: dollars(4_310), ..Wages::default() };
        assert_eq!(additional_medicare(rules(), FilingStatus::MarriedJoint, &wages, Decimal::ZERO).get("7"), dollars(90));
        assert_eq!(additional_medicare(rules(), FilingStatus::SurvivingSpouse, &wages, Decimal::ZERO).get("7"), dollars(540));
    }
}
