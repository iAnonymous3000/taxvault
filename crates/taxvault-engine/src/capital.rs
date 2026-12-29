//! Sales of stocks, funds and digital assets: Form 8949 and Schedule D.

use rust_decimal::Decimal;
use serde::Serialize;
use taxvault_core::{money, pos, AssetKind, DateYmd, FilingStatus, Reporting, Return, Sale, Term};

use crate::form::Form;
use crate::issues::Issues;
use crate::rules::Rules;

const SECTION: &str = "sales";
const I8949: &str = "Instructions for Form 8949 (2025)";

/// Codes that TaxVault can carry to Form 8949 column (f) without a separate worksheet.
const SUPPORTED_CODES: &[char] = &['B', 'D', 'E', 'L', 'M', 'T', 'W'];

#[derive(Clone, Debug, Serialize)]
pub struct Gain {
    pub description: String,
    pub form_box: char,
    pub long: bool,
    pub acquired: String,
    pub sold: String,
    pub proceeds: Decimal,
    pub basis: Decimal,
    pub code: String,
    pub adjustment: Decimal,
    pub gain: Decimal,
    pub digital: bool,
    pub summary: bool,
}

#[derive(Default)]
pub struct CapitalResult {
    pub forms_8949: Vec<Form>,
    pub schedule_d: Option<Form>,
    /// Form 1040, line 7a.
    pub line_7a: Decimal,
    pub short_term: Decimal,
    pub long_term: Decimal,
    pub total: Decimal,
    /// Net gain that gets preferential rates.
    pub preferential: Decimal,
    pub collectibles: Decimal,
    pub section_1250: Decimal,
    pub federal_withheld: Decimal,
    pub digital_sales: bool,
    pub gains: Vec<Gain>,
}

/// Box letter on Form 8949 for a sale.
fn form_box(kind: AssetKind, reporting: Reporting, long: bool) -> char {
    match (kind, reporting, long) {
        (AssetKind::Digital, Reporting::BasisReported, false) => 'G',
        (AssetKind::Digital, Reporting::BasisNotReported, false) => 'H',
        (AssetKind::Digital, _, false) => 'I',
        (AssetKind::Digital, Reporting::BasisReported, true) => 'J',
        (AssetKind::Digital, Reporting::BasisNotReported, true) => 'K',
        (AssetKind::Digital, _, true) => 'L',
        (_, Reporting::BasisReported, false) => 'A',
        (_, Reporting::BasisNotReported, false) => 'B',
        (_, _, false) => 'C',
        (_, Reporting::BasisReported, true) => 'D',
        (_, Reporting::BasisNotReported, true) => 'E',
        (_, _, true) => 'F',
    }
}

