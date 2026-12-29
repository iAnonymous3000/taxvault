//! Self-employment: Schedule C for each business, Schedule SE for each person and the
//! qualified business income deduction.

use rust_decimal::Decimal;
use taxvault_core::{dollars, money, pos, round_dollar, Business, FilingStatus, Owner, Return, StartedThisYear};

use crate::form::{Form, Statement};
use crate::issues::Issues;
use crate::rules::{business_codes, Rules};

const SECTION: &str = "business";

#[derive(Default)]
pub struct BusinessResult {
    pub schedules: Vec<Form>,
    pub net_you: Decimal,
    pub net_spouse: Decimal,
    pub net_total: Decimal,
    pub federal_withheld: Decimal,
    pub gross_receipts: Decimal,
    pub digital_receipts: bool,
    pub qbi_loss_carryover: Decimal,
}

impl BusinessResult {
    /// The rows of Form 8995, line 1. There is one Schedule C for each business, in the same order.
    pub fn trades(&self, facts: &Return) -> Vec<Trade> {
        self.schedules
            .iter()
            .zip(&facts.businesses)
            .map(|(s, business)| {
                let name = Some(s.text_of("C")).filter(|name| !name.is_empty()).unwrap_or_else(|| s.text_of("A"));
                Trade { name, number: s.text_of("D"), profit: s.get("31"), active: business.materially_participated.yes() }
            })
            .collect()
    }
}

pub fn schedule_c(facts: &Return, rules: &Rules, joint: bool, issues: &mut Issues) -> BusinessResult {
    let mut result = BusinessResult::default();
    for (index, business) in facts.businesses.iter().enumerate() {
        let mut form = one_schedule(business, index, rules, joint, issues);
        form.spouse = business.owner.is_spouse();
        // Two businesses can share a name. Each schedule still needs a name of its own on screen.
        if result.schedules.iter().any(|earlier: &Form| earlier.copy == form.copy) {
            form.copy = form.copy.map(|name| format!("{name}, number {}", index + 1));
        }
        let net = form.get("31");
        if business.owner == Owner::Spouse {
            result.net_spouse += net;
        } else {
            result.net_you += net;
        }
        result.net_total += net;
        result.gross_receipts += form.get("7");
        result.federal_withheld += business.receipts.iter().map(|r| r.federal_withheld.v()).sum::<Decimal>();
        result.digital_receipts |= business.receipts.iter().any(|r| r.digital && r.amount.v() > Decimal::ZERO);
        result.qbi_loss_carryover += business.qbi_loss_carryover.v();
        result.schedules.push(form);
    }
    let loss = &rules.federal.business_loss;
    let limit = if joint { loss.limit_joint } else { loss.limit };
    if -result.net_total > limit {
        issues.unsupported(
            "business.excess_loss",
            SECTION,
            format!("Business losses over {} are limited", money(limit)),
            "Form 461 moves the rest to later years. TaxVault does not prepare it.",
            "Use a preparer or full tax software.",
        );
    }
    // The 300 square feet cover everything one person does in one home.
    let most = rules.federal.business.home_office_max_sqft;
    for spouse in [false, true] {
        let offices: Vec<Decimal> = facts
            .businesses
            .iter()
            .filter(|b| b.owner.is_spouse() == spouse && b.home_office.regular_and_exclusive.yes() && b.home_office.principal_place.yes())
            .map(|b| b.home_office.office_sqft.v().min(most))
            .collect();
        if offices.len() > 1 && offices.iter().sum::<Decimal>() > most {
            issues.fix(
                "business.home_shared",
                SECTION,
                format!("Several businesses in one home share {} square feet", most.normalize()),
                "Lower the square feet of each office so that together they stay within the limit.",
            );
        }
    }
    result
}

/// The yearly page that lets small equipment be deducted at once.
pub fn small_equipment_election(facts: &Return) -> Option<Statement> {
    let names: Vec<&str> = facts.businesses.iter().filter(|b| b.small_equipment.v() > Decimal::ZERO).map(|b| b.activity.trim()).collect();
    (!names.is_empty()).then(|| Statement {
        title: "Section 1.263(a)-1(f) de minimis safe harbor election".into(),
        text: format!(
            "For the tax year 2026, the taxpayer elects the de minimis safe harbor under section 1.263(a)-1(f) of the Treasury Regulations. Business: {}.",
            names.join("; ")
        ),
    })
}

