//! Who is on the return: filing status rules, ages, and what each dependent qualifies for.

use serde::Serialize;
use taxvault_core::{
    money, DateYmd, Dependent, FilingStatus, HohMarriage, MarriedDuringYear, NumberKind, OtherClaim, Person, Relationship, Return,
    SinceBirth, YesNo,
};

use crate::issues::Issues;
use crate::residency::Track;
use crate::rules::Rules;

const PUB501: &str = "Publication 501; Instructions for Form 1040 (2026), Who Qualifies as Your Dependent";

#[derive(Clone, Debug, Default, Serialize)]
pub struct DependentResult {
    pub index: usize,
    pub name: String,
    pub relationship: String,
    /// Can be listed as a dependent.
    pub claimable: bool,
    pub qualifying_child: bool,
    pub child_tax_credit: bool,
    pub other_dependent_credit: bool,
    /// Counts for the earned income credit with a work-valid Social Security number.
    pub earned_income_child: bool,
    /// Meets every earned income test except the number.
    pub earned_income_child_without_number: bool,
    /// Under 13, or unable to care for themselves.
    pub care_person: bool,
    /// Meets every other test for care costs, at any age.
    pub care_if_unable: bool,
    /// For more than half of the year, or of the time since a birth during the year.
    pub lived_with_you: bool,
    /// For all of it.
    pub all_year: bool,
    pub months: u8,
    /// The number Schedule EIC asks for.
    pub months_in_us: u8,
    /// The other parent claims this child with Form 8332. Only the credits that stay behind count.
    pub released: bool,
    /// Aged 19 to 23 and in school, which is when the forms ask.
    pub full_time_student: bool,
    /// Why the answer came out this way.
    pub why: String,
}

#[derive(Clone, Debug, Default)]
pub struct People {
    pub dependents: Vec<DependentResult>,
    pub you_65: bool,
    pub spouse_65: bool,
    pub you_blind: bool,
    pub spouse_blind: bool,
    pub you_ssn: bool,
    pub spouse_ssn: bool,
    pub your_age: Option<i32>,
    pub spouse_age: Option<i32>,
    /// The same, counting a birthday as reached on the day before.
    pub your_legal_age: Option<i32>,
    pub spouse_legal_age: Option<i32>,
    /// Child who gives the filing status without being a dependent.
    pub status_child: String,
}

impl People {
    pub fn count(&self, test: impl Fn(&DependentResult) -> bool) -> usize {
        self.dependents.iter().filter(|d| test(d)).count()
    }
}

const EXPIRED_ITIN: &str = "An ITIN expires when it is on no federal return for three years in a row. If it was on none for 2023, 2024 and 2025, renew it with Form W-7. Otherwise the refund is held and credits are refused.";

pub fn read(facts: &Return, rules: &Rules, track: Track, issues: &mut Issues) -> People {
    let year = rules.federal.meta.tax_year;
    let status = facts.filing.status;
    let joint = status == FilingStatus::MarriedJoint;

    person_checks(&facts.you, "you", year, track, issues);
    if joint {
        person_checks(&facts.spouse, "spouse", year, track, issues);
    }
    status_checks(facts, rules, track, issues);

    // The age of a spouse who died is the one on that day.
    let year_end = DateYmd::year_end(year);
    let last_day = spouse_death(facts).unwrap_or(year_end).min(year_end);
    let (your_legal_age, spouse_legal_age) =
        (facts.you.dob().map(|dob| dob.legal_age_on(year_end)), facts.spouse.dob().map(|dob| dob.legal_age_on(last_day)));
    let mut people = People {
        you_65: your_legal_age.is_some_and(|age| age >= 65),
        spouse_65: spouse_legal_age.is_some_and(|age| age >= 65),
        you_blind: facts.you.blind,
        spouse_blind: facts.spouse.blind,
        you_ssn: facts.you.has_work_ssn(),
        spouse_ssn: facts.spouse.has_work_ssn(),
        your_age: facts.you.dob().map(|dob| dob.age_on(year_end)),
        spouse_age: facts.spouse.dob().map(|dob| dob.age_on(last_day)),
        your_legal_age,
        spouse_legal_age,
        dependents: Vec::new(),
        status_child: String::new(),
    };
    for (index, dependent) in facts.dependents.iter().enumerate() {
        people.dependents.push(classify(facts, dependent, index, rules, track, issues));
    }
    status_person(facts, &mut people, track, issues);
    if claimed(facts) && !facts.dependents.is_empty() && facts.filing.status != FilingStatus::MarriedJoint {
        issues.review(
            "people.dependent_with_dependents",
            "people",
            "You cannot list dependents, because someone can claim you",
            "That turns off the child tax credit and the credit for other dependents. The earned income credit for a child who lived with you can still apply. Check the answer about being claimed first.",
            PUB501,
        );
    }
    people
}

/// Someone else can claim a person on this return, who then cannot claim anybody.
fn claimed(facts: &Return) -> bool {
    let joint = facts.filing.status == FilingStatus::MarriedJoint;
    facts.you.claimed_as_dependent.yes() || (joint && facts.spouse.claimed_as_dependent.yes())
}

