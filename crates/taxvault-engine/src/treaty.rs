//! Tax treaties: what the IRS lists for the person's country, and the exemption the person claims.
//! The list is help for answering. Whether a treaty covers someone stays their decision.

use rust_decimal::Decimal;
use serde::Serialize;
use taxvault_core::{dollars, money, pos, DateYmd, ExemptGroup, FilingStatus, ImmigrationGroup, Owner, Return, TreatyPlace, YesNo};

use crate::income::Income;
use crate::issues::Issues;
use crate::rules::{rules, TREATY_TABLE};

const SECTION: &str = "treaty";
pub const SOURCE: &str = "IRS Publication 4011 (Rev. 10-2026); Tax Treaty Tables 1 and 2; Publication 901";
const RESIDENTS: &str =
    "Publication 519, chapter 9, Students, Apprentices, Trainees, Teachers, Professors, and Researchers Who Became Resident Aliens";

/// "limited" in the table: money for living costs is exempt when it is less than this in a year.
fn living_costs_limit() -> Decimal {
    rules().federal.treaty.living_costs
}

#[derive(Clone, Copy)]
struct Row {
    country: &'static str,
    kind: &'static str,
    article: &'static str,
    years: &'static str,
    amount: &'static str,
    taken_back: bool,
}

impl Row {
    /// "no_research" in the table: pay for teaching is exempt, but not pay for research.
    fn only_teaching(&self) -> bool {
        self.amount == "no_research"
    }
}

fn rows() -> impl Iterator<Item = Row> {
    TREATY_TABLE.lines().filter(|line| !line.starts_with('#')).skip(1).filter_map(|line| {
        let cells: Vec<&'static str> = line.split(',').collect();
        let [country, kind, article, years, amount, taken_back] = cells[..] else { return None };
        Some(Row { country, kind, article, years, amount, taken_back: !taken_back.is_empty() })
    })
}

/// Other names people use for a country in the table.
const ALSO: [(&str, &str); 27] = [
    ("prc", "china"),
    ("pr china", "china"),
    ("p r china", "china"),
    ("china pr", "china"),
    ("china prc", "china"),
    ("china mainland", "china"),
    ("mainland china", "china"),
    ("korea", "south korea"),
    ("korea south", "south korea"),
    ("s korea", "south korea"),
    ("czechia", "czech republic"),
    ("slovakia", "slovak republic"),
    ("kyrgyz republic", "kyrgyzstan"),
    ("holland", "netherlands"),
    ("turkiye", "turkey"),
    ("türkiye", "turkey"),
    ("trinidad", "trinidad and tobago"),
    ("tobago", "trinidad and tobago"),
    ("united mexican states", "mexico"),
    ("uk", "united kingdom"),
    ("great britain", "united kingdom"),
    ("great britain and northern ireland", "united kingdom"),
    ("britain", "united kingdom"),
    ("northern ireland", "united kingdom"),
    ("england", "united kingdom"),
    ("scotland", "united kingdom"),
    ("wales", "united kingdom"),
];
const UNITED_STATES: [&str; 5] = ["us", "usa", "united states", "united states of america", "america"];

/// Lowercase words without dots, apostrophes and a leading "the". The last mark is the dot that a
/// Turkish capital İ leaves behind.
fn plain(name: &str) -> String {
    let left_out = |c: &char| matches!(c, '.' | '\'' | '’' | '\u{307}');
    let letters: String = name.to_lowercase().replace('&', "and").chars().filter(|c| !left_out(c)).collect();
    let words = letters.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ");
    words.strip_prefix("the ").unwrap_or(&words).to_string()
}

/// The name in the table for what a person typed, also for "Republic of Korea" and "Korea, Republic of".
fn table_name(country: &str) -> String {
    let name = country.split_once(',').map_or_else(|| plain(country), |(last, first)| plain(&format!("{first} {last}")));
    // The treaties with China and South Korea do not reach these, whatever their long names contain.
    let has = |word: &str| name.split(' ').any(|part| part == word);
    let apart = ["taiwan", "macao", "macau"].into_iter().any(has)
        || name.contains("hong kong")
        || (name.contains("republic of china") && !has("peoples"))
        || (has("korea") && ["north", "democratic", "peoples"].into_iter().any(has));
    if apart {
        return name;
    }
    let long = ["republic of ", "kingdom of ", "state of ", "commonwealth of "].iter().find_map(|words| name.split_once(words));
    let short = long.map_or(name.as_str(), |(_, rest)| rest.strip_prefix("the ").unwrap_or(rest));
    ALSO.iter().find(|(other, _)| *other == short).map_or(short, |(_, listed)| *listed).to_string()
}

pub fn is_india(name: &str) -> bool {
    table_name(name) == "india"
}

/// Every rule of one country. The table has all countries with a treaty.
fn rows_of(country: &str) -> impl Iterator<Item = Row> {
    let name = table_name(country);
    rows().filter(move |row| row.country.to_lowercase() == name)
}

fn listed(country: &str, kind: &'static str) -> Option<Row> {
    rows_of(country).find(|row| row.kind == kind)
}

/// A country inside a sentence, such as "the Netherlands".
fn named(country: &str) -> String {
    let the = ["Czech Republic", "Netherlands", "Philippines", "Slovak Republic", "United Kingdom"];
    if the.contains(&country) {
        format!("the {country}")
    } else {
        country.to_string()
    }
}

/// What to say about a country without the benefit in question. A name that is on no list may be misspelled.
fn not_listed(country: &str, known: String, result: &str) -> String {
    if rows_of(country).next().is_some() {
        known
    } else {
        format!("The IRS lists no tax treaty with {country}. If you think there is one, write the short English name, such as Germany or South Korea. Without a treaty, {result}")
    }
}

/// Articles that older treaties number in Roman figures.
const ROMAN: [(&str, &str); 4] = [("vi", "6"), ("xii", "12"), ("xiii", "13"), ("xv", "15")];

/// "20(c)" for "Article 20(c)" or "Treaty Article No. 20(c)", because the texts and the forms add the word.
fn bare(article: &str) -> &str {
    let mut rest = article.trim();
    // Only a whole word goes. "None" is an answer of its own.
    let after = |rest: &str, word: &str| {
        let (start, end) = rest.split_at_checked(word.len())?;
        (start.eq_ignore_ascii_case(word) && !end.starts_with(char::is_alphabetic)).then_some(word.len())
    };
    while let Some(length) = ["treaty", "article", "articles", "art", "no"].into_iter().find_map(|word| after(rest, word)) {
        rest = rest[length..].trim_start_matches(|c: char| c == '.' || c.is_whitespace());
    }
    rest
}

/// The parts of an article. "20(c)", "20c", "Article 20 (c)" and "Art. 20, para. c" all give 20 and c.
fn parts(article: &str) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    let mut before = None;
    for c in bare(article).to_lowercase().chars() {
        let digit = c.is_alphanumeric().then(|| c.is_numeric());
        match parts.last_mut() {
            Some(part) if digit.is_some() && digit == before => part.push(c),
            _ if digit.is_some() => parts.push(c.into()),
            _ => {}
        }
        before = digit;
    }
    parts.retain(|part| !["paragraphs", "paragraph", "para", "par"].contains(&part.as_str()));
    if let Some((first, number)) =
        parts.first_mut().and_then(|first| ROMAN.iter().find(|(roman, _)| roman == first).map(|(_, number)| (first, number)))
    {
        *first = (*number).into();
    }
    parts
}

/// Whether someone claims under an article of the table. They can write less or more than the
/// table does: "20" and "20(c)(1)" both mean 20(c).
fn claimed_under(typed: &str, row: &Row) -> bool {
    let typed = parts(typed);
    // Article 20A is not a paragraph of Article 20.
    let number = parts(row.article.split('(').next().unwrap_or_default()).len();
    typed.len() >= number && typed.iter().zip(&parts(row.article)).all(|(typed, listed)| typed == listed)
}

/// The rules for pay and scholarships under the article of a claim.
fn rules_under(country: &str, article: &str) -> Vec<Row> {
    let pay = |row: &Row| ["scholarship", "allowance", "study", "teaching", "pay"].contains(&row.kind);
    rows_of(country).filter(|row| pay(row) && claimed_under(article, row)).collect()
}

/// What an article for allowances covers, in words.
const ALLOWANCE: &str = "money for living costs, study or training, such as a scholarship, but not pay for work";

/// The articles for students in the treaty with a country, after the word "Article".
fn for_students(country: &str) -> Option<String> {
    let article = |kind| listed(country, kind).map(|row| row.article);
    match (article("scholarship").or(article("allowance")), article("study")) {
        (Some(grant), Some(pay)) if grant != pay => Some(format!("{grant} for a scholarship or {pay} for pay")),
        (grant, pay) => grant.or(pay).map(str::to_string),
    }
}

/// The country whose treaty counts: the last tax residence. People who enter the United States
/// there get the treaty of their citizenship.
pub fn country(facts: &Return) -> &str {
    let r = &facts.residency;
    [&r.tax_residence, &r.citizenship, &facts.nonresident.passport_country]
        .into_iter()
        .map(|name| name.trim())
        .find(|name| !name.is_empty() && !UNITED_STATES.contains(&plain(name).as_str()))
        .unwrap_or("")
}

/// What the IRS lists for pay and scholarships, in words. Teaching is not what a student came for,
/// also not as a teaching assistant.
fn exemptions(country: &str, student: bool) -> String {
    let time = |row: &Row| {
        let years = if row.years.is_empty() { String::new() } else { format!(" for {} years", row.years) };
        let back = if row.taken_back { ", and nothing at all after a longer stay" } else { "" };
        format!("{years} (Article {}{back})", row.article)
    };
    let row = |kind| listed(country, kind);
    let list: Vec<String> = [
        row("scholarship").map(|r| match r.amount {
            "limited" => {
                format!("less than {} a year of scholarship money for living costs{}", money(living_costs_limit()), time(&r))
            }
            _ => format!("scholarship money{}", time(&r)),
        }),
        row("allowance").map(|r| {
            format!(
                "{ALLOWANCE} (Article {}, and for apprentices and trainees nothing at all after a stay of more than {} years)",
                r.article, r.years
            )
        }),
        row("study").map(|r| format!("${} of pay a year while you study or train{}", thousands(r.amount), time(&r))),
        row("teaching").filter(|_| !student).map(|r| {
            let work = if r.only_teaching() { "teaching, but not for research," } else { "teaching or research" };
            format!("pay for {work}{}", time(&r))
        }),
        row("pay").map(|r| format!("all of your pay, if it was not more than ${} in the year{}", thousands(r.amount), time(&r))),
    ]
    .into_iter()
    .flatten()
    .collect();
    let ended = row("ended").filter(|_| !student);
    let who = if student || ended.is_some() { "students" } else { "students, teachers or researchers" };
    let ended = ended.map_or(String::new(), |r| {
        format!(" Article {} for teachers and researchers ended in {}, although Publication 4011 still lists it.", r.article, r.amount)
    });
    match list.is_empty() {
        true => format!("IRS Publication 4011 lists no such exemption for {who} from {}.{ended}", named(country)),
        false => format!("For {} the IRS lists {}.{ended}", named(country), list.join(", ")),
    }
}