/// Checks one sale and works out its box, term and gain. `None` when something is missing.
fn read_sale(sale: &Sale, index: usize, year: u16, issues: &mut Issues) -> Option<Gain> {
    let name = if sale.description.trim().is_empty() { format!("Sale {}", index + 1) } else { sale.description.trim().to_string() };
    let key = |code: &str| format!("sale.{index}.{code}");
    let mut complete = true;
    let mut fix = |code: &str, title: String, detail: &str| {
        issues.fix(&key(code), SECTION, title, detail);
        complete = false;
    };
    if sale.description.trim().is_empty() {
        fix(
            "description",
            format!("Describe sale {}", index + 1),
            "Use the quantity and name, for example '100 sh. XYZ Co.' or '0.25 BTC'.",
        );
    }
    if sale.kind == AssetKind::Unanswered {
        fix(
            "kind",
            format!("{name}: is this a security or a digital asset?"),
            "Digital assets go in different Form 8949 boxes from 2025 on.",
        );
    }
    if sale.reporting == Reporting::Unanswered {
        fix(
            "reporting",
            format!("{name}: what did the broker report?"),
            "The Form 1099-B or 1099-DA says whether your cost was reported to the IRS. Choose 'no form' if you did not get one.",
        );
    }
    if sale.proceeds.is_blank() {
        fix("proceeds", format!("{name}: enter the sales price"), "Use the amount on the broker form, or the dollar value you received.");
    }
    if sale.basis.is_blank() {
        fix("basis", format!("{name}: the cost is unknown"), "TaxVault never assumes a cost of zero. Find the purchase record. For something you inherited, use its value on the day the owner died. For a gift, use what the giver paid, or its value on the day of the gift if that was lower and you sold at a loss. Enter 0 only if nothing of this fits and you reported no income when you got it.");
    }
    let sold = if sale.summary { None } else { DateYmd::parse(&sale.sold) };
    if !sale.summary {
        match sold {
            None => fix("sold", format!("{name}: enter the date sold"), "Use the trade date, not the settlement date."),
            Some(day) if day.year() != year => {
                fix("sold", format!("{name}: the sale date is not in 2026"), "Only sales with a 2026 trade date belong on this return.")
            }
            Some(_) => {}
        }
    }
    // A broker's total has no dates. One typed before the box was ticked must not count.
    let acquired = if sale.summary { None } else { DateYmd::parse(&sale.acquired) };
    let inherited = !sale.summary && sale.acquired.trim().eq_ignore_ascii_case("inherited");
    let long = match (acquired, sold, sale.term) {
        // The law treats inherited property as held for more than a year.
        _ if inherited => true,
        (Some(from), Some(to), term) => {
            if from > to {
                fix("dates", format!("{name}: bought after it was sold"), "Check both dates. Short sales are not supported.");
                false
            } else {
                let long = from.is_long_term_when_sold(to);
                if (term == Term::Long && !long) || (term == Term::Short && long) {
                    fix("term", format!("{name}: the holding period does not match the dates"), "More than one year is long-term. Inherited property is always long-term: type the word inherited in place of the date bought. Correct a wrong term on the broker form with code T.");
                }
                long
            }
        }
        (_, _, Term::Long) => true,
        (_, _, Term::Short) => false,
        _ => {
            fix(
                "term",
                format!("{name}: enter the date bought, or choose short-term or long-term"),
                "Type the word various when there were several purchase dates, and choose the term. Type the word inherited for something you inherited.",
            );
            false
        }
    };
    // The form wants several codes in alphabetical order.
    let mut letters: Vec<char> = sale.adjustment_code.to_ascii_uppercase().chars().filter(|c| c.is_ascii_alphabetic()).collect();
    letters.sort_unstable();
    let code: String = letters.into_iter().collect();
    if !code.chars().all(|c| SUPPORTED_CODES.contains(&c)) {
        issues.unsupported(&key("code"), SECTION, format!("{name} uses adjustment code {code}"), "TaxVault supports codes B, D, E, L, M, T and W. Other codes, such as H for a home sale or Q for small business stock, need their own worksheets.", "Use a preparer or full tax software.");
        complete = false;
    }
    if !sale.adjustment.is_zero() && code.is_empty() {
        issues.fix(
            &key("adjustment"),
            SECTION,
            format!("{name}: the adjustment needs a code"),
            "Form 8949, column (f). W is a wash sale, B is a wrong basis on the broker form, E is an expense not on the form.",
        );
        complete = false;
    }
    if code.contains('W') {
        if sale.adjustment.v() <= Decimal::ZERO {
            issues.fix(
                &key("wash"),
                SECTION,
                format!("{name}: a wash sale adjustment is a positive number"),
                "Enter the disallowed loss from box 1g.",
            );
            complete = false;
        }
        if sale.kind == AssetKind::Digital {
            issues.review(&key("wash_digital"), SECTION, format!("{name}: check the wash sale code on a digital asset"), "The wash sale rule covers stock and securities. It applies to a digital asset only if the asset is itself a security, such as a tokenized stock.", "Publication 550, Wash Sales; Instructions for Form 1099-DA (2026)");
        }
    }
    if code == "D" && sale.adjustment.v() > Decimal::ZERO {
        issues.fix(
            &key("discount_sign"),
            SECTION,
            format!("{name}: a market discount adjustment is a negative number"),
            "Enter the discount from box 1f, up to the amount of the gain, with a minus sign.",
        );
        complete = false;
    } else if code.contains('D') && !sale.adjustment.is_zero() {
        issues.review(
            &key("market_discount"),
            SECTION,
            format!("{name}: add the market discount to your interest"),
            "Code D takes the discount out of the gain because it is taxed as interest. Add the same amount as an entry on the Interest page, unless you already did.",
            I8949,
        );
    }
    if sale.summary && (sale.reporting != Reporting::BasisReported || !code.is_empty() || !sale.adjustment.is_zero()) {
        issues.fix(&key("summary"), SECTION, format!("{name}: a broker total cannot be used here"), "Totals go straight to Schedule D only when the cost was reported to the IRS and nothing needs an adjustment. List the other sales one by one, or import the broker's file.");
        complete = false;
    }
    if !complete {
        return None;
    }
    let (proceeds, basis, adjustment) = (sale.proceeds.v(), sale.basis.v(), sale.adjustment.v());
    if code.contains('W') && proceeds - basis + adjustment > Decimal::ZERO {
        issues.fix(
            &key("wash_over"),
            SECTION,
            format!("{name}: the wash sale adjustment is larger than the loss"),
            "The disallowed amount can bring the loss to zero but never turn it into a gain.",
        );
    }
    Some(Gain {
        description: name,
        form_box: form_box(sale.kind, sale.reporting, long),
        long,
        acquired: acquired.map_or_else(
            || {
                if sale.summary || sale.acquired.trim().is_empty() {
                    "VARIOUS".into()
                } else {
                    sale.acquired.trim().to_ascii_uppercase()
                }
            },
            |day| day.us(),
        ),
        sold: sold.map_or_else(String::new, |day| day.us()),
        proceeds,
        basis,
        code,
        adjustment,
        gain: proceeds - basis + adjustment,
        digital: sale.kind == AssetKind::Digital,
        summary: sale.summary,
    })
}