/// Head of household and surviving spouse both rest on one other person.
fn status_person(facts: &Return, people: &mut People, track: Track, issues: &mut Issues) {
    let filing = &facts.filing;
    let head = filing.status == FilingStatus::HeadOfHousehold;
    if !head && filing.status != FilingStatus::SurvivingSpouse {
        return cheaper_status(facts, people, track, issues);
    }
    let own_child = filing.separated() && !filing.head_with_nonresident_spouse();
    let found: Vec<(&Dependent, &DependentResult)> = facts
        .dependents
        .iter()
        .zip(&people.dependents)
        .filter(|(d, result)| if head { makes_head_of_household(d, result, own_child) } else { makes_surviving_spouse(d, result) })
        .collect();
    let at_home = found.iter().any(|(_, result)| result.lived_with_you);
    if head && !found.is_empty() && !at_home {
        if filing.paid_for_parents_home.unanswered() {
            issues.fix("filing.parents_home", "filing", "Say whether you paid more than half the cost of your parent's home", "A parent you can claim makes you head of household even in another home. You have to have paid more than half of what that home cost, and it has to have been the parent's main home for all of 2026. A place in a home for the elderly counts.");
        }
    } else if head && !filing.paid_over_half_of_home.yes() {
        issues.fix(
            "filing.hoh_home",
            "filing",
            "Head of household needs you to pay more than half the cost of the home",
            "Count rent or mortgage interest, property tax, utilities, repairs and food eaten at home.",
        );
    }
    if !found.is_empty() && (at_home || !head || !filing.paid_for_parents_home.no()) {
        // Form 1040 asks for the name of a child who qualifies you without being a dependent.
        let listed = found.iter().any(|(_, result)| result.claimable);
        let name = if listed { String::new() } else { found[0].1.name.clone() };
        people.status_child = name;
    } else if !head {
        issues.fix("filing.qss_child", "filing", "This status needs your child or stepchild, at home for all of 2026", "Add the child under Dependents. Foster children do not count. You have to be able to claim the child, apart from the child's income, a joint return of the child, or someone being able to claim you. Without one, the status is single or head of household.");
    } else if own_child {
        issues.fix("filing.hoh_person", "filing", "Head of household needs your own child when you are still married", "Your child, stepchild or foster child has to have lived with you for more than half of 2026, and you have to be able to claim the child, unless you signed Form 8332 for the other parent. Otherwise choose married filing separately or a joint return.");
    } else {
        issues.fix("filing.hoh_person", "filing", "Nobody on this return makes you head of household", "It takes a qualifying child who lived with you for more than half of 2026, a relative you can claim who lived with you that long, or a parent you can claim whose home you mostly paid for. A friend or cousin does not count, and neither does a grown child who is not your dependent. If the other parent claims your child with a Form 8332 that you signed, add the child under Dependents and say so there. Otherwise choose single.");
    }
}

/// Head of household usually costs less than the status a single or separated parent picks first.
fn cheaper_status(facts: &Return, people: &People, track: Track, issues: &mut Issues) {
    let filing = &facts.filing;
    let single = filing.status == FilingStatus::Single && filing.married_during_year != MarriedDuringYear::Widowed;
    if track == Track::Nonresident || !(single || filing.separated()) {
        return;
    }
    let pairs = facts.dependents.iter().zip(&people.dependents);
    if let Some((_, result)) = pairs.into_iter().find(|(d, result)| makes_head_of_household(d, result, !single)) {
        let home = if result.lived_with_you {
            format!("the home where you and {} lived for more than half of 2026", result.name)
        } else {
            format!("the home where {} lived for all of 2026", result.name)
        };
        issues.opportunity(
            "filing.hoh_maybe",
            "filing",
            "Head of household may lower your tax",
            format!("You can choose it if you paid more than half the cost of {home}. Rent or mortgage interest, property tax, utilities, repairs and food eaten at home count."),
            PUB501,
        );
    }
}

/// Married persons who live apart, in the instructions for Form 1040: they count as unmarried when
/// they kept up the home where a child of their own lived.
fn apart_with_a_child(facts: &Return, people: &People) -> bool {
    let mut pairs = facts.dependents.iter().zip(&people.dependents);
    facts.filing.separated()
        && facts.filing.paid_over_half_of_home.yes()
        && pairs.any(|(d, result)| makes_head_of_household(d, result, true))
}

/// A nonresident spouse at home opens head of household, and nothing else: rules that want a
/// joint return from married people still do.
pub fn head_and_still_married(facts: &Return, people: &People) -> bool {
    facts.filing.head_with_nonresident_spouse() && !apart_with_a_child(facts, people)
}

/// Publication 501, Table 4. Someone still married needs a child of their own.
fn makes_head_of_household(d: &Dependent, result: &DependentResult, still_married: bool) -> bool {
    if still_married {
        return (d.relationship.son_or_daughter() || matches!(d.relationship, Relationship::Stepchild | Relationship::FosterChild))
            && result.lived_with_you
            && (result.claimable || (result.released && result.qualifying_child));
    }
    match d.relationship {
        Relationship::Parent => result.claimable,
        Relationship::NotRelated | Relationship::Unanswered => false,
        _ => result.lived_with_you && (result.claimable || result.qualifying_child),
    }
}

/// A child at home all year, claimed or kept from it only by the child's income or joint return.
fn makes_surviving_spouse(d: &Dependent, result: &DependentResult) -> bool {
    (d.relationship.son_or_daughter() || d.relationship == Relationship::Stepchild)
        && result.all_year
        && d.citizen_or_resident.yes()
        && !result.released
        && (result.claimable || result.qualifying_child || d.you_supported.yes())
}