fn thousands(amount: &str) -> String {
    match amount.len() {
        4.. => format!("{},{}", &amount[..amount.len() - 3], &amount[amount.len() - 3..]),
        _ => amount.to_string(),
    }
}

/// Words for the hints next to the questions about treaties.
#[derive(Debug, Serialize)]
pub struct Help {
    pub pay: String,
    pub dividends: String,
    pub gains: String,
}

pub fn help(facts: &Return) -> Help {
    Help { pay: pay_help(facts), dividends: dividend_help(facts), gains: gains_help(facts) }
}

/// Help for the question whether a treaty exempts pay or a scholarship.
fn pay_help(facts: &Return) -> String {
    let country = country(facts);
    if country.is_empty() {
        return "It depends on the country where you lived before you came. Enter your countries first.".into();
    }
    let known = exemptions(country, facts.residency.exempt_group == ExemptGroup::Student);
    // An exemption that has ended has no conditions to look up.
    let conditions = if listed(country, "ended").is_some() { "" } else { " Publication 901 has the conditions." };
    not_listed(country, format!("{known}{conditions}"), "nothing is exempt.")
}

/// Help for the rate on dividends.
pub fn dividend_help(facts: &Return) -> String {
    let country = country(facts);
    match listed(country, "dividends") {
        Some(row) => format!("For {} the IRS lists {}% for ordinary investors (Article {}).", named(country), row.amount, row.article),
        None if country.is_empty() => "It is 30% unless your country has a treaty with a lower rate.".into(),
        None => not_listed(country, format!("For {} the IRS lists no lower rate, so it is 30%.", named(country)), "it is 30%."),
    }
}

/// Help for the question whether a treaty exempts gains on shares.
pub fn gains_help(facts: &Return) -> String {
    let country = country(facts);
    match listed(country, "gains") {
        Some(row) => format!("For {} the IRS lists gains on U.S. shares as exempt (Article {}).", named(country), row.article),
        None if country.is_empty() => "Most U.S. treaties exempt gains on shares for residents of the other country.".into(),
        None => not_listed(
            country,
            format!("For {} the IRS lists no exemption of gains on U.S. shares.", named(country)),
            "gains are not exempt.",
        ),
    }
}

/// The exemptions a person claims, by the place where the same income was entered too.
#[derive(Clone, Debug, Default)]
pub struct Claims {
    pub total: Decimal,
    /// Still inside box 1 of a Form W-2.
    pub in_w2: Decimal,
    /// The same, for your spouse on a joint return.
    pub in_w2_spouse: Decimal,
    /// Entered as a scholarship under other income.
    pub in_other_income: Decimal,
    /// Scholarships on Forms 1042-S that leave the income. Below zero, one that the payer left out
    /// joins it.
    pub in_1042s: Decimal,
    /// Pay on Forms 1042-S that the payer left untaxed, without a claim for it.
    pub taxed_pay: Decimal,
    /// Claims for income that no payer left untaxed. Their reasons have to go with the return.
    pub not_left_untaxed: Decimal,
    pub taxed_by_state: Decimal,
    /// Country, article and amount of each claim, for Schedule 1, line 8z.
    pub note: String,
}

impl Claims {
    pub fn scholarship(&self) -> Decimal {
        self.in_other_income + self.in_1042s
    }
}

/// The claims for income on Forms 1042-S, by what their article exempts.
#[derive(Default)]
struct OnForms {
    scholarship: Decimal,
    pay: Decimal,
    /// Both, or an article that is not in the table.
    either: Decimal,
    /// Pay that is exempt, once a claim reaches the yearly limit.
    allowed_pay: Option<Decimal>,
}

/// The payer already left out the income with exemption code 04. What has no claim is taxed, for
/// example when two payers each left out as much as the treaty allows in the whole year.
fn without_a_claim(claims: &mut Claims, on_forms: &OnForms, facts: &Return, income: &Income, resident: bool, issues: &mut Issues) {
    // A resident's scholarships are all income at first.
    let untaxed = income.exempt_scholarship_1042s;
    let taxed = income.scholarship_1042s - if resident { untaxed } else { Decimal::ZERO };
    let other = income.exempt_1042s - income.exempt_pay_1042s - if resident { Decimal::ZERO } else { untaxed };

    // Each claim uses up the income it can be for. What is left of the claims is on no form.
    let (mut scholarship, mut pay, mut contract, mut back) = (untaxed, income.exempt_pay_1042s, other, taxed);
    let use_up = |claim: Decimal, parts: &mut [&mut Decimal]| {
        parts.iter_mut().fold(claim, |claim, part| {
            let used = claim.min(**part);
            **part -= used;
            claim - used
        })
    };
    let mut too_much = use_up(on_forms.scholarship, &mut [&mut scholarship, &mut back]);
    let rest = use_up(on_forms.pay, &mut [&mut pay, &mut contract]);
    too_much += use_up(rest + on_forms.either, &mut [&mut scholarship, &mut pay, &mut contract, &mut back]);
    claims.taxed_pay = pay;
    // A claim can take back a scholarship that the payer taxed.
    claims.in_1042s = taxed - back - scholarship + if resident { untaxed } else { Decimal::ZERO };

    let no_claim = "The form says that a treaty exempts it, but no claim marked 'On a Form 1042-S' covers it.";
    if pay > Decimal::ZERO {
        let why = if on_forms.allowed_pay.is_some_and(|allowed| pay == income.exempt_pay_1042s - allowed) {
            format!("The forms show {} without tax, and that is more than the treaty allows in a year.", money(income.exempt_pay_1042s))
        } else {
            format!("{no_claim} If the treaty does, add the claim.")
        };
        issues.review(
            "treaty.taxed_pay",
            SECTION,
            format!("{} of pay from Form 1042-S is taxed, although the payer left it untaxed", money(pay)),
            format!("TaxVault adds it to your wages. {why}"),
            if resident { RESIDENTS } else { SOURCE },
        );
    }
    if scholarship > Decimal::ZERO {
        issues.review(
            "treaty.scholarship_taxed",
            SECTION,
            format!("A scholarship of {} from Form 1042-S is taxed, although the payer left it untaxed", money(scholarship)),
            format!("{no_claim} If the treaty does, add the claim."),
            if resident { RESIDENTS } else { SOURCE },
        );
    }
    if contract > Decimal::ZERO {
        let text = format!("{no_claim} The {} and your costs belong on the Self-employment page.", money(contract));
        if facts.businesses.is_empty() {
            issues.fix("treaty.contract", "business", "Enter the contract pay from Form 1042-S under Self-employment too", text);
        } else {
            issues.review("treaty.contract", "business", "Check that you entered the contract pay from Form 1042-S", text, SOURCE);
        }
    }
    if too_much > Decimal::ZERO {
        issues.fix(
            "treaty.paper",
            SECTION,
            "You claim more than your Forms 1042-S show",
            format!(
                "The forms show {} of scholarships, and {} of pay that the payer left untaxed because of a treaty. Of the claims marked 'On a Form 1042-S', {} does not fit these amounts. Lower the claim, or enter the form that is missing.",
                money(untaxed + taxed),
                money(income.exempt_pay_1042s + other),
                money(too_much),
            ),
        );
    }
}

/// What one person claims under an article with a yearly limit on pay.
struct StudyPay {
    row: Row,
    spouse: bool,
    /// In a Form W-2, or on no paper.
    pay: Decimal,
    on_paper: Decimal,
    /// On Forms 1042-S under an article that exempts scholarships as well.
    mixed: Decimal,
}