pub fn read(facts: &Return, rules: &Rules, status: FilingStatus, issues: &mut Issues) -> CapitalResult {
    let year = rules.federal.meta.tax_year;
    let mut result = CapitalResult::default();
    for (index, sale) in facts.sales.iter().enumerate() {
        result.federal_withheld += sale.federal_withheld.v();
        result.digital_sales |= sale.kind == AssetKind::Digital;
        if let Some(gain) = read_sale(sale, index, year, issues) {
            result.gains.push(gain);
        }
    }

    let distributions: Decimal = facts.dividends.iter().map(|d| d.capital_gain.v()).sum();
    let special_1250: Decimal = facts.dividends.iter().map(|d| d.section_1250.v()).sum();
    let special_28: Decimal = facts.dividends.iter().map(|d| d.collectibles.v()).sum();
    let carried = |amount: taxvault_core::Amt| if facts.carryover.had_losses.yes() { amount.v().abs() } else { Decimal::ZERO };
    let carry_short = carried(facts.carryover.short_term);
    let carry_long = carried(facts.carryover.long_term);
    let has_carryover = carry_short + carry_long > Decimal::ZERO;
    let asked = facts.situations.sales || !facts.sales.is_empty();
    if (asked && facts.carryover.had_losses.unanswered()) || (facts.carryover.had_losses.yes() && !has_carryover) {
        issues.fix("sales.carryover", SECTION, "Say whether you had investment losses left over from 2025", "The Capital Loss Carryover Worksheet in the 2026 Schedule D instructions gives the two amounts from your 2025 return. TaxVault does not assume there are none.");
    }

    // Exception 1 in the line 7a instructions: only capital gain distributions.
    if result.gains.is_empty() && facts.sales.is_empty() && !has_carryover {
        if distributions > Decimal::ZERO && special_1250 + special_28 == Decimal::ZERO {
            result.line_7a = distributions;
            result.long_term = distributions;
            result.total = distributions;
            result.preferential = distributions;
            return result;
        }
        if distributions.is_zero() {
            return result;
        }
    }

    // One Form 8949 page set per box.
    for letter in ['A', 'B', 'C', 'G', 'H', 'I', 'D', 'E', 'F', 'J', 'K', 'L'] {
        let rows: Vec<&Gain> = result.gains.iter().filter(|gain| gain.form_box == letter && !gain.summary).collect();
        if rows.is_empty() {
            continue;
        }
        let mut f = Form::new("f8949", "Form 8949", "Sales and Other Dispositions of Capital Assets", "12A");
        f.copy = Some(format!("Box {letter}"));
        f.attach_because("Lists each sale that Schedule D totals");
        f.check(letter.to_string().as_str(), "Box checked", true);
        let (mut proceeds, mut basis, mut adjustment, mut total) = (Decimal::ZERO, Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
        for (row, gain) in rows.iter().enumerate() {
            f.text(&format!("1.{row}.a"), "Description", gain.description.clone());
            f.text(&format!("1.{row}.b"), "Date acquired", gain.acquired.clone());
            f.text(&format!("1.{row}.c"), "Date sold", gain.sold.clone());
            f.exact(&format!("1.{row}.d"), "Proceeds", gain.proceeds, "Amount you entered");
            f.exact(&format!("1.{row}.e"), "Cost or other basis", gain.basis, "Amount you entered");
            if !gain.code.is_empty() {
                f.text(&format!("1.{row}.f"), "Code", gain.code.clone());
                f.exact(&format!("1.{row}.g"), "Adjustment", gain.adjustment, "Amount you entered");
            }
            f.exact(&format!("1.{row}.h"), "Gain or loss", gain.gain, "Proceeds minus cost plus adjustment");
            proceeds += gain.proceeds;
            basis += gain.basis;
            adjustment += gain.adjustment;
            total += gain.gain;
        }
        let how = format!("Total of {} sale(s)", rows.len());
        f.exact("2d", "Total proceeds", proceeds, how.clone());
        f.exact("2e", "Total cost", basis, how.clone());
        f.exact("2g", "Total adjustments", adjustment, how.clone());
        f.exact("2h", "Total gain or loss", total, how);
        result.forms_8949.push(f);
    }

    let mut d = Form::new("f1040sd", "Schedule D", "Capital Gains and Losses", "12");
    d.attach_because("You sold investments or have capital losses to carry over");
    d.check("qof_no", "No qualified opportunity fund investment sold", true);
    let group = |letters: [char; 2], summary: bool, long: bool| {
        result
            .gains
            .iter()
            .filter(|gain| gain.summary == summary && gain.long == long && letters.contains(&gain.form_box))
            .fold((Decimal::ZERO, Decimal::ZERO, Decimal::ZERO), |sum, gain| {
                (sum.0 + gain.proceeds, sum.1 + gain.basis, sum.2 + gain.adjustment)
            })
    };
    let table = [
        ("1a", ['A', 'G'], true, false),
        ("1b", ['A', 'G'], false, false),
        ("2", ['B', 'H'], false, false),
        ("3", ['C', 'I'], false, false),
        ("8a", ['D', 'J'], true, true),
        ("8b", ['D', 'J'], false, true),
        ("9", ['E', 'K'], false, true),
        ("10", ['F', 'L'], false, true),
    ];
    for (line, letters, summary, long) in table {
        let (proceeds, basis, adjustment) = group(letters, summary, long);
        if proceeds.is_zero() && basis.is_zero() && adjustment.is_zero() {
            continue;
        }
        let from = if summary {
            "Broker totals with cost reported and no adjustments".to_string()
        } else {
            format!("Form 8949, box {} or {}", letters[0], letters[1])
        };
        let term = if long { "Long-term" } else { "Short-term" };
        d.set(&format!("{line}d"), &format!("{term} proceeds"), proceeds, from.clone());
        d.set(&format!("{line}e"), &format!("{term} cost"), basis, from.clone());
        if !summary {
            d.set(&format!("{line}g"), &format!("{term} adjustments"), adjustment, from);
        }
        let h = d.get(&format!("{line}d")) - d.get(&format!("{line}e")) + d.get(&format!("{line}g"));
        d.set(&format!("{line}h"), &format!("{term} gain or loss"), h, "Column (d) minus column (e) plus column (g)");
    }
    d.set("6", "Short-term loss carried from 2025", -carry_short, "Capital Loss Carryover Worksheet, line 8");
    let short = d.sum("7", "Net short-term gain or loss", &["1ah", "1bh", "2h", "3h", "6"]);
    d.set("13", "Capital gain distributions", distributions, "Form 1099-DIV, box 2a");
    d.set("14", "Long-term loss carried from 2025", -carry_long, "Capital Loss Carryover Worksheet, line 13");
    let long = d.sum("15", "Net long-term gain or loss", &["8ah", "8bh", "9h", "10h", "13", "14"]);
    let total = d.sum("16", "Net gain or loss", &["7", "15"]);
    let both_gains = long > Decimal::ZERO && total > Decimal::ZERO;
    let qualified = facts.dividends.iter().any(|dividend| dividend.qualified.v() > Decimal::ZERO);
    if total >= Decimal::ZERO {
        if total > Decimal::ZERO {
            d.check("17_yes", "Lines 15 and 16 are both gains", both_gains);
            d.check("17_no", "Lines 15 and 16 are not both gains", !both_gains);
        }
        if both_gains {
            // 28% Rate Gain Worksheet: collectibles minus long-term carryover and short-term loss.
            result.collectibles =
                if special_28 > Decimal::ZERO { pos(special_28 - carry_long + short.min(Decimal::ZERO)) } else { Decimal::ZERO };
            // Unrecaptured Section 1250 Gain Worksheet, lines 13 to 18.
            result.section_1250 = if special_1250 > Decimal::ZERO {
                let offset = pos(-(special_28 + short.min(Decimal::ZERO) - carry_long));
                pos(special_1250 - offset)
            } else {
                Decimal::ZERO
            };
            d.set("18", "28% rate gain", result.collectibles, "28% Rate Gain Worksheet, from Form 1099-DIV box 2d");
            d.set(
                "19",
                "Unrecaptured section 1250 gain",
                result.section_1250,
                "Unrecaptured Section 1250 Gain Worksheet, from Form 1099-DIV box 2b",
            );
            let simple = result.collectibles.is_zero() && result.section_1250.is_zero();
            d.check("20_yes", "Lines 18 and 19 are both zero", simple);
            d.check("20_no", "Line 18 or 19 has an amount", !simple);
        } else {
            d.check("22_yes", "You have qualified dividends", qualified);
            d.check("22_no", "You have no qualified dividends", !qualified);
        }
        result.line_7a = total;
    } else {
        let limit = loss_limit(rules, status);
        let allowed = (-total).min(limit);
        d.set("21", "Loss allowed this year", -allowed, format!("The smaller of the loss and {}", money(limit)));
        d.check("22_yes", "You have qualified dividends", qualified);
        d.check("22_no", "You have no qualified dividends", !qualified);
        result.line_7a = -allowed;
    }
    result.short_term = short;
    result.long_term = long;
    result.total = total;
    result.preferential = if both_gains { long.min(total) } else { Decimal::ZERO };
    reminders(facts, &result, issues);
    result.schedule_d = Some(d);
    result
}

/// The most capital loss one year can use against other income.
pub fn loss_limit(rules: &Rules, status: FilingStatus) -> Decimal {
    let gains = &rules.federal.capital_gains;
    if status == FilingStatus::MarriedSeparate {
        gains.loss_limit_separate
    } else {
        gains.loss_limit
    }
}

/// Long-term gains on collectibles have a rate of up to 28% on Form 1040. Form 1040-NR has one flat rate.
pub fn collectibles(facts: &Return, result: &CapitalResult, issues: &mut Issues) {
    if !result.gains.iter().any(|gain| gain.long) {
        return;
    }
    if facts.collectibles_sold.unanswered() {
        issues.fix(
            "sales.collectibles_open",
            SECTION,
            "Say whether any long-term sale was a collectible",
            "Gold, silver, coins, art, wine and funds that hold metal are taxed at up to 28%, not at the lower rates for stock.",
        );
    }
    if facts.collectibles_sold.yes() {
        issues.unsupported("sales.collectibles", SECTION, "Collectibles have their own tax rate", "Long-term gains on collectibles are taxed at up to 28%. TaxVault handles that rate for fund payouts in box 2d of Form 1099-DIV, but not for your own sales.", "Use a preparer or full tax software.");
    }
}

fn reminders(facts: &Return, result: &CapitalResult, issues: &mut Issues) {
    if result.digital_sales {
        issues.review(
            "sales.wallet_basis",
            SECTION,
            "Match digital asset costs wallet by wallet",
            "Since January 1, 2025, the units you sell come from the wallet or account that held them. You cannot use the cost of units kept somewhere else. If you never moved to this method, check the safe harbor in Rev. Proc. 2024-28.",
            "Rev. Proc. 2024-28; Digital asset FAQs on IRS.gov",
        );
        if facts.sales.iter().any(|sale| sale.kind == AssetKind::Digital && sale.reporting == Reporting::NotReported) {
            issues.review(
                "sales.no_1099da",
                SECTION,
                "Some digital asset sales have no Form 1099-DA",
                "Trades between tokens, payments made with tokens, and sales from your own wallet are all taxable sales, even without a form. Keep the transaction records. Check that none of these sales also appears on a Form 1099-DA.",
                I8949,
            );
        }
    }
    let free = |digital: bool| {
        result
            .gains
            .iter()
            .any(|gain| gain.digital == digital && gain.basis.is_zero() && !gain.code.contains('B') && gain.proceeds > Decimal::ZERO)
    };
    if free(true) {
        issues.review(
            "sales.zero_basis",
            SECTION,
            "A digital asset has a cost of zero",
            "That is right for some airdrops you never reported as income. Tokens you earned and reported as income have a cost equal to that income.",
            I8949,
        );
    }
    if free(false) {
        issues.review(
            "sales.zero_basis_security",
            SECTION,
            "A stock, fund or bond has a cost of zero",
            "A zero on the broker form often means that the broker does not know the cost. Look for the purchase record, the value on the day you inherited it, or the value your employer reported as pay.",
            I8949,
        );
    }
    // Brokers have to leave out what an employer already reported as pay.
    let uncorrected =
        facts.sales.iter().any(|sale| sale.kind == AssetKind::Security && !sale.adjustment_code.to_ascii_uppercase().contains('B'));
    if uncorrected && !facts.w2.is_empty() {
        issues.review(
            "sales.employer_shares",
            SECTION,
            "Did an employer give you any of the shares you sold?",
            "Then the cost on Form 1099-B is usually too low, because it leaves out the value already taxed as pay on Form W-2, and you would be taxed on it twice. The stock plan's year-end statement shows the full cost. If the broker reported the cost to the IRS, keep that cost, use code B, and enter the missing amount as a negative adjustment. If not, enter the full cost.",
            "Instructions for Form 8949 (2025), columns (e) to (g); Publication 525, Employee Stock Options",
        );
    }
    // A broker only watches one account, and a total can hide a loss. The rule covers securities.
    let hidden = |gain: &Gain| gain.summary || (gain.gain < Decimal::ZERO && !gain.code.contains('W'));
    if !result.gains.iter().any(|gain| !gain.digital && hidden(gain)) {
        return;
    }
    if facts.wash_sales.unanswered() {
        issues.fix(
            "sales.wash_open",
            SECTION,
            "Say whether you bought an investment again within 30 days of selling it at a loss",
            "Then the loss does not count yet, even if the broker's form does not say so. Your other accounts, an IRA and your spouse's accounts count too.",
        );
    } else if facts.wash_sales.yes() && !result.gains.iter().any(|gain| gain.code.contains('W')) {
        issues.fix(
            "sales.wash_missing",
            SECTION,
            "Enter each sale with a loss that does not count by itself",
            "Use code W, with the part of the loss that does not count as a positive adjustment. It is added to the cost of the shares you bought. Take the sale out of the broker's total first.",
        );
    }
}

/// Capital losses that move to 2027, from the Capital Loss Carryover Worksheet.
/// `taxable_before_floor` is line 11b minus line 14, which may be negative.
pub fn carry_forward(result: &CapitalResult, taxable_before_floor: Decimal) -> (Decimal, Decimal) {
    if result.total >= Decimal::ZERO {
        return (Decimal::ZERO, Decimal::ZERO);
    }
    let allowed = -result.line_7a;
    let line3 = pos(taxable_before_floor + allowed);
    let used = allowed.min(line3);
    let short_loss = pos(-result.short_term);
    let long_gain = pos(result.long_term);
    let short = pos(short_loss - (used + long_gain));
    let long_loss = pos(-result.long_term);
    let short_gain = pos(result.short_term);
    let long = pos(long_loss - (short_gain + pos(used - short_loss)));
    (short, long)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::issues::Level;
    use crate::rules::rules;
    use taxvault_core::dollars;
    use taxvault_core::{Amt, YesNo};

    pub fn sale(kind: AssetKind, reporting: Reporting, bought: &str, sold: &str, proceeds: i64, basis: i64) -> Sale {
        Sale {
            description: "Lot".into(),
            kind,
            reporting,
            acquired: bought.into(),
            sold: sold.into(),
            proceeds: Amt::from(proceeds),
            basis: Amt::from(basis),
            ..Sale::default()
        }
    }

    fn run(sales: Vec<Sale>, short: i64, long: i64) -> (CapitalResult, Issues) {
        let mut facts = Return { sales, ..Return::default() };
        facts.carryover.had_losses = if short + long == 0 { YesNo::No } else { YesNo::Yes };
        facts.carryover.short_term = Amt::from(short);
        facts.carryover.long_term = Amt::from(long);
        let mut issues = Issues::default();
        let result = read(&facts, rules(), FilingStatus::Single, &mut issues);
        (result, issues)
    }

    #[test]
    fn boxes_follow_the_2026_form() {
        let (r, _) = run(
            vec![
                sale(AssetKind::Security, Reporting::BasisReported, "2026-01-02", "2026-06-01", 100, 50),
                sale(AssetKind::Digital, Reporting::BasisNotReported, "2020-01-02", "2026-06-01", 100, 50),
                sale(AssetKind::Digital, Reporting::NotReported, "2026-01-02", "2026-06-01", 100, 50),
            ],
            0,
            0,
        );
        let boxes: Vec<char> = r.gains.iter().map(|g| g.form_box).collect();
        assert_eq!(boxes, vec!['A', 'K', 'I']);
        assert_eq!(r.line_7a, dollars(150));
        assert_eq!(r.preferential, dollars(50));
    }

    #[test]
    fn exactly_one_year_is_short_term() {
        let (r, _) = run(vec![sale(AssetKind::Security, Reporting::BasisReported, "2025-03-10", "2026-03-10", 10, 5)], 0, 0);
        assert!(!r.gains[0].long);
        let (r, _) = run(vec![sale(AssetKind::Security, Reporting::BasisReported, "2025-03-10", "2026-03-11", 10, 5)], 0, 0);
        assert!(r.gains[0].long);
    }

    #[test]
    fn unknown_cost_stops_the_return() {
        let mut s = sale(AssetKind::Digital, Reporting::BasisNotReported, "2020-01-02", "2026-06-01", 100, 0);
        s.basis = Amt::default();
        let (r, issues) = run(vec![s], 0, 0);
        assert!(r.gains.is_empty());
        assert!(issues.has(Level::Fix));
    }

    #[test]
    fn loss_is_limited_and_the_rest_carries_forward() {
        // Worked by hand with the carryover worksheet: short -5,000, long -4,000,
        // taxable income 40,000. 3,000 is used against the short-term loss first.
        let (r, _) = run(
            vec![
                sale(AssetKind::Security, Reporting::BasisReported, "2026-01-02", "2026-06-01", 1_000, 6_000),
                sale(AssetKind::Security, Reporting::BasisReported, "2020-01-02", "2026-06-01", 1_000, 5_000),
            ],
            0,
            0,
        );
        assert_eq!(r.line_7a, dollars(-3_000));
        assert_eq!(carry_forward(&r, dollars(40_000)), (dollars(2_000), dollars(4_000)));
        // With no taxable income to absorb it, the whole loss carries forward.
        assert_eq!(carry_forward(&r, dollars(-3_000)), (dollars(5_000), dollars(4_000)));
    }

    #[test]
    fn wash_sale_adds_the_disallowed_loss_back() {
        let mut s = sale(AssetKind::Security, Reporting::BasisReported, "2026-01-02", "2026-06-01", 900, 1_000);
        s.adjustment_code = "w".into();
        s.adjustment = Amt::from(100);
        let (r, _) = run(vec![s], 0, 0);
        assert_eq!(r.line_7a, Decimal::ZERO);
        assert_eq!(r.forms_8949[0].get("2g"), dollars(100));
    }

    #[test]
    fn market_discount_leaves_the_gain_and_becomes_interest() {
        let lot = |adjustment: i64| {
            let mut s = sale(AssetKind::Security, Reporting::BasisReported, "2024-01-02", "2026-06-01", 1_000, 900);
            s.adjustment_code = "D".into();
            s.adjustment = Amt::from(adjustment);
            s
        };
        let (r, issues) = run(vec![lot(-60)], 0, 0);
        assert_eq!(r.line_7a, dollars(40));
        assert!(issues.0.iter().any(|i| i.code == "sale.0.market_discount" && i.level == Level::Review));
        let (_, issues) = run(vec![lot(60)], 0, 0);
        assert!(issues.0.iter().any(|i| i.code == "sale.0.discount_sign" && i.level == Level::Fix));
    }

    /// Shares worth $9,500 came as pay. The broker shows a cost of 0, and they sold for $10,000.
    #[test]
    fn shares_from_an_employer_are_not_taxed_twice() {
        let mut s = sale(AssetKind::Security, Reporting::BasisReported, "2025-01-02", "2026-06-01", 10_000, 0);
        let mut facts = Return { sales: vec![s.clone()], w2: vec![Default::default()], ..Return::default() };
        facts.carryover.had_losses = YesNo::No;
        let codes = |facts: &Return| {
            let mut issues = Issues::default();
            let result = read(facts, rules(), FilingStatus::Single, &mut issues);
            (result.line_7a, issues.0.into_iter().map(|i| i.code).collect::<Vec<_>>())
        };
        let (gain, found) = codes(&facts);
        assert_eq!(gain, dollars(10_000));
        assert!(found.contains(&"sales.employer_shares".to_string()) && found.contains(&"sales.zero_basis_security".to_string()));
        s.adjustment_code = "B".into();
        s.adjustment = Amt::from(-9_500);
        facts.sales = vec![s];
        let (gain, found) = codes(&facts);
        assert_eq!(gain, dollars(500));
        assert!(!found.contains(&"sales.employer_shares".to_string()) && !found.contains(&"sales.zero_basis_security".to_string()));
    }
}
