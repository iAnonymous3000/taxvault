//! Form 1042-S, for U.S. income of people the payer treats as nonresidents. The code in box 1
//! decides what the income is. A code that TaxVault does not know stops the return.

use rust_decimal::Decimal;
use taxvault_core::{money, Return, YesNo};

use crate::income::Income;
use crate::issues::Issues;
use crate::rules::Rules;

const SECTION: &str = "form_1042s";
const CODES: &str = "Instructions for Form 1042-S (2026), Appendixes A and B";

/// Adds every Form 1042-S to the income. Residents only take over scholarships from it, because
/// their interest and dividends belong on Schedule B with the name of each payer.
pub fn add(facts: &Return, rules: &Rules, nonresident: bool, income: &mut Income, issues: &mut Issues) {
    let entered_before = income.scholarship;
    // After a short stay, a nonresident owes no tax on gains from shares.
    let gains_count = !nonresident || facts.residency.days_current.unwrap_or(0) >= rules.federal.nonresident.gain_presence_days;
    let mut contract_pay = false;
    // The payer and amount of every form with one of these.
    let (mut dividends, mut interest) = (Vec::new(), Vec::new());
    for (index, paper) in facts.form_1042s.iter().enumerate() {
        let key = |code: &str| format!("form_1042s.{index}.{code}");
        let payer = match paper.payer.trim() {
            "" => format!("Form 1042-S number {}", index + 1),
            name => format!("Form 1042-S from {name}"),
        };
        let code = two_digits(&paper.income_code);
        let exemption = two_digits(&paper.exemption_code);
        if code.is_empty() || exemption.is_empty() || paper.income.is_blank() || paper.withheld.is_blank() {
            issues.fix(
                &key("boxes"),
                SECTION,
                format!("Finish {payer}"),
                "TaxVault needs boxes 1, 2, 3a and 10. Type 00 in box 3a and 0 in box 10 if they are empty on the form.",
            );
        }
        let (amount, withheld) = (paper.income.v(), paper.withheld.v());
        if withheld > amount {
            issues.fix(
                &key("withheld_high"),
                SECTION,
                format!("{payer}: box 10 is larger than box 2"),
                "The tax cannot be more than the income. The boxes may be swapped.",
            );
        }
        income.withheld_1042s += withheld;
        let untaxed = withheld.is_zero();
        let treaty = exemption == "04" && untaxed;
        let by_law = matches!(exemption.as_str(), "02" | "05") && untaxed;
        match code.as_str() {
            "" => {}
            // Income from outside the United States is not taxed for nonresidents.
            _ if nonresident && exemption == "03" => {}
            "16" if treaty => {
                income.exempt_scholarship_1042s += amount;
                if nonresident {
                    income.exempt_1042s += amount;
                } else {
                    // A resident reports it first and takes the exempt part off on line 8z.
                    income.scholarship += amount;
                    income.scholarship_1042s += amount;
                }
            }
            "17" if treaty => income.exempt_1042s += amount,
            "18" | "19" | "20" if treaty => {
                income.exempt_1042s += amount;
                income.exempt_pay_1042s += amount;
            }
            "16" => {
                income.scholarship += amount;
                income.scholarship_1042s += amount;
            }
            "17" => contract_pay = true,
            "18" | "19" | "20" => issues.unsupported(
                &key("pay"),
                SECTION,
                format!("{payer} shows pay that is taxed"),
                "Taxed pay for a job belongs on a Form W-2.",
                "Ask the payer for a Form W-2, or use a preparer who handles Form 1040-NR.",
            ),
            "06" | "07" | "34" | "40" | "52" | "53" | "56" => {
                dividends.push((paper.payer.as_str(), amount));
                if nonresident && !by_law {
                    income.ordinary_dividends += amount;
                }
            }
            "01" | "22" | "29" | "30" | "31" | "33" | "51" | "54" => {
                interest.push((paper.payer.as_str(), amount));
                if nonresident {
                    income.taxable_interest += amount;
                    if !(by_law || matches!(code.as_str(), "22" | "29")) {
                        income.taxed_interest_1042s += amount;
                    }
                }
            }
            "36" if nonresident => income.capital_gain_distributions += amount,
            // A return of your own money, which lowers the cost of the shares. Beyond the cost it is a gain.
            "37" if gains_count && amount > Decimal::ZERO => match paper.over_basis {
                YesNo::Unanswered => issues.fix(
                    &key("over_basis"),
                    SECTION,
                    format!("{payer}: say whether you got back more than the shares cost you"),
                    "Income code 37 is your own money coming back. It is not taxed until it has paid back what the shares cost. After that, it is taxed like a sale.",
                ),
                YesNo::Yes => issues.unsupported(
                    &key("over_basis"),
                    SECTION,
                    format!("Part of {payer} is a gain on shares"),
                    "You got back more than the shares cost you. The part above the cost is taxed like a sale, and the form does not show how much that is.",
                    "Use a preparer who can work out the cost that is left and the gain.",
                ),
                YesNo::No => {}
            },
            "37" => {}
            _ if code.len() == 2 => issues.unsupported(
                &key("code"),
                SECTION,
                format!("{payer} has income code {code}, which TaxVault does not cover"),
                "It covers dividends, interest, fund gains, scholarships, and pay that a treaty exempts.",
                "Use a preparer who handles Form 1040-NR, or software made for nonresidents.",
            ),
            _ => issues.fix(&key("code"), SECTION, format!("{payer}: check box 1"), "The income code has two digits, such as 16."),
        }
    }
    if contract_pay && facts.businesses.is_empty() {
        issues.fix(
            "form_1042s.contract",
            "business",
            "Enter the contract pay from Form 1042-S under Self-employment too",
            "Income code 17 is pay for contract work. The amount and your costs go on the Self-employment page. The tax withheld counts from here.",
        );
    }
    if nonresident {
        for (twice, code, what, page) in [
            (!dividends.is_empty() && !facts.dividends.is_empty(), "dividends", "dividends", "Dividends"),
            (!interest.is_empty() && !facts.interest.is_empty(), "interest", "interest", "Interest"),
        ] {
            if twice {
                issues.review(
                    &format!("form_1042s.{code}_twice"),
                    SECTION,
                    format!("Check that no {what} are entered twice").replace("no interest are", "no interest is"),
                    format!("You entered {what} on the {page} page and on a Form 1042-S. The same income belongs in one place only."),
                    CODES,
                );
            }
        }
    } else {
        // The finding opens the page it is about.
        let on_dividends = facts.dividends.iter().map(|item| (item.payer.as_str(), item.ordinary.v())).collect();
        let on_interest = facts.interest.iter().map(|item| (item.payer.as_str(), item.taxable.v() + item.us_obligations.v())).collect();
        for (papers, entries, page, screen) in
            [(dividends, on_dividends, "dividends", "Dividends"), (interest, on_interest, "interest", "Interest")]
        {
            let missing: Vec<String> = without_an_entry(papers, entries)
                .into_iter()
                .map(|(payer, amount)| match payer.trim() {
                    "" => money(amount),
                    payer => format!("{} from {payer}", money(amount)),
                })
                .collect();
            if !missing.is_empty() {
                issues.fix(
                    &format!("form_1042s.{page}"),
                    page,
                    format!("Enter the {page} on your Form 1042-S under {screen} too"),
                    format!("Not there yet: {}. You file as a resident, so this income goes on the ordinary lines with the name of the payer. Only the tax withheld counts from the Form 1042-S page. Use the same name and amount in both places. Give the payer Form W-9, so that next year's paper is a Form 1099.", missing.join(", ")),
                );
            }
        }
    }
    if entered_before > Decimal::ZERO && income.scholarship_1042s + income.exempt_1042s > Decimal::ZERO {
        issues.review(
            "form_1042s.scholarship_twice",
            SECTION,
            "Check that no scholarship is entered twice",
            format!("You entered {} under Other income as well. Money that is on a Form 1042-S belongs here only.", money(entered_before)),
            CODES,
        );
    }
}

