//! Form 1042-S, for U.S. income of people the payer treats as nonresidents. The code in box 1
//! decides what the income is. A code that TaxVault does not know stops the return.

use rust_decimal::Decimal;
use taxvault_core::{money, Return};

use crate::income::Income;
use crate::issues::Issues;

const SECTION: &str = "form_1042s";
const CODES: &str = "Instructions for Form 1042-S (2026), Appendixes A and B";

/// Adds every Form 1042-S to the income. Residents only take over scholarships from it, because
/// their interest and dividends belong on Schedule B with the name of each payer.
pub fn add(facts: &Return, nonresident: bool, income: &mut Income, issues: &mut Issues) {
    let entered_before = income.scholarship;
    let (mut contract_pay, mut dividends, mut interest) = (false, false, false);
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
                dividends = true;
                if nonresident && !by_law {
                    income.ordinary_dividends += amount;
                }
            }
            "01" | "22" | "29" | "30" | "31" | "33" | "51" | "54" => {
                interest = true;
                if nonresident {
                    income.taxable_interest += amount;
                    if !(by_law || matches!(code.as_str(), "22" | "29")) {
                        income.taxed_interest_1042s += amount;
                    }
                }
            }
            "36" if nonresident => income.capital_gain_distributions += amount,
            // A return of your own money, which lowers the cost of the shares.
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
            (dividends && !facts.dividends.is_empty(), "dividends", "dividends", "Dividends"),
            (interest && !facts.interest.is_empty(), "interest", "interest", "Interest"),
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
        for (missing, page, title) in [
            (dividends && facts.dividends.is_empty(), "dividends", "Enter the dividends from Form 1042-S under Dividends too"),
            (interest && facts.interest.is_empty(), "interest", "Enter the interest from Form 1042-S under Interest too"),
        ] {
            if missing {
                issues.fix(&format!("form_1042s.{page}"), page, title, "You file as a resident, so this income goes on the ordinary lines with the name of the payer. Only the tax withheld counts from here. Give the payer Form W-9, so that next year's paper is a Form 1099.");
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

fn two_digits(text: &str) -> String {
    let digits = text.trim();
    if digits.len() == 1 {
        format!("0{digits}")
    } else {
        digits.to_string()
    }
}
