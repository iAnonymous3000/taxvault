//! Whole returns, from facts to the last line. Every person is synthetic. In web/examples the
//! `check` field says how the expected numbers were confirmed. In validation/hand the expected
//! lines were worked from the official documents without looking at this program.

use rust_decimal::Decimal;
use serde_json::Value;
use std::{collections::BTreeMap, fs, path::Path};
use taxvault_engine::evaluate_json;

fn returns() -> Vec<(String, Value)> {
    folder("web/examples")
}

fn folder(name: &str) -> Vec<(String, Value)> {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(name);
    let mut files: Vec<_> = fs::read_dir(folder).unwrap().map(|entry| entry.unwrap().path()).collect();
    files.retain(|path| path.extension().is_some_and(|extension| extension == "json"));
    files.sort();
    files
        .into_iter()
        .map(|path| {
            let text = fs::read_to_string(&path).unwrap();
            (path.file_stem().unwrap().to_string_lossy().into_owned(), serde_json::from_str(&text).unwrap())
        })
        .collect()
}

fn run(facts: &Value) -> Value {
    serde_json::from_str(&evaluate_json(&facts.to_string())).unwrap()
}

#[test]
fn every_example_return_matches() {
    let all = returns();
    assert!(all.len() >= 12);
    for (file, example) in all {
        let result = run(&example["facts"]);
        assert!(result.get("error").is_none(), "{file}: {}", result["error"]);
        let mut codes: Vec<&str> = result["issues"].as_array().unwrap().iter().map(|i| i["code"].as_str().unwrap()).collect();
        codes.sort_unstable();
        let expected: Vec<&str> = example["issues"].as_array().unwrap().iter().map(|i| i.as_str().unwrap()).collect();
        assert_eq!(codes, expected, "{file}: findings");
        let blocked = result["issues"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| matches!(i["level"].as_str().unwrap(), "unsupported" | "fix") && i["section"] != "california");
        assert_eq!(blocked, example["blocked"].as_bool().unwrap(), "{file}: blocked");
        for (part, actual) in [("summary", &result["federal"]["summary"]), ("california", &result["california"]["summary"])] {
            if let Some(lines) = example[part].as_object() {
                for (key, value) in lines {
                    assert_eq!(&actual[key], value, "{file}: {part} {key}");
                }
            }
        }
        if let Some(expected) = example["attach"].as_array() {
            let attached: Vec<String> = result["federal"]["forms"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|form| form["attach"] == true)
                .map(|form| match form["copy"].as_str() {
                    Some(copy) => format!("{}:{copy}", form["id"].as_str().unwrap()),
                    None => form["id"].as_str().unwrap().to_string(),
                })
                .collect();
            let expected: Vec<&str> = expected.iter().map(|f| f.as_str().unwrap()).collect();
            assert_eq!(attached, expected, "{file}: packet");
        }
        // A return without a result has nothing to carry over.
        let carried = result["federal"]["carryforwards"]
            .as_array()
            .map(|list| list.iter().map(|carry| serde_json::json!([carry["label"], carry["amount"]])).collect::<Value>());
        assert_eq!(carried.unwrap_or_default(), example["carryforwards"], "{file}: amounts for next year");
    }
}

/// Every line of a result as "form line", or "form:copy line" where a form belongs to one person or business.
fn lines(result: &Value) -> BTreeMap<String, String> {
    let forms = |part: &str| result[part]["forms"].as_array().cloned().unwrap_or_default();
    let mut lines = BTreeMap::new();
    for form in forms("federal").into_iter().chain(forms("california")) {
        let name = match form["copy"].as_str() {
            Some(copy) => format!("{}:{copy}", form["id"].as_str().unwrap()),
            None => form["id"].as_str().unwrap().to_string(),
        };
        for line in form["lines"].as_array().unwrap() {
            let key = format!("{name} {}", line["id"].as_str().unwrap());
            let value = line["value"].to_string().trim_matches('"').to_string();
            assert!(lines.insert(key.clone(), value).is_none(), "{key} is there twice");
        }
    }
    lines
}

/// Compares the lines and returns how many have an amount and how many stay blank.
fn check_lines(name: &str, facts: &Value, expected: &Value) -> (usize, usize) {
    let result = run(facts);
    assert!(result.get("error").is_none(), "{name}: {}", result["error"]);
    let open: Vec<&Value> =
        result["issues"].as_array().unwrap().iter().filter(|i| i["level"] == "fix" || i["level"] == "unsupported").collect();
    assert!(open.is_empty(), "{name} is incomplete: {open:?}");
    let actual = lines(&result);
    let (mut amounts, mut blanks) = (0, 0);
    for (line, value) in expected.as_object().unwrap() {
        let found = actual.get(line).map(String::as_str).unwrap_or_default();
        // `null` is a line that has to stay blank. A zero has to be printed as one.
        if let Some(value) = value.as_str() {
            assert_eq!(found.parse::<Decimal>().ok(), value.parse().ok(), "{name}: {line} is {found:?}");
            amounts += 1;
        } else {
            assert_eq!(found, "", "{name}: {line} has to stay blank");
            blanks += 1;
        }
    }
    (amounts, blanks)
}