/// In nine states, spouses who file separately usually each report half of what both earned.
fn community_property(facts: &Return, track: Track, issues: &mut Issues) {
    let filing = &facts.filing;
    if !filing.married_without_joint_return() || track == Track::Nonresident {
        return;
    }
    let california = facts.california.status.resident();
    if !california && filing.community_state.unanswered() {
        issues.fix("filing.community_state", "filing", "Say whether one of you had a permanent home under community property laws", "Arizona, California, Idaho, Louisiana, Nevada, New Mexico, Texas, Washington, Wisconsin and many other countries divide most income between spouses, which changes a separate return. What counts is the permanent legal home of either of you, also while you lived elsewhere for a time.");
    }
    if !california && !filing.community_state.yes() {
        return;
    }
    let ended = filing.unmarried();
    match filing.community_split {
        YesNo::Unanswered => issues.fix("filing.community", "filing", "Say whether your income is only your own under state law", "In a community property state, each spouse usually reports half of what both earned while the marriage lasted, and half of the tax withheld."),
        YesNo::No if ended => issues.unsupported("filing.community", "filing", "Part of your income has to be split with your former spouse under state law", "In a community property state, each of you reports half of what both earned until the marriage ended, and attaches Form 8958. TaxVault does not make that split.", "Use a preparer or software that prepares Form 8958."),
        YesNo::No => issues.unsupported("filing.community", "filing", "Your income has to be split with your spouse under state law", "On separate returns in a community property state, each spouse reports half of the community income and attaches Form 8958. TaxVault does not make that split.", "Compare a joint return first. If you still want separate returns, use a preparer."),
        YesNo::Yes => {
            issues.review("filing.community_own", "filing", format!("Check that none of your income is shared with your {}", if ended { "former spouse" } else { "spouse" }), "This holds with a written agreement that keeps your earnings separate, when you lived apart all year without passing earnings to each other, or when your spouse was a nonresident for tax purposes and is not treated as a resident by a choice of the two of you. Interest, dividends and gains can still be shared even then.", "Publication 555; Publication 504, Community Property");
            // The instructions name no exception for income that needs no split.
            issues.review("filing.form_8958", "filing", "Add Form 8958 to your return", "Someone who files a separate return under community property laws attaches Form 8958, which shows whose income is whose. The instructions make no exception when all of it belongs to one of you. TaxVault does not make that form. Fill it in from irs.gov and mail it with this return. You can leave it out only if the two of you gave up all rights to community property, for example by a written agreement.", "Form 8958 (November 2023), Purpose of Form; Publication 555");
        }
    }
}

/// The day a spouse on a joint return died.
pub fn spouse_death(facts: &Return) -> Option<DateYmd> {
    let filing = &facts.filing;
    (filing.status == FilingStatus::MarriedJoint && filing.spouse_died).then(|| DateYmd::parse(&filing.spouse_death_date)).flatten()
}

fn person_checks(person: &Person, who: &str, year: u16, track: Track, issues: &mut Issues) {
    let (name, possessive) = if who == "you" { ("you", "your") } else { ("your spouse", "your spouse's") };
    if person.first_name.trim().is_empty() || person.last_name.trim().is_empty() {
        issues.fix(
            &format!("people.{who}.name"),
            "people",
            format!("Enter {possessive} name"),
            "Use the name on the Social Security card. A mismatch delays the return.",
        );
    }
    match person.dob() {
        None => issues.fix(
            &format!("people.{who}.dob"),
            "people",
            format!("Enter {possessive} date of birth"),
            "Age changes the standard deduction and several credits.",
        ),
        Some(dob) if dob.year() > year => {
            issues.fix(&format!("people.{who}.dob"), "people", format!("Check {possessive} date of birth"), "The date is after 2026.")
        }
        Some(_) => {}
    }
    match person.number_kind {
        NumberKind::Unanswered | NumberKind::Died => issues.fix(&format!("people.{who}.number"), "people", format!("Say what kind of taxpayer number {name} {}", if who == "you" { "have" } else { "has" }), "Several deductions and credits need a Social Security number that is valid for work. TaxVault asks for the kind here and never for the number itself."),
        NumberKind::None => issues.review(&format!("people.{who}.itin"), "people", format!("A taxpayer number is needed for {name}"), "Someone who can get a Social Security number applies for it first and files with it. Everyone else sends Form W-7 for an ITIN together with the paper return, and leaves the number on the return empty. The File page has the address.".to_string() + if track == Track::Nonresident { " Someone who only sends Form 8843 does not need a number." } else { "" }, "Instructions for Form W-7 (December 2024)"),
        NumberKind::Itin => issues.review(&format!("people.{who}.itin_valid"), "people", format!("Check that the ITIN of {name} is still valid"), EXPIRED_ITIN, "Instructions for Form 1040 (2026), IRS Individual Taxpayer Identification Numbers"),
        NumberKind::SsnWork | NumberKind::SsnNoWork => {}
    }
    if person.claimed_as_dependent.unanswered() {
        issues.fix(&format!("people.{who}.claimed"), "people", format!("Say whether someone else can claim {name} as a dependent"), "This applies even if that person does not actually claim the dependent. It changes the standard deduction and blocks some credits.");
    }
}