fn one_schedule(b: &Business, index: usize, rules: &Rules, joint: bool, issues: &mut Issues) -> Form {
    let r = &rules.federal.business;
    let name = if !b.name.trim().is_empty() {
        b.name.trim().to_string()
    } else if !b.activity.trim().is_empty() {
        b.activity.trim().to_string()
    } else {
        format!("Business {}", index + 1)
    };
    let key = |code: &str| format!("business.{index}.{code}");
    let mut f = Form::new("f1040sc", "Schedule C", "Profit or Loss From Business", "09");
    f.copy = Some(name.clone());
    f.attach_because("You earned money as an independent contractor or sole owner");
    f.text("A", "Principal business", b.activity.trim());
    f.text("B", "Business code", b.code.trim());
    f.text("C", "Business name", b.name.trim());
    f.text("D", "Employer number", b.ein.trim());
    for (id, label, value) in [
        ("E_street", "Business street", &b.street),
        ("E_apartment", "Business apartment or suite", &b.apartment),
        ("E_city", "Business city", &b.city),
        ("E_state", "Business state", &b.state),
        ("E_zip", "Business ZIP code", &b.zip),
    ] {
        if !value.trim().is_empty() {
            f.text(id, label, value.trim());
        }
    }
    f.check("F1", "Cash method", b.cash_method.yes());
    if b.cash_method.unanswered() {
        issues.fix(
            &key("line_f"),
            SECTION,
            format!("Say how {name} counts income"),
            "Schedule C, line F. Most people use the cash method: income counts when you are paid, and costs when you pay them.",
        );
    }
    if b.cash_method.no() {
        issues.unsupported(
            &key("accrual"),
            SECTION,
            format!("{name} does not use the cash method"),
            "TaxVault prepares Schedule C for the cash method only.",
            "Use a preparer or full tax software.",
        );
    }
    f.check("G_yes", "Materially participated", b.materially_participated.yes());
    f.check("G_no", "Did not materially participate", b.materially_participated.no());
    f.check("H", "Started in 2026", b.started_this_year == StartedThisYear::Yes);
    f.check("I_yes", "Made payments that need Form 1099", b.made_1099_payments.yes());
    f.check("I_no", "No payments that need Form 1099", b.made_1099_payments.no());
    if b.made_1099_payments.yes() {
        f.check("J_yes", "Filed the required Forms 1099", b.filed_1099s.yes());
        f.check("J_no", "Did not file the required Forms 1099", b.filed_1099s.no());
    }

    if b.owner == Owner::Unanswered && joint {
        issues.fix(&key("whose"), SECTION, format!("Say who runs {name}"), "Self-employment tax is figured for each person.");
    }
    let address = [&b.street, &b.city, &b.state, &b.zip];
    if address.iter().any(|part| !part.trim().is_empty()) && address.iter().any(|part| part.trim().is_empty()) {
        issues.fix(
            &key("address"),
            SECTION,
            format!("Finish the address of {name}"),
            "Schedule C, line E, needs the street, city, state and ZIP code. Leave all of it empty if you work from home.",
        );
    }
    if b.activity.trim().is_empty() {
        issues.fix(
            &key("activity"),
            SECTION,
            format!("Describe what {name} does"),
            "Schedule C, line A, needs a short description, for example 'web design'.",
        );
    }
    if !business_codes().any(|(code, _)| code == b.code.trim()) {
        issues.fix(
            &key("code"),
            SECTION,
            format!("Pick a business code from the IRS list for {name}"),
            "Type a word that describes the work in the code box and choose the closest match. Use 999000 only if nothing fits.",
        );
    }
    if b.materially_participated.unanswered() {
        issues.fix(
            &key("participation"),
            SECTION,
            format!("Say whether you worked regularly in {name}"),
            "Schedule C, line G. If you did substantially all the work yourself, the answer is yes.",
        );
    }
    if b.made_1099_payments.unanswered() {
        issues.fix(
            &key("line_i"),
            SECTION,
            format!("Answer the Form 1099 question for {name}"),
            format!(
                "Schedule C, line I. The usual trigger is paying {} or more in 2026 to a contractor, landlord, lawyer or another person, other than by card or app.",
                money(r.information_return_threshold)
            ),
        );
    }
    if b.made_1099_payments.yes() && b.filed_1099s.unanswered() {
        issues.fix(
            &key("line_j_open"),
            SECTION,
            format!("Say whether you sent the Forms 1099 for {name}"),
            "Schedule C, line J, asks whether you filed, or will file, the ones you owe.",
        );
    }
    if b.made_1099_payments.yes() && !b.filed_1099s.yes() {
        issues.review(
            &key("line_j"),
            SECTION,
            "You may still have to send Forms 1099",
            "The due date for payments made in 2026 is February 1, 2027. Penalties grow the longer the forms are late.",
            "Schedule C (2026), lines I and J",
        );
    }
    if b.has_inventory.unanswered() || b.buys_equipment.unanswered() {
        issues.fix(
            &key("inventory"),
            SECTION,
            format!("Answer the inventory and equipment questions for {name}"),
            "They decide whether TaxVault can prepare this Schedule C.",
        );
    }
    if b.has_inventory.yes() {
        issues.unsupported(
            &key("goods"),
            SECTION,
            format!("{name} sells goods"),
            "TaxVault does not figure inventory or cost of goods sold (Schedule C, Part III).",
            "Use a preparer or full tax software.",
        );
    }
    if b.buys_equipment.yes() {
        issues.unsupported(
            &key("depreciation"),
            SECTION,
            format!("{name} has costs to spread over several years"),
            "Items over $2,500 each, and anything you depreciated last year, need Form 4562. A customer list or a franchise needs Form 4562-B, and a whole business needs several forms.",
            "Use a preparer or full tax software.",
        );
    }
    // Section 195. Costs from before the opening count from the year of the opening on, and up to a limit at once.
    match b.started_this_year {
        StartedThisYear::Unanswered => issues.fix(
            &key("started_this_year"),
            SECTION,
            format!("Say when you opened or took over {name}"),
            "Schedule C, line H, asks whether it was in 2026. What you spent before that day has a rule of its own.",
        ),
        // Money counts in the year it comes in, so a business that took some in must not disappear from the return.
        StartedThisYear::NotYet if b.receipts.iter().any(|r| r.amount.v() > Decimal::ZERO) => issues.fix(
            &key("started_this_year"),
            SECTION,
            format!("Check when {name} opened"),
            "You entered money from customers. A business that works for customers is open. If they only paid in advance, use a preparer, because that money counts in 2026.",
        ),
        StartedThisYear::NotYet => issues.fix(
            &key("started_this_year"),
            SECTION,
            format!("Take {name} out of this return"),
            "Most costs of a business count from the year in which it opens, and not before. Keep the receipts.",
        ),
        StartedThisYear::Yes | StartedThisYear::No => {}
    }
    let opened_in_2026 = b.started_this_year == StartedThisYear::Yes;
    if opened_in_2026 && b.startup_costs.is_blank() {
        issues.fix(
            &key("startup_costs"),
            SECTION,
            format!("Enter what you spent on {name} before it opened"),
            format!(
                "Up to {} of it can be deducted at once. Move here what you already entered under Costs, or enter 0 if there was nothing.",
                money(r.startup_costs_max)
            ),
        );
    }
    let startup = if opened_in_2026 { b.startup_costs.v() } else { Decimal::ZERO };
    if startup > r.startup_costs_max {
        issues.unsupported(
            &key("startup_costs"),
            SECTION,
            format!("{name} has start-up costs to spread over 15 years"),
            format!(
                "At most {} of what you spent before it opened can be deducted at once. The rest is spread over 180 months with Form 4562-B, which TaxVault does not have.",
                money(r.startup_costs_max)
            ),
            "Use a preparer or full tax software.",
        );
    }

    // Income.
    let receipts: Decimal = b.receipts.iter().map(|r| r.amount.v()).sum();
    if b.receipts.iter().any(|r| r.amount.is_blank()) || b.receipts.is_empty() {
        issues.fix(
            &key("receipts"),
            SECTION,
            format!("Enter what {name} was paid"),
            "Add each client or platform. Include payments with no Form 1099, because all business income counts.",
        );
    }
    f.set("1", "Gross receipts", receipts, format!("{} source(s) of business income, with or without a Form 1099", b.receipts.len()));
    f.set("2", "Returns and allowances", b.returns.v(), "Refunds you gave customers");
    f.minus("3", "Line 1 minus line 2", "1", "2");
    f.set("4", "Cost of goods sold", Decimal::ZERO, "Not supported, so it must be zero");
    f.minus("5", "Gross profit", "3", "4");
    f.set("7", "Gross income", f.get("5"), "Line 5 plus line 6 (none)");

    // Expenses.
    let v = &b.vehicle;
    let miles = v.business_miles_first_half.v() * r.mileage_first_half + v.business_miles_second_half.v() * r.mileage_second_half;
    let car = miles + v.parking_tolls.v();
    let car_how = if car.is_zero() {
        "No vehicle expense entered".to_string()
    } else {
        format!(
            "{} miles at {} cents (January to June) plus {} miles at {} cents (July to December), plus {} parking and tolls",
            v.business_miles_first_half.v().normalize(),
            (r.mileage_first_half * dollars(100)).normalize(),
            v.business_miles_second_half.v().normalize(),
            (r.mileage_second_half * dollars(100)).normalize(),
            money(v.parking_tolls.v())
        )
    };
    let typed = "Amount you entered";
    f.set("8", "Advertising", b.advertising.v(), typed);
    f.set("9", "Car and truck", car, car_how);
    f.set("10", "Commissions and fees", b.commissions.v(), typed);
    f.set("11", "Contract labor", b.contract_labor.v(), typed);
    f.set("15", "Insurance other than health", b.insurance.v(), typed);
    f.set("16a", "Mortgage interest", b.mortgage_interest.v(), typed);
    f.set("16b", "Vehicle loan interest", b.vehicle_interest.v(), typed);
    f.set("16c", "Other interest", b.interest.v(), typed);
    f.set("17", "Legal and professional", b.legal.v(), typed);
    f.set("18", "Office expense", b.office.v(), typed);
    f.set("20a", "Rent: equipment", b.rent_equipment.v(), typed);
    f.set("20b", "Rent: other property", b.rent_property.v(), typed);
    f.set("21", "Repairs and maintenance", b.repairs.v(), typed);
    f.set("22", "Supplies", b.supplies.v(), typed);
    f.set("23", "Taxes and licenses", b.taxes.v(), typed);
    f.set("24a", "Travel", b.travel.v(), typed);
    f.set("24b", "Deductible meals", b.meals.v() * r.meals_rate, format!("Half of {}", money(b.meals.v())));
    f.set("25", "Utilities", b.utilities.v(), typed);
    f.set("26", "Wages", b.wages.v(), typed);
    let other: Decimal = b.other.iter().map(|o| o.amount.v()).sum();
    for (i, item) in b.other.iter().enumerate() {
        f.text(&format!("48.{i}.name"), "Other expense", item.description.trim());
        f.set(&format!("48.{i}.amount"), "Other expense amount", item.amount.v(), typed);
        if item.description.trim().is_empty() && !item.amount.is_zero() {
            issues.fix(
                &key("other"),
                SECTION,
                format!("Describe each other expense for {name}"),
                "Schedule C, Part V, lists them by name.",
            );
        }
    }
    if b.other.iter().any(|item| !item.description.trim().is_empty() && item.amount.is_blank()) {
        issues.fix(
            &key("other_blank"),
            SECTION,
            format!("Enter the amount of each other expense for {name}"),
            "Schedule C, Part V. Remove a row you do not need.",
        );
    }
    let mut rows = b.other.len();
    if startup > Decimal::ZERO {
        f.text(&format!("48.{rows}.name"), "Other expense", "Business startup costs");
        f.set(&format!("48.{rows}.amount"), "Other expense amount", startup, typed);
        rows += 1;
    }
    let small = b.small_equipment.v();
    if small > Decimal::ZERO {
        f.text(&format!("48.{rows}.name"), "Other expense", "Small equipment, de minimis safe harbor");
        f.set(&format!("48.{rows}.amount"), "Other expense amount", small, typed);
        rows += 1;
        issues.review(&key("small_equipment"), SECTION, format!("Treat the small equipment of {name} as a cost in your records too"), "Deducting items of up to $2,500 at once takes a yearly election, and TaxVault adds the page for it. It covers every such item you bought for the business in 2026, and your own records have to show them as costs, not as property.", "Schedule C (2026) instructions, De minimis safe harbor for tangible property; Regulation 1.263(a)-1(f)");
    }
    if rows > 9 {
        issues.fix(
            &key("other_many"),
            SECTION,
            format!("{name} lists more than 9 other expenses"),
            "Schedule C, Part V, has room for 9. Combine similar items.",
        );
    }
    f.set("48", "Total other expenses", other + startup + small, "Part V total");
    f.set("27b", "Other expenses", other + startup + small, "Line 48");
    f.sum(
        "28",
        "Total expenses before home office",
        &["8", "9", "10", "11", "15", "16a", "16b", "16c", "17", "18", "20a", "20b", "21", "22", "23", "24a", "24b", "25", "26", "27b"],
    );
    f.minus("29", "Tentative profit or loss", "7", "28");

    if b.wages.v() > Decimal::ZERO {
        issues.review(&key("payroll"), SECTION, "Paying employees brings payroll filings", "Wages on line 26 are for employees with a Form W-2 from you, not for contractors or yourself. Employers also file Forms 941 or 944, 940 and W-2.", "Schedule C (2026) instructions, line 26");
    }

    // Home office, simplified method.
    let h = &b.home_office;
    if h.office_sqft.v() > Decimal::ZERO {
        if !h.regular_and_exclusive.yes() || !h.principal_place.yes() {
            issues.fix(
                &key("home_exclusive"),
                SECTION,
                format!("Confirm the home office rules for {name}"),
                "The space has to be used regularly and only for the business, and it has to be the main place of work, the only place for the paperwork, or where clients come. If that is not so, set the square feet to 0.",
            );
        }
        if b.mortgage_interest.v() + b.rent_property.v() + b.utilities.v() > Decimal::ZERO {
            issues.review(
                &key("home_twice"),
                SECTION,
                format!("Check that the costs of {name} leave out your home"),
                "The $5 a square foot already covers rent, mortgage interest, utilities and insurance for the home office. The boxes for rent, mortgage interest and utilities are only for other space that the business uses.",
                "Schedule C (2026) instructions, line 30; Publication 587",
            );
        }
        if h.home_sqft.v() < h.office_sqft.v() {
            issues.fix(
                &key("home_sqft"),
                SECTION,
                "Enter the size of your home",
                "Schedule C, line 30, shows the size of the whole home and of the office.",
            );
        }
        if h.months.is_none() {
            issues.fix(
                &key("home_months"),
                SECTION,
                format!("Enter how many months you used the home office for {name}"),
                "Count a month if you used it for 15 days or more. The deduction is smaller for part of a year.",
            );
        }
        let months = Decimal::from(h.months.unwrap_or(0).min(12));
        let square_feet = (h.office_sqft.v().min(r.home_office_max_sqft) * months / dollars(12)).round_dp(2);
        let allowed = (square_feet * r.home_office_per_sqft).min(pos(f.get("29")));
        let allowed = if h.regular_and_exclusive.yes() && h.principal_place.yes() { allowed } else { Decimal::ZERO };
        f.set(
            "30",
            "Home office",
            allowed,
            format!(
                "Simplified method: {} square feet (monthly average, up to 300) at $5, limited to the profit on line 29",
                square_feet.normalize()
            ),
        );
        f.text("30a", "Home square feet", h.home_sqft.v().normalize().to_string());
        f.text("30b", "Office square feet", h.office_sqft.v().normalize().to_string());
    } else {
        f.set("30", "Home office", Decimal::ZERO, "Not claimed");
    }
    f.minus("31", "Net profit or loss", "29", "30");

    if f.get("31") < Decimal::ZERO {
        if b.all_at_risk.unanswered() {
            issues.fix(
                &key("at_risk"),
                SECTION,
                format!("{name} has a loss. Say whether all your money in it is at risk"),
                "Schedule C, line 32. Ordinary cash you put in is at risk.",
            );
        } else if b.all_at_risk.no() {
            issues.unsupported(
                &key("at_risk_no"),
                SECTION,
                format!("{name} has a loss that is not fully at risk"),
                "The loss may be limited by Form 6198.",
                "Use a preparer.",
            );
        }
        if b.materially_participated.no() {
            issues.unsupported(
                &key("passive"),
                SECTION,
                format!("{name} has a passive loss"),
                "A loss from a business you did not materially take part in is limited by Form 8582.",
                "Use a preparer.",
            );
        }
        issues.review(&key("loss"), SECTION, format!("{name} shows a loss of {}", money(-f.get("31"))), "The IRS treats an activity that is not run to make a profit as a hobby, and hobby losses are not deductible. Repeated losses draw attention.", "Schedule C (2026) instructions, line 32; Publication 334");
        f.check("32a", "All investment is at risk", b.all_at_risk.yes());
    }

    if car > Decimal::ZERO {
        f.text("43", "Vehicle placed in service", v.in_service.trim());
        f.text("44a", "Business miles", (v.business_miles_first_half.v() + v.business_miles_second_half.v()).normalize().to_string());
        f.text("44b", "Commuting miles", v.commuting_miles.v().normalize().to_string());
        f.text("44c", "Other miles", v.other_miles.v().normalize().to_string());
        for (line, answer) in [("45", v.available_off_duty), ("46", v.another_vehicle), ("47a", v.evidence), ("47b", v.written_evidence)] {
            f.check(&format!("{line}_yes"), "Vehicle question", answer.yes());
            f.check(&format!("{line}_no"), "Vehicle question", answer.no());
        }
        if v.in_service.trim().is_empty()
            || v.commuting_miles.is_blank()
            || v.other_miles.is_blank()
            || [v.available_off_duty, v.another_vehicle, v.evidence].iter().any(|answer| answer.unanswered())
            || (v.evidence.yes() && v.written_evidence.unanswered())
        {
            issues.fix(
                &key("vehicle"),
                SECTION,
                format!("Finish the vehicle questions for {name}"),
                "Schedule C, Part IV, asks when you started using the car, your commuting and other miles, and whether you kept written records. Type 0 for miles you did not drive.",
            );
        }
        if miles > Decimal::ZERO && b.insurance.v() + b.repairs.v() + b.rent_equipment.v() + b.supplies.v() + other > Decimal::ZERO {
            issues.review(
                &key("car_twice"),
                SECTION,
                format!("Check that no car costs are among the other costs of {name}"),
                "The mileage rate already covers gas, oil, repairs, tires, insurance, registration, lease payments and depreciation. Only parking, tolls, loan interest and property tax on the car are extra.",
                "Schedule C (2026) instructions, line 9",
            );
        }
        if !v.evidence.yes() || !v.written_evidence.yes() {
            issues.review(
                &key("mileage_log"),
                SECTION,
                "Mileage needs a written log",
                "Without a record of dates, miles and purpose, the IRS can disallow the whole amount.",
                "Publication 463, chapter 5",
            );
        }
    }
    if f.get("24b") > Decimal::ZERO || f.get("24a") > Decimal::ZERO {
        issues.review(
            &key("travel"),
            SECTION,
            "Keep receipts for travel and meals",
            "Business meals need the amount, date, place, purpose and who was there. Half is deductible. Entertainment is not.",
            "Publication 463; Schedule C (2026) instructions, line 24b",
        );
    }
    if receipts > Decimal::ZERO && f.get("28").is_zero() && f.get("30").is_zero() {
        issues.opportunity(&key("no_expenses"), SECTION, format!("{name} has no expenses"), "Software, internet, phone, home office, travel and professional fees used for the work are common deductions. Enter only what you can support.", "Schedule C (2026) instructions");
    }
    f
}

