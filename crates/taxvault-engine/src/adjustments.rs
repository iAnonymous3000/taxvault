//! Schedule 1, Part II: HSA, retirement contributions, health insurance, student loans.

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, round_dollar, DateYmd, FilingStatus, Hsa, HsaCoverage, HsaDecember, Owner, Return};

use crate::business::sep_limit;
use crate::form::{percent, Form};
use crate::issues::Issues;
use crate::people::{claimed_by_other, People};
use crate::rules::{HsaRules, Rules};
use crate::wages::Wages;

const SECTION: &str = "adjustments";

#[derive(Default)]
pub struct HsaResult {
    pub forms: Vec<Form>,
    pub deduction: Decimal,
    pub taxable: Decimal,
    pub penalty: Decimal,
    /// Employer and payroll contributions, which California taxes.
    pub employer: Decimal,
}

/// How much one person can put in. The extra from age 55 sits on line 3, or on line 7 for
/// married people with family coverage.
#[derive(Clone, Copy)]
struct Room {
    line_3: Decimal,
    line_7: Decimal,
}

/// One person's HSA with its limits.
struct Account<'a> {
    h: &'a Hsa,
    payroll: Decimal,
    months: Decimal,
    /// Checked on line 1.
    family: bool,
    /// Figured from the months with the plan.
    by_month: Room,
    /// The full year, open to someone who had the plan on December 1.
    full_year: Option<Room>,
    /// The one that is used.
    used: Room,
    takes_full_year: bool,
}

impl<'a> Account<'a> {
    fn new(r: &HsaRules, h: &'a Hsa, payroll: Decimal, older: bool, married: bool, shared: bool) -> Self {
        let twelve = dollars(12);
        let months = Decimal::from(h.months_eligible.unwrap_or(0).min(12));
        let family_months = match h.coverage {
            _ if shared => months,
            HsaCoverage::Family => months,
            HsaCoverage::Changed => Decimal::from(h.months_family.unwrap_or(0)).min(months),
            _ => Decimal::ZERO,
        };
        let same_plan = h.coverage != HsaCoverage::Changed;
        // Someone with the same plan all year is not asked about December.
        let december = match h.december_coverage {
            _ if same_plan && months == twelve => None,
            HsaDecember::NoPlan | HsaDecember::Unanswered => None,
            _ if shared => Some(true),
            answer => Some(answer == HsaDecember::Family),
        };
        let on_line_7 = married && (family_months > Decimal::ZERO || december == Some(true));
        let room = |months: Decimal, family_months: Decimal| {
            let extra = if older { round_dollar(r.age_55_extra * months / twelve) } else { Decimal::ZERO };
            let base = round_dollar((r.family * family_months + r.self_only * (months - family_months)) / twelve);
            if on_line_7 {
                Room { line_3: base, line_7: extra }
            } else {
                Room { line_3: base + extra, line_7: Decimal::ZERO }
            }
        };
        let by_month = room(months, family_months);
        let full_year = december.map(|family| room(twelve, if family { twelve } else { Decimal::ZERO }));
        // Someone covered all year whose plan changed takes the larger of the two.
        let larger = full_year.filter(|full| months == twelve && !same_plan && full.line_3 > by_month.line_3);
        // Line 1 shows the plan that lasted longer, or family coverage on December 1.
        let longer = if same_plan { shared || h.coverage == HsaCoverage::Family } else { family_months + family_months > months };
        Self {
            h,
            payroll,
            months,
            family: longer || december == Some(true),
            by_month,
            full_year,
            used: larger.unwrap_or(by_month),
            takes_full_year: larger.is_some(),
        }
    }

    fn put_in(&self) -> Decimal {
        round_dollar(self.h.your_contributions.v()) + round_dollar(self.payroll)
    }

    /// What has to come out of the shared family limit.
    fn wanted(&self) -> Decimal {
        pos(self.put_in() - self.used.line_7)
    }

    /// Uses the full year only when the months are not enough, because it ties the person to the
    /// plan until the end of the next year.
    fn stretch(&mut self) {
        if let Some(full) = self.full_year.filter(|full| full.line_3 > self.used.line_3) {
            self.used = full;
            self.takes_full_year = true;
        }
    }

    /// More went in than the months alone allow.
    fn relies_on_december(&self) -> bool {
        self.takes_full_year && self.put_in() > self.by_month.line_3 + self.by_month.line_7
    }
}

/// Splits the family limit so that each spouse keeps what they put in, if that is possible.
/// Any split that both agree on is allowed.
fn split(pool: Decimal, first: &Account, second: &Account) -> [Decimal; 2] {
    let (a, b) = (first.wanted(), second.wanted());
    let half = (pool / dollars(2)).ceil();
    let share = if a + b > pool || (a <= half && b <= pool - half) {
        half
    } else if a > half {
        a
    } else {
        pool - b
    };
    let share = share.min(first.used.line_3);
    [share, (pool - share).min(second.used.line_3)]
}