fn status_checks(facts: &Return, rules: &Rules, track: Track, issues: &mut Issues) {
    let filing = &facts.filing;
    let year = rules.federal.meta.tax_year;
    match filing.status {
        FilingStatus::Unanswered => issues.fix(
            "filing.status",
            "filing",
            "Choose a filing status",
            "It is based on December 31, 2026. TaxVault will not pick one for you.",
        ),
        FilingStatus::HeadOfHousehold => {
            if track == Track::Nonresident {
                issues.fix(
                    "filing.nr_head",
                    "filing",
                    "Form 1040-NR has no head of household status",
                    "Choose single or married filing separately.",
                );
            }
            match filing.hoh_marriage {
                HohMarriage::Unanswered => issues.fix(
                    "filing.hoh_marriage",
                    "filing",
                    "Say whether you were married on December 31, 2026",
                    "Head of household is for people who are not married, with two exceptions.",
                ),
                HohMarriage::Together => issues.fix(
                    "filing.hoh_married",
                    "filing",
                    "You cannot be head of household while you live with your spouse",
                    "Choose a joint return or married filing separately. Paying for the home does not change that.",
                ),
                HohMarriage::Unmarried => married_earlier(facts, track, issues),
                HohMarriage::NonresidentSpouse if filing.lived_apart_last_six_months.unanswered() => issues.fix(
                    "filing.lived_apart_six",
                    "filing",
                    "Say whether you lived apart from your spouse for the last 6 months of 2026",
                    "It decides about the earned income credit and the credit for Marketplace insurance.",
                ),
                HohMarriage::LivedApart | HohMarriage::NonresidentSpouse => {}
            }
            issues.review("filing.hoh", "filing", "Check the head of household rules", "This status is often claimed by mistake. Only one person can use it for the same child, and only one person can have paid more than half the cost of a home. Your spouse never counts as the person who qualifies you.", PUB501);
        }
        FilingStatus::SurvivingSpouse => {
            match filing.spouse_death_year {
                Some(death) if death == year - 1 || death == year - 2 => {}
                Some(death) if death == year => issues.fix("filing.qss_year", "filing", "File jointly for the year your spouse died", "Qualifying surviving spouse status starts the year after. If your spouse died in 2026 and you did not remarry, choose married filing jointly."),
                _ => issues.fix("filing.qss_year", "filing", "Enter the year your spouse died", "This status is only for the two years after the death, so it has to be 2024 or 2025 for a 2026 return."),
            }
            if filing.unmarried_since_death.unanswered() {
                issues.fix(
                    "filing.unmarried_since_death",
                    "filing",
                    "Say whether you stayed unmarried after your spouse died",
                    "Another marriage before the end of 2026 closes this status, even one that has ended. You also must have been able to file jointly for the year of the death.",
                );
            } else if filing.unmarried_since_death.no() {
                issues.fix(
                    "filing.qss_closed",
                    "filing",
                    "This status is not open to you",
                    "It is for people who did not marry again before the end of 2026, and who could have filed jointly for the year of the death. If you are unmarried now, look at head of household, and otherwise at single. If you are married, choose a joint or a separate return.",
                );
            }
            if !filing.paid_over_half_of_home.yes() {
                issues.fix(
                    "filing.qss_home",
                    "filing",
                    "This status needs you to pay more than half the cost of the home",
                    "The home has to be the main home of your dependent child for the whole year.",
                );
            }
        }
        FilingStatus::MarriedJoint => {
            if track == Track::Nonresident {
                issues.fix(
                    "filing.nr_joint",
                    "filing",
                    "Form 1040-NR has no joint return",
                    "Choose married filing separately, or use the election with a spouse who is a citizen or resident.",
                );
            }
            if filing.spouse_died {
                match spouse_death(facts) {
                    Some(day) if day.year() < year => issues.fix(
                        "filing.death_year",
                        "people",
                        "A joint return is only for the year your spouse died",
                        "If your spouse died before 2026, choose qualifying surviving spouse, head of household or single.",
                    ),
                    Some(_) => issues.review("filing.spouse_died", "people", "Sign for your spouse, and stop their income at the date of death", "Write 'Filing as surviving spouse' in the area where you sign. If someone else was appointed to handle the estate, that person signs too. The return covers your whole year, and your spouse's income up to the date of death. You cannot file together if you remarried in 2026.", "Instructions for Form 1040 (2026), Death of a Taxpayer"),
                    None => issues.fix(
                        "filing.death_date",
                        "people",
                        "Enter the date your spouse died",
                        "Form 1040 shows it at the top of page 1.",
                    ),
                }
            }
        }
        FilingStatus::MarriedSeparate => {
            if filing.spouse_itemizes.unanswered() && track != Track::Nonresident {
                issues.fix(
                    "filing.spouse_itemizes",
                    "filing",
                    "Say whether your spouse itemizes deductions",
                    "If one spouse itemizes, the other cannot take the standard deduction.",
                );
            }
            if filing.lived_apart_all_year.unanswered() {
                issues.fix(
                    "filing.lived_apart",
                    "filing",
                    "Say whether you lived apart from your spouse for all of 2026",
                    "It changes how Social Security benefits and IRA contributions are taxed.",
                );
            }
            if track != Track::Nonresident {
                if filing.lived_apart_all_year.no() && filing.lived_apart_last_six_months.unanswered() {
                    issues.fix(
                        "filing.lived_apart_six",
                        "filing",
                        "Say whether you lived apart from your spouse for the last 6 months of 2026",
                        "Form 1040 has a box for it, and it can allow the earned income credit.",
                    );
                }
                if facts.spouse.first_name.trim().is_empty() || facts.spouse.last_name.trim().is_empty() {
                    issues.fix(
                        "people.spouse.name",
                        "people",
                        "Enter your spouse's name",
                        "A separate return names your spouse on page 1.",
                    );
                }
            }
            issues.review("filing.own_income", "filing", "Check that only your own income is on this return", "A separate return has your own income, deductions and credits. Take out interest, dividends, sales and benefits that belong to your spouse. From an account in both names, usually half is yours.", "Publication 504, Married Filing Separately");
            if track != Track::Nonresident {
                issues.opportunity("filing.joint_compare", "filing", "Compare this with a joint return", "Filing separately blocks education credits and the student loan deduction, and it lowers several limits. A joint return usually costs less, but it makes both of you responsible for the whole tax.", PUB501);
            }
        }
        FilingStatus::Single => married_earlier(facts, track, issues),
    }
    community_property(facts, track, issues);
    if track != Track::Nonresident && filing.us_home_over_half.unanswered() {
        issues.fix(
            "filing.us_home",
            "filing",
            "Say whether your main home was in the United States for more than half of 2026",
            "Form 1040 asks this on page 1. It also decides whether some credits are available.",
        );
    }
}

/// Single people and heads of household can have been married for part of the year.
fn married_earlier(facts: &Return, track: Track, issues: &mut Issues) {
    match facts.filing.married_during_year {
        MarriedDuringYear::Unanswered => issues.fix(
            "filing.married_during",
            "filing",
            "Say whether you were married at any time in 2026",
            "A spouse who died in 2026, or a divorce during the year, changes how you file.",
        ),
        MarriedDuringYear::Widowed => issues.fix(
            "filing.widowed",
            "filing",
            "You still count as married for the year your spouse died",
            if track == Track::Nonresident {
                "Choose married filing separately. Form 1040-NR has no joint return."
            } else {
                "Choose the joint return. It covers your whole year and your spouse's income up to the date of death, and it usually costs less. Married filing separately is the other choice. If you married again in 2026, you file with your new spouse."
            },
        ),
        MarriedDuringYear::Ended | MarriedDuringYear::No => {}
    }
}