/// Reads the claims. `resident` people can keep a benefit under a few treaties. They have no
/// Schedule OI, so some questions fall away.
pub fn claims(facts: &Return, wages: Decimal, income: &Income, resident: bool, issues: &mut Issues) -> Claims {
    let nr = &facts.nonresident;
    let mut claims = Claims::default();
    // The first person on a joint return can be a citizen, and the second one here on a visa. TaxVault
    // asks about a treaty then only if a paper shows one.
    let on_paper = income.exempt_1042s + income.exempt_scholarship_1042s > Decimal::ZERO;
    if resident && facts.residency.group != ImmigrationGroup::Visa && !on_paper && nr.treaty_claim.unanswered() {
        return claims;
    }
    let household: Decimal = income.household_pay.iter().sum();
    let paid = !facts.w2.is_empty() || !facts.businesses.is_empty() || household > Decimal::ZERO;
    if !paid && income.scholarship + income.exempt_1042s <= Decimal::ZERO {
        return claims;
    }
    let help = if resident {
        "Most treaties stop when you become a resident for tax purposes, and they rarely cover U.S. citizens. Students, teachers and researchers from China often keep theirs. Publication 519, chapter 9, explains it.".to_string()
    } else {
        pay_help(facts)
    };
    match nr.treaty_claim {
        YesNo::Unanswered => {
            issues.fix("treaty.open", SECTION, "Say whether a tax treaty exempts part of your pay or scholarship", help);
            return claims;
        }
        YesNo::No => {
            // Teaching is not what a student came for.
            let kinds: &[&str] = if facts.residency.exempt_group == ExemptGroup::Student {
                &["scholarship", "study", "pay"]
            } else {
                &["scholarship", "study", "teaching", "pay"]
            };
            let allowance = income.scholarship > Decimal::ZERO && listed(country(facts), "allowance").is_some();
            let fits = allowance || kinds.iter().any(|kind| listed(country(facts), kind).is_some());
            if !resident && income.exempt_1042s.is_zero() && fits {
                issues.opportunity(
                    "treaty.maybe",
                    SECTION,
                    "A tax treaty may exempt part of your income",
                    format!("{help} You answered that none applies. If one fits, change the answer, because it lowers your tax."),
                    SOURCE,
                );
            }
        }
        YesNo::Yes if nr.treaty.is_empty() => {
            issues.fix(
                "treaty.rows",
                SECTION,
                "Add the income that the treaty exempts",
                format!("If it exempts none, change the answer to no. {help}"),
            );
        }
        YesNo::Yes => {}
    }
    let list = if nr.treaty_claim.yes() { nr.treaty.as_slice() } else { &[] };
    let joint = facts.filing.status == FilingStatus::MarriedJoint;
    let whole_year = DateYmd::year_end(facts.tax_year).ordinal();
    // The days in 2026 are only asked of the first person, and not of someone with a green card all year.
    let r = &facts.residency;
    let asked = r.group == ImmigrationGroup::Visa || (r.group == ImmigrationGroup::GreenCard && r.all_year.no());
    let days = r.days_current.filter(|_| asked);
    let mut on_forms = OnForms::default();
    let mut claimed_on_forms = Decimal::ZERO;
    let mut notes = Vec::new();
    // Claims under an article with a yearly limit on pay, which counts for each person.
    let mut studying: Vec<StudyPay> = Vec::new();
    let mut living_costs = None;
    let mut teaching = Decimal::ZERO;
    // Scholarships on Forms 1042-S, without tax and taxed. Under the same article they are exempt
    // without a limit. A resident's are all income at first.
    let mut untaxed = income.exempt_scholarship_1042s;
    let mut taxed = income.scholarship_1042s - if resident { untaxed } else { Decimal::ZERO };
    for (index, claim) in list.iter().enumerate() {
        let key = |code: &str| format!("treaty.{index}.{code}");
        let (country, article) = (claim.country.trim(), bare(&claim.article));
        let amount = claim.amount.v();
        let unfinished = country.is_empty() || article.is_empty() || claim.amount.is_blank();
        if unfinished || (!resident && claim.months_claimed_before.is_none()) {
            let what = if resident {
                "Schedule 1 needs the country, the treaty article and the exempt amount."
            } else {
                "Schedule OI, item L, needs the country, the treaty article, the months you claimed it before and the exempt amount."
            };
            issues.fix(&key("basics"), SECTION, "Finish the treaty claim", format!("{what} {help}"));
        }
        if claim.entered == TreatyPlace::Unanswered {
            issues.fix(
                &key("entered"),
                SECTION,
                "Say where else you entered the exempt income",
                "TaxVault takes it out there, so that it is not taxed.",
            );
        }
        if !resident && (claim.taxed_abroad.unanswered() || claim.taxed_by_state.unanswered()) {
            issues.fix(
                &key("questions"),
                SECTION,
                "Answer the questions about the treaty claim",
                "Say whether another country taxed the exempt income, and whether your state taxes it.",
            );
        }
        if claim.owner == Owner::Unanswered && joint {
            issues.fix(
                &key("whose"),
                SECTION,
                "Say whose treaty benefit it is",
                "The exempt pay does not count as that person's earnings.",
            );
        }
        claims.total += amount;
        if claim.taxed_by_state.yes() {
            claims.taxed_by_state += amount;
        }
        let spouse = joint && claim.owner.is_spouse();
        let status = if spouse { ExemptGroup::Unanswered } else { facts.residency.exempt_group };
        let mut rules = rules_under(country, article);
        // Whoever takes such a claim out would lose the income from the return.
        let nowhere_else = match claim.entered {
            TreatyPlace::Nowhere => {
                " You said that this income is nowhere else on the return, so enter it where it belongs, for example with your Form 1042-S."
            }
            _ => "",
        };
        // The years of an allowance are for apprentices and trainees, not for students at a school. Without
        // the visa of the person, TaxVault cannot tell.
        let status_known = matches!(status, ExemptGroup::Student | ExemptGroup::Teacher);
        let differ = |a: &Row, b: &Row| a.article != b.article && (a.years != b.years || (a.kind == "allowance" && !status_known));
        // A student under an article that is only for teachers. Publication 4011 prints that one for students
        // from Luxembourg, so there it can be anyone who is not known as a teacher.
        let misprint = listed(country, "allowance");
        let may_study = (status == ExemptGroup::Student && asked) || (status != ExemptGroup::Teacher && misprint.is_some());
        let not_theirs = may_study && !rules.is_empty() && rules.iter().all(|row| row.kind == "teaching");
        if rules.iter().any(|a| rules.iter().any(|b| differ(a, b))) {
            let list: Vec<String> = rules.iter().map(|row| format!("{} for {}", row.article, kind_of_pay(row))).collect();
            issues.fix(
                &key("paragraph"),
                SECTION,
                "Write the paragraph of the treaty article too",
                format!(
                    "The rules of Article {article} have different time limits. In the treaty with {} the IRS lists {}.",
                    named(country),
                    list.join(", ")
                ),
            );
            rules.clear();
        } else if !country.is_empty() && rows_of(country).next().is_none() {
            issues.fix(
                &key("country"),
                SECTION,
                format!("The IRS lists no tax treaty with {country}"),
                "Without a treaty nothing is exempt, so take the claim out. If you think there is one, write the short English name of the country, such as Germany or South Korea.",
            );
        } else if let Some(row) = listed(country, "ended").filter(|row| claimed_under(article, row)) {
            issues.fix(
                &key("article"),
                SECTION,
                format!("Article {} of the treaty with {} ended in {}", row.article, named(country), row.amount),
                format!("It exempted pay for teaching and research, until the two countries took it out of the treaty. Whoever used it then could finish their {} years, so nobody has it for {}. Publication 4011 and Tax Treaty Table 2 still list it, but Publication 901 says that the treaty no longer has this benefit. Take the claim out.", row.years, facts.tax_year),
            );
        } else if is_india(country) && [parts("21"), parts("21(2)")].contains(&parts(article)) {
            // The best known article for students from India is about their deductions.
            let otherwise = match resident {
                true => "You have it anyway, because you file as a resident.",
                false => "TaxVault asks students about that in another question, so it needs no claim.",
            };
            issues.fix(
                &key("article"),
                SECTION,
                "Article 21(2) of the treaty with India does not exempt pay or a scholarship",
                format!(
                    "It lets students and business apprentices from India take the standard deduction. {otherwise} Take the claim out.{nowhere_else}"
                ),
            );
        } else if !unfinished && rules.is_empty() {
            // It can be a slip, or a real article that the table does not have. Without its rule there is nothing to check.
            let known = exemptions(country, status == ExemptGroup::Student);
            issues.unsupported(
                &key("article"),
                SECTION,
                format!("TaxVault does not know Article {article} of the treaty with {}", named(country)),
                format!("TaxVault checks only the usual articles for students, teachers and researchers. {known} Tax Treaty Table 2 of the IRS has more articles, for example for trainees, and TaxVault cannot check what they exempt."),
                &format!("Check the country and the article. If both are right, use a preparer or full tax software, or take the claim out and pay tax on this income.{nowhere_else}"),
            );
        } else if let Some(row) = misprint.filter(|_| not_theirs) {
            issues.review(
                &key("article"),
                SECTION,
                format!("Check Article {article} of the treaty with {}", named(country)),
                format!("It is for teachers and researchers, although Publication 4011 prints it for students too. If this is for a student, write Article {}. That covers {ALLOWANCE}.", row.article),
                SOURCE,
            );
            if status == ExemptGroup::Student {
                rules.clear();
            }
        } else if not_theirs {
            // The purpose of the stay decides and not the visa, for example for research after a degree. So
            // this is a question, and the years for teachers still count.
            let (instead, also) = match for_students(country) {
                Some(_) => ("Write the article that fits", " Several treaties rule it out after the exemption for students was used."),
                None => ("Take the claim out", ""),
            };
            let (who, purpose) = match rules.iter().any(Row::only_teaching) {
                true => ("teach", "teaching"),
                false => ("teach or do research", "teaching or research"),
            };
            issues.review(
                &key("article"),
                SECTION,
                format!("Article {article} of the treaty with {} is not for students", named(country)),
                format!("It is for people who come to {who}, and you said that you were here as a student. {} {instead}, or keep this one only for pay from a time when {purpose} was the main purpose of your stay. Check its other conditions in Publication 901 first.{also}", exemptions(country, true)),
                SOURCE,
            );
        } else if let Some(row) = rules.iter().find(|row| row.only_teaching()) {
            // The answer about the visa is the same for people who teach and people who do research.
            let abroad = match row.country {
                "Pakistan" => " Publication 4011 lists this article only for pay from outside the United States. The treaty itself, Publication 901 and Tax Treaty Table 2 have no such limit.",
                _ => "",
            };
            issues.review(
                &key("article"),
                SECTION,
                format!("Article {article} of the treaty with {} covers teaching, not research", named(country)),
                format!("It exempts pay for teaching at a school or university, but not pay for research. If you were paid for both, claim only the part for teaching. If you only did research, take the claim out.{abroad}"),
                SOURCE,
            );
        }
        // Some treaties have one article for students and teachers. The visa tells which part counts.
        let shared = rules.iter().any(|row| row.kind == "teaching") && rules.iter().any(|row| row.kind != "teaching");
        if shared && status_known {
            rules.retain(|row| (row.kind == "teaching") == (status == ExemptGroup::Teacher));
        }
        let rule = |kind| rules.iter().find(|row| row.kind == kind).copied();
        if facts.residency.group == ImmigrationGroup::Citizen && !spouse {
            issues.fix(
                &key("citizen"),
                SECTION,
                "A treaty does not exempt this income of a U.S. citizen",
                "Take the claim out, or say that it is your spouse's. If you think that a treaty covers you, use a preparer.",
            );
        }
        let no_pay = |row: &Row| matches!(row.kind, "scholarship" | "allowance");
        if claim.entered == TreatyPlace::W2 && !rules.is_empty() && rules.iter().all(no_pay) {
            issues.review(
                &key("not_pay"),
                SECTION,
                format!("Article {article} covers {}, not pay for work", kind_of_pay(&rules[0])),
                "You claim it for income in box 1 of a Form W-2, and that is nearly always pay. Keep the claim only if your school reported a scholarship there.",
                SOURCE,
            );
        }
        if let Some(row) = rule("scholarship").filter(|row| row.amount == "limited" && status == ExemptGroup::Student) {
            living_costs = Some((row.country, living_costs.map_or(amount, |(_, before): (_, Decimal)| before + amount)));
        }
        // Canada's limit is for all pay in the year.
        let unreported = if claim.entered == TreatyPlace::Nowhere { amount } else { Decimal::ZERO };
        let limit = rule("pay").and_then(|row| row.amount.parse::<Decimal>().ok());
        if let Some(limit) = limit.filter(|limit| wages + income.exempt_pay_1042s + unreported > *limit) {
            issues.fix(
                &key("limit"),
                SECTION,
                format!("You earned more than the {} that the treaty allows", money(limit)),
                "This article exempts your pay only when all of it in the year is not more than the limit. Above that, nothing is exempt. Take the claim out.",
            );
        }
        let limited = |row: &&Row| !row.years.is_empty() && (row.kind != "allowance" || status == ExemptGroup::Teacher);
        let timed = rules.iter().filter(limited).max_by_key(|row| row.years);
        let days = days.filter(|_| !joint || claim.owner == Owner::You);
        // The years of a trainee start with the training, so months as a student may not count.
        let if_student = match for_students(country).filter(|_| not_theirs) {
            Some(article) => format!(" If this is for a student, write Article {article} instead."),
            None if rule("allowance").is_some() => " The same goes if you were a student for a part of the time.".into(),
            None => String::new(),
        };
        match (timed, claim.months_claimed_before) {
            (Some(row), Some(before)) => years_left(row, before, days, whole_year, &if_student, &key("years"), issues),
            (Some(row), None) if resident => issues.fix(
                &key("months"),
                SECTION,
                "Say for how many months the treaty was claimed before 2026",
                format!("Article {} of the treaty with {} covers {} years.", row.article, named(row.country), row.years),
            ),
            _ => {}
        }
        if let Some(row) = rule("allowance").filter(|_| !status_known) {
            issues.review(
                &key("years"),
                SECTION,
                format!("The treaty with {} gives apprentices and trainees only {} years", named(row.country), row.years),
                format!("Article {} exempts nothing for an apprentice or trainee who stays longer. Students at a school have no such limit. If this is for a trainee who has stayed longer, or will, take the claim out and use a preparer for the returns of the earlier years.", row.article),
                SOURCE,
            );
        }
        if let Some(row) = rule("study") {
            let known = studying.iter().position(|known| known.row.country == row.country && known.spouse == spouse);
            let known = known.unwrap_or_else(|| {
                studying.push(StudyPay { row, spouse, pay: Decimal::ZERO, on_paper: Decimal::ZERO, mixed: Decimal::ZERO });
                studying.len() - 1
            });
            let person = &mut studying[known];
            let scholarship = rule("scholarship");
            match claim.entered {
                TreatyPlace::W2 => person.pay += amount,
                // On no paper, it is pay for sure if the treaty has another paragraph for scholarships.
                TreatyPlace::Nowhere if scholarship.is_none_or(|other| other.article != row.article) => person.pay += amount,
                TreatyPlace::Form1042s if scholarship.is_some() => person.mixed += amount,
                TreatyPlace::Form1042s => person.on_paper += amount,
                _ => {}
            }
        }
        let for_pay = rules.iter().any(|row| !no_pay(row));
        if claim.entered == TreatyPlace::Form1042s {
            claimed_on_forms += amount;
            match (rule("scholarship").is_some(), for_pay) {
                (true, false) => {
                    on_forms.scholarship += amount;
                    taxed = pos(taxed - pos(amount - untaxed));
                    untaxed = pos(untaxed - amount);
                }
                (false, true) => {
                    on_forms.pay += amount;
                    teaching += if rule("study").is_none() { amount } else { Decimal::ZERO };
                }
                _ => on_forms.either += amount,
            }
        }
        match claim.entered {
            TreatyPlace::W2 => {
                claims.in_w2 += amount;
                if spouse {
                    claims.in_w2_spouse += amount;
                }
            }
            TreatyPlace::OtherIncome => claims.in_other_income += amount,
            TreatyPlace::Business => issues.fix(
                &key("business"),
                SECTION,
                "Take the exempt pay out of your self-employment income",
                "Pay that a treaty exempts, and the costs of earning it, do not belong on Schedule C. Take them out there, and then choose 'Nowhere else' here.",
            ),
            TreatyPlace::Form1042s | TreatyPlace::Nowhere | TreatyPlace::Unanswered => {}
        }
        if !unfinished {
            notes.push((claim.entered, for_pay, format!("{country}, Article {article}"), amount));
        }
    }
    for StudyPay { row, spouse, pay, on_paper, mixed } in studying {
        let limit: Decimal = row.amount.parse().unwrap_or_default();
        // The claim can hold a taxed scholarship too, or leave it out.
        let most = pay + on_paper + pos(mixed - untaxed);
        let sum = pay + on_paper + pos(mixed - untaxed - taxed);
        if (sum..=most).contains(&limit) {
            on_forms.allowed_pay = Some(on_forms.allowed_pay.unwrap_or(teaching) + limit - pay);
        }
        if sum > limit {
            let (code, who) = if spouse { ("treaty.limit_spouse", "Your spouse") } else { ("treaty.limit", "You") };
            issues.fix(
                code,
                SECTION,
                format!("The treaty with {} exempts {} of pay a year", named(row.country), money(limit)),
                format!("{who} claimed {} under Article {}. Only {} a year is exempt under it, from all employers together. Lower the claim. What a Form 1042-S shows above that is taxed, and TaxVault adds it to your wages.", money(sum), row.article, money(limit)),
            );
        }
    }
    if let Some((country, sum)) = living_costs.filter(|(_, sum)| *sum >= living_costs_limit()) {
        issues.fix(
            "treaty.living_costs",
            SECTION,
            format!("The treaty with {} exempts less than {} a year", named(country), money(living_costs_limit())),
            format!("It covers a scholarship for ordinary living costs, and you claimed {}. Lower the claim. What a Form 1042-S shows above that is taxed, and TaxVault adds it to your income.", money(sum)),
        );
    }
    if claims.in_w2 > wages {
        issues.fix(
            "treaty.too_high",
            SECTION,
            "The treaty amount is more than your wages",
            "Only the part of your pay covered by the treaty can be left out.",
        );
    }
    let other = income.scholarship - income.scholarship_1042s;
    if claims.in_other_income > other {
        issues.fix(
            "treaty.scholarship_high",
            SECTION,
            "The treaty amount is more than the scholarship under other income",
            format!("You entered {} there and claimed {}. Correct one of them.", money(other), money(claims.in_other_income)),
        );
    }
    without_a_claim(&mut claims, &on_forms, facts, income, resident, issues);
    claims.in_w2 = claims.in_w2.min(wages.max(Decimal::ZERO));
    claims.in_other_income = claims.in_other_income.min(other);
    let on_no_paper: Decimal = list.iter().filter(|claim| claim.entered == TreatyPlace::Nowhere).map(|claim| claim.amount.v()).sum();
    claims.not_left_untaxed = claims.in_other_income + on_no_paper + pos(claims.in_1042s);
    if claims.total > dollars(0) {
        let limits = "Each treaty sets its own yearly amount and number of years, and some take the benefit back if you stay too long. Employers often stop applying a treaty early.";
        if resident {
            issues.review("treaty.check", SECTION, "Check that the treaty still covers you as a resident", format!("Most treaties stop when you become a resident for tax purposes, unless the treaty makes an exception. The treaty with China does, for students, teachers and researchers. {limits}"), RESIDENTS);
        } else {
            issues.review("treaty.check", SECTION, "Check the treaty article, dollar limit and time limit", format!("{help} {limits} TaxVault answers No to item L3, so use a preparer if you have a Competent Authority determination letter."), SOURCE);
        }
    }
    // Only income that is on the return comes off again. Exempt pay on a Form 1042-S never was on it.
    let mut never = pos(claimed_on_forms - claims.in_1042s);
    for first in [true, false] {
        for (entered, pay, _, amount) in &mut notes {
            if *entered == TreatyPlace::Form1042s && *pay == first {
                let part = never.min(*amount);
                *amount -= part;
                never -= part;
            }
        }
    }
    notes.retain(|(entered, _, _, amount)| {
        matches!(entered, TreatyPlace::W2 | TreatyPlace::OtherIncome | TreatyPlace::Form1042s) && *amount > Decimal::ZERO
    });
    claims.note = notes.iter().map(|(_, _, claim, amount)| format!("{claim} ({})", money(*amount))).collect::<Vec<_>>().join("; ");
    claims
}

