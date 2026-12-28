//! Which federal return: Form 1040 or Form 1040-NR.
//!
//! Follows the green card test and the substantial presence test in Publication 519,
//! chapter 1. Anything that would make 2026 a dual-status year is stopped, because a
//! dual-status return follows different rules that TaxVault does not prepare.

use rust_decimal::Decimal;
use serde::Serialize;
use taxvault_core::{DateYmd, ExemptDays, ExemptGroup, FilingStatus, ImmigrationGroup, Return, YesNo};

use crate::issues::Issues;
use crate::rules::Rules;

const SECTION: &str = "residency";
const PUB519: &str = "Publication 519, chapter 1; Instructions for Form 1040-NR (2026)";
const ELECTION: &str = "In the first year, both of you sign a statement that declares the choice and gives each person's name, address and taxpayer number. The return then has to include the worldwide income of both. If one of you was still a nonresident on December 31, the choice also covers later years until it is ended. It can cost treaty benefits. Compare it with filing separately before you choose.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Track {
    /// Not enough answers yet.
    Unknown,
    /// Form 1040.
    Resident,
    /// Form 1040-NR.
    Nonresident,
    /// Part of the year each way.
    DualStatus,
}

#[derive(Clone, Debug, Serialize)]
pub struct Determination {
    pub track: Track,
    pub form: String,
    /// One-sentence answer.
    pub headline: String,
    /// The reasoning, step by step, with the person's own numbers.
    pub steps: Vec<String>,
    /// Attach Form 8843.
    pub needs_8843: bool,
    /// Nonresident in F, J, M or Q status, whose authorized job is outside Social Security. This
    /// does not end with the exempt years.
    pub payroll_tax_exempt: bool,
    /// Taxed as a resident by election with a spouse.
    pub spouse_election: bool,
    /// Questions that only matter for some people, and matter for this one. The screen
    /// shows them, and each has to be answered.
    pub asks: Vec<&'static str>,
}

impl Determination {
    fn new(track: Track, headline: impl Into<String>, steps: Vec<String>) -> Self {
        Self {
            track,
            form: match track {
                Track::Resident => "Form 1040".into(),
                Track::Nonresident => "Form 1040-NR".into(),
                Track::DualStatus => "Dual-status return".into(),
                Track::Unknown => String::new(),
            },
            headline: headline.into(),
            steps,
            needs_8843: false,
            payroll_tax_exempt: false,
            spouse_election: false,
            asks: vec![],
        }
    }