fn classify(facts: &Return, d: &Dependent, index: usize, rules: &Rules, track: Track, issues: &mut Issues) -> DependentResult {
    let year = rules.federal.meta.tax_year;
    let name = if d.name().is_empty() { format!("Dependent {}", index + 1) } else { d.name() };
    let key = |code: &str| format!("dependent.{index}.{code}");
    // For a child born during the year, only the time since birth counts.
    let born = d.dob().is_some_and(|dob| dob.year() == year);
    let (months, all_year) = match d.since_birth {
        _ if !born => (d.months_lived_with_you, d.months_lived_with_you == Some(12)),
        SinceBirth::Whole => (Some(12), true),
        SinceBirth::Most => (Some(12), false),
        SinceBirth::Less => (Some(0), false),
        SinceBirth::Unanswered => (None, false),
    };
    let at_home = months.unwrap_or(0) > 6;
    let months_in_us = match d.lived_in_us {
        YesNo::Yes if at_home => months.unwrap_or(0),
        YesNo::No if at_home && !born => d.months_in_us.unwrap_or(0).min(months.unwrap_or(0)),
        _ => 0,
    };
    let mut result = DependentResult {
        index,
        name: name.clone(),
        relationship: d.relationship.label().into(),
        lived_with_you: at_home,
        all_year,
        months: months.unwrap_or(0),
        months_in_us,
        ..DependentResult::default()
    };
    if d.first_name.trim().is_empty() || d.last_name.trim().is_empty() {
        issues.fix(
            &key("name"),
            "dependents",
            format!("Enter the first and last name of dependent {}", index + 1),
            "Use the name on the Social Security card.",
        );
    }
    let Some(dob) = d.dob() else {
        issues.fix(
            &key("dob"),
            "dependents",
            format!("Enter the date of birth of {name}"),
            "Age decides most of the rules for dependents.",
        );
        return result;
    };
    let missing = [
        (d.relationship == Relationship::Unanswered, "relationship"),
        (months.is_none(), if born { "time lived with you since birth" } else { "months lived with you" }),
        (d.citizen_or_resident.unanswered(), "citizen or resident"),
        (d.number_kind == NumberKind::Unanswered, "kind of taxpayer number"),
        (d.self_supporting.unanswered(), "own support"),
        (d.files_joint_return.unanswered(), "files a joint return"),
        (d.other_claim == OtherClaim::Unanswered, "whether someone else could claim this person"),
    ];
    let open: Vec<&str> = missing.iter().filter(|(gap, _)| *gap).map(|(_, label)| *label).collect();
    if !open.is_empty() {
        issues.fix(
            &key("answers"),
            "dependents",
            format!("Finish the questions about {name}"),
            format!("Still open: {}.", open.join(", ")),
        );
        return result;
    }
    if d.other_claim == OtherClaim::Open {
        issues.unsupported(
            &key("custody"),
            "dependents",
            format!("{name} may be claimed by more than one person"),
            "Only one return can use a child for the child tax credit, head of household, the earned income credit and the care credit. If two do, the IRS decides: a parent comes before anyone else, and between two parents the one the child lived with longer.",
            "Settle it with the other person and change this answer. Publication 501 has the rules. Use a preparer if you cannot agree.",
        );
        return result;
    }

    let joint = facts.filing.status == FilingStatus::MarriedJoint;
    let age = dob.age_at_year_end(year);
    let student_age = (19..24).contains(&age);
    if student_age && !d.disabled && d.relationship.child_type() && d.full_time_student.unanswered() {
        issues.fix(
            &key("student"),
            "dependents",
            format!("Say whether {name} was a full-time student"),
            "From 19 to 23, a child counts as your qualifying child only as a full-time student during some part of 5 months of 2026.",
        );
        return result;
    }
    result.full_time_student = student_age && d.full_time_student.yes();
    let mut age_test = age < 19 || result.full_time_student || d.disabled;
    // A qualifying child has to be younger than the taxpayer (or the spouse on a joint
    // return) unless permanently disabled.
    let older_reference = [facts.you.dob(), joint.then(|| facts.spouse.dob()).flatten()].into_iter().flatten().min();
    if !d.disabled && older_reference.is_some_and(|oldest| dob <= oldest) {
        age_test = false;
    }
    let release = form_8332(d, joint, at_home, &name, &key("release"), issues);
    let child = d.relationship.child_type() && age_test && at_home && !d.files_joint_return.yes();
    if !born && d.relationship.child_type() && (1..=6).contains(&result.months) && release != OtherClaim::Received {
        issues.review(
            &key("months"),
            "dependents",
            format!("Check the months for {name}"),
            format!("{} of 12 means that {name} lived mostly somewhere else, which takes away the child tax credit and other benefits. Enter 12 instead if {name} died in 2026, or was adopted or placed with you in 2026, and lived with you for the rest of that time.", result.months),
            "Instructions for Form 1040 (2026), Exception to time lived with you",
        );
    }
    result.qualifying_child = if release == OtherClaim::Received {
        age_test && !d.files_joint_return.yes() && !d.self_supporting.yes()
    } else {
        child && !d.self_supporting.yes()
    };
    result.released = release == OtherClaim::Released && result.qualifying_child;

    let related = !matches!(d.relationship, Relationship::NotRelated) || all_year;
    let relative_income = money(rules.federal.dependents.qualifying_relative_income);
    if !result.qualifying_child && (d.income_over_limit.unanswered() || d.you_supported.unanswered()) {
        issues.fix(&key("relative"), "dependents", format!("Answer the income and support questions about {name}"), format!("{name} does not meet the rules for a qualifying child, so the relative rules apply: income under {relative_income} and more than half of the support from you."));
    }
    let relative = related && d.income_over_limit.no() && d.you_supported.yes() && !d.files_joint_return.yes();
    let status_ok = d.citizen_or_resident.yes();
    if d.citizen_or_resident.no() {
        issues.unsupported(
            &key("citizenship"),
            "dependents",
            format!("{name} is not a U.S. citizen, national or resident"),
            "Resident means for tax purposes, so a child who lived here all year with a parent on a work visa usually counts. Residents of Canada and Mexico can sometimes be claimed, with extra rules that TaxVault does not cover.",
            "Remove this person, or use a preparer if you think the exception applies.",
        );
    }
    let own_dependent = status_ok && (result.qualifying_child || relative);
    result.claimable = own_dependent && !result.released && !claimed(facts);
    if own_dependent && !result.claimable {
        result.why = if result.released {
            format!("The other parent claims {name} with Form 8332. The earned income credit, head of household and the care credit stay with you")
        } else {
            format!("Someone can claim you, so you cannot claim {name}")
        };
    } else if !result.claimable {
        let reasons = [
            (d.files_joint_return.yes(), "files a joint return".to_string()),
            (d.relationship.child_type() && !age_test && !d.disabled, "is too old for a qualifying child".to_string()),
            (d.relationship.child_type() && !at_home, "lived with you for half of the time or less".to_string()),
            (d.relationship.child_type() && d.self_supporting.yes(), "paid more than half of their own support".to_string()),
            (!related, "is not related to you and did not live with you all year".to_string()),
            (d.income_over_limit.yes(), format!("had income of {relative_income} or more")),
            (d.you_supported.no(), "got half of their support or less from you".to_string()),
        ];
        let reasons: Vec<String> = reasons.into_iter().filter_map(|(holds, words)| holds.then_some(words)).collect();
        let why = if reasons.is_empty() { "does not meet the rules with these answers".to_string() } else { reasons.join(", and ") };
        result.why = format!("{name} {why}");
        if status_ok {
            issues.review(
                &key("not_claimable"),
                "dependents",
                format!("{name} does not qualify as a dependent"),
                format!("With your answers, {name} {why}. TaxVault leaves this person off the dependents list and gives no credit."),
                PUB501,
            );
        }
    }
    if result.claimable {
        other_claims(d, &result, &name, &key("shared"), issues);
    }
    let died = d.number_kind == NumberKind::Died;
    let work_ssn = d.number_kind == NumberKind::SsnWork || died;
    if (result.claimable || result.released) && died {
        issues.review(
            &key("died"),
            "dependents",
            format!("Attach a record for {name}"),
            "The return shows the word Died in place of the number. The IRS asks for a copy of the birth certificate, the death certificate or hospital records that show a live birth.",
            "Instructions for Form 1040 (2026), Social security number",
        );
    }
    if result.claimable && d.number_kind == NumberKind::None {
        issues.review(
            &key("number"),
            "dependents",
            format!("{name} needs a taxpayer number"),
            format!("Someone who can get a Social Security number gets it first, and a child under 17 with one brings a credit of up to {}. Everyone else applies for an ITIN with Form W-7, on top of this return. The credit of {} on this return counts only if you apply by the due date.", money(rules.federal.child_credit.child), money(rules.federal.child_credit.other_dependent)),
            "Instructions for Form 1040 (2026), Who Qualifies as Your Dependent, steps 3 and 5",
        );
    }
    if result.claimable && d.number_kind == NumberKind::Itin {
        issues.review(
            &key("itin_valid"),
            "dependents",
            format!("Check that the ITIN of {name} is still valid"),
            EXPIRED_ITIN,
            "Instructions for Form 1040 (2026), IRS Individual Taxpayer Identification Numbers",
        );
    }
    if track != Track::Nonresident {
        result.child_tax_credit = result.claimable && result.qualifying_child && age < 17 && work_ssn;
        result.other_dependent_credit = result.claimable && !result.child_tax_credit;
        let eic_child = child && months_in_us > 6;
        let listed = child || (at_home && result.claimable);
        if listed && d.lived_in_us.unanswered() {
            issues.fix(
                &key("lived_in_us"),
                "dependents",
                format!("Say whether {name} lived with you in the United States"),
                "The earned income credit needs more than half the year in the United States, and Form 1040 has a box for it.",
            );
        } else if listed && d.lived_in_us.no() && !born && d.months_in_us.is_none() {
            issues.fix(
                &key("months_in_us"),
                "dependents",
                format!("Enter the months in which {name} lived with you in the United States"),
                "More than half of the year counts for the earned income credit and for a box on Form 1040. Schedule EIC shows the number.",
            );
        }
        // On a joint return, the home of the other spouse can be the reason for the no.
        if listed && months_in_us > 6 && !joint && facts.filing.us_home_over_half.no() {
            issues.fix(
                &key("us_home"),
                "dependents",
                format!("Check where you and {name} lived"),
                format!("You said that {name} lived with you in the United States for more than half of 2026, but that your own main home was somewhere else for that long. Correct one of the two answers."),
            );
        }
        result.earned_income_child = eic_child && work_ssn;
        result.earned_income_child_without_number = eic_child && !work_ssn;
    } else if result.claimable {
        issues.unsupported(&key("nonresident"), "dependents", "Dependents on Form 1040-NR need a closer look", "Only residents of Canada, Mexico and South Korea, U.S. nationals, and students under Article 21(2) of the India treaty can claim dependents, each with its own rules.", "Use a preparer who handles Form 1040-NR.");
    }
    // Under 13 for care purposes. Someone who turned 13 in 2026 counts for part of the year,
    // so the expenses entered have to be from before the birthday. A birthday on January 1 leaves
    // no day. For someone disabled, their income, a joint return and being claimed yourself do
    // not matter.
    let under_13 = d.dob().zip(DateYmd::new(year, 1, 1)).is_some_and(|(born, new_year)| born.age_on(new_year) < 13);
    let young = result.qualifying_child && under_13 && (result.claimable || result.released);
    let own_child = d.relationship.child_type() && d.self_supporting.no();
    result.care_if_unable = at_home && status_ok && (own_child || (related && d.you_supported.yes()));
    result.care_person = (at_home && young) || (result.care_if_unable && d.unable_to_self_care.yes());
    if result.why.is_empty() {
        result.why = match (result.child_tax_credit, result.other_dependent_credit) {
            (true, _) => format!("Qualifying child, age {age} at the end of 2026, with a Social Security number valid for work"),
            (_, true) if result.qualifying_child && age < 17 => {
                "Qualifying child without a Social Security number valid for work, so the smaller credit applies".into()
            }
            (_, true) => format!("Dependent, age {age} at the end of 2026"),
            _ => "Listed as a dependent without a credit".into(),
        };
    }
    result
}