/// Schedule SE can leave out the fees of a notary public. TaxVault does not.
pub fn notary_fees(facts: &Return, issues: &mut Issues) {
    for (index, b) in facts.businesses.iter().enumerate() {
        if format!("{} {}", b.activity, b.name).to_lowercase().contains("notar") {
            issues.opportunity(&format!("business.{index}.notary"), SECTION, "Fees of a notary public are free of self-employment tax", "TaxVault charges the tax on the whole profit. If notary fees are a large part of it, use full tax software, which can leave them out on Schedule SE.", "Schedule SE (2026) instructions, Fees received for services performed as a notary public");
        }
    }
}

/// Schedule SE for one person. `None` when there is nothing to report.
pub fn schedule_se(rules: &Rules, owner_label: &str, net_profit: Decimal, social_security_wages: Decimal) -> Option<Form> {
    let r = &rules.federal.self_employment;
    let mut f = Form::new("f1040sse", "Schedule SE", "Self-Employment Tax", "17");
    f.copy = Some(owner_label.to_string());
    f.set("2", "Net profit from Schedule C", net_profit, "Schedule C, line 31, for this person");
    f.set("3", "Combined profit", net_profit, "Line 2");
    let net = if net_profit > Decimal::ZERO { net_profit * r.net_earnings_rate } else { net_profit };
    f.set("4a", "Net earnings", net, "92.35% of line 3");
    f.set("4c", "Net earnings subject to tax", f.get("4a"), "Line 4a");
    // The $400 floor is tested on the exact amount, not the rounded line.
    if net < r.minimum {
        return None;
    }
    f.set("6", "Total net earnings", f.get("4c"), "Line 4c");
    f.set("7", "Social Security wage base", r.wage_base, "Published amount for 2026");
    f.set("8a", "Social Security wages from Forms W-2", social_security_wages, "Boxes 3 and 7");
    if f.get("8a") >= r.wage_base {
        f.set("10", "Social Security part", Decimal::ZERO, "Wages already reached the wage base");
    } else {
        f.set("8d", "Total wages", f.get("8a"), "Line 8a");
        f.minus_floor("9", "Room under the wage base", "7", "8d");
        let taxed = f.get("6").min(f.get("9"));
        f.set("10", "Social Security part", taxed * r.social_security_rate, format!("12.4% of {}", money(taxed)));
    }
    f.times("11", "Medicare part", "6", r.medicare_rate);
    f.sum("12", "Self-employment tax", &["10", "11"]);
    f.set("13", "Half of self-employment tax", f.get("12") / dollars(2), "Half of line 12 is deductible");
    f.attach_because(format!("Net self-employment earnings are {} or more", money(r.minimum)));
    Some(f)
}