    fn asking(mut self, asks: &[&'static str]) -> Self {
        self.asks = asks.to_vec();
        self
    }
}

pub fn determine(facts: &Return, rules: &Rules, issues: &mut Issues) -> Determination {
    let r = &facts.residency;
    let mut result = match r.group {
        ImmigrationGroup::Unanswered => {
            issues.fix(
                "residency.group",
                SECTION,
                "Say whether you are a citizen, a green card holder or neither",
                "This decides which federal return you file. TaxVault will not assume an answer.",
            );
            Determination::new(Track::Unknown, "Answer the first question to find your return.", vec![])
        }
        ImmigrationGroup::Citizen => {
            if r.all_year.unanswered() {
                issues.fix(
                    "residency.all_year",
                    SECTION,
                    "Say whether you were a citizen or a green card holder for all of 2026",
                    "Becoming a citizen or a green card holder during the year can split it into two parts.",
                );
                Determination::new(Track::Unknown, "One more answer is needed.", vec![])
            } else if r.all_year.no() {
                dual(
                    issues,
                    "You became, or stopped being, a U.S. citizen during 2026 and did not hold a green card for the rest of the year.",
                )
            } else {
                Determination::new(
                    Track::Resident,
                    "You file Form 1040.",
                    vec!["U.S. citizens and nationals file Form 1040, wherever they live.".into()],
                )
            }
        }
        ImmigrationGroup::GreenCard if r.all_year.yes() => Determination::new(
            Track::Resident,
            "You file Form 1040.",
            vec!["You held a green card all year, so you meet the green card test.".into()],
        ),
        ImmigrationGroup::GreenCard if r.all_year.unanswered() => {
            issues.fix(
                "residency.all_year",
                SECTION,
                "Say whether you held the green card for all of 2026",
                "Getting or giving up a green card during the year can split the year into two parts.",
            );
            Determination::new(Track::Unknown, "One more answer is needed.", vec![])
        }
        // A green card for part of the year, or no green card: the presence test decides.
        ImmigrationGroup::GreenCard | ImmigrationGroup::Visa => presence(facts, rules, issues),
    };

    // Only married people can choose this. The filing status comes on the next screen, so the
    // question shows until it says otherwise.
    let may_be_married =
        matches!(facts.filing.status, FilingStatus::Unanswered | FilingStatus::MarriedJoint | FilingStatus::MarriedSeparate);
    let election_open = may_be_married && matches!(result.track, Track::Nonresident | Track::DualStatus);
    if election_open {
        result.asks.push("spouse_election");
        if r.spouse_election.unanswered() && facts.filing.status != FilingStatus::Unanswered {
            issues.fix(
                "residency.spouse_election",
                SECTION,
                "Say whether you and your spouse choose to be taxed as residents",
                "Someone whose spouse was a U.S. citizen or resident on December 31, 2026 can choose to file a joint Form 1040 on worldwide income. Answer no to keep Form 1040-NR.",
            );
        }
    }
    if election_open && r.spouse_election.yes() {
        // The choice covers income tax only. Social Security and Medicare still see a nonresident.
        let payroll_tax_exempt = result.payroll_tax_exempt;
        result = Determination::new(
            Track::Resident,
            "You file a joint Form 1040 because you and your spouse choose to be taxed as residents.",
            vec![
                "Your spouse is a U.S. citizen or resident at the end of 2026, and you both elect to treat you as a resident for the whole year.".into(),
                "Your worldwide income for the whole year goes on the return.".into(),
            ],
        );
        result.spouse_election = true;
        result.payroll_tax_exempt = payroll_tax_exempt;
        result.asks.push("spouse_election");
        issues.0.retain(|issue| issue.code != "residency.dual");
        if facts.filing.status != FilingStatus::MarriedJoint {
            issues.fix(
                "residency.election_joint",
                "filing",
                "The election with your spouse needs a joint return",
                "Couples who choose to treat a nonresident spouse as a resident must file jointly in the first year.",
            );
        }
        issues.review(
            "residency.election_statement",
            SECTION,
            "Attach a signed statement for the resident election",
            ELECTION,
            "Publication 519, chapter 1, Nonresident Spouse Treated as a Resident",
        );
    }

    // The same choice, seen from a citizen or resident whose spouse is the nonresident.
    if result.track == Track::Resident && !result.spouse_election && facts.filing.status == FilingStatus::MarriedJoint {
        result.asks.push("spouse_resident");
        if r.spouse_resident.unanswered() {
            issues.fix(
                "residency.spouse_resident",
                "people",
                "Say whether your spouse was a U.S. citizen or resident for all of 2026",
                "A couple can file together only if both were, or if both choose to treat the other one as a resident for the whole year.",
            );
        } else if r.spouse_resident.no() {
            result.asks.push("spouse_treated");
            match r.spouse_election {
                YesNo::Unanswered => issues.fix(
                    "residency.spouse_treated",
                    "people",
                    "Say whether you both choose to treat your spouse as a resident",
                    "Without that choice a couple with a nonresident spouse cannot file a joint return.",
                ),
                YesNo::No => issues.fix(
                    "residency.spouse_joint",
                    "filing",
                    "You cannot file a joint return without that choice",
                    "Choose married filing separately. If you keep a home for a child or another relative, look at head of household too.",
                ),
                YesNo::Yes => {
                    result.spouse_election = true;
                    issues.review(
                        "residency.election_statement",
                        "people",
                        "Attach a signed statement about your spouse",
                        ELECTION,
                        "Publication 519, chapter 1, Nonresident Spouse Treated as a Resident",
                    );
                }
            }
        }
    }

    if result.track == Track::Resident
        && !result.payroll_tax_exempt
        && r.group == ImmigrationGroup::Visa
        && r.exempt_group == ExemptGroup::Student
    {
        issues.note(
            "residency.fica_starts",
            SECTION,
            "Social Security and Medicare tax apply once you are a resident",
            "Students who become residents for tax purposes lose the payroll tax exemption, even in the same F or J status. A job at the school where you study can stay exempt under another rule. Ask the payroll office.",
            "Publication 519, chapter 8",
        );
    }
    result
}

fn dual(issues: &mut Issues, why: &str) -> Determination {
    issues.unsupported(
        "residency.dual",
        SECTION,
        "2026 looks like a dual-status year",
        format!("{why} A dual-status year needs a return and a separate statement for the two parts of the year, with no standard deduction and no head of household or joint rates."),
        "Use a preparer who handles dual-status returns. Publication 519, chapter 6, explains the rules.",
    );
    Determination::new(Track::DualStatus, "2026 looks like a dual-status year, which TaxVault does not prepare.", vec![why.into()])
}

/// People whose days do not count, but whose own rules TaxVault does not have.
fn stopped(issues: &mut Issues, code: &str, title: &str, why: &str, steps: Vec<String>) -> Determination {
    issues.unsupported(code, SECTION, title, why, "Use a preparer who handles Form 1040-NR. Publication 519, chapter 1, has the rules.");
    let mut result = Determination::new(Track::Unknown, "TaxVault cannot tell which return you file.", steps);
    result.steps.push(why.into());
    result
}

fn presence(facts: &Return, rules: &Rules, issues: &mut Issues) -> Determination {
    let r = &facts.residency;
    let nr = &rules.federal.nonresident;
    let part_year_card = r.group == ImmigrationGroup::GreenCard;
    let mut steps = Vec::new();

    let Some(days) = r.days_current else {
        issues.fix(
            "residency.days",
            SECTION,
            "Enter the days you were in the United States in 2026",
            "Count partial days, including the days you arrived and left. Passport stamps and your I-94 history help.",
        );
        return Determination::new(Track::Unknown, "Enter your days in the United States.", vec![]);
    };
    if r.exempt_group == ExemptGroup::Unanswered {
        issues.fix(
            "residency.exempt_group",
            SECTION,
            "Say whether you were here in F, J, M, Q, A or G status",
            "Days in those statuses often do not count toward the presence test. This is the answer that most often decides the form.",
        );
        return Determination::new(Track::Unknown, "One more answer is needed.", vec![]);
    }

    // Is the person an "exempt individual" for 2026?
    let exempt_now = match r.exempt_group {
        ExemptGroup::Student => {
            let Some(before) = r.exempt_years_before else {
                issues.fix(
                    "residency.exempt_years",
                    SECTION,
                    "Enter how many calendar years before 2026 you were exempt in F, J, M or Q status",
                    "Count every calendar year with even one exempt day, including earlier stays. A student is exempt for up to 5 calendar years. Years after that do not count.",
                );
                return Determination::new(Track::Unknown, "One more answer is needed.", vec![]);
            };
            let exempt = before < nr.student_exempt_years;
            steps.push(if exempt {
                format!(
                    "2026 is calendar year {} in student status. The first {} calendar years are exempt, so your days in that status do not count.",
                    before + 1,
                    nr.student_exempt_years
                )
            } else {
                format!(
                    "You already used {before} calendar years in student, teacher or trainee status. The exemption covers {}, so your 2026 days count.",
                    nr.student_exempt_years
                )
            });
            if !exempt {
                issues.review(
                    "residency.student_exception",
                    SECTION,
                    "Some students stay exempt after 5 years",
                    "You may stay exempt if you do not intend to live here permanently and have followed the rules of your visa. It takes a statement with Form 8843 that TaxVault does not prepare. Without it, your 2026 days count.",
                    PUB519,
                );
            }
            exempt
        }
        ExemptGroup::Teacher => {
            let Some(before) = r.exempt_years_in_last_six else {
                issues.fix(
                    "residency.exempt_years_six",
                    SECTION,
                    "Enter how many of the years 2020 to 2025 you were exempt as a teacher, trainee or student",
                    "A teacher or trainee is usually not exempt in 2026 after being exempt in 2 of the 6 years before it.",
                );
                return Determination::new(Track::Unknown, "One more answer is needed.", vec![]);
            };
            let exempt = before < 2;
            steps.push(if exempt {
                format!("You were exempt in {before} of the 6 years before 2026, fewer than 2, so your 2026 days in J or Q status do not count.")
            } else {
                format!("You were exempt in {before} of the 6 years before 2026, so your 2026 days count.")
            });
            if before >= 2 {
                issues.review(
                    "residency.teacher_exception",
                    SECTION,
                    "A foreign employer can change the teacher and trainee limit",
                    "If a foreign employer paid all of your pay, the limit is 4 of the last 6 years, not 2. Check this before you rely on the result.",
                    PUB519,
                );
            }
            exempt
        }
        ExemptGroup::Family => {
            return stopped(
                issues,
                "residency.family",
                "TaxVault does not cover the family of a student, teacher or trainee",
                "Your days usually do not count while that person is exempt, so you are probably a nonresident. With income from the United States you file Form 1040-NR. Without it, each of you sends only Form 8843, children too. The exemption from Social Security tax is not shared, so J-2 workers pay it.",
                steps,
            );
        }
        ExemptGroup::Official => {
            return stopped(
                issues,
                "residency.official",
                "TaxVault does not cover people in A or G status",
                "Your days usually do not count, so you are probably a nonresident who files Form 1040-NR. Household staff on an A-3 or G-5 visa are different: their days count, so choose 'None of these' for them. Pay from a foreign government or an international organization can also be exempt.",
                steps,
            );
        }
        ExemptGroup::None | ExemptGroup::Unanswered => false,
    };

    let countable = if exempt_now {
        match (r.exempt_all_year.unanswered(), r.exempt_all_year.yes(), r.nonexempt_days) {
            (true, _, _) => {
                issues.fix(
                    "residency.exempt_all_year",
                    SECTION,
                    "Say whether you held that status for all your 2026 days",
                    "If you changed status during 2026, for example from F-1 to H-1B, the days after the change count.",
                );
                return Determination::new(Track::Unknown, "One more answer is needed.", steps);
            }
            (_, true, _) => 0,
            (_, false, Some(nonexempt)) => nonexempt.min(days),
            (_, false, None) => {
                issues.fix(
                    "residency.nonexempt_days",
                    SECTION,
                    "Enter the 2026 days that were not in F, J, M or Q status",
                    "Those days count toward the presence test.",
                );
                return Determination::new(Track::Unknown, "One more answer is needed.", steps);
            }
        }
    } else {
        days
    };

    // Earlier years only matter once there are enough countable days in 2026.
    let prior = |days: Option<u16>, exempt: ExemptDays, counted: Option<u16>| match exempt {
        ExemptDays::All => 0,
        ExemptDays::Part => counted.unwrap_or(0).min(days.unwrap_or(0)),
        ExemptDays::None | ExemptDays::Unanswered => days.unwrap_or(0),
    };
    let earlier_years_count = countable >= nr.presence_minimum;
    let mut asks = if earlier_years_count { vec!["prior_exempt"] } else { vec![] };
    if earlier_years_count {
        if r.days_prior1.is_none() || r.days_prior2.is_none() {
            issues.fix(
                "residency.prior_days",
                SECTION,
                "Enter your days in the United States in 2025 and 2024",
                "The presence test also counts a third of your 2025 days and a sixth of your 2024 days. Enter 0 if you were not here.",
            );
            return Determination::new(Track::Unknown, "Two more numbers are needed.", steps).asking(&asks);
        }
        let open = |days: Option<u16>, exempt: ExemptDays, counted: Option<u16>| {
            days.unwrap_or(0) > 0 && (exempt == ExemptDays::Unanswered || (exempt == ExemptDays::Part && counted.is_none()))
        };
        if open(r.days_prior1, r.prior1_exempt, r.prior1_counted) || open(r.days_prior2, r.prior2_exempt, r.prior2_counted) {
            issues.fix(
                "residency.prior_exempt",
                SECTION,
                "Say whether your days in 2025 and 2024 were exempt",
                "Days in those years do not count toward the presence test if you were an exempt student, teacher or trainee, the family of one, or in A or G status.",
            );
            return Determination::new(Track::Unknown, "One more answer is needed.", steps).asking(&asks);
        }
    }
    let first = prior(r.days_prior1, r.prior1_exempt, r.prior1_counted);
    let second = prior(r.days_prior2, r.prior2_exempt, r.prior2_counted);
    let weighted = Decimal::from(countable) + Decimal::from(first) / Decimal::from(3) + Decimal::from(second) / Decimal::from(6);
    let met = countable >= nr.presence_minimum && weighted >= nr.presence_days;
    steps.push(if earlier_years_count {
        format!(
            "Presence test: {countable} countable days in 2026, plus a third of {first} in 2025, plus a sixth of {second} in 2024, is {}. The test needs {} in total.",
            weighted.round_dp(1).normalize(),
            nr.presence_days
        )
    } else {
        format!("That leaves {countable} countable days in 2026. The presence test needs at least {}.", nr.presence_minimum)
    });

    if met {
        // Presence for the whole year makes a full-year resident. A mid-year start does not.
        asks.extend(["resident_last_year", "first_day", "moved_away"]);
        if r.resident_last_year.unanswered() {
            issues.fix(
                "residency.resident_last_year",
                SECTION,
                "Say whether you were a U.S. resident for tax purposes on any day of 2025",
                "If you were, your residency goes on from January 1, 2026. If you were not, it may have started part way through 2026.",
            );
            return Determination::new(Track::Unknown, "One more answer is needed.", steps).asking(&asks);
        }
        if r.moved_away.unanswered() {
            issues.fix(
                "residency.moved_away",
                SECTION,
                "Say whether you left the United States for good during 2026",
                "Your residency can then end on the day you left, which splits the year into two parts.",
            );
            return Determination::new(Track::Unknown, "One more answer is needed.", steps).asking(&asks);
        }
        let first_day = DateYmd::parse(&r.first_day);
        if r.resident_last_year.no() && first_day.is_none() {
            issues.fix(
                "residency.first_day",
                SECTION,
                "Enter your first day in the United States in 2026",
                "If you were not a resident in 2025, your residency starts on that day. Enter 01/01/2026 if you were already here.",
            );
            return Determination::new(Track::Unknown, "One more answer is needed.", steps).asking(&asks);
        }
        let arrived_late = first_day.is_some_and(|day| day.ordinal() > 1);
        let counted_from_january = !exempt_now;
        if r.moved_away.yes() {
            return dual(issues, "You meet the presence test but left the United States for good during 2026. Your residency lasts through December 31 unless you file a statement that it ended on the day you left. A preparer can tell you which is better.").asking(&asks);
        }
        if !r.resident_last_year.yes() && (arrived_late || !counted_from_january) {
            return dual(issues, "You meet the presence test, but your residency started part way through 2026.").asking(&asks);
        }
        if days < 183 {
            issues.review(
                "residency.closer_connection",
                SECTION,
                "You may qualify as a nonresident through a closer connection to another country",
                "You were here fewer than 183 days in 2026. If your tax home and closer ties were in one other country, Form 8840 can change the result.",
                PUB519,
            );
        }
        steps.push("You meet the test, so you are a U.S. resident for tax purposes.".into());
        let result = Determination::new(Track::Resident, "You file Form 1040 as a resident alien.", steps).asking(&asks);
        issues.review(
            "residency.treaty_tiebreaker",
            SECTION,
            "Check whether a treaty treats you as a resident of another country",
            "If another country also taxes you as a resident, a treaty tie-breaker rule may let you file Form 1040-NR with Form 8833. Most people who live and work in the United States can skip this.",
            PUB519,
        );
        return result;
    }

    if part_year_card {
        return dual(issues, "You held a green card for part of 2026 and do not meet the presence test for the rest.").asking(&asks);
    }
    // Publication 519, Last Year of Residency: someone who was a resident at the end of 2025 and is
    // not one in any part of 2026 stopped being one on December 31, 2025.
    steps.push("You do not meet the test, so you are a nonresident for tax purposes.".into());
    let mut result = Determination::new(Track::Nonresident, "You file Form 1040-NR as a nonresident.", steps).asking(&asks);
    result.needs_8843 = exempt_now;
    result.payroll_tax_exempt = matches!(r.exempt_group, ExemptGroup::Student | ExemptGroup::Teacher);
    if exempt_now {
        issues.note(
            "residency.family_8843",
            SECTION,
            "Your family here sends its own Forms 8843",
            "A spouse and children in F-2, J-2, M-2 or Q-3 status each send Form 8843, even babies and even without income. TaxVault makes only yours.",
            "Form 8843 (2026) instructions",
        );
    }
    if facts.filing.status == FilingStatus::MarriedSeparate && countable >= nr.presence_minimum {
        issues.opportunity("residency.first_year_choice", SECTION, "Two choices together may let you file jointly", "You can choose to be a resident for part of 2026 if you meet the presence test in 2027, and in 2026 you were here 31 days in a row and on 75% of the days from the first of them to December 31. Days as an exempt student or scholar do not count for this. As a couple you can then choose to file jointly for the whole year, on worldwide income, which often costs less. You file after you have met the 2027 test, so ask for an extension. TaxVault does not prepare this.", "Publication 519, chapter 1, First-Year Choice and Nonresident Spouse Treated as a Resident");
    }
    if !facts.nonresident.filed_before.no() {
        prior_form(&facts.nonresident.last_return, issues);
    }
    result
}

/// Schedule OI asks for the latest return and its form, which shows a common mistake.
fn prior_form(latest: &str, issues: &mut Issues) {
    let form = latest.to_ascii_lowercase().replace(['-', ' '], "");
    if form.contains("1040nr") {
        return;
    }
    let (title, start) = if form.contains("1040") {
        (
            "Your latest return may have used the wrong form",
            format!(
                "You entered '{}'. If the same facts made you a nonresident in that year, it should have been Form 1040-NR.",
                latest.trim()
            ),
        )
    } else {
        (
            "Check that last year's return used the right form",
            "If the same facts made you a nonresident in 2025, that return should have been Form 1040-NR, not Form 1040.".to_string(),
        )
    };
    issues.review(
        "residency.prior_form",
        SECTION,
        title,
        format!("{start} Form 1040-X with the right return attached corrects it, and your state return can change too. Most mainstream tax software only prepares Form 1040, so this mistake is common among students."),
        "Instructions for Form 1040-X, Resident and nonresident aliens",
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::issues::Level;
    use crate::rules::rules;

    fn student(years_before: u8) -> Return {
        let mut facts = Return { tax_year: 2026, ..Return::default() };
        let r = &mut facts.residency;
        r.group = ImmigrationGroup::Visa;
        r.exempt_group = ExemptGroup::Student;
        r.exempt_years_before = Some(years_before);
        r.exempt_all_year = YesNo::Yes;
        r.days_current = Some(350);
        r.days_prior1 = Some(360);
        r.days_prior2 = Some(360);
        r.prior1_exempt = ExemptDays::All;
        r.prior2_exempt = ExemptDays::All;
        r.resident_last_year = YesNo::No;
        r.first_day = "2026-01-01".into();
        r.moved_away = YesNo::No;
        facts
    }

    fn run(facts: &Return) -> (Determination, Issues) {
        let mut issues = Issues::default();
        let result = determine(facts, rules(), &mut issues);
        (result, issues)
    }

    #[test]
    fn unanswered_never_defaults_to_a_form() {
        let (result, issues) = run(&Return::default());
        assert_eq!(result.track, Track::Unknown);
        assert!(issues.has(Level::Fix));
    }

    #[test]
    fn student_in_year_five_is_nonresident_with_form_8843() {
        let (result, _) = run(&student(4));
        assert_eq!(result.track, Track::Nonresident);
        assert!(result.needs_8843 && result.payroll_tax_exempt);
    }

    #[test]
    fn student_in_year_six_is_a_full_year_resident() {
        let (result, _) = run(&student(5));
        assert_eq!(result.track, Track::Resident);
    }

    #[test]
    fn autumn_h1b_change_stays_nonresident() {
        let mut facts = student(3);
        facts.residency.exempt_all_year = YesNo::No;
        facts.residency.nonexempt_days = Some(92);
        assert_eq!(run(&facts).0.track, Track::Nonresident);
    }

    #[test]
    fn spring_h1b_change_is_dual_status_and_stopped() {
        let mut facts = student(3);
        facts.residency.exempt_all_year = YesNo::No;
        facts.residency.nonexempt_days = Some(200);
        let (result, issues) = run(&facts);
        assert_eq!(result.track, Track::DualStatus);
        assert!(issues.has(Level::Unsupported));
    }

    #[test]
    fn publication_519_example_120_days_each_year_is_not_enough() {
        // 120 + 40 + 20 = 180.
        let mut facts = student(0);
        facts.residency.exempt_group = ExemptGroup::None;
        facts.residency.days_current = Some(120);
        facts.residency.days_prior1 = Some(120);
        facts.residency.days_prior2 = Some(120);
        facts.residency.prior1_exempt = ExemptDays::None;
        facts.residency.prior2_exempt = ExemptDays::None;
        let (result, _) = run(&facts);
        assert!(result.steps.iter().any(|step| step.contains("in 2024, is 180. The test needs 183")), "{:?}", result.steps);
        assert_eq!(result.track, Track::Nonresident);
        assert!(!result.payroll_tax_exempt);
    }

    /// H-1B since October 1, 2025, after years as a student. Only the last 92 days of 2025 count.
    #[test]
    fn a_partly_exempt_year_counts_in_part() {
        let mut facts = student(0);
        let r = &mut facts.residency;
        r.exempt_group = ExemptGroup::None;
        (r.days_current, r.days_prior1, r.prior1_exempt) = (Some(160), Some(350), ExemptDays::Part);
        assert!(run(&facts).1 .0.iter().any(|issue| issue.code == "residency.prior_exempt"), "the days that count are missing");
        facts.residency.prior1_counted = Some(92);
        // 160 + 92/3 = 190.7 is enough. 120 + 92/3 = 150.7 is not.
        let days =
            |facts: &Return, total: &str| run(facts).0.steps.iter().any(|step| step.contains(&format!("in 2024, is {total}. The test")));
        assert!(run(&facts).0.track == Track::Resident && days(&facts, "190.7"));
        facts.residency.days_current = Some(120);
        assert!(run(&facts).0.track == Track::Nonresident && days(&facts, "150.7"));
    }

    /// Social Security: Publication 519, chapter 8, ties the exemption to being a nonresident in
    /// the status, not to the exempt years.
    #[test]
    fn the_payroll_tax_exemption_outlasts_the_exempt_years() {
        let mut facts = student(5);
        facts.residency.days_current = Some(151);
        let (result, _) = run(&facts);
        assert_eq!(result.track, Track::Nonresident);
        assert!(result.payroll_tax_exempt && !result.needs_8843);
        facts.residency.exempt_group = ExemptGroup::Teacher;
        facts.residency.exempt_years_in_last_six = Some(1);
        let (result, _) = run(&facts);
        assert!(result.payroll_tax_exempt && result.needs_8843);
    }

    /// Publication 519, Last Year of Residency. Residency ended on December 31, 2025.
    #[test]
    fn a_resident_of_2025_who_leaves_in_january_is_a_nonresident_all_year() {
        let mut facts = student(0);
        let r = &mut facts.residency;
        r.exempt_group = ExemptGroup::None;
        (r.days_current, r.resident_last_year, r.prior1_exempt, r.prior2_exempt) =
            (Some(20), YesNo::Yes, ExemptDays::None, ExemptDays::None);
        let (result, issues) = run(&facts);
        assert_eq!(result.track, Track::Nonresident);
        assert!(!issues.has(Level::Unsupported) && !result.needs_8843);
    }

    /// Their days usually do not count, and the program does not have their other rules.
    #[test]
    fn families_and_embassy_staff_are_stopped_before_any_form() {
        for group in [ExemptGroup::Family, ExemptGroup::Official] {
            let mut facts = student(0);
            facts.residency.exempt_group = group;
            let (result, issues) = run(&facts);
            assert_eq!(result.track, Track::Unknown);
            assert!(issues.has(Level::Unsupported));
        }
    }

    /// Sections 6013(g) and 3121(b)(19): the choice with a spouse changes income tax only.
    #[test]
    fn the_election_keeps_the_payroll_tax_exemption() {
        let mut facts = student(2);
        facts.filing.status = FilingStatus::MarriedJoint;
        facts.residency.spouse_election = YesNo::Yes;
        let (result, _) = run(&facts);
        assert_eq!(result.track, Track::Resident);
        assert!(result.spouse_election && result.payroll_tax_exempt);
    }

    #[test]
    fn the_latest_return_shows_a_wrong_form() {
        let title = |latest: &str| {
            let mut facts = student(3);
            facts.nonresident.last_return = latest.into();
            run(&facts).1 .0.into_iter().find(|issue| issue.code == "residency.prior_form").map(|issue| issue.title)
        };
        assert_eq!(title("2025 Form 1040-NR"), None);
        assert_eq!(title("2025, 1040 NR"), None);
        assert_eq!(title("2025 Form 1040").as_deref(), Some("Your latest return may have used the wrong form"));
        assert_eq!(title("").as_deref(), Some("Check that last year's return used the right form"));
    }

    #[test]
    fn citizen_files_1040() {
        let mut facts = Return::default();
        facts.residency.group = ImmigrationGroup::Citizen;
        assert_eq!(run(&facts).0.track, Track::Unknown);
        facts.residency.all_year = YesNo::Yes;
        assert_eq!(run(&facts).0.track, Track::Resident);
        facts.residency.all_year = YesNo::No;
        assert_eq!(run(&facts).0.track, Track::DualStatus);
    }

    /// A blank answer that could change the form stops the result instead of picking one.
    #[test]
    fn every_answer_that_decides_the_form_is_required() {
        let resident = student(5);
        assert_eq!(run(&resident).0.asks, ["prior_exempt", "resident_last_year", "first_day", "moved_away"]);
        type Clear = fn(&mut taxvault_core::Residency);
        let blanks: [(&str, Clear); 6] = [
            ("residency.prior_days", |r| r.days_prior2 = None),
            ("residency.prior_exempt", |r| r.prior1_exempt = ExemptDays::Unanswered),
            ("residency.resident_last_year", |r| r.resident_last_year = YesNo::Unanswered),
            ("residency.first_day", |r| r.first_day.clear()),
            ("residency.moved_away", |r| r.moved_away = YesNo::Unanswered),
            ("residency.exempt_years", |r| r.exempt_years_before = None),
        ];
        for (code, clear) in blanks {
            let mut facts = resident.clone();
            clear(&mut facts.residency);
            let (result, issues) = run(&facts);
            assert_eq!(result.track, Track::Unknown, "{code}");
            assert!(issues.0.iter().any(|issue| issue.code == code && issue.level == Level::Fix), "{code}");
        }
        // Exempt all year: 2025 and 2024 cannot change the form, so nothing more is asked.
        assert!(run(&student(2)).0.asks.is_empty() || run(&student(2)).0.asks == ["spouse_election"]);
    }

    #[test]
    fn a_first_day_after_january_1_is_dual_status() {
        let mut facts = student(5);
        facts.residency.first_day = "2026-03-10".into();
        assert_eq!(run(&facts).0.track, Track::DualStatus);
        facts.residency.resident_last_year = YesNo::Yes;
        assert_eq!(run(&facts).0.track, Track::Resident);
    }

    #[test]
    fn a_married_nonresident_has_to_answer_the_election_question() {
        let mut facts = student(2);
        let open = |facts: &Return| run(facts).1 .0.iter().any(|issue| issue.code == "residency.spouse_election");
        assert!(!open(&facts), "the filing status is not known yet");
        facts.filing.status = FilingStatus::MarriedSeparate;
        assert!(open(&facts));
        facts.residency.spouse_election = YesNo::No;
        assert!(!open(&facts));
        facts.filing.status = FilingStatus::Single;
        facts.residency.spouse_election = YesNo::Yes;
        assert_eq!(run(&facts).0.track, Track::Nonresident, "a single person cannot elect with a spouse");
    }

    #[test]
    fn a_nonresident_spouse_on_a_joint_return_needs_the_election() {
        let mut facts = Return { tax_year: 2026, ..Return::default() };
        facts.residency.group = ImmigrationGroup::Citizen;
        facts.residency.all_year = YesNo::Yes;
        let codes = |facts: &Return| {
            let (result, issues) = run(facts);
            assert_eq!(result.track, Track::Resident);
            (result.spouse_election, issues.0.into_iter().map(|issue| issue.code).collect::<Vec<_>>())
        };
        facts.filing.status = FilingStatus::MarriedSeparate;
        assert_eq!(codes(&facts), (false, vec![]));
        facts.filing.status = FilingStatus::MarriedJoint;
        assert_eq!(codes(&facts), (false, vec!["residency.spouse_resident".into()]));
        facts.residency.spouse_resident = YesNo::Yes;
        assert_eq!(codes(&facts), (false, vec![]));
        facts.residency.spouse_resident = YesNo::No;
        assert_eq!(codes(&facts), (false, vec!["residency.spouse_treated".into()]));
        facts.residency.spouse_election = YesNo::No;
        assert_eq!(codes(&facts), (false, vec!["residency.spouse_joint".into()]));
        facts.residency.spouse_election = YesNo::Yes;
        assert_eq!(codes(&facts), (true, vec!["residency.election_statement".into()]));
    }

    #[test]
    fn spouse_election_overrides_nonresident_and_requires_joint() {
        let mut facts = student(2);
        facts.residency.spouse_election = YesNo::Yes;
        let (result, issues) = run(&facts);
        assert_eq!(result.track, Track::Resident);
        assert!(issues.0.iter().any(|i| i.code == "residency.election_joint"));
        assert!(issues.0.iter().any(|i| i.code == "residency.election_statement"));
    }
}