/// A Form 8332 release that fits the answers: `Released`, `Received`, or `Nobody`.
fn form_8332(d: &Dependent, joint: bool, at_home: bool, name: &str, code: &str, issues: &mut Issues) -> OtherClaim {
    let (released, received) = (d.other_claim == OtherClaim::Released, d.other_claim == OtherClaim::Received);
    if !released && !received {
        return OtherClaim::Nobody;
    }
    // On a joint return the parent can be the spouse.
    let parent = d.relationship.son_or_daughter() || (joint && d.relationship == Relationship::Stepchild);
    if !parent {
        issues.fix(code, "dependents", format!("Form 8332 does not fit {name}"), "Only a child's own parents can pass the claim from one to the other. Change the relationship, or the answer about who else could claim this person.");
        return OtherClaim::Nobody;
    }
    if released != at_home {
        issues.fix(
            code,
            "dependents",
            format!("Check who signs Form 8332 for {name}"),
            if released {
                "The parent the child lived with longer signs it. With your answers, the child lived with you for half of 2026 or less."
            } else {
                "The parent the child lived with longer signs it, and with your answers that is you. You do not need a release to claim the child."
            },
        );
        return OtherClaim::Nobody;
    }
    if released {
        issues.review(
            code,
            "dependents",
            format!("The other parent claims {name}, and you keep part of the benefits"),
            "The child tax credit goes to the other parent. The earned income credit, head of household and the care credit stay with you. This works when you two are divorced, separated or lived apart for the last 6 months of 2026, and the child got more than half of the support from the two of you.",
            "Instructions for Form 1040 (2026), Children of divorced or separated parents",
        );
        return OtherClaim::Released;
    }
    issues.review(
        code,
        "dependents",
        format!("Attach Form 8332 for {name}"),
        "The other parent has to sign it for 2026 without conditions. It gives you the child tax credit, but not head of household, the earned income credit or the care credit. This works when you two are divorced, separated or lived apart for the last 6 months of 2026, and the child got more than half of the support from the two of you.",
        "Instructions for Form 1040 (2026), Children of divorced or separated parents",
    );
    OtherClaim::Received
}