#[test]
fn hand_worked_returns_match() {
    let checked: Vec<_> = folder("validation/hand").iter().map(|(name, case)| check_lines(name, &case["facts"], &case["expect"])).collect();
    let sum = |part: fn(&(usize, usize)) -> usize| checked.iter().map(part).sum::<usize>();
    assert_eq!((checked.len(), sum(|c| c.0), sum(|c| c.1)), (9, 182, 3));
}

/// The same hand check, when the state also taxes the pay that the treaty exempts.
#[test]
fn state_tax_on_treaty_exempt_pay_is_left_out() {
    let (_, case) = folder("validation/hand").into_iter().find(|(name, _)| name == "student_from_germany").unwrap();
    let mut facts = case["facts"].clone();
    facts["nonresident"]["treaty"][0]["taxed_by_state"] = Value::from("yes");
    let expected = serde_json::json!({
        "f1040nra 1b": "1489", "f1040nra 9": "1828", "f1040nr 15": "30422", "f1040nr 16": "3403",
        "f1040nr 24c": "3463", "f1040nr 37": "153",
    });
    check_lines("student_from_germany", &facts, &expected);
}

/// A nonresident with accounts at home owes no U.S. report on them. Dividends from foreign
/// companies and interest-related dividends are not on Form 1040-NR. California taxes them.
#[test]
fn a_nonresident_leaves_home_accounts_and_exempt_dividends_out() {
    let mut facts = returns().into_iter().find(|(name, _)| name == "student_from_india").unwrap().1["facts"].clone();
    let before = run(&facts);
    facts["screening"] = serde_json::json!({ "answered": true, "foreign_account": "yes", "foreign_account_over_10k": "yes" });
    facts["dividends"][0]["exempt_nonresident"] = Value::from(150);
    let after = run(&facts);
    let about_accounts = after["issues"].as_array().unwrap().iter().filter(|i| i["section"] == "screening").count();
    assert_eq!(about_accounts, 0);
    // $250 at 25% is $62.50, which rounds to $63.
    check_lines("exempt dividends", &facts, &serde_json::json!({ "f1040nrn 1a.d": "250", "f1040nrn 14.d": "63", "f1040nr 11a": "72000" }));
    assert_eq!(after["california"]["summary"]["agi"], before["california"]["summary"]["agi"]);
}

/// Pay for days worked abroad comes off line 1a, and California adds it back.
#[test]
fn a_nonresident_leaves_pay_for_work_abroad_out() {
    let mut facts = returns().into_iter().find(|(name, _)| name == "student_from_india").unwrap().1["facts"].clone();
    let california = run(&facts)["california"]["summary"]["agi"].clone();
    facts["nonresident"]["worked_abroad"] = Value::from("yes");
    facts["nonresident"]["pay_abroad"] = Value::from(6000);
    // $72,000 - $6,000 = $66,000, less the $16,100 standard deduction.
    check_lines("work abroad", &facts, &serde_json::json!({ "f1040nr 1a": "66000", "f1040nr 11a": "66000", "f1040nr 15": "49900" }));
    let result = run(&facts);
    assert_eq!(result["california"]["summary"]["agi"], california);
    assert!(result["issues"].as_array().unwrap().iter().any(|i| i["code"] == "nonresident.pay_split"));
}