fn kind_of_pay(row: &Row) -> &'static str {
    match row.kind {
        "scholarship" => "scholarships",
        "allowance" => "money for living costs and study",
        "study" => "pay while you study or train",
        "teaching" if row.only_teaching() => "teaching",
        "teaching" => "teaching and research",
        _ => "all pay",
    }
}

/// Compares the months of earlier use with the years that the table lists. `days` are those in 2026,
/// if they are known. `if_student` is a sentence for someone who may be a student, and not a teacher or trainee.
fn years_left(row: &Row, before: u16, days: Option<u16>, whole_year: u16, if_student: &str, code: &str, issues: &mut Issues) {
    let Row { article, taken_back, .. } = row;
    let country = named(row.country);
    let Ok(years) = row.years.parse::<u16>() else { return };
    let left = (years * 12).saturating_sub(before);
    let whom = if row.kind == "allowance" { " apprentices and trainees for" } else { "" };
    let used = format!("Article {article} covers{whom} {years} years, and it was claimed for {before} months before 2026.");
    // Several treaties give students 5 tax years, whatever the months, and a few go on until a degree.
    let student = row.kind != "teaching" && !taken_back;
    if student && left < 12 {
        issues.review(
            code,
            SECTION,
            format!("Check whether the {years} years of the treaty with {country} are over"),
            format!("{used} Some treaties count every calendar year since you arrived, and some go on until you finish a graduate degree. Publication 901 has the rule for each country. If the time is over, take the claim out."),
            SOURCE,
        );
    } else if left == 0 {
        let back = if *taken_back {
            " After a longer stay the income of the earlier years is taxed too, and a preparer can correct those returns."
        } else {
            ""
        };
        issues.fix(
            code,
            SECTION,
            format!("The {years} years of the treaty with {country} are used up"),
            format!("{used} Take the claim out, because the income is taxed after that.{back} If you lived in {country} again and a new period has started, use a preparer.{if_student}"),
        );
    } else if *taken_back {
        // The months may be rounded up, so one less counts.
        let year = u32::from(whole_year);
        let stay = |days: u16| u32::from(before.saturating_sub(1)) * year / 12 + u32::from(days);
        match days.filter(|days| stay(*days) > u32::from(years) * year) {
            Some(days) => issues.fix(
                code,
                SECTION,
                format!("Your stay is longer than the {years} years of the treaty with {country}"),
                format!("{used} Your {days} days in 2026 make the stay longer than that, and the IRS says that the exemption is then lost for the whole visit. Take the claim out, and use a preparer for the returns of the earlier years. If you lived in {country} again and a new period has started, use a preparer for this return too.{if_student}"),
            ),
            None => issues.review(
                code,
                SECTION,
                format!("The treaty with {country} exempts nothing if the stay is longer than {years} years"),
                format!("{used} A longer stay takes the exemption back from the first day. If you have stayed longer, or will, take the claim out and use a preparer for the returns of the earlier years."),
                SOURCE,
            ),
        }
    } else if left < 12 {
        issues.review(
            code,
            SECTION,
            format!("Only {left} months of the treaty with {country} are left"),
            format!("{used} Claim only the income from the months that are left."),
            SOURCE,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::issues::{Issue, Level};
    use taxvault_core::{Amt, TreatyClaim};

    #[test]
    fn countries_are_found_under_their_usual_names() {
        for (typed, article) in [
            ("China", "20(c)"),
            ("P.R. China", "20(c)"),
            ("People's Republic of China", "20(c)"),
            ("Republic of Korea", "21(1)"),
            ("South Korea", "21(1)"),
            ("the Netherlands", "22(1)"),
            ("Slovakia", "21(1)"),
            ("Czechia", "21(1)"),
            ("Trinidad & Tobago", "19(1)"),
            ("Kingdom of the Netherlands", "22(1)"),
            ("Republic of the Philippines", "22(1)"),
            ("Islamic Republic of Pakistan", "XIII(1)"),
            ("China, People's Republic of", "20(c)"),
            ("P. R. China", "20(c)"),
            ("Korea, Republic of", "21(1)"),
            ("Korea, South", "21(1)"),
            ("S. Korea", "21(1)"),
            ("China (PRC)", "20(c)"),
        ] {
            assert_eq!(listed(typed, "study").map(|row| row.article), Some(article), "{typed}");
        }
        // The treaties with China and South Korea do not reach these.
        for other in [
            "Hong Kong",
            "Hong Kong, China",
            "Hong Kong SAR (People's Republic of China)",
            "Macao SAR, PRC",
            "Taiwan",
            "Taiwan (Republic of China)",
            "Republic of China, Taiwan",
            "Republic of China",
            "China, Republic of",
            "Korea, Democratic People's Republic of",
            "Democratic Republic of Korea",
            "North Korea",
            "India",
            "Nepal",
            "",
        ] {
            assert!(listed(other, "study").is_none(), "{other}");
        }
        assert!(is_india("Republic of India"));
        assert_eq!(table_name("TÜRKİYE"), "turkey");
    }

    #[test]
    fn a_country_on_no_list_brings_a_word_about_its_spelling() {
        let mut facts = Return::default();
        for (typed, checked) in [("Phillipines", true), ("Nepal", true), ("India", false), ("Philippines", false)] {
            facts.residency.tax_residence = typed.into();
            let Help { pay, dividends, gains } = help(&facts);
            assert_eq!(pay.contains("write the short English name"), checked, "{pay}");
            assert!(!pay.is_empty() && !dividends.is_empty() && !gains.is_empty());
        }
    }

    #[test]
    fn articles_are_found_however_they_are_written() {
        let kinds = |country, typed| rules_under(country, typed).iter().map(|row| row.kind).collect::<Vec<_>>();
        for typed in ["20(c)", "20c", "20 (C)", "Article 20(c)", "Art. 20(c)", "20.c", "20, para. c", "20(c)(1)"] {
            assert_eq!(kinds("China", typed), ["study"], "{typed}");
        }
        assert_eq!(kinds("China", "20"), ["scholarship", "study"]);
        assert_eq!(kinds("France", "21(1)(b)(iii)"), ["scholarship", "study"]);
        assert_eq!(kinds("Belgium", "19(1)"), ["study"]);
        assert_eq!(kinds("Netherlands", "21"), ["teaching"]);
        // Older treaties number their articles in Roman figures.
        assert_eq!(kinds("Pakistan", "13(1)"), ["study"]);
        assert_eq!(kinds("Canada", "Article XV"), ["pay"]);
        assert_eq!(kinds("Canada", "15"), ["pay"]);
        // Article 20 of this treaty is about money from home.
        assert!(kinds("United Kingdom", "20").is_empty());
        assert_eq!(kinds("United Kingdom", "20A"), ["teaching"]);
        assert!(kinds("China", "29").is_empty() && kinds("China", "").is_empty());
    }

    /// Someone on a visa who claims a treaty for pay on a Form W-2.
    fn claiming(country: &str, article: &str, months: Option<u16>, status: ExemptGroup) -> Return {
        let mut facts = Return::default();
        facts.residency.group = ImmigrationGroup::Visa;
        facts.residency.exempt_group = status;
        facts.w2 = vec![Default::default()];
        facts.nonresident.treaty_claim = YesNo::Yes;
        facts.nonresident.treaty = vec![TreatyClaim {
            country: country.into(),
            article: article.into(),
            amount: Amt::from(4_000),
            entered: TreatyPlace::W2,
            months_claimed_before: months,
            taxed_abroad: YesNo::No,
            taxed_by_state: YesNo::No,
            ..Default::default()
        }];
        facts
    }

    fn found(facts: &Return, resident: bool) -> Vec<String> {
        let mut issues = Issues::default();
        claims(facts, dollars(4_000), &Income::default(), resident, &mut issues);
        issues
            .0
            .into_iter()
            .map(|issue| issue.title)
            .filter(|title| !title.starts_with("Check the treaty article") && !title.starts_with("Check that"))
            .collect()
    }

    #[test]
    fn a_claim_is_checked_against_the_table() {
        let titles = |country, article| found(&claiming(country, article, Some(12), ExemptGroup::Teacher), false);
        assert_eq!(titles("Germany", "20"), ["Write the paragraph of the treaty article too"]);
        assert_eq!(titles("Nepal", "20"), ["The IRS lists no tax treaty with Nepal"]);
        assert_eq!(titles("Netherlands", "Article 29"), ["TaxVault does not know Article 29 of the treaty with the Netherlands"]);
        assert!(titles("Germany", "20(1)").is_empty());
        // Another article of the same number, with the same rules for the time.
        assert!(titles("China", "20").is_empty());
    }

    /// Everything that is said about the article of the first claim.
    fn about_the_article(facts: &Return, resident: bool) -> Vec<Issue> {
        let mut issues = Issues::default();
        claims(facts, dollars(4_000), &Income::default(), resident, &mut issues);
        issues.0.into_iter().filter(|issue| issue.code == "treaty.0.article").collect()
    }

    const EVERY_STATUS: [ExemptGroup; 6] = [
        ExemptGroup::Unanswered,
        ExemptGroup::Student,
        ExemptGroup::Teacher,
        ExemptGroup::Family,
        ExemptGroup::Official,
        ExemptGroup::None,
    ];

    #[test]
    fn an_article_that_is_not_in_the_table_stops_the_return() {
        // The first one does not exist. The others do. The last two exempt pay, and the IRS lists them in Tax Treaty Table 2.
        for (country, article) in [
            ("Japan", "99"),
            ("Japan", "14"),
            ("Netherlands", "29"),
            ("United Kingdom", "20"),
            ("China", "20(a)"),
            ("India", "21(1)"),
            ("Indonesia", "19(2)"),
            ("Jamaica", "21(2)"),
        ] {
            for (status, resident) in EVERY_STATUS.into_iter().flat_map(|status| [(status, false), (status, true)]) {
                let found = about_the_article(&claiming(country, article, Some(5), status), resident);
                assert_eq!(found.len(), 1, "{country} {article} {status:?} {resident}");
                assert_eq!(found[0].level, Level::Unsupported, "{country} {article} {status:?} {resident}");
                assert_eq!(found[0].title, format!("TaxVault does not know Article {article} of the treaty with {}", named(country)));
                // It names what is listed there, in case the number is only a slip, and does not say that this is all.
                assert!(found[0].detail.contains(&exemptions(country, status == ExemptGroup::Student)), "{}", found[0].detail);
                assert!(found[0].detail.contains("Tax Treaty Table 2 of the IRS has more articles"), "{}", found[0].detail);
            }
        }
        assert_eq!(exemptions("Jamaica", true), "IRS Publication 4011 lists no such exemption for students from Jamaica.");
        // An unfinished claim is only unfinished.
        let mut facts = claiming("Japan", "99", Some(5), ExemptGroup::Teacher);
        facts.nonresident.treaty[0].amount = Amt::default();
        assert!(about_the_article(&facts, false).is_empty());
    }

    #[test]
    fn no_article_of_the_table_stops_the_return_as_unknown() {
        let mut seen = 0;
        for row in rows().filter(|row| ["scholarship", "allowance", "study", "teaching", "pay"].contains(&row.kind)) {
            seen += 1;
            for (status, resident) in EVERY_STATUS.into_iter().flat_map(|status| [(status, false), (status, true)]) {
                let found = about_the_article(&claiming(row.country, row.article, Some(5), status), resident);
                assert!(found.iter().all(|issue| issue.level != Level::Unsupported), "{} {} {status:?}", row.country, row.article);
            }
        }
        assert_eq!(seen, 111);
    }

    #[test]
    fn the_standard_deduction_for_students_from_india_is_no_exemption() {
        // People find this article everywhere, and TaxVault asks about it in another place.
        for article in ["21(2)", "21", "Article 21, para. 2", "Art. 21(2)"] {
            for (status, resident) in EVERY_STATUS.into_iter().flat_map(|status| [(status, false), (status, true)]) {
                let found = about_the_article(&claiming("Republic of India", article, Some(5), status), resident);
                assert_eq!(found.len(), 1, "{article} {status:?} {resident}");
                assert_eq!(found[0].level, Level::Fix, "{article} {status:?} {resident}");
                assert_eq!(found[0].title, "Article 21(2) of the treaty with India does not exempt pay or a scholarship");
                assert!(found[0].detail.contains("standard deduction") && found[0].detail.ends_with("Take the claim out."));
            }
        }
        // The article for teachers is in the table, and the same number in another treaty is something else.
        assert!(about_the_article(&claiming("India", "22", Some(5), ExemptGroup::Teacher), false).is_empty());
        assert!(about_the_article(&claiming("Thailand", "21", Some(5), ExemptGroup::Student), false)[0]
            .title
            .starts_with("TaxVault does not know"));
    }

    #[test]
    fn income_that_stands_only_in_the_claim_is_not_lost_with_it() {
        for (country, article) in [("Japan", "99"), ("India", "21(2)")] {
            for entered in [TreatyPlace::W2, TreatyPlace::Form1042s, TreatyPlace::OtherIncome, TreatyPlace::Business, TreatyPlace::Nowhere]
            {
                let mut facts = claiming(country, article, Some(5), ExemptGroup::Student);
                facts.nonresident.treaty[0].entered = entered;
                let found = about_the_article(&facts, false);
                let advice = format!("{} {}", found[0].detail, found[0].action);
                assert!(advice.contains("ake the claim out"), "{advice}");
                assert_eq!(advice.contains("enter it where it belongs"), entered == TreatyPlace::Nowhere, "{entered:?}: {advice}");
            }
        }
    }

    #[test]
    fn words_around_an_article_do_not_matter() {
        for typed in [
            "20(c)",
            "Article 20(c)",
            "Articles 20(c)",
            "Article No. 20(c)",
            "Treaty Article 20(c)",
            "treaty art. 20 (c)",
            "20, paragraph c",
            "20, paragraphs c",
        ] {
            let rules: Vec<_> = rules_under("China", typed).iter().map(|row| row.article).collect();
            assert_eq!(rules, ["20(c)"], "{typed}");
            assert!(about_the_article(&claiming("China", typed, Some(5), ExemptGroup::Student), false).is_empty(), "{typed}");
        }
        // The forms and the texts add the word themselves.
        for typed in
            ["Article 20(c)", "Articles 20(c)", "ARTICLE NO. 20(c)", "Treaty Article 20(c)", "Art.20(c)", "Article\u{a0}20(c)", " 20(c) "]
        {
            assert_eq!(bare(typed), "20(c)", "{typed}");
        }
        assert_eq!(rules_under("Georgia", "Treaty Article VI(1)").len(), rules_under("Georgia", "VI(1)").len());
        assert_eq!((bare("Article"), bare("treaty"), bare("")), ("", "", ""));
        // These are answers of their own, and stay whole.
        for typed in ["none", "not sure", "nothing", "artists"] {
            assert_eq!(bare(typed), typed);
        }
    }

    #[test]
    fn one_article_for_students_and_teachers_goes_by_the_visa() {
        let titles = |status| found(&claiming("Georgia", "VI(1)", Some(30), status), false);
        assert_eq!(titles(ExemptGroup::Student), ["Article VI(1) covers scholarships, not pay for work"]);
        assert_eq!(titles(ExemptGroup::Teacher), ["The 2 years of the treaty with Georgia are used up"]);
    }

    #[test]
    fn some_exemptions_end_above_an_amount() {
        let run = |country: &str, article, amounts: &[i64], status| {
            let mut facts = claiming(country, article, Some(5), status);
            let claim = |amount: &i64| TreatyClaim {
                amount: Amt::from(*amount),
                entered: TreatyPlace::Form1042s,
                ..facts.nonresident.treaty[0].clone()
            };
            facts.nonresident.treaty = amounts.iter().map(claim).collect();
            let income = Income { exempt_1042s: dollars(12_000), exempt_pay_1042s: dollars(6_100), ..Income::default() };
            let mut issues = Issues::default();
            claims(&facts, dollars(4_000), &income, false, &mut issues);
            issues.0.iter().any(|issue| issue.code == "treaty.0.limit" || issue.code == "treaty.living_costs")
        };
        // Living costs of students, below 10,000 a year. The same article exempts all pay of teachers.
        assert!(run("Uzbekistan", "VI(1)", &[10_000], ExemptGroup::Student));
        assert!(run("Uzbekistan", "VI(1)", &[6_000, 6_000], ExemptGroup::Student));
        assert!(!run("Uzbekistan", "VI(1)", &[9_999], ExemptGroup::Student));
        assert!(!run("Uzbekistan", "VI(1)", &[12_000], ExemptGroup::Teacher));
        // All pay in the year counts, here 4,000 on Forms W-2 and 6,100 on Forms 1042-S.
        assert!(run("Canada", "XV", &[6_100], ExemptGroup::Student));
    }

    #[test]
    fn a_citizen_can_only_claim_for_a_spouse() {
        let mut facts = claiming("China", "20(c)", None, ExemptGroup::None);
        facts.residency.group = ImmigrationGroup::Citizen;
        assert_eq!(found(&facts, true), ["A treaty does not exempt this income of a U.S. citizen"]);
        facts.filing.status = FilingStatus::MarriedJoint;
        facts.nonresident.treaty[0].owner = Owner::Spouse;
        assert!(found(&facts, true).is_empty());
    }

    #[test]
    fn wages_do_not_fit_an_article_for_scholarships() {
        let titles = |article| found(&claiming("China", article, None, ExemptGroup::Student), true);
        assert_eq!(titles("20(b)"), ["Article 20(b) covers scholarships, not pay for work"]);
        assert!(titles("20(c)").is_empty() && titles("20").is_empty());
        let allowance = claiming("Luxembourg", "21(1)", Some(5), ExemptGroup::Student);
        assert_eq!(found(&allowance, false), ["Article 21(1) covers money for living costs and study, not pay for work"]);
    }

    #[test]
    fn only_trainees_from_luxembourg_have_a_time_limit() {
        let run = |article: &str, months, status, resident| {
            let mut facts = claiming("Luxembourg", article, months, status);
            facts.nonresident.treaty[0].entered = TreatyPlace::Nowhere;
            found(&facts, resident)
        };
        let teachers = "Check Article 21(2) of the treaty with Luxembourg";
        let used_up = "The 2 years of the treaty with Luxembourg are used up";
        for resident in [false, true] {
            // Schedule OI of a nonresident always needs the months.
            for months in [Some(5), Some(41), None].into_iter().filter(|months| resident || months.is_some()) {
                let student = |article| run(article, months, ExemptGroup::Student, resident);
                assert!(student("21(1)").is_empty() && student("21").is_empty(), "{months:?}");
                // Publication 4011 prints the paragraph for teachers.
                assert_eq!(student("21(2)"), [teachers], "{months:?}");
            }
            for article in ["21(1)", "21(2)", "21"] {
                assert_eq!(run(article, Some(24), ExemptGroup::Teacher, resident), [used_up], "{article}");
            }
            // Without the visa for it, TaxVault cannot tell a student from a trainee or a teacher.
            for status in [ExemptGroup::Unanswered, ExemptGroup::None, ExemptGroup::Family, ExemptGroup::Official] {
                let unknown = |article| run(article, Some(24), status, resident);
                assert_eq!(unknown("21(1)"), ["The treaty with Luxembourg gives apprentices and trainees only 2 years"], "{status:?}");
                assert_eq!(unknown("21"), ["Write the paragraph of the treaty article too"], "{status:?}");
                assert_eq!(unknown("21(2)"), [teachers, used_up], "{status:?}");
            }
        }
        // The visa is the one of the first person on a joint return.
        let mut facts = claiming("Luxembourg", "21(1)", Some(24), ExemptGroup::Teacher);
        facts.nonresident.treaty[0].entered = TreatyPlace::Nowhere;
        facts.nonresident.treaty[0].owner = Owner::Spouse;
        facts.filing.status = FilingStatus::MarriedJoint;
        assert_eq!(found(&facts, true), ["The treaty with Luxembourg gives apprentices and trainees only 2 years"]);
        // A stop says what to do if it is for a student after all.
        let stop = |article, status| {
            let mut issues = Issues::default();
            claims(&claiming("Luxembourg", article, Some(24), status), dollars(4_000), &Income::default(), false, &mut issues);
            issues.0.into_iter().find(|issue| issue.level == Level::Fix).unwrap().detail
        };
        assert!(stop("21(2)", ExemptGroup::None).ends_with("If this is for a student, write Article 21(1) instead."));
        assert!(stop("21(1)", ExemptGroup::Teacher).ends_with("The same goes if you were a student for a part of the time."));
        assert!(stop("21(2)", ExemptGroup::Teacher).ends_with("a new period has started, use a preparer."));
    }

    #[test]
    fn a_student_from_luxembourg_hears_of_the_treaty_only_with_a_scholarship() {
        let hints = |scholarship| {
            let mut facts = claiming("Luxembourg", "", None, ExemptGroup::Student);
            facts.residency.tax_residence = "Luxembourg".into();
            facts.nonresident.treaty_claim = YesNo::No;
            let mut issues = Issues::default();
            claims(&facts, dollars(4_000), &Income { scholarship: dollars(scholarship), ..Income::default() }, false, &mut issues);
            issues.0.into_iter().map(|issue| issue.code).collect::<Vec<_>>()
        };
        assert_eq!(hints(12_000), ["treaty.maybe"]);
        assert!(hints(0).is_empty());
    }

    #[test]
    fn a_student_hears_that_an_article_is_only_for_teachers() {
        let teaching = |row: &Row| rules_under(row.country, row.article).iter().all(|rule| rule.kind == "teaching");
        let only: Vec<Row> = rows().filter(|row| row.kind == "teaching" && teaching(row)).collect();
        assert_eq!(only.len(), 29);
        let told = |facts: &Return, resident| {
            let mut issues = Issues::default();
            claims(facts, dollars(4_000), &Income::default(), resident, &mut issues);
            issues
                .0
                .into_iter()
                .find(|issue| issue.title.ends_with("is not for students"))
                .map(|issue| (issue.level, issue.title, issue.detail))
        };
        // Luxembourg has its own words, because Publication 4011 prints the article for students too.
        for row in only.iter().filter(|row| row.country != "Luxembourg") {
            for resident in [false, true] {
                let mut facts = claiming(row.country, row.article, Some(5), ExemptGroup::Student);
                let (level, title, detail) = told(&facts, resident).unwrap_or_else(|| panic!("{} {}", row.country, row.article));
                assert_eq!(
                    (level, title),
                    (Level::Review, format!("Article {} of the treaty with {} is not for students", row.article, named(row.country)))
                );
                let own: Vec<Row> = rows_of(row.country).filter(|rule| ["scholarship", "study"].contains(&rule.kind)).collect();
                assert!(own.iter().all(|rule| detail.contains(&format!("(Article {}", rule.article))), "{detail}");
                assert_eq!(detail.contains("Write the article that fits, or keep"), !own.is_empty(), "{detail}");
                assert_eq!(detail.contains("Take the claim out, or keep"), own.is_empty(), "{detail}");
                assert_eq!(detail.contains("after the exemption for students"), !own.is_empty(), "{detail}");
                // It is about the visa of the first person, and only while the page asks for it.
                facts.filing.status = FilingStatus::MarriedJoint;
                facts.nonresident.treaty[0].owner = Owner::Spouse;
                assert!(told(&facts, resident).is_none());
                facts.nonresident.treaty[0].owner = Owner::You;
                assert!(told(&facts, resident).is_some());
                (facts.residency.group, facts.residency.all_year) = (ImmigrationGroup::GreenCard, YesNo::Yes);
                assert!(told(&facts, resident).is_none());
                for status in [ExemptGroup::Unanswered, ExemptGroup::Teacher, ExemptGroup::Family, ExemptGroup::Official, ExemptGroup::None]
                {
                    assert!(told(&claiming(row.country, row.article, Some(5), status), resident).is_none(), "{status:?}");
                }
            }
        }
        // One article for both goes by the visa, and an article for students is the right one.
        for (country, article) in [("Georgia", "VI(1)"), ("Germany", "20(4)"), ("France", "21(1)")] {
            assert!(told(&claiming(country, article, Some(5), ExemptGroup::Student), false).is_none(), "{country}");
        }
    }

    #[test]
    fn the_exemption_for_teachers_from_japan_has_ended() {
        let stop = "Article 20 of the treaty with Japan ended in 2019";
        for status in [
            ExemptGroup::Unanswered,
            ExemptGroup::Student,
            ExemptGroup::Teacher,
            ExemptGroup::Family,
            ExemptGroup::Official,
            ExemptGroup::None,
        ] {
            for (article, months) in [("20", Some(0)), ("Article 20", Some(5)), ("20(1)", Some(30))] {
                for (resident, owner) in [(false, Owner::You), (true, Owner::You), (false, Owner::Spouse)] {
                    let mut facts = claiming("Japan", article, months, status);
                    facts.filing.status = FilingStatus::MarriedJoint;
                    facts.nonresident.treaty[0].owner = owner;
                    // This one stop, and no other word about the article, its years or who may use it.
                    let mut issues = Issues::default();
                    claims(&facts, dollars(4_000), &Income::default(), resident, &mut issues);
                    let about: Vec<_> = issues.0.iter().filter(|issue| issue.code.starts_with("treaty.0.")).collect();
                    assert_eq!(about.len(), 1, "{status:?} {article} {months:?} {resident}");
                    assert_eq!((about[0].level, about[0].code.as_str(), about[0].title.as_str()), (Level::Fix, "treaty.0.article", stop));
                }
            }
        }
        // Another article of the same treaty is not this one, and other countries keep theirs.
        assert!(!found(&claiming("Japan", "21", Some(5), ExemptGroup::Teacher), false).contains(&stop.to_string()));
        assert!(rules_under("Japan", "20").is_empty() && rules_under("Italy", "20").len() == 1);

        // Nobody is sent to it either, and the hint says why.
        let hint = exemptions("Japan", false);
        assert_eq!(hint, "IRS Publication 4011 lists no such exemption for students from Japan. Article 20 for teachers and researchers ended in 2019, although Publication 4011 still lists it.");
        assert_eq!(exemptions("Japan", true), "IRS Publication 4011 lists no such exemption for students from Japan.");
        for (country, wanted) in [("Japan", false), ("Italy", true)] {
            let mut facts = claiming(country, "20", Some(5), ExemptGroup::Teacher);
            facts.residency.tax_residence = country.into();
            assert_eq!(pay_help(&facts).ends_with("Publication 901 has the conditions."), wanted, "{country}");
            (facts.nonresident.treaty_claim, facts.nonresident.treaty) = (YesNo::No, vec![]);
            let mut issues = Issues::default();
            claims(&facts, dollars(4_000), &Income::default(), false, &mut issues);
            assert_eq!(issues.0.iter().any(|issue| issue.code == "treaty.maybe"), wanted, "{country}");
        }
    }

    #[test]
    fn two_treaties_exempt_teaching_and_not_research() {
        let only: Vec<&str> = rows().filter(Row::only_teaching).map(|row| row.country).collect();
        assert_eq!(only, ["Greece", "Pakistan"]);
        let about = |facts: &Return, resident| {
            let mut issues = Issues::default();
            claims(facts, dollars(4_000), &Income::default(), resident, &mut issues);
            issues.0.into_iter().find(|issue| issue.code == "treaty.0.article").map(|issue| (issue.level, issue.title, issue.detail))
        };
        for country in only {
            // Whoever claims under it is asked, unless TaxVault knows that they came to study.
            for status in [ExemptGroup::Unanswered, ExemptGroup::Teacher, ExemptGroup::Family, ExemptGroup::Official, ExemptGroup::None] {
                for article in ["XII", "12", "Article XII"] {
                    let (level, title, detail) = about(&claiming(country, article, Some(5), status), false).unwrap();
                    assert_eq!(level, Level::Review, "{status:?}");
                    assert!(title.ends_with(&format!(" of the treaty with {country} covers teaching, not research")), "{title}");
                    assert!(detail.contains("If you only did research, take the claim out."), "{detail}");
                    // One of the sources says something else about Pakistan, and people may look it up.
                    assert_eq!(detail.contains("Publication 4011 lists this article only for pay from outside"), country == "Pakistan");
                }
            }
            let mut spouse = claiming(country, "XII", Some(5), ExemptGroup::Student);
            spouse.filing.status = FilingStatus::MarriedJoint;
            spouse.nonresident.treaty[0].owner = Owner::Spouse;
            assert!(about(&spouse, false).unwrap().1.ends_with("covers teaching, not research"));

            // No text names research as exempt, also not the one for a student.
            let (_, title, detail) = about(&claiming(country, "XII", Some(5), ExemptGroup::Student), false).unwrap();
            assert_eq!(title, format!("Article XII of the treaty with {country} is not for students"));
            assert!(detail.starts_with("It is for people who come to teach, and you said that you were here as a student."), "{detail}");
            assert!(detail.contains("from a time when teaching was the main purpose of your stay."), "{detail}");
            assert_eq!(kind_of_pay(&listed(country, "teaching").unwrap()), "teaching");
        }
        assert_eq!(
            exemptions("Greece", false),
            "For Greece the IRS lists pay for teaching, but not for research, for 3 years (Article XII)."
        );
        // The others exempt both, and nobody there is asked.
        assert!(exemptions("Italy", false).contains("pay for teaching or research for 2 years (Article 20)"));
        assert!(about(&claiming("Italy", "20", Some(5), ExemptGroup::Teacher), false).is_none());
    }

    #[test]
    fn a_teacher_from_pakistan_is_exempt_for_two_years() {
        // Publication 4011 lists only pay from abroad. The treaty, Publication 901 and Table 2 have no such limit.
        let hint = "For Pakistan the IRS lists $5,000 of pay a year while you study or train (Article XIII(1)), pay for teaching, but not for research, for 2 years (Article XII, and nothing at all after a longer stay).";
        assert_eq!(exemptions("Pakistan", false), hint);
        assert_eq!(
            exemptions("Pakistan", true),
            "For Pakistan the IRS lists $5,000 of pay a year while you study or train (Article XIII(1))."
        );
        let run = |months, days| {
            let mut facts = claiming("Pakistan", "XII", Some(months), ExemptGroup::Teacher);
            facts.tax_year = 2026;
            facts.residency.days_current = Some(days);
            let mut issues = Issues::default();
            claims(&facts, dollars(4_000), &Income::default(), false, &mut issues);
            let years = issues.0.into_iter().find(|issue| issue.code == "treaty.0.years").unwrap();
            (years.level, years.title, years.detail)
        };
        let (level, title, _) = run(5, 365);
        assert_eq!((level, title.as_str()), (Level::Review, "The treaty with Pakistan exempts nothing if the stay is longer than 2 years"));
        let (level, title, detail) = run(20, 365);
        assert_eq!((level, title.as_str()), (Level::Fix, "Your stay is longer than the 2 years of the treaty with Pakistan"));
        // Publication 901 does not say this about Pakistan, only Publication 4011 does.
        assert!(detail.contains("the IRS says that the exemption is then lost for the whole visit") && !detail.contains("901"), "{detail}");
        assert_eq!(run(24, 365).1, "The 2 years of the treaty with Pakistan are used up");
    }

    #[test]
    fn the_end_of_the_years_for_teachers_points_a_student_to_the_right_article() {
        let stop = |country, article, months, status| {
            let mut facts = claiming(country, article, Some(months), status);
            facts.tax_year = 2026;
            facts.residency.days_current = Some(365);
            let mut issues = Issues::default();
            claims(&facts, dollars(4_000), &Income::default(), false, &mut issues);
            issues.0.into_iter().find(|issue| issue.level == Level::Fix).unwrap().detail
        };
        for (country, article, months, instead) in [
            ("Germany", "20(1)", 24, "20(3) for a scholarship or 20(4) for pay"),
            ("France", "20", 30, "21(1)"),
            ("Belgium", "19(2)", 24, "19(1)(b)"),
            // The days show that the stay is longer, before the months do.
            ("Netherlands", "21(1)", 20, "22(2) for a scholarship or 22(1) for pay"),
        ] {
            let other_way = format!(" If this is for a student, write Article {instead} instead.");
            let detail = stop(country, article, months, ExemptGroup::Student);
            assert!(detail.ends_with(&other_way), "{detail}");
            assert_eq!(stop(country, article, months, ExemptGroup::Teacher) + &other_way, detail);
        }
        assert_eq!(stop("Italy", "20", 24, ExemptGroup::Student), stop("Italy", "20", 24, ExemptGroup::Teacher));
    }

    #[test]
    fn a_resident_has_to_give_the_earlier_months_only_where_the_treaty_limits_them() {
        let titles = |article, months| found(&claiming("China", article, months, ExemptGroup::None), true);
        assert_eq!(titles("19", None), ["Say for how many months the treaty was claimed before 2026"]);
        assert_eq!(titles("19", Some(28)), ["Only 8 months of the treaty with China are left"]);
        assert_eq!(titles("19", Some(36)), ["The 3 years of the treaty with China are used up"]);
        assert!(titles("20(c)", None).is_empty());
    }

    #[test]
    fn a_citizen_is_asked_about_a_treaty_only_if_a_form_shows_one() {
        let mut facts = claiming("China", "20(b)", None, ExemptGroup::None);
        facts.residency.group = ImmigrationGroup::Citizen;
        facts.nonresident = Default::default();
        assert!(found(&facts, true).is_empty());
        let income = Income {
            scholarship: dollars(12_000),
            scholarship_1042s: dollars(12_000),
            exempt_scholarship_1042s: dollars(12_000),
            ..Income::default()
        };
        let mut issues = Issues::default();
        claims(&facts, dollars(4_000), &income, true, &mut issues);
        assert_eq!(issues.0.iter().map(|issue| issue.code.as_str()).collect::<Vec<_>>(), ["treaty.open"]);
    }

    #[test]
    fn the_last_tax_residence_counts_unless_it_is_the_united_states() {
        let mut facts = Return::default();
        facts.residency.citizenship = "France".into();
        facts.residency.tax_residence = "USA".into();
        assert_eq!(country(&facts), "France");
        facts.residency.tax_residence = "Nepal".into();
        assert_eq!(country(&facts), "Nepal");
    }

    /// A resident student from China with a fellowship of 12,000 and pay, both on Forms 1042-S.
    fn on_forms(pay: i64, claimed: &[(&str, i64)]) -> (Claims, Vec<String>) {
        let mut facts = claiming("China", "", None, ExemptGroup::Student);
        let claim = |(article, amount): &(&str, i64)| TreatyClaim {
            country: "China".into(),
            article: (*article).into(),
            amount: Amt::from(*amount),
            entered: TreatyPlace::Form1042s,
            ..Default::default()
        };
        facts.nonresident.treaty = claimed.iter().map(claim).collect();
        let income = Income {
            scholarship: dollars(12_000),
            scholarship_1042s: dollars(12_000),
            exempt_scholarship_1042s: dollars(12_000),
            exempt_1042s: dollars(pay),
            exempt_pay_1042s: dollars(pay),
            ..Income::default()
        };
        let mut issues = Issues::default();
        let claims = claims(&facts, dollars(25_000), &income, true, &mut issues);
        (claims, issues.0.into_iter().map(|issue| issue.code).filter(|code| code != "treaty.check").collect())
    }

    #[test]
    fn a_resident_takes_off_only_what_was_reported() {
        // 12,000 of scholarship is on line 8r first. 5,000 of exempt pay is on no line at all.
        let (claims, codes) = on_forms(5_000, &[("20(c)", 5_000), ("20(b)", 12_000)]);
        assert_eq!((claims.in_1042s, claims.note.as_str()), (dollars(12_000), "China, Article 20(b) ($12,000)"));
        assert!(codes.is_empty(), "{codes:?}");
    }

    #[test]
    fn two_payers_can_leave_out_more_pay_than_the_treaty_allows() {
        let (claims, codes) = on_forms(10_000, &[("20(c)", 5_000), ("20(b)", 12_000)]);
        assert_eq!((claims.in_1042s, claims.taxed_pay, codes), (dollars(12_000), dollars(5_000), vec!["treaty.taxed_pay".into()]));
        // Without a claim for the scholarship, it is taxed too.
        let (claims, codes) = on_forms(10_000, &[("20(c)", 5_000)]);
        assert_eq!((claims.in_1042s, claims.taxed_pay), (dollars(0), dollars(5_000)));
        assert_eq!(codes, ["treaty.taxed_pay", "treaty.scholarship_taxed"]);
    }

    #[test]
    fn what_has_no_claim_is_taxed() {
        let (claims, codes) = on_forms(5_000, &[("20(b)", 12_000)]);
        assert_eq!((claims.in_1042s, claims.taxed_pay, codes), (dollars(12_000), dollars(5_000), vec!["treaty.taxed_pay".into()]));
        let (claims, codes) = on_forms(5_000, &[("20(c)", 5_000), ("20(b)", 4_000)]);
        assert_eq!((claims.in_1042s, claims.taxed_pay), (dollars(4_000), dollars(0)));
        assert_eq!(codes, ["treaty.scholarship_taxed"]);
        // More than the forms show, or under the article for scholarships what is pay.
        assert_eq!(on_forms(5_000, &[("20(c)", 5_000), ("20(b)", 12_500)]).1, ["treaty.paper"]);
        assert_eq!(on_forms(5_000, &[("20(b)", 17_000)]).1, ["treaty.taxed_pay", "treaty.paper"]);
        assert!(on_forms(5_000, &[("20", 17_000)]).1.is_empty());
    }

    #[test]
    fn a_nonresident_without_a_treaty_pays_tax_on_what_the_payer_left_out() {
        let mut facts = claiming("Germany", "20(1)", Some(24), ExemptGroup::Teacher);
        facts.nonresident.treaty_claim = YesNo::No;
        let income = Income {
            exempt_scholarship_1042s: dollars(3_000),
            exempt_1042s: dollars(33_500),
            exempt_pay_1042s: dollars(30_000),
            ..Income::default()
        };
        let mut issues = Issues::default();
        let claims = claims(&facts, dollars(4_000), &income, false, &mut issues);
        assert_eq!((claims.total, claims.taxed_pay, claims.scholarship()), (dollars(0), dollars(30_000), dollars(-3_000)));
        // The last 500 are contract pay, which needs the page for self-employment.
        let codes: Vec<_> = issues.0.iter().map(|issue| issue.code.as_str()).collect();
        assert_eq!(codes, ["treaty.taxed_pay", "treaty.scholarship_taxed", "treaty.contract"]);
    }

    #[test]
    fn earlier_months_are_compared_with_the_years_in_the_table() {
        let run = |country: &str, kind, before| {
            let mut issues = Issues::default();
            years_left(&listed(country, kind).unwrap(), before, None, 365, "", "code", &mut issues);
            issues.0.into_iter().map(|issue| issue.title).next().unwrap_or_default()
        };
        assert!(run("Germany", "teaching", 24).contains("used up"));
        assert!(run("Germany", "teaching", 17).starts_with("Only 7 months"));
        assert_eq!(run("Germany", "teaching", 12), "");
        for before in [49, 60, 72] {
            assert_eq!(run("France", "study", before), "Check whether the 5 years of the treaty with France are over");
        }
        assert_eq!(run("France", "study", 48), "");
        // A longer stay takes these back from the first day, so the months alone do not settle it.
        assert_eq!(run("Germany", "study", 12), "The treaty with Germany exempts nothing if the stay is longer than 4 years");
        assert!(run("United Kingdom", "teaching", 24).contains("treaty with the United Kingdom are used up"));
    }

    /// Whether the claim has to come out, because the stay is longer than the years of the treaty.
    fn stayed_longer(facts: &Return, resident: bool) -> bool {
        let mut issues = Issues::default();
        claims(facts, dollars(4_000), &Income::default(), resident, &mut issues);
        issues.0.iter().any(|issue| issue.level == Level::Fix && issue.title.starts_with("Your stay is longer than"))
    }

    fn staying(row: &Row, months: u16, days: Option<u16>) -> Return {
        let status = if ["teaching", "allowance"].contains(&row.kind) { ExemptGroup::Teacher } else { ExemptGroup::Student };
        let mut facts = claiming(row.country, row.article, Some(months), status);
        facts.tax_year = 2026;
        facts.residency.days_current = days;
        facts
    }

    #[test]
    fn months_and_days_that_prove_a_longer_stay_take_the_exemption_back() {
        let limited: Vec<_> = rows().filter(|row| !row.years.is_empty()).collect();
        assert_eq!(limited.iter().filter(|row| row.taken_back).count(), 8);
        for row in limited {
            let limit = row.years.parse::<u16>().unwrap() * 12;
            for (months, days, longer) in [
                // With one month less for rounding, all of 2026 just fills the years.
                (limit - 11, Some(365), false),
                (limit - 10, Some(365), true),
                (limit - 1, Some(365), true),
                // With one month less for rounding, two months are left.
                (limit - 1, Some(61), false),
                (limit - 1, Some(62), true),
                (limit - 1, None, false),
                (0, Some(365), false),
                (1, Some(365), false),
            ] {
                let facts = staying(&row, months, days);
                for resident in [false, true] {
                    let found = stayed_longer(&facts, resident);
                    assert_eq!(found, longer && row.taken_back, "{} {}, {months} months, {days:?} days", row.country, row.article);
                }
            }
        }
    }

    #[test]
    fn a_longer_stay_is_proven_only_by_the_days_of_the_same_person() {
        let mut facts = staying(&listed("Germany", "study").unwrap(), 41, Some(365));
        facts.filing.status = FilingStatus::MarriedJoint;
        for (owner, longer) in [(Owner::You, true), (Owner::Spouse, false), (Owner::Unanswered, false)] {
            facts.nonresident.treaty[0].owner = owner;
            assert_eq!(stayed_longer(&facts, true), longer, "{owner:?}");
        }
        // Someone with a green card all year and a citizen are not asked for the days. A number there is
        // left from an earlier answer.
        facts.filing.status = FilingStatus::Single;
        for (group, all_year, longer) in [
            (ImmigrationGroup::Visa, YesNo::Yes, true),
            (ImmigrationGroup::GreenCard, YesNo::No, true),
            (ImmigrationGroup::GreenCard, YesNo::Yes, false),
            (ImmigrationGroup::Citizen, YesNo::No, false),
        ] {
            (facts.residency.group, facts.residency.all_year) = (group, all_year);
            assert_eq!(stayed_longer(&facts, true), longer, "{group:?} {all_year:?}");
        }
    }

    #[test]
    fn every_row_is_complete() {
        assert_eq!(rows().count(), 215);
        for row in rows() {
            assert!(
                ["scholarship", "allowance", "study", "teaching", "ended", "pay", "dividends", "gains"].contains(&row.kind),
                "{}",
                row.country
            );
            assert!(!row.article.is_empty() && (row.years.is_empty() || row.years.parse::<u8>().is_ok()), "{}", row.country);
            let needs_amount = ["study", "ended", "pay", "dividends"].contains(&row.kind);
            let word = matches!((row.kind, row.amount), ("scholarship", "limited") | ("teaching", "no_research"));
            assert!(row.amount.is_empty() != needs_amount || word, "{} {}", row.country, row.kind);
        }
    }
}