/// A dependent whom somebody else could also claim, and who agreed not to.
fn other_claims(d: &Dependent, result: &DependentResult, name: &str, code: &str, issues: &mut Issues) {
    if d.other_claim != OtherClaim::Agreed {
        return;
    }
    if !result.qualifying_child {
        issues.unsupported(
            code,
            "dependents",
            format!("{name} may be claimed by more than one person"),
            "Someone who is the qualifying child of another person who files cannot be your dependent as a relative, even if you both agree. When several people share the support of a parent, nobody may pay more than half, and Form 2120 decides who claims.",
            "If you paid more than half of the support yourself and nobody can claim this person as a child, answer that nobody else could. Otherwise use a preparer.",
        );
        return;
    }
    let (title, detail) = if d.relationship.son_or_daughter() {
        (
            format!("Only you can use {name} on a 2026 return"),
            "The child tax credit, head of household, the earned income credit and the care credit go together. The other person cannot use the child for any of them.",
        )
    } else {
        (
            format!("Compare your income with that of {name}'s parents"),
            "When a parent could claim the child and does not, someone else can, but only with a higher adjusted gross income than every parent who could. The other person cannot use the child for any credit or for head of household.",
        )
    };
    issues.review(code, "dependents", title, detail, "Instructions for Form 1040 (2026), Qualifying child of more than one person");
}

/// Joint Return Test in Publication 501: nobody can claim someone who files a joint return, unless
/// the couple only wants back tax that was withheld or paid early.
pub fn claimed_on_a_joint_return(facts: &Return, more_than_a_refund: bool, issues: &mut Issues) {
    if facts.filing.status == FilingStatus::MarriedJoint && claimed(facts) && more_than_a_refund {
        issues.fix(
            "people.claimed_joint",
            "people",
            "Nobody can claim either of you on this joint return",
            "Someone who files a joint return can be claimed only when the couple files for nothing but tax that was withheld or paid early. This return does more, because you have to file it or because it brings credits. Answer no to the question about being claimed.",
        );
    }
}

/// Some credits ask whether another return really claims this person, not whether it could. On a
/// joint return with such a credit nobody can, so there is nothing to ask.
pub fn claimed_by_other(facts: &Return, issues: &mut Issues) -> bool {
    if facts.filing.status == FilingStatus::MarriedJoint || !claimed(facts) {
        return claimed(facts);
    }
    if facts.you.claimed_by_other.unanswered() {
        issues.fix(
            "people.you.claimed_by_other",
            "people",
            "Say whether that person claims you on their 2026 return",
            "College credits, the student loan deduction and the saver's credit are lost only when someone really does. Ask them before you both file.",
        );
    }
    !facts.you.claimed_by_other.no()
}