pub struct QbiInputs {
    pub net_profit: Decimal,
    /// Half of self-employment tax, health insurance and SEP deductions.
    pub reductions: Decimal,
    pub reit_dividends: Decimal,
    pub loss_carryover: Decimal,
    /// Taxable income before this deduction.
    pub taxable_income: Decimal,
    /// Qualified dividends plus net capital gain.
    pub capital_gain: Decimal,
}

/// One row of Form 8995, line 1.
pub struct Trade {
    pub name: String,
    pub number: String,
    pub profit: Decimal,
    /// The owner works in it regularly (material participation).
    pub active: bool,
}

/// Form 8995. Returns `None` if there is no qualified income, and raises an issue when
/// income is above the limit for the simplified form.
pub fn form_8995(rules: &Rules, status: FilingStatus, input: &QbiInputs, trades: &[Trade], issues: &mut Issues) -> Option<Form> {
    let r = &rules.federal.qbi;
    if input.net_profit.is_zero() && input.reit_dividends.is_zero() {
        return None;
    }
    let mut f = Form::new("f8995", "Form 8995", "Qualified Business Income Deduction, Simplified Computation", "55");
    // Related deductions are shared among the profitable businesses. The total is what matters
    // here, because Form 8995 has no per-business limits.
    let reductions = if input.net_profit > Decimal::ZERO { input.reductions } else { Decimal::ZERO };
    let profitable: Decimal = trades.iter().map(|t| pos(t.profit)).sum();
    let last = trades.iter().rposition(|t| t.profit > Decimal::ZERO);
    let mut left = reductions;
    for (row, trade) in trades.iter().enumerate() {
        let share = if trade.profit <= Decimal::ZERO || profitable.is_zero() {
            Decimal::ZERO
        } else if Some(row) == last {
            left
        } else {
            round_dollar(reductions * trade.profit / profitable)
        };
        left -= share;
        f.text(&format!("1.{row}.a"), "Business", trade.name.trim());
        f.text(&format!("1.{row}.b"), "Employer number, if any", trade.number.trim());
        f.set(
            &format!("1.{row}.c"),
            "Qualified business income",
            trade.profit - share,
            format!(
                "Net profit {} minus {} of related deductions (half of self-employment tax, health insurance, SEP)",
                money(trade.profit),
                money(share)
            ),
        );
    }
    f.set("2", "Total qualified business income", input.net_profit - reductions, "Total of line 1");
    f.set("3", "Loss carried from last year", -input.loss_carryover, "Prior Form 8995, line 16");
    f.set("4", "Combined", pos(f.get("2") + f.get("3")), "Line 2 plus line 3, not less than zero");
    f.times("5", "Business component", "4", r.rate);
    f.set("6", "Qualified REIT dividends", input.reit_dividends, "Form 1099-DIV, box 5");
    f.set("8", "Total REIT dividends", pos(f.get("6")), "Line 6");
    f.times("9", "REIT component", "8", r.rate);
    f.sum("10", "Deduction before the income limit", &["5", "9"]);
    f.set("11", "Taxable income before this deduction", input.taxable_income, "Adjusted gross income minus your other deductions");
    f.set("12", "Net capital gain and qualified dividends", input.capital_gain, "Taxed at capital gain rates");
    f.minus_floor("13", "Line 11 minus line 12", "11", "12");
    f.times("14", "Income limit", "13", r.rate);
    f.smaller("15", "Smaller of line 10 or line 14", "10", "14");
    // Section 199A(i): the businesses that the owner works in have to reach the minimum by themselves.
    let rows = trades.iter().enumerate().filter(|(_, trade)| trade.active);
    let active = rows.map(|(row, _)| f.get(&format!("1.{row}.c"))).sum::<Decimal>() + f.get("3");
    let minimum = if active >= r.minimum_income { r.minimum_deduction } else { Decimal::ZERO };
    f.set(
        "16",
        "Minimum deduction",
        minimum,
        format!("{} when active qualified business income is at least {}", money(r.minimum_deduction), money(r.minimum_income)),
    );
    let deduction = f.larger("17", "Qualified business income deduction", "15", "16");
    f.set("18", "Loss carried to 2027", (f.get("2") + f.get("3")).min(Decimal::ZERO), "Lines 2 and 3 when the total is a loss");
    f.set("19", "REIT loss carried to 2027", Decimal::ZERO, "None");

    let threshold = r.threshold.joint_return_only(status);
    if input.taxable_income > threshold && f.get("10") > Decimal::ZERO {
        issues.unsupported(
            "qbi.threshold",
            SECTION,
            "Your income is above the limit for the simplified business income deduction",
            format!(
                "Above {} of taxable income, Form 8995-A applies wage, property and service-business limits that TaxVault does not figure.",
                money(threshold)
            ),
            "Use a preparer or full tax software.",
        );
    }
    if deduction > Decimal::ZERO || f.get("18") < Decimal::ZERO {
        f.attach_because("You have qualified business income or REIT dividends");
    }
    Some(f)
}