/// The payments on Forms 1042-S that no entry on the ordinary page stands for. An entry fits when it
/// has the amount of the form, or when the entries of the same payer add up to its forms.
fn without_an_entry<'a>(papers: Vec<(&'a str, Decimal)>, mut entries: Vec<(&str, Decimal)>) -> Vec<(&'a str, Decimal)> {
    let name = |payer: &str| payer.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let close = |a: Decimal, b: Decimal| (a - b).abs() <= Decimal::ONE;
    let mut left: Vec<(&str, Decimal)> = papers.into_iter().filter(|(_, amount)| *amount > Decimal::ZERO).collect();
    // First the same payer with the same amount, then any payer with it.
    for same_payer in [true, false] {
        left.retain(|(payer, amount)| {
            let fits = |entry: &(&str, Decimal)| close(entry.1, *amount) && (!same_payer || name(entry.0) == name(payer));
            let found = entries.iter().position(fits);
            if let Some(index) = found {
                entries.remove(index);
            }
            found.is_none()
        });
    }
    let sum = |list: &[(&str, Decimal)], payer: &str| -> Decimal {
        list.iter().filter(|(other, _)| name(other) == name(payer)).map(|(_, amount)| *amount).sum()
    };
    let all = left.clone();
    left.retain(|(payer, _)| name(payer).is_empty() || sum(&entries, payer) + Decimal::ONE < sum(&all, payer));
    left
}

fn two_digits(text: &str) -> String {
    let digits = text.trim();
    if digits.len() == 1 {
        format!("0{digits}")
    } else {
        digits.to_string()
    }
}