/// Form 8889 for each person with a health savings account.
pub fn hsa(facts: &Return, rules: &Rules, people: &People, wages: &Wages, status: FilingStatus, issues: &mut Issues) -> HsaResult {
    let r = &rules.federal.hsa;
    let joint = status == FilingStatus::MarriedJoint;
    let married = joint || status == FilingStatus::MarriedSeparate;
    let mut result = HsaResult::default();
    if joint && facts.hsa.iter().any(|entry| entry.owner == Owner::Unanswered) {
        issues.fix(
            "hsa.whose",
            "hsa",
            "Say whose HSA it is",
            "An HSA always belongs to one person, and each person files their own Form 8889.",
        );
    }
    // One spouse with family coverage puts both under the family limit, which they share.
    let family = facts.hsa.iter().any(|entry| entry.coverage == HsaCoverage::Family);
    let shared = married && family;
    if family && status == FilingStatus::HeadOfHousehold && !facts.filing.unmarried() {
        issues.review(
            "hsa.still_married",
            "hsa",
            "Check whether your spouse has an HSA too",
            "Married people share one family limit, even when they live apart. TaxVault gives you the whole limit. If your spouse has an HSA as well, what goes into both has to stay within it.",
            "Section 223(b)(5) of the Internal Revenue Code; Instructions for Form 8889 (2026), line 6",
        );
    }
    let two = facts.hsa.len() > 1 || facts.hsa.iter().any(|entry| entry.other_spouse_has_hsa.yes());
    // Only months with family coverage are shared. They are the same months for both when the family
    // plan lasted all year, or when both had it equally long.
    let all_year = facts.hsa.iter().any(|entry| entry.coverage == HsaCoverage::Family && entry.months_eligible == Some(12));
    let alike = facts.hsa.windows(2).all(|two| two[0].coverage == two[1].coverage && two[0].months_eligible == two[1].months_eligible);
    let changed = facts.hsa.iter().any(|entry| entry.coverage == HsaCoverage::Changed);
    if married && two && (changed || (shared && !all_year && !alike)) {
        issues.unsupported(
            "hsa.changed",
            "hsa",
            "Two HSAs and a health plan that changed need a closer look",
            "The family limit is shared only for the months with family coverage. Form 8889, line 6, has the steps, and TaxVault does not follow them.",
            "Use a preparer or full tax software.",
        );
    }
    let mut accounts: Vec<(Owner, Account)> = Vec::new();
    for owner in [Owner::You, Owner::Spouse] {
        let payroll = wages.person(owner).hsa_through_payroll;
        let entry = facts.hsa.iter().find(|h| h.owner.is_spouse() == owner.is_spouse());
        let who = if owner.is_spouse() { "Your spouse" } else { "You" };
        let suffix = if owner.is_spouse() { "spouse" } else { "you" };
        if owner.is_spouse() && !joint {
            continue;
        }
        let Some(h) = entry else {
            if payroll > Decimal::ZERO {
                issues.fix(
                    &format!("hsa.missing.{suffix}"),
                    "hsa",
                    format!("Answer the HSA questions for {}", who.to_lowercase()),
                    "A Form W-2 shows HSA money in box 12 with code W. Form 8889 is required, even when there is nothing to deduct.",
                );
            }
            continue;
        };
        if facts.hsa.iter().filter(|other| other.owner.is_spouse() == owner.is_spouse()).count() > 1 {
            issues.fix(
                &format!("hsa.twice.{suffix}"),
                "hsa",
                "Combine the HSAs of one person",
                "Form 8889 covers all accounts of the same person together. Add the amounts.",
            );
        }
        let part_year = h.months_eligible.is_some_and(|months| months < 12);
        let changed = h.coverage == HsaCoverage::Changed;
        if h.coverage == HsaCoverage::Unanswered
            || h.months_eligible.is_none()
            || (changed && h.months_family.is_none())
            || ((part_year || changed) && h.december_coverage == HsaDecember::Unanswered)
        {
            issues.fix(
                &format!("hsa.coverage.{suffix}"),
                "hsa",
                format!("{who}: finish the HSA coverage questions"),
                "The limit depends on self-only or family coverage, on the number of months, and on the plan you had on December 1.",
            );
            continue;
        }
        if h.your_contributions.is_blank() || h.distributions.is_blank() {
            issues.fix(
                &format!("hsa.amounts.{suffix}"),
                "hsa",
                format!("{who}: enter what went into the HSA and what came out"),
                "Money put in outside payroll is on your HSA statement or Form 5498-SA. Money taken out is on Form 1099-SA. Type 0 if there was none.",
            );
        }
        let person = if owner.is_spouse() { &facts.spouse } else { &facts.you };
        if person.claimed_as_dependent.yes() && h.your_contributions.v() + payroll > Decimal::ZERO {
            issues.unsupported(
                &format!("hsa.claimed.{suffix}"),
                "hsa",
                "Someone who can be claimed as a dependent cannot put money in an HSA",
                "None of it is deductible, money from an employer counts as pay, and all of it owes a 6% tax each year until it is taken out.",
                "Ask the HSA bank for a 'removal of excess contribution' before April 15, 2027, and use a preparer for this return.",
            );
        }
        if h.distributions.v() > Decimal::ZERO && h.qualified_expenses.is_blank() {
            issues.fix(
                &format!("hsa.expenses.{suffix}"),
                "hsa",
                format!("{who}: say how much of the HSA money paid for medical costs"),
                "The rest is taxed, with an extra 20%. Type 0 if none of it did.",
            );
        }
        let answered = if joint { h.other_spouse_has_hsa.no() } else { !h.other_spouse_has_hsa.unanswered() };
        if (shared || (married && changed)) && facts.hsa.len() == 1 && !answered {
            issues.fix(
                &format!("hsa.other_spouse.{suffix}"),
                "hsa",
                if h.other_spouse_has_hsa.yes() { "Add the other spouse's HSA" } else { "Say whether the other spouse has an HSA too" },
                "With family coverage, the two of you share one contribution limit, even on separate returns.",
            );
        }
        let age = if owner.is_spouse() { people.spouse_age } else { people.your_age };
        let account = Account::new(r, h, payroll, age.is_some_and(|age| age >= 55), married, shared);
        if age.is_some_and(|age| age >= 65) && account.months > Decimal::ZERO && account.put_in() > Decimal::ZERO {
            issues.review(
                &format!("hsa.medicare.{suffix}"),
                "hsa",
                format!("{who}: leave out the months with Medicare"),
                "A month with any part of Medicare does not count, and neither does money put in for it. Someone who signs up after 65 often gets Part A up to 6 months back.",
                "Instructions for Form 8889 (2026), line 3; Publication 969",
            );
        }
        accounts.push((owner, account));
    }

    // The part of the limit each person can use, on line 6.
    let both = shared && two;
    let half = |account: &Account| (account.used.line_3 / dollars(2)).ceil().max(account.wanted()).min(account.used.line_3);
    let mut shares: Vec<Decimal> = accounts.iter().map(|(_, account)| if both { half(account) } else { account.used.line_3 }).collect();
    let enough = |accounts: &[(Owner, Account)], shares: &[Decimal]| {
        accounts.iter().zip(shares).all(|((_, account), share)| account.put_in() <= *share + account.used.line_7)
    };
    let divide = |accounts: &[(Owner, Account)]| match accounts {
        [(_, a), (_, b)] => split(a.used.line_3.max(b.used.line_3), a, b).to_vec(),
        _ => vec![],
    };
    if both && accounts.len() == 2 {
        shares = divide(&accounts);
    }
    if !enough(&accounts, &shares) {
        if both && accounts.len() == 2 {
            accounts.iter_mut().for_each(|(_, account)| account.stretch());
            shares = divide(&accounts);
        } else {
            for ((_, account), share) in accounts.iter_mut().zip(shares.iter_mut()) {
                if account.put_in() > *share + account.used.line_7 {
                    account.stretch();
                    *share = if both { half(account) } else { account.used.line_3 };
                }
            }
        }
    }
    if both {
        let pool = accounts.iter().map(|(_, account)| account.used.line_3).max().unwrap_or_default();
        let detail = match shares[..] {
            [you, spouse] => format!("TaxVault gives {} of the {} to you and {} to your spouse, to fit what each of you put in. Any split works, as long as you both agree on it.", money(you), money(pool), money(spouse)),
            [you] => format!("This return uses {} of the {}. Your spouse can use at most {} on their own return, and you both have to agree on the split.", money(you), money(pool), money(pos(pool - you))),
            _ => String::new(),
        };
        if !shares.is_empty() {
            issues.review(
                "hsa.split",
                "hsa",
                "You and your spouse share one family HSA limit",
                detail,
                "Instructions for Form 8889 (2026), line 6",
            );
        }
    }

    for ((owner, account), share) in accounts.iter().zip(shares) {
        let (h, used) = (account.h, account.used);
        let who = if owner.is_spouse() { "Your spouse" } else { "You" };
        let suffix = if owner.is_spouse() { "spouse" } else { "you" };
        let mut f = Form::new("f8889", "Form 8889", "Health Savings Accounts (HSAs)", "52");
        f.copy = Some(who.into());
        f.attach_because("There was an HSA contribution or withdrawal in 2026");
        f.check("1_self", "Self-only coverage", !account.family);
        f.check("1_family", "Family coverage", account.family);
        f.set("2", "Contributions you made outside payroll", h.your_contributions.v(), "Amount you entered");
        let limit_how = if account.takes_full_year {
            "The full-year limit for the plan on December 1, 2026".to_string()
        } else if h.coverage == HsaCoverage::Changed {
            "Worked out from the months with each kind of coverage".to_string()
        } else {
            format!("{} coverage for {} of 12 months", if account.family { "Family" } else { "Self-only" }, account.months.normalize())
        };
        f.set("3", "Contribution limit", used.line_3, limit_how);
        f.set("5", "Limit after Archer MSA", f.get("3"), "Line 3 (no Archer MSA)");
        f.set("6", "Your share of the limit", share, if both { "Your part of the family limit you share" } else { "Line 5" });
        f.set("7", "Extra amount from age 55", used.line_7, "Only for married people with family coverage. Others include it on line 3.");
        f.sum("8", "Total limit", &["6", "7"]);
        f.set("9", "Employer contributions, including payroll", account.payroll, "Form W-2, box 12, code W");
        f.set("11", "Contributions by others", f.get("9"), "Line 9");
        f.minus_floor("12", "Room left for your own contributions", "8", "11");
        f.smaller("13", "HSA deduction", "2", "12");
        if f.get("2") > f.get("12") || f.get("11") > f.get("8") {
            issues.unsupported(
                &format!("hsa.excess.{suffix}"),
                "hsa",
                format!("{who} put more into the HSA than the limit"),
                "Extra contributions owe a 6% tax each year on Form 5329 unless you take them out in time. Check the months and the coverage first.",
                "Ask the HSA bank for a 'removal of excess contribution' before April 15, 2027. Then enter the corrected amount.",
            );
        } else if account.relies_on_december() {
            issues.review(&format!("hsa.last_month.{suffix}"), "hsa", format!("{who}: keep the health plan through December 31, 2027"), "More went into the HSA than the months with the plan allow. It counts, because someone who has the plan on December 1 is treated as covered all year. If the plan ends or Medicare starts before the end of 2027, the extra becomes income then, with 10% on top.", "Instructions for Form 8889 (2026), Last-month rule");
        } else if let Some(full) = account.full_year.filter(|_| !account.takes_full_year) {
            let more = pos(full.line_3 + full.line_7 - account.by_month.line_3 - account.by_month.line_7);
            if more > Decimal::ZERO && !both {
                issues.opportunity(&format!("hsa.more.{suffix}"), "hsa", format!("{who} could put more into the HSA"), format!("The plan on December 1, 2026 opens the full-year limit, which is {} higher. The money has to go in by April 15, 2027, and the plan has to stay through December 31, 2027, or the extra is taxed with 10% on top.", money(more)), "Instructions for Form 8889 (2026), Last-month rule");
            }
        }
        if account.months < dollars(12) {
            issues.review(&format!("hsa.testing.{suffix}"), "hsa", "Check whether you used the last-month rule for 2025", "Some people put in the full 2025 amount because they had the plan on December 1, 2025. If that was you and you lost the plan during 2026, part of that money is taxed now, with an extra 10% (Form 8889, Part III). TaxVault does not prepare that part.", "Instructions for Form 8889, Part III");
        }
        f.set("14a", "Withdrawals", h.distributions.v(), "Form 1099-SA, box 1");
        f.set("14b", "Rolled over to another HSA", h.rolled_over.v(), "Amount you entered");
        f.minus("14c", "Withdrawals to account for", "14a", "14b");
        f.set("15", "Medical expenses paid from the HSA", h.qualified_expenses.v().min(f.get("14c")), "Amount you entered, up to line 14c");
        f.minus_floor("16", "Taxable withdrawals", "14c", "15");
        // Someone who was 65 before the year began is not asked when the money came out.
        let person = if owner.is_spouse() { &facts.spouse } else { &facts.you };
        let older = person.dob().is_some_and(|dob| dob.legal_age_on(DateYmd::year_end(rules.federal.meta.tax_year - 1)) >= 65);
        let taxed = f.get("16") > Decimal::ZERO;
        if taxed && !older && h.penalty_free.unanswered() {
            issues.fix(
                &format!("hsa.penalty.{suffix}"),
                "hsa",
                format!("{who}: say when the money that was not for medical costs came out"),
                "It is taxed with an extra 20%, unless it came out after age 65 or after becoming disabled.",
            );
        }
        let exempt = older || h.penalty_free.yes();
        // Only the part from before the birthday or the disability owes it.
        let part = if !exempt && h.penalty_free.no() { h.penalty_free_part.v() } else { Decimal::ZERO };
        if taxed && !exempt && h.penalty_free.no() && h.penalty_free_part.is_blank() {
            issues.fix(
                &format!("hsa.penalty_part.{suffix}"),
                "hsa",
                format!("{who}: enter how much of that money came out after age 65 or a disability"),
                "That part does not owe the extra 20%. Type 0 if there was none.",
            );
        } else if part > f.get("16") {
            issues.fix(
                &format!("hsa.penalty_part_high.{suffix}"),
                "hsa",
                format!("{who}: check the money that came out after age 65 or a disability"),
                format!("It cannot be more than the {} that did not pay for medical costs.", money(f.get("16"))),
            );
        }
        let owing = pos(f.get("16") - part);
        f.check("17a", "Exception to the 20% tax", taxed && (exempt || part > Decimal::ZERO));
        f.set(
            "17b",
            "Additional 20% tax",
            if exempt { Decimal::ZERO } else { owing * r.penalty_rate },
            if exempt {
                "Not due after age 65 or a disability".to_string()
            } else if part > Decimal::ZERO {
                format!("20% of the {} from before age 65 or the disability", money(owing))
            } else {
                "20% of line 16".to_string()
            },
        );
        result.deduction += f.get("13");
        result.taxable += f.get("16");
        result.penalty += f.get("17b");
        result.employer += account.payroll;
        result.forms.push(f);
    }
    result
}