/// Largest SEP contribution an owner with no employees can deduct.
pub fn sep_limit(rules: &Rules, net_profit: Decimal, half_se_tax: Decimal) -> Decimal {
    let r = &rules.federal.sep;
    round_dollar((pos(net_profit - half_se_tax) * r.self_employed_rate).min(r.maximum))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::issues::Level;
    use crate::rules::rules;
    use taxvault_core::{Amt, NamedAmount, Receipt, YesNo};

    fn consulting() -> Business {
        Business {
            activity: "Web design".into(),
            code: "541510".into(),
            materially_participated: YesNo::Yes,
            made_1099_payments: YesNo::No,
            has_inventory: YesNo::No,
            buys_equipment: YesNo::No,
            started_this_year: StartedThisYear::No,
            receipts: vec![Receipt { payer: "Client".into(), form: "1099-NEC".into(), amount: Amt::from(20_000), ..Receipt::default() }],
            ..Business::default()
        }
    }

    fn trades(profits: &[i64]) -> Vec<Trade> {
        profits.iter().map(|p| Trade { name: "Consulting".into(), number: String::new(), profit: dollars(*p), active: true }).collect()
    }

    fn run(b: Business) -> (Form, Issues) {
        let mut issues = Issues::default();
        let form = one_schedule(&b, 0, rules(), false, &mut issues);
        (form, issues)
    }

    #[test]
    fn mileage_uses_both_2026_rates() {
        let mut b = consulting();
        b.vehicle.business_miles_first_half = Amt::from(1000);
        b.vehicle.business_miles_second_half = Amt::from(1000);
        let (f, _) = run(b);
        assert_eq!(f.get("9"), dollars(1485)); // 725 + 760
    }

    #[test]
    fn home_office_is_prorated_and_cannot_create_a_loss() {
        let mut b = consulting();
        b.home_office.office_sqft = Amt::from(400);
        b.home_office.home_sqft = Amt::from(1200);
        b.home_office.regular_and_exclusive = YesNo::Yes;
        b.home_office.principal_place = YesNo::Yes;
        b.home_office.months = Some(6);
        let (f, _) = run(b.clone());
        assert_eq!(f.get("30"), dollars(750)); // 300 x 6/12 x $5
        b.supplies = Amt::from(19_900);
        let (f, _) = run(b);
        assert_eq!(f.get("31"), Decimal::ZERO);
    }

    #[test]
    fn inventory_is_stopped() {
        let mut b = consulting();
        b.has_inventory = YesNo::Yes;
        assert!(run(b).1.has(Level::Unsupported));
    }

    #[test]
    fn costs_from_before_the_opening_count_up_to_a_limit() {
        use StartedThisYear::{No, NotYet, Unanswered, Yes};
        let found = |started_this_year, startup_costs| {
            let (f, issues) = run(Business { started_this_year, startup_costs, ..consulting() });
            let start = issues.0.into_iter().filter(|issue| issue.code.contains("start"));
            (f.get("27b"), start.map(|issue| (issue.code.replace("business.0.", ""), issue.level)).collect::<Vec<_>>())
        };
        let one = |code: &str, level| vec![(code.to_string(), level)];
        assert_eq!(found(Yes, Amt::from(5_000)), (dollars(5_000), vec![]));
        assert_eq!(found(Yes, Amt::from(0)), (Decimal::ZERO, vec![]));
        assert_eq!(found(Yes, Amt::from(5_001)).1, one("startup_costs", Level::Unsupported));
        assert_eq!(found(Yes, Amt::default()), (Decimal::ZERO, one("startup_costs", Level::Fix)));
        // An amount from before a correction does not count, and a business that is not open yet has to come out.
        assert_eq!(found(No, Amt::from(9_000)), (Decimal::ZERO, vec![]));
        assert_eq!(found(Unanswered, Amt::from(9_000)), (Decimal::ZERO, one("started_this_year", Level::Fix)));
        assert_eq!(found(NotYet, Amt::from(9_000)), (Decimal::ZERO, one("started_this_year", Level::Fix)));
    }

    #[test]
    fn every_other_cost_has_its_own_row_and_the_rows_add_up() {
        let other = vec![NamedAmount { description: "Software".into(), amount: Amt::from(100) }];
        let (startup_costs, small_equipment) = (Amt::from(1_200), Amt::from(2_600));
        let (f, _) = run(Business { started_this_year: StartedThisYear::Yes, startup_costs, small_equipment, other, ..consulting() });
        assert_eq!([0, 1, 2].map(|row| f.get(&format!("48.{row}.amount"))), [dollars(100), dollars(1_200), dollars(2_600)]);
        assert_eq!([f.get("48"), f.get("27b")], [dollars(3_900); 2]);
    }

    #[test]
    fn a_business_that_took_in_money_is_never_sent_out_of_the_return() {
        let advice = |receipts: Vec<Receipt>| {
            let (_, issues) = run(Business { started_this_year: StartedThisYear::NotYet, receipts, ..consulting() });
            issues.0.into_iter().find(|issue| issue.code == "business.0.started_this_year").unwrap().title
        };
        assert!(advice(consulting().receipts).starts_with("Check when"));
        assert!(advice(vec![Receipt { amount: Amt::from(0), ..Receipt::default() }]).starts_with("Take"));
        assert!(advice(vec![]).starts_with("Take"));
    }

    #[test]
    fn a_tick_from_an_earlier_version_is_asked_again() {
        let read =
            |answer: &str| serde_json::from_str::<Business>(&format!(r#"{{"started_this_year":{answer}}}"#)).map(|b| b.started_this_year);
        assert_eq!(read("true").unwrap(), StartedThisYear::Unanswered);
        assert_eq!(read("false").unwrap(), StartedThisYear::Unanswered);
        assert_eq!(read(r#""yes""#).unwrap(), StartedThisYear::Yes);
        assert_eq!(read(r#""not_yet""#).unwrap(), StartedThisYear::NotYet);
        assert!(read("1").is_err());
    }

    #[test]
    fn schedule_se_matches_a_hand_worked_example() {
        // $20,000 x .9235 = 18,470; x 15.3% = 2,825.91.
        let f = schedule_se(rules(), "You", dollars(20_000), Decimal::ZERO).unwrap();
        assert_eq!(f.get("4a"), dollars(18_470));
        assert_eq!(f.get("10"), dollars(2_290)); // 2,290.28
        assert_eq!(f.get("11"), dollars(536)); // 535.63
        assert_eq!(f.get("12"), dollars(2_826));
        assert_eq!(f.get("13"), dollars(1_413));
    }

    #[test]
    fn schedule_se_respects_wages_and_the_400_dollar_floor() {
        assert!(schedule_se(rules(), "You", dollars(433), Decimal::ZERO).is_none());
        assert!(schedule_se(rules(), "You", dollars(434), Decimal::ZERO).is_some());
        let f = schedule_se(rules(), "You", dollars(20_000), dollars(184_500)).unwrap();
        assert_eq!(f.get("10"), Decimal::ZERO);
        assert_eq!(f.get("12"), dollars(536));
    }

    #[test]
    fn surviving_spouse_does_not_get_the_joint_income_limit() {
        // Rev. Proc. 2025-32: $403,500 is only for joint returns.
        let input = QbiInputs {
            net_profit: dollars(80_000),
            reductions: Decimal::ZERO,
            reit_dividends: Decimal::ZERO,
            loss_carryover: Decimal::ZERO,
            taxable_income: dollars(220_000),
            capital_gain: Decimal::ZERO,
        };
        for (status, stopped) in [(FilingStatus::SurvivingSpouse, true), (FilingStatus::MarriedJoint, false)] {
            let mut issues = Issues::default();
            form_8995(rules(), status, &input, &trades(&[80_000]), &mut issues);
            assert_eq!(issues.has(Level::Unsupported), stopped);
        }
    }

    #[test]
    fn qbi_minimum_deduction_applies_to_small_profits() {
        let mut issues = Issues::default();
        let f = form_8995(
            rules(),
            FilingStatus::Single,
            &QbiInputs {
                net_profit: dollars(1_200),
                reductions: dollars(85),
                reit_dividends: Decimal::ZERO,
                loss_carryover: Decimal::ZERO,
                taxable_income: dollars(60_000),
                capital_gain: Decimal::ZERO,
            },
            &trades(&[1_200]),
            &mut issues,
        )
        .unwrap();
        assert_eq!(f.get("15"), dollars(223));
        assert_eq!(f.get("17"), dollars(400));
    }

    #[test]
    fn qbi_minimum_deduction_looks_at_active_businesses_only() {
        // Profit of each business, whether the owner works in it, the loss from last year, line 16.
        let cases = [
            (vec![(450, true), (1_450, false)], 0, 0),
            (vec![(450, true), (1_450, true)], 0, 400),
            (vec![(1_000, true), (5, false)], 0, 400),
            (vec![(999, true), (5_000, false)], 0, 0),
            (vec![(1_500, true), (-800, false)], 0, 400),
            (vec![(1_500, true), (-800, true)], 0, 0),
            (vec![(1_500, true)], 800, 0),
        ];
        for (businesses, loss, line_16) in cases {
            let trades: Vec<Trade> =
                businesses.iter().map(|(profit, active)| Trade { active: *active, ..trades(&[*profit]).remove(0) }).collect();
            let input = QbiInputs {
                net_profit: trades.iter().map(|trade| trade.profit).sum(),
                reductions: Decimal::ZERO,
                reit_dividends: Decimal::ZERO,
                loss_carryover: dollars(loss),
                taxable_income: dollars(60_000),
                capital_gain: Decimal::ZERO,
            };
            let f = form_8995(rules(), FilingStatus::Single, &input, &trades, &mut Issues::default()).unwrap();
            assert_eq!(f.get("16"), dollars(line_16), "{businesses:?} minus {loss}");
        }
    }

    #[test]
    fn each_business_has_its_own_row_and_the_rows_add_up() {
        let input = QbiInputs {
            net_profit: dollars(25_000),
            reductions: dollars(1_767),
            reit_dividends: Decimal::ZERO,
            loss_carryover: Decimal::ZERO,
            taxable_income: dollars(90_000),
            capital_gain: Decimal::ZERO,
        };
        let mut issues = Issues::default();
        let f = form_8995(rules(), FilingStatus::Single, &input, &trades(&[20_000, -5_000, 10_000]), &mut issues).unwrap();
        let rows = [f.get("1.0.c"), f.get("1.1.c"), f.get("1.2.c")];
        assert_eq!(rows, [dollars(18_822), dollars(-5_000), dollars(9_411)]);
        assert_eq!(rows.iter().sum::<Decimal>(), f.get("2"));
        assert_eq!(f.get("2"), dollars(23_233));
    }
}