/// Whether a person was a full-time student, asked only where the answer changes the return.
pub fn full_time_student(person: &Person, who: &str, issues: &mut Issues) -> bool {
    if person.full_time_student.unanswered() {
        let subject = if who == "you" { "you were" } else { "your spouse was" };
        issues.fix(
            &format!("people.{who}.student"),
            "people",
            format!("Say whether {subject} a full-time student"),
            "Some part of 5 calendar months of 2026 is enough. The answer decides about the saver's credit, about college credits before age 24, and about the tax on a young person's investment income and scholarships.",
        );
    }
    person.full_time_student.yes()
}

/// Under 19, or under 24 and a full-time student. The rules about support by parents start here.
pub fn young(facts: &Return, people: &People, issues: &mut Issues) -> bool {
    match people.your_legal_age {
        Some(age) if age < 19 => true,
        Some(age) if age < 24 => full_time_student(&facts.you, "you", issues),
        _ => false,
    }
}

/// Children and students with income other than pay can owe tax at a parent's rate.
pub fn kiddie_tax_check(facts: &Return, rules: &Rules, people: &People, unearned: rust_decimal::Decimal, issues: &mut Issues) {
    let limit = rules.federal.dependents.kiddie_tax_unearned;
    if facts.filing.status == FilingStatus::MarriedJoint || unearned <= limit || !young(facts, people, issues) {
        return;
    }
    let under_18 = people.your_legal_age.is_some_and(|age| age < 18);
    if facts.filing.kiddie_exempt.unanswered() {
        issues.fix("people.kiddie", "people", "Answer the question about your own support", format!("You had more than {} that was not pay for work. Interest, gains, unemployment and taxable scholarship money count. If you were under 18, or 18 or a full-time student under 24 and did not earn more than half of your own support, part of it is taxed at a parent's rate.", money(limit)));
    } else if facts.filing.kiddie_exempt.no() {
        issues.unsupported(
            "people.kiddie_tax",
            "people",
            "Form 8615 applies to your income",
            "Part of your income that is not pay for work is taxed at your parent's rate. TaxVault does not prepare Form 8615.",
            "Use a preparer or full tax software.",
        );
    } else if under_18 {
        issues.review(
            "people.kiddie_under18",
            "people",
            "Under 18, the parent's rate applies unless neither parent was alive",
            "Earning more than half of your own support only helps from age 18. Check your answer.",
            "Instructions for Form 8615",
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::rules;

    fn child(born: &str) -> Dependent {
        Dependent {
            first_name: "Kai".into(),
            last_name: "Sample".into(),
            date_of_birth: born.into(),
            relationship: Relationship::Child,
            months_lived_with_you: Some(12),
            lived_in_us: YesNo::Yes,
            citizen_or_resident: YesNo::Yes,
            number_kind: NumberKind::SsnWork,
            self_supporting: YesNo::No,
            files_joint_return: YesNo::No,
            other_claim: OtherClaim::Nobody,
            ..Dependent::default()
        }
    }

    fn one(d: Dependent) -> DependentResult {
        let mut facts = Return::default();
        facts.you.date_of_birth = "1985-05-05".into();
        let mut issues = Issues::default();
        classify(&facts, &d, 0, rules(), Track::Resident, &mut issues)
    }

    #[test]
    fn child_tax_credit_ends_the_year_the_child_turns_17() {
        assert!(one(child("2010-01-01")).child_tax_credit); // 16 at year end
        let seventeen = one(child("2009-12-31"));
        assert!(!seventeen.child_tax_credit && seventeen.other_dependent_credit);
        assert!(seventeen.earned_income_child);
    }

    #[test]
    fn without_a_work_number_only_the_smaller_credit_applies() {
        let mut d = child("2015-01-01");
        d.number_kind = NumberKind::Itin;
        let r = one(d);
        assert!(!r.child_tax_credit && r.other_dependent_credit && !r.earned_income_child);
        assert!(r.earned_income_child_without_number);
    }

    #[test]
    fn six_months_is_not_more_than_half_the_year() {
        let mut d = child("2015-01-01");
        d.months_lived_with_you = Some(6);
        assert!(!one(d).qualifying_child);
    }

    /// Exception to time lived with you: only the time since the birth counts.
    #[test]
    fn a_baby_counts_by_the_time_since_birth() {
        let baby = |since_birth| Dependent { months_lived_with_you: Some(4), since_birth, ..child("2026-09-04") };
        let whole = one(baby(SinceBirth::Whole));
        assert!(whole.child_tax_credit && whole.earned_income_child && whole.all_year && whole.months == 12);
        let most = one(baby(SinceBirth::Most));
        assert!(most.child_tax_credit && !most.all_year && most.months == 12);
        assert!(!one(baby(SinceBirth::Less)).qualifying_child);
        assert!(!one(baby(SinceBirth::Unanswered)).claimable);
    }

    #[test]
    fn twenty_year_old_counts_only_as_a_student() {
        assert!(!one(child("2006-03-01")).qualifying_child);
        let mut student = child("2006-03-01");
        student.full_time_student = YesNo::Yes;
        assert!(one(student).qualifying_child);
    }

    #[test]
    fn supported_parent_is_a_qualifying_relative() {
        let mut d = child("1950-03-01");
        d.relationship = Relationship::Parent;
        d.months_lived_with_you = Some(0);
        d.income_over_limit = YesNo::No;
        d.you_supported = YesNo::Yes;
        let r = one(d);
        assert!(r.claimable && !r.qualifying_child && r.other_dependent_credit && !r.child_tax_credit);
    }
}