pub struct Educator {
    pub allowed: Decimal,
}

pub fn educator(facts: &Return, rules: &Rules, joint: bool, issues: &mut Issues) -> Educator {
    let max = rules.federal.educator.maximum;
    let you = facts.adjustments.educator_you.v();
    let spouse = if joint { facts.adjustments.educator_spouse.v() } else { Decimal::ZERO };
    if you + spouse > Decimal::ZERO {
        issues.review("adjustments.educator", SECTION, "Check the educator expense rules", "This is for early childhood through grade 12 teachers, instructors, counselors, principals and aides who worked at least 900 hours in a school year. Take off anything the school paid back.", "Instructions for Form 1040 (2026), Schedule 1, line 11");
    }
    if you > max || spouse > max {
        issues.opportunity(
            "adjustments.educator_rest",
            SECTION,
            format!("Classroom costs above {} may count if you itemize", money(max)),
            "New for 2026: Schedule A, line 17k, takes educator costs that do not fit on Schedule 1. TaxVault leaves them out.",
            "Instructions for Schedule A (Form 1040) (2026), line 17k",
        );
    }
    Educator { allowed: you.min(max) + spouse.min(max) }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct SelfEmployedDeductions {
    pub sep: Decimal,
    pub health: Decimal,
}

/// SEP and health insurance deductions tied to each person's business profit.
pub fn self_employed(
    facts: &Return,
    rules: &Rules,
    owner: Owner,
    profits: &[Decimal],
    half_se_tax: Decimal,
    issues: &mut Issues,
) -> SelfEmployedDeductions {
    let mine: Vec<(usize, &taxvault_core::Business)> =
        facts.businesses.iter().enumerate().filter(|(_, b)| b.owner.is_spouse() == owner.is_spouse()).collect();
    let total_profit: Decimal = mine.iter().map(|(index, _)| profits[*index]).sum();
    let sep_wanted: Decimal = mine.iter().map(|(_, b)| b.sep_contribution.v()).sum();
    let mut out = SelfEmployedDeductions::default();
    if sep_wanted > Decimal::ZERO {
        let limit = sep_limit(rules, total_profit, half_se_tax);
        out.sep = sep_wanted.min(limit);
        if sep_wanted > limit {
            issues.fix("adjustments.sep_limit", "business", format!("The SEP contribution is over your limit of {}", money(limit)), "For an owner, the limit is 20% of net profit after half of self-employment tax. Take the extra out before the due date, or lower the amount you plan to contribute.");
        }
        issues.review("adjustments.sep", "business", "Check your SEP contribution", "You can still open and fund a SEP for 2026 until the due date of the return, including extensions. If you have employees, you must contribute the same percentage for them.", "Publication 560");
    }
    let premiums: Decimal = mine.iter().map(|(_, b)| b.health_premiums.v()).sum();
    if premiums > Decimal::ZERO {
        if mine.len() > 1 {
            issues.unsupported(
                "adjustments.health_7206",
                "business",
                "Health insurance with more than one business needs Form 7206",
                "The deduction is limited business by business.",
                "Use a preparer or full tax software.",
            );
        }
        if mine.iter().any(|(_, b)| b.health_is_marketplace.unanswered() && b.health_premiums.v() > Decimal::ZERO) {
            issues.fix(
                "adjustments.health_market",
                "business",
                "Say whether the health plan came from the Marketplace",
                "Marketplace premiums interact with the premium tax credit.",
            );
        }
        if facts.marketplace.is_empty() && mine.iter().any(|(_, b)| b.health_is_marketplace.yes()) {
            issues.fix("adjustments.health_1095a", "marketplace", "Enter the Form 1095-A of your Marketplace plan", "It shows whether the premium tax credit is involved. Without advance payments and with too much income for the credit, your premiums are deducted in full.");
        }
        out.health = premiums.min(pos(total_profit - half_se_tax - out.sep));
        issues.review(
            "adjustments.health",
            "business",
            "Check your self-employed health insurance months",
            "You cannot count months when you, or your spouse, could have joined a health plan that an employer pays for in part. The premiums can be for you, your spouse, your dependents and your children under 27.",
            "Instructions for Form 1040 (2026), Schedule 1, line 17; Instructions for Form 7206",
        );
    }
    out
}

/// On a separate return the spouse's workplace plan limits the deduction too, unless the couple
/// lived apart all year. The spouse's Form W-2 is not on the return, so the person has to say.
pub fn spouse_plan(facts: &Return, covered: bool, issues: &mut Issues) -> bool {
    let together = facts.filing.status == FilingStatus::MarriedSeparate && !facts.filing.lived_apart_all_year.yes();
    if together && !covered && facts.adjustments.ira_you.v() > Decimal::ZERO && facts.adjustments.spouse_covered.unanswered() {
        issues.fix(
            "adjustments.spouse_covered",
            SECTION,
            "Say whether your spouse had a retirement plan at work",
            "On a separate return, your spouse's plan limits your own IRA deduction. Box 13 of your spouse's Form W-2 shows it.",
        );
    }
    together && facts.adjustments.spouse_covered.yes()
}

/// Taxable stipends of graduate students and postdocs count as pay for IRA contributions.
pub fn stipend_as_pay(facts: &Return, scholarship: Decimal, pay: Decimal, issues: &mut Issues) -> Decimal {
    let a = &facts.adjustments;
    let wanted = a.ira_you.v() + a.roth_you.v();
    if scholarship <= Decimal::ZERO || wanted <= pos(pay) {
        return Decimal::ZERO;
    }
    if a.graduate_stipend.unanswered() {
        issues.fix(
            "adjustments.stipend",
            SECTION,
            "Say whether your scholarship was a graduate or postdoctoral stipend",
            "Your IRA contributions are more than your pay. Taxable money that supported your own graduate or postdoctoral study counts as pay for this limit. Other scholarships do not.",
        );
    }
    if a.graduate_stipend.yes() {
        scholarship
    } else {
        Decimal::ZERO
    }
}

#[derive(Clone, Copy)]
pub struct IraInputs {
    pub contribution: Decimal,
    pub roth: Decimal,
    pub age: Option<i32>,
    pub covered: bool,
    pub spouse_covered: bool,
    /// Compensation available to support this person's contributions.
    pub compensation: Decimal,
    /// Total income minus Schedule 1 lines 11 to 19a, 23 and 25.
    pub modified_agi: Decimal,
    pub lived_apart: bool,
}

/// IRA Deduction Worksheet, Schedule 1, line 20.
pub fn ira(rules: &Rules, status: FilingStatus, who: &str, input: &IraInputs, issues: &mut Issues) -> (Decimal, Option<Form>) {
    let r = &rules.federal.ira;
    if input.contribution + input.roth == Decimal::ZERO {
        return (Decimal::ZERO, None);
    }
    let older = input.age.is_some_and(|age| age >= 50);
    let limit = if older { r.limit_age_50 } else { r.limit };
    let cap = limit.min(pos(input.compensation));
    if input.contribution + input.roth > cap {
        issues.fix(&format!("adjustments.ira_over.{who}"), SECTION, format!("IRA contributions for {who} are over the limit of {}", money(cap)), "The limit covers traditional and Roth IRAs together and cannot be more than your earnings. Take the extra and its earnings out before the due date to avoid a 6% yearly tax.");
    }
    // A limit that income reduces goes up to the next $10, and to $200 at least.
    let rounded_up = |share: Decimal| ((share / r.reduced_step).ceil() * r.reduced_step).max(r.reduced_minimum);
    if input.roth > Decimal::ZERO {
        let (top, range) = match status {
            FilingStatus::MarriedJoint | FilingStatus::SurvivingSpouse => (r.roth_end_joint, r.roth_range_joint),
            FilingStatus::MarriedSeparate if !input.lived_apart => (r.separate_end, r.separate_range),
            _ => (r.roth_end, r.roth_range),
        };
        // Publication 590-A, Worksheet 2-2.
        let room = pos(top - input.modified_agi).min(range);
        let share = cap - cap * (range - room) / range;
        let by_income = if room.is_zero() { Decimal::ZERO } else { rounded_up(share) };
        let allowed = by_income.min(cap).min(pos(cap - input.contribution));
        if input.roth > allowed {
            issues.fix(&format!("adjustments.roth_income.{who}"), SECTION, format!("The Roth IRA contribution for {who} is over the limit of {}", money(allowed)), format!("At this income the limit shrinks from {} and is gone at {}. Take the extra out with its earnings, or move it to a traditional IRA, by April 15, 2027. Then enter only what stays. Earnings you take out are income for 2026 on Form 1040, line 4b, and TaxVault has no entry for them, so use full tax software if there are any. If the extra stays in, you owe 6% of it every year on Form 5329, which TaxVault does not prepare for this.", money(top - range), money(top)));
        }
    }
    if input.contribution.is_zero() {
        return (Decimal::ZERO, None);
    }
    let lives_like_single = status == FilingStatus::MarriedSeparate && input.lived_apart;
    let range = match status {
        FilingStatus::MarriedJoint | FilingStatus::SurvivingSpouse if input.covered => Some((r.covered_end_joint, r.covered_range_joint)),
        FilingStatus::MarriedJoint if input.spouse_covered => Some((r.uncovered_spouse_end, r.uncovered_spouse_range)),
        FilingStatus::MarriedJoint | FilingStatus::SurvivingSpouse => None,
        FilingStatus::MarriedSeparate if !lives_like_single && (input.covered || input.spouse_covered) => {
            Some((r.separate_end, r.separate_range))
        }
        _ if input.covered => Some((r.covered_end, r.covered_range)),
        _ => None,
    };
    let mut w = Form::new("ws_ira", "Worksheet", "IRA Deduction Worksheet", "");
    w.copy = Some(who.into());
    w.set(
        "limit",
        "Contribution limit",
        limit,
        if older { "Age 50 or older at the end of 2026" } else { "Under age 50 at the end of 2026" },
    );
    let reduced = match range {
        None => {
            w.set("reduced", "Deductible limit", limit, "No workplace retirement plan, so income does not matter");
            limit
        }
        Some((end, width)) => {
            w.set("magi", "Modified AGI", input.modified_agi, "Total income minus Schedule 1 lines 11 to 19a, 23 and 25");
            w.set("end", "Deduction ends at", end, "Set for your filing status when a workplace plan covers you or your spouse");
            let room = pos(end - input.modified_agi);
            let share = if room >= width { limit } else { room * limit / width };
            let rounded = if share.is_zero() { share } else { rounded_up(share).min(limit) };
            w.set(
                "reduced",
                "Deductible limit",
                rounded,
                format!("{} of the full limit, rounded up to the next $10", percent((share / limit).round_dp(4))),
            );
            rounded
        }
    };
    let deduction = input.contribution.min(reduced).min(cap);
    w.set("20", "IRA deduction", deduction, "The smallest of your contribution, the deductible limit and your earnings");
    if deduction < input.contribution.min(cap) {
        issues.unsupported(&format!("adjustments.ira_8606.{who}"), SECTION, format!("{} of the IRA contribution for {who} is not deductible", money(input.contribution.min(cap) - deduction)), "The part you cannot deduct has to be recorded on Form 8606 so it is not taxed twice later. TaxVault does not prepare Form 8606.", "Move the contribution to a Roth IRA if you qualify, or use software that prepares Form 8606.");
    }
    (deduction, Some(w))
}

/// Student Loan Interest Deduction Worksheet, Schedule 1, line 21.
pub fn student_loan(
    facts: &Return,
    rules: &Rules,
    status: FilingStatus,
    modified_agi: Decimal,
    issues: &mut Issues,
) -> (Decimal, Option<Form>) {
    let r = &rules.federal.student_loan;
    let paid = facts.adjustments.student_loan_interest.v();
    if paid <= Decimal::ZERO {
        return (Decimal::ZERO, None);
    }
    let joint = status == FilingStatus::MarriedJoint;
    let claimed = status != FilingStatus::MarriedSeparate && claimed_by_other(facts, issues);
    if status == FilingStatus::MarriedSeparate || claimed {
        issues.note(
            "adjustments.student_loan_blocked",
            SECTION,
            "No student loan interest deduction",
            if status == FilingStatus::MarriedSeparate {
                "It is not allowed when married filing separately."
            } else {
                "It is not allowed for someone who is claimed as a dependent on another return."
            },
            "Instructions for Form 1040 (2026), Schedule 1, line 21",
        );
        return (Decimal::ZERO, None);
    }
    if !facts.adjustments.student_loan_confirmed.yes() || !facts.adjustments.student_loan_unrelated.yes() {
        issues.fix("adjustments.student_loan", SECTION, "Confirm the student loan rules", "You have to be legally responsible for the loan, and it has to have paid only for education costs of you, your spouse or your dependent. A loan from a relative or from a retirement plan at work does not count. If one of these rules is not met, take the interest out.");
        return (Decimal::ZERO, None);
    }
    let (start, range) = if joint { (r.phaseout_start_joint, r.phaseout_range_joint) } else { (r.phaseout_start, r.phaseout_range) };
    let mut w = Form::new("ws_sli", "Worksheet", "Student Loan Interest Deduction Worksheet", "");
    w.set("1", "Interest paid, up to $2,500", paid.min(r.maximum), "Form 1098-E, box 1");
    w.set("4", "Modified AGI", modified_agi, "Total income minus Schedule 1 lines 11 to 20, 23 and 25");
    w.set("5", "Phaseout starts at", start, "Published amount for your filing status");
    w.minus_floor("6", "Amount over the start", "4", "5");
    let ratio = (w.get("6") / range).min(Decimal::ONE).round_dp(3);
    w.ratio("7", "Share lost", ratio, format!("Line 6 divided by {}", money(range)));
    w.set("8", "Reduction", w.get("1") * ratio, "Line 1 times line 7");
    w.minus("9", "Student loan interest deduction", "1", "8");
    (w.get("9"), Some(w))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;
    use taxvault_core::{Amt, YesNo};

    fn ira_case(status: FilingStatus, covered: bool, spouse_covered: bool, magi: i64, contribution: i64) -> Decimal {
        let mut issues = Issues::default();
        ira(
            rules(),
            status,
            "you",
            &IraInputs {
                contribution: dollars(contribution),
                roth: Decimal::ZERO,
                age: Some(35),
                covered,
                spouse_covered,
                compensation: dollars(90_000),
                modified_agi: dollars(magi),
                lived_apart: false,
            },
            &mut issues,
        )
        .0
    }

    #[test]
    fn ira_deduction_shrinks_with_income_when_covered_at_work() {
        assert_eq!(ira_case(FilingStatus::Single, false, false, 300_000, 7_500), dollars(7_500));
        assert_eq!(ira_case(FilingStatus::Single, true, false, 81_000, 7_500), dollars(7_500));
        // Halfway through the range: 5,000 x 75% = 3,750.
        assert_eq!(ira_case(FilingStatus::Single, true, false, 86_000, 7_500), dollars(3_750));
        // $13 left x 75% = 9.75, rounded up to 10, then the 200 minimum.
        assert_eq!(ira_case(FilingStatus::Single, true, false, 90_987, 7_500), dollars(200));
        assert_eq!(ira_case(FilingStatus::Single, true, false, 91_000, 7_500), Decimal::ZERO);
        // Joint, covered: 10,000 left x 37.5% = 3,750.
        assert_eq!(ira_case(FilingStatus::MarriedJoint, true, false, 139_000, 7_500), dollars(3_750));
        assert_eq!(ira_case(FilingStatus::MarriedJoint, true, false, 129_000, 7_500), dollars(7_500));
        assert_eq!(ira_case(FilingStatus::MarriedJoint, true, false, 149_000, 7_500), Decimal::ZERO);
        // Joint, only the spouse is covered.
        assert_eq!(ira_case(FilingStatus::MarriedJoint, false, true, 247_000, 7_500), dollars(3_750));
        assert_eq!(ira_case(FilingStatus::MarriedJoint, false, true, 242_000, 7_500), dollars(7_500));
        assert_eq!(ira_case(FilingStatus::MarriedJoint, false, true, 252_000, 7_500), Decimal::ZERO);
        // Separate, with a shared home: 10,000 to 0.
        assert_eq!(ira_case(FilingStatus::MarriedSeparate, true, false, 0, 7_500), dollars(7_500));
        assert_eq!(ira_case(FilingStatus::MarriedSeparate, true, false, 5_000, 7_500), dollars(3_750));
        assert_eq!(ira_case(FilingStatus::MarriedSeparate, true, false, 10_000, 7_500), Decimal::ZERO);
    }

    /// Limits on line 6 of both Forms 8889 for a couple.
    fn couple(coverage: [HsaCoverage; 2]) -> (Vec<Decimal>, Vec<String>) {
        let mut facts = Return::default();
        facts.filing.status = FilingStatus::MarriedJoint;
        facts.hsa = [Owner::You, Owner::Spouse]
            .into_iter()
            .zip(coverage)
            .map(|(owner, coverage)| taxvault_core::Hsa {
                owner,
                coverage,
                months_eligible: Some(12),
                your_contributions: Amt::from(100),
                distributions: Amt::from(0),
                ..Default::default()
            })
            .collect();
        let mut issues = Issues::default();
        let people = People::default();
        let result = hsa(&facts, rules(), &people, &Wages::default(), FilingStatus::MarriedJoint, &mut issues);
        (result.forms.iter().map(|form| form.get("6")).collect(), issues.0.into_iter().map(|issue| issue.code).collect())
    }

    #[test]
    fn a_couple_shares_one_family_hsa_limit() {
        let (self_only, family) = (rules().federal.hsa.self_only, rules().federal.hsa.family);
        let half = family / dollars(2);
        assert_eq!(couple([HsaCoverage::Family, HsaCoverage::Family]).0, [half, half]);
        // Section 223(b)(5): family coverage of one spouse counts for both.
        assert_eq!(couple([HsaCoverage::Family, HsaCoverage::SelfOnly]).0, [half, half]);
        assert_eq!(couple([HsaCoverage::SelfOnly, HsaCoverage::SelfOnly]).0, [self_only, self_only]);
    }

    /// One person's HSA: line 3, line 7 and the findings. The coverage and the plan on December 1
    /// come with the months of any plan and of family coverage.
    fn alone(plan: (HsaCoverage, HsaDecember), months: (u8, u8), born: i32, put_in: i64) -> (Decimal, Decimal, Vec<String>) {
        let mut facts = Return::default();
        facts.filing.status = FilingStatus::Single;
        facts.hsa = vec![taxvault_core::Hsa {
            owner: Owner::You,
            coverage: plan.0,
            december_coverage: plan.1,
            months_eligible: Some(months.0),
            months_family: Some(months.1),
            your_contributions: Amt::from(put_in),
            distributions: Amt::from(0),
            ..Default::default()
        }];
        let people = People { your_age: Some(2026 - born), ..People::default() };
        let mut issues = Issues::default();
        let result = hsa(&facts, rules(), &people, &Wages::default(), FilingStatus::Single, &mut issues);
        (result.forms[0].get("3"), result.forms[0].get("7"), issues.0.into_iter().map(|issue| issue.code).collect())
    }

    /// Instructions for Form 8889 (2026), line 3: 4,400 for self-only and 8,750 for family coverage.
    #[test]
    fn the_hsa_limit_follows_the_months_and_december() {
        use HsaCoverage::{Changed, Family, SelfOnly};
        let limit = |plan, months, born, put_in| alone(plan, months, born, put_in).0;
        assert_eq!(limit((SelfOnly, HsaDecember::Unanswered), (12, 0), 1990, 0), dollars(4_400));
        assert_eq!(limit((Family, HsaDecember::Unanswered), (12, 0), 1990, 0), dollars(8_750));
        // From age 55 another 1,000, also by month.
        assert_eq!(limit((SelfOnly, HsaDecember::Unanswered), (12, 0), 1971, 0), dollars(5_400));
        assert_eq!(limit((SelfOnly, HsaDecember::NoPlan), (3, 0), 1961, 0), dollars(1_350));
        // The plan of December 1 opens the full year, but only for someone who needs it.
        assert_eq!(limit((SelfOnly, HsaDecember::SelfOnly), (6, 0), 1990, 2_200), dollars(2_200));
        assert_eq!(limit((SelfOnly, HsaDecember::SelfOnly), (6, 0), 1990, 2_201), dollars(4_400));
        // Six months of each kind: 4,375 + 2,200. The full year of the December plan counts if it is more.
        assert_eq!(limit((Changed, HsaDecember::SelfOnly), (12, 6), 1990, 0), dollars(6_575));
        assert_eq!(limit((Changed, HsaDecember::Family), (12, 6), 1990, 0), dollars(8_750));
        let (_, _, codes) = alone((SelfOnly, HsaDecember::NoPlan), (6, 0), 1990, 2_201);
        assert!(codes.contains(&"hsa.excess.you".to_string()), "{codes:?}");
        let (_, _, codes) = alone((SelfOnly, HsaDecember::SelfOnly), (6, 0), 1990, 4_400);
        assert!(codes.contains(&"hsa.last_month.you".to_string()) && !codes.contains(&"hsa.excess.you".to_string()), "{codes:?}");
    }

    #[test]
    fn spouses_can_split_the_family_limit_as_they_like() {
        let account = |put_in: i64| taxvault_core::Hsa { your_contributions: Amt::from(put_in), ..Default::default() };
        let split_for = |first: i64, second: i64| {
            let (a, b) = (account(first), account(second));
            let make = |h| Account::new(&rules().federal.hsa, h, Decimal::ZERO, false, true, true);
            let (mut a, mut b) = (make(&a), make(&b));
            for side in [&mut a, &mut b] {
                side.used = Room { line_3: dollars(8_750), line_7: Decimal::ZERO };
            }
            split(dollars(8_750), &a, &b)
        };
        assert_eq!(split_for(0, 0), [dollars(4_375), dollars(4_375)]);
        assert_eq!(split_for(8_000, 0), [dollars(8_000), dollars(750)]);
        assert_eq!(split_for(0, 8_750), [dollars(0), dollars(8_750)]);
        assert_eq!(split_for(5_000, 3_000), [dollars(5_000), dollars(3_750)]);
        // Too much in total cannot be split away.
        assert_eq!(split_for(6_000, 6_000), [dollars(4_375), dollars(4_375)]);
    }

    #[test]
    fn student_loan_phaseout() {
        let mut facts = Return::default();
        facts.adjustments.student_loan_interest = Amt::from(3_000);
        facts.adjustments.student_loan_confirmed = YesNo::Yes;
        facts.adjustments.student_loan_unrelated = YesNo::Yes;
        let mut issues = Issues::default();
        let mut at = |status, magi| student_loan(&facts, rules(), status, dollars(magi), &mut issues).0;
        assert_eq!(at(FilingStatus::Single, 85_000), dollars(2_500));
        assert_eq!(at(FilingStatus::Single, 92_500), dollars(1_250));
        assert_eq!(at(FilingStatus::Single, 100_000), Decimal::ZERO);
        // A surviving spouse uses the single range, not the joint one.
        assert_eq!(at(FilingStatus::SurvivingSpouse, 100_000), Decimal::ZERO);
        assert_eq!(at(FilingStatus::MarriedJoint, 190_000), dollars(1_250));
    }
}