/// A gain made in California can be larger than the net gain for the whole year, when there was a
/// loss before the move. No other kind of income can be larger in one part than in the whole.
#[test]
fn a_california_gain_can_be_larger_than_the_yearly_net() {
    let mut facts = returns().into_iter().find(|(name, _)| name == "moved_to_california").unwrap().1["facts"].clone();
    let sale = |sold: &str, proceeds: i64, basis: i64| {
        serde_json::json!({ "description": "10 shares ABC", "kind": "security", "reporting": "basis_reported",
            "acquired": "2026-01-05", "sold": sold, "proceeds": proceeds, "basis": basis })
    };
    let finding = |facts: &Value, code: &str| {
        let result = run(facts);
        let found =
            result["issues"].as_array().unwrap().iter().find(|i| i["code"] == code).map(|i| i["level"].as_str().unwrap().to_string());
        found.unwrap_or_default()
    };
    facts["situations"]["sales"] = Value::from(true);
    facts["sales"] = serde_json::json!([sale("2026-03-01", 1000, 5000), sale("2026-09-01", 6000, 1000)]);
    assert_eq!(finding(&facts, "california.part_gains"), "fix");
    facts["california"]["part_gains"] = Value::from(5000);
    assert_eq!(finding(&facts, "california.part_gains_high"), "review");
    // All income: 128,000 + 800 + 1,000 = 129,800, less 5,900 = 123,900. Schedule X tax: 7,840.
    // California: 68,000 + 400 + 5,000 = 73,400. Share .5655, so 73,400 - 3,336 = 70,064.
    // 70,064 x .0633 = 4,435, less .5655 of the $158 exemption credit = 4,346.
    let result = run(&facts);
    for (key, value) in [("agi", "73400"), ("taxable_income", "70064"), ("tax", "4346")] {
        assert_eq!(result["california"]["summary"][key], value, "{key}");
    }
    facts["california"]["part_gains"] = Value::from(-3001);
    assert_eq!(finding(&facts, "california.part_gains_limit"), "fix");
    for (field, amount) in [("part_wages", 128_002), ("part_interest", 900), ("part_other", 50), ("part_adjustments", 50)] {
        let mut facts = facts.clone();
        facts["california"][field] = Value::from(amount);
        assert_eq!(finding(&facts, &format!("california.{field}_high")), "fix", "{field}");
    }
}

/// Totals on Form 1040 have to add up from the lines printed above them.
#[test]
fn printed_forms_foot() {
    for (file, example) in returns() {
        let result = run(&example["facts"]);
        let Some(forms) = result["federal"]["forms"].as_array() else {
            continue;
        };
        let main = &forms[0];
        let line = |id: &str| -> i64 {
            main["lines"].as_array().unwrap().iter().find(|l| l["id"] == id).map_or(0, |l| l["value"].as_str().unwrap().parse().unwrap())
        };
        assert_eq!(line("11a"), line("9") - line("10"), "{file}");
        assert_eq!(line("15"), (line("11b") - line("14")).max(0), "{file}");
        assert_eq!(line("22"), (line("18") - line("21")).max(0), "{file}");
        assert_eq!(line("34") - line("37"), line("33") - line("24c"), "{file}");
        assert_eq!(line("34"), line("35a") + line("36"), "{file}");
    }
}

/// Income and a deduction that cancel each other out still have to reach the IRS.
#[test]
fn a_schedule_with_a_number_on_it_is_attached() {
    let text = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../validation/situations.json")).unwrap();
    let situations: Vec<Value> = serde_json::from_str(&text).unwrap();
    for facts in situations.iter().map(|entry| &entry["facts"]).chain(returns().iter().map(|(_, example)| &example["facts"])) {
        let result = run(facts);
        for form in result["federal"]["forms"].as_array().into_iter().flatten() {
            let schedule = ["f1040s1", "f1040s2", "f1040s3"].contains(&form["id"].as_str().unwrap());
            if schedule && !form["attach"].as_bool().unwrap() {
                let amounts = form["lines"].as_array().unwrap().iter().filter_map(|line| line["value"].as_str()?.parse::<Decimal>().ok());
                assert!(amounts.into_iter().all(|amount| amount.is_zero()), "{} of {}", form["title"], facts["you"]["first_name"]);
            }
        }
    }
}

#[test]
fn a_file_for_another_year_is_refused() {
    let result = run(&serde_json::json!({ "tax_year": 2025 }));
    assert!(result["error"].as_str().unwrap().contains("2026"));
}

#[test]
fn identity_numbers_have_no_place_in_the_file() {
    for facts in [
        serde_json::json!({ "tax_year": 2026, "you": { "ssn": "000-00-0000" } }),
        serde_json::json!({ "tax_year": 2026, "payments": { "account_number": "1" } }),
    ] {
        assert!(run(&facts)["error"].as_str().unwrap().contains("does not understand"));
    }
}

/// A question that was never answered must surface, whatever else is on the return.
#[test]
fn leaving_out_an_answer_never_changes_the_result_silently() {
    let (_, example) = returns().into_iter().find(|(name, _)| name == "single_wages").unwrap();
    for path in [
        "/digital_asset_answer",
        "/residency/group",
        "/filing/status",
        "/you/claimed_as_dependent",
        "/you/number_kind",
        "/screening/foreign_account",
        "/california/status",
        "/filing/us_home_over_half",
    ] {
        let mut facts = example["facts"].clone();
        *facts.pointer_mut(path).unwrap_or_else(|| panic!("{path} is in the example")) = Value::from("");
        let result = run(&facts);
        assert!(result["issues"].as_array().unwrap().iter().any(|i| i["level"] == "fix"), "{path} was accepted as blank");
    }
}
