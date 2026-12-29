// An independent audit in December 2026 found returns with a wrong result and no warning. Each test
// here is one of them, with the number of the finding. The amounts were worked out by hand from the
// forms. A finding that TaxVault now asks about or stops at is tested for the question or the stop.
import { describe, expect, it } from "vitest";
import { LISTS, SCREENING, section } from "../../web/modules/sections.js";
import { from } from "./cases.mjs";
import { example, run } from "./engine.mjs";

const worker = example("single_wages").facts;
const [job] = worker.w2;
/** What comes back, or minus what is owed. */
const refund = (facts) => {
  const { refund: back, owed } = run(facts).federal.summary;
  return Number(back) - Number(owed);
};
const codes = (facts, ...levels) => run(facts).issues.filter((issue) => !levels.length || levels.includes(issue.level)).map((issue) => issue.code);
/** Findings that keep the packet from being finished. */
const open = (facts) => codes(facts, "fix", "unsupported");
const formOf = (result, id) => [...(result.federal?.forms ?? []), ...(result.california?.forms ?? [])].find((form) => form.id === id);
const value = (facts, form, line) => {
  const found = formOf(run(facts), form)?.lines.find((entry) => entry.id === line)?.value;
  return typeof found === "string" && found !== "" && !Number.isNaN(Number(found)) ? Number(found) : found;
};
const attached = (facts, form) => Boolean(formOf(run(facts), form)?.attach);

const kid = (first_name, date_of_birth, more = {}) => ({
  first_name, last_name: "Sample", date_of_birth, relationship: "child", months_lived_with_you: 12, number_kind: "ssn_work", citizen_or_resident: "yes",
  self_supporting: "no", files_joint_return: "no", other_claim: "nobody", lived_in_us: "yes", ...more,
});
const day_care = { name: "Example Day Care", amount: 6000, address: "21 Test Road", city: "Example", state: "TX", zip: "77001", household_employee: "no", related: "no" };
const second_job = { ...job, owner: "spouse", employer: "Other employer", box1: 41000, box2: 0, box3: 41000, box4: 2542, box5: 41000, box6: 594.5 };
const spouse = { first_name: "Sam", last_name: "Sample", date_of_birth: "1994-04-12", number_kind: "ssn_work", claimed_as_dependent: "no" };
/** Two jobs, two children and $6,000 of day care for each child listed in `people`. */
const parents = (dependents, people, change = {}) => from("single_wages", {
  situations: { care: true }, filing: { status: "married_joint" }, spouse, residency: { spouse_work_authorized: "yes", spouse_resident: "yes" }, choices: { credit_denied: "no" },
  w2: [job, second_job], dependents, care: { paid_last_year_expenses: "no", providers: [day_care], people, ...change },
});
/** Chris is a nonresident who is treated as a resident for a joint return. */
const mixed_couple = (change) => from("single_wages", {
  filing: { status: "married_joint" }, spouse: { ...spouse, first_name: "Chris" }, residency: { spouse_resident: "no", spouse_election: "yes", election_history: "first", spouse_work_authorized: "yes" }, ...change,
});
/** The worker on a separate return, with Chris as the spouse. */
const apart = (residency, more = {}) => from("single_wages", {
  filing: { status: "married_separate", lived_apart_all_year: "no", lived_apart_last_six_months: "no", spouse_itemizes: "no", community_state: "no" }, spouse: { first_name: "Chris", last_name: "Sample" }, residency, ...more,
});
const colombia = { citizenship: "Colombia", tax_residence: "Colombia", india_article_21: "" };
/** A student with a job in Texas and nothing else. */
const student = (change = {}) => {
  const facts = from("student_from_india", {
    situations: { interest: false, dividends: false, sales: false }, residency: colombia, digital_asset_answer: "no", california: { status: "none", other_state: "TX" },
    nonresident: { passport_country: "Colombia", school: "Example University, 1 College Way, Austin TX, 512-555-0101", school_contact: "Pat Adviser, 2 Plaza, Austin TX, 512-555-0102" },
    w2: [{ ...job, box1: 41000, box2: 4100, box3: 0, box4: 0, box5: 0, box6: 0, student_job: true }], documents: [],
  });
  for (const key of ["interest", "dividends", "sales", "carryover"]) delete facts[key];
  return Object.assign(facts, change);
};

it("the plain return is the one from the audit", () => {
  expect(refund(worker)).toBe(524);
  expect(open(worker)).toEqual([]);
  expect(open(student())).toEqual([]);
});

/** Where the words of a question decide the result, they have to say the rule. */
describe("the words that decide", () => {
  const words = (id) => JSON.stringify(section(id) ?? "", (_, part) => (typeof part === "function" ? undefined : part));
  const hint = (list, key) => LISTS[list].blocks.flatMap((block) => block.fields ?? []).find((def) => def.key === key).hint;
  const listed = (key) => SCREENING.find(([name]) => name === key).slice(1).join(" ");
  it.each([
    ["C02", () => words("situations"), /fee in tokens/],
    ["C02", () => words("sales"), /fee/],
    ["C10", () => JSON.stringify(LISTS.dividends), /61 of the 121 days.*91 of 181.*protected/],
    ["C11", () => listed("home_sale"), /interest from someone who bought/],
    ["C42", () => listed("foreign_trust"), /not in an account.*\$50,000/],
    ["C47", () => words("situations"), /belongs only to your employer/],
    ["H10", () => words("state"), /customer.*wherever you did the work/],
    ["M04", () => words("state"), /Nobody on this return lived there/],
    ["M11", () => words("state"), /minimum essential coverage.*fixed amount/],
    ["C15", () => hint("hsa", "qualified_expenses"), /after .*opened.*premiums/],
    ["C18", () => listed("earlier_year"), /health savings account.*December 1.*IRA.*closed/],
    ["C20", () => words("care"), /less than \$250/],
    ["C35", () => words("people"), /ended.*Neither of you can make it again/],
    ["C35", () => words("residency"), /ended.*Neither of you can make it again/],
    ["C36", () => words("residency"), /limits on work.*full course/],
    ["C37", () => JSON.stringify(LISTS.government_payments), /[Ll]ine 1b.*less than line 1a/],
    ["C38", () => words("residency"), /less than 24 hours/],
    ["C45", () => words("people"), /permanent legal home/],
    ["C23", () => words("adjustments"), /ABLE accounts since January 1, 2024.*even when it paid for disability costs/],
    ["C25", () => words("care"), /more than six people.*state and local rules/],
    ["IRS test returns 2 and 3", () => listed("farm_cooperative"), /farm cooperative and shares in its profit.*growers counts too.*Form 1099-PATR has nothing in boxes 7 and 13, do not mark this/],
    ["IRS test return 12", () => listed("business_credit"), /Form 3800.*Form 7205.*Do not mark this for the business income deduction/],
  ])("%s", (_, text, rule) => expect(text()).toMatch(rule));
});

describe("income, sales and deductions", () => {
  it.each([["overtime", { box12: [{ code: "TT", amount: 3000 }] }, 1184], ["tips", { box3: 70000, box7: 5000, box12: [{ code: "TP", amount: 5000 }] }, 1624]])("C12: %s needs the employer's number, which Schedule 1-A prints", (_, boxes, back) => {
    const paid = (ein) => from("single_wages", { w2: [{ ...job, ...boxes, ein }] });
    for (const ein of ["", "12-345678", "none"]) expect(open(paid(ein)), ein).toEqual(["w2.0.ein"]);
    expect(open(paid("12-3456789"))).toEqual([]);
    expect(refund(paid("12-3456789"))).toBe(back);
    expect(open(worker)).toEqual([]);
  });

  it("C02: tokens that paid the fee of a move between own wallets are a sale", () => {
    const fee = { description: "Tokens for a network fee", kind: "digital", reporting: "not_reported", acquired: "2026-04-02", sold: "2026-08-09", proceeds: 120, basis: 20 };
    expect(refund(from("single_wages", { situations: { sales: true }, digital_asset_answer: "yes", carryover: { had_losses: "no" }, sales: [fee] }))).toBe(502);
    expect(codes(from("single_wages", { digital_asset_answer: "yes" }), "review")).toContain("digital.no_entry");
    expect(codes(worker)).not.toContain("digital.no_entry");
  });

  it("C08: IRA contributions deducted after 70 and a half take away from a gift out of the IRA", () => {
    const giver = (ira_gifts, change = {}) => from("single_wages", {
      situations: { itemized: true, retirement: true }, you: { date_of_birth: "1954-09-15" }, itemized: { cash_gifts: 1000, gifts_to_dafs: 0 }, ira_gifts,
      retirement: [{ payer: "Sample IRA", owner: "you", codes: "Y7", gross: 5000, taxable: 5000, federal_withheld: 0, is_ira: "yes", has_basis: "no", to_roth: "no", to_charity: 5000, taxable_not_determined: true }], ...change,
    });
    expect(open(giver({}))).toEqual(["ira_gifts.deducted_you"]);
    expect(refund(giver({ deducted_you: 0 }))).toBe(2463);
    expect(refund(giver({ deducted_you: 5000 }))).toBe(1349);
    expect(value(giver({ deducted_you: 9000 }), "f1040", "4b")).toBe(5000);
    expect(value(giver({ deducted_you: 1200 }), "f1040", "4b")).toBe(1200);
    // Only years from turning 70 and a half on count. Someone who gets there in 2026 has none before it.
    const born = (date_of_birth) => giver({}, { you: { date_of_birth } });
    expect(open(born("1955-06-30"))).toEqual(["ira_gifts.deducted_you"]);
    expect(open(born("1955-07-01"))).toEqual([]);
    expect(refund(giver({ deducted_you: 5000 }, { you: { date_of_birth: "1955-07-01" } }))).toBe(refund(born("1955-07-01")));
    const hint = (date_of_birth) => section("retirement").blocks[0].fields[0].hint(undefined, born(date_of_birth));
    expect(hint("1948-01-05")).toContain("the returns for 2020 to 2025");
    expect(hint("1954-09-15")).toContain("the return for 2025");
    expect(hint("1953-06-30")).toContain("the returns for 2023 to 2025");
    // A contribution for 2026 takes away from the same gift, and the two depend on each other.
    expect(open(giver({ deducted_you: 0 }, { adjustments: { ira_you: 1000, recent_distributions: 0 } }))).toContain("retirement.gift_and_contribution");
  });

  it("C09: a loss, also inside a broker's total, brings the question about wash sales", () => {
    const total = { description: "Broker A covered", kind: "security", reporting: "basis_reported", proceeds: 12000, basis: 15000, summary: true, term: "short" };
    const trades = (wash_sales, sales = [total]) => from("single_wages", { situations: { sales: true }, carryover: { had_losses: "no" }, sales, wash_sales });
    expect(open(trades(""))).toEqual(["sales.wash_open"]);
    expect(refund(trades("no"))).toBe(1184);
    expect(open(trades("yes"))).toEqual(["sales.wash_missing"]);
    const bought_again = { description: "100 sh. ACME", kind: "security", reporting: "basis_reported", acquired: "2026-02-10", sold: "2026-03-12", proceeds: 9000, basis: 12000, adjustment_code: "W", adjustment: 3000 };
    const listed = trades("yes", [bought_again, { ...total, description: "The other sales", proceeds: 3000, basis: 3000 }]);
    expect(open(listed)).toEqual([]);
    expect(refund(listed)).toBe(524);
    // A total with a gain can hold a loss too. One sale with a gain cannot, and neither can a token.
    expect(open(trades("", [{ ...total, proceeds: 16000 }]))).toEqual(["sales.wash_open"]);
    const single = { ...bought_again, adjustment_code: "", adjustment: "" };
    expect(open(trades("", [{ ...single, proceeds: 12500 }]))).toEqual([]);
    expect(open(trades("", [single]))).toEqual(["sales.wash_open"]);
    expect(open(trades("", [{ ...single, kind: "digital" }]))).toEqual(["digital.question"]);
  });

  it("C13: interest on a car loan from a relative does not count", () => {
    const car = (change) => from("single_wages", { situations: { car_loan: true }, car_loans: [{ vin: "1FA6P8CF0T5000000", interest: 500, new_vehicle: "yes", us_assembled: "yes", personal_use: "yes", loan_after_2024: "yes", ...change }] });
    expect(open(car({}))).toEqual(["car_loan.0"]);
    expect(refund(car({ lender_unrelated: "yes" }))).toBe(634);
    expect(refund(car({ lender_unrelated: "no" }))).toBe(524);
    expect(open(car({ lender_unrelated: "no" }))).toEqual([]);
  });

  it("C14: tax withheld on rewards counts as paid", () => {
    const rewards = (change) => from("single_wages", { situations: { digital_income: true }, digital_asset_answer: "yes", digital_income: [{ kind: "staking", description: "Platform rewards", amount: 2000, ...change }] });
    expect(refund(rewards({}))).toBe(84);
    expect(refund(rewards({ federal_withheld: 480 }))).toBe(564);
    expect(value(rewards({ federal_withheld: 480 }), "f1040", "25b")).toBe(480);
  });

  it("C21: the deduction without itemizing asks which gifts do not count", () => {
    const gifts = (gifts_to_dafs, change = {}) => from("single_wages", { situations: { itemized: true }, itemized: { cash_gifts: 1000, gifts_to_dafs, ...change } });
    expect(open(gifts(undefined))).toEqual(["gifts.kind"]);
    expect(refund(gifts(0))).toBe(744);
    expect(refund(gifts(1000))).toBe(524);
    // It decides nothing for someone who itemizes.
    expect(open(gifts(undefined, { real_estate_tax: 30000 }))).toEqual([]);
  });

  it("C41: a small foreign tax credit needs all foreign income on tax papers", () => {
    const investor = (choices) => from("single_wages", {
      situations: { interest: true }, choices, w2: [{ ...job, box1: 98000, box2: 14000, box3: 98000, box4: 6076, box5: 98000, box6: 1421 }],
      screening: { foreign_account: "yes", foreign_account_over_10k: "no", foreign_funds: "no", foreign_assets_over_8938: "no" },
      interest: [{ payer: "Broker, foreign bond", taxable: 1500, foreign_tax: 300 }, { payer: "Foreign Bank", taxable: 500 }],
    });
    expect(open(investor({}))).toEqual(["choices.foreign_income_on_forms"]);
    expect(refund(investor({ foreign_income_on_forms: "yes" }))).toBe(1124);
    expect(open(investor({ foreign_income_on_forms: "no" }))).toEqual(["foreign.form_1116"]);
    expect(open(investor({ skip_foreign_tax_credit: true }))).toEqual([]);
  });

  it("C43: a joint return in only one of two years can need page 1 of Form 2210", () => {
    const pay = { ...job, box1: 150000, box2: 6000, box3: 150000, box4: 9300, box5: 150000, box6: 2175 };
    const couple = (joint_last_year, payments = {}) => from("single_wages", {
      filing: { status: "married_joint" }, spouse, residency: { spouse_work_authorized: "yes", spouse_resident: "yes" }, w2: [pay], payments: { prior_year_tax: 5003, prior_year_agi: 59400, joint_last_year, ...payments },
    });
    expect(open(couple(""))).toEqual(["payments.joint_last_year"]);
    expect(open(couple("yes"))).toEqual([]);
    expect(open(couple("no"))).toEqual(["payments.form_2210"]);
    // Last year's tax is above 90% of this year's, so box E does not apply.
    expect(open(couple("", { prior_year_tax: 15000 }))).toEqual([]);
    // It does with enough withholding, and then last year's tax is needed.
    const enough = (joint_last_year) => couple(joint_last_year, { prior_year_tax: "", prior_year_agi: "", estimated: [{ date: "2026-04-15", amount: 9340 }] });
    expect(open(enough(""))).toEqual(["payments.joint_last_year"]);
    expect(open(enough("no"))).toEqual(["payments.prior_tax"]);
    const divorced = (joint_last_year) => from("single_wages", { w2: [{ ...pay, box2: 9000 }], payments: { prior_year_tax: 8000, prior_year_agi: 59400, joint_last_year } });
    expect(open(divorced(""))).toEqual(["payments.joint_last_year"]);
    expect(open(divorced("yes"))).toEqual(["payments.form_2210"]);
    expect(open(divorced("no"))).toEqual([]);
  });

  it("C47: someone who only signs for a listed employer answers yes, then no", () => {
    const officer = from("single_wages", { screening: { foreign_account: "yes", foreign_account_over_10k: "no", foreign_funds: "no", foreign_assets_over_8938: "no" } });
    expect(["7a_yes", "fbar_yes", "fbar_no", "7b"].map((line) => value(officer, "f1040sb", line))).toEqual([true, false, true, undefined]);
    expect(codes(officer)).not.toContain("screening.fbar_due");
  });

  it("H06: gains inside a broker's total count for the duty to file", () => {
    const pay = { ...job, box1: 12000, box2: 0, box3: 12000, box4: 744, box5: 12000, box6: 174 };
    const trader = (change, w2 = [pay]) => from("single_wages", {
      situations: { sales: true }, you: { date_of_birth: "1955-06-01" }, w2, carryover: { had_losses: "no" }, wash_sales: "no",
      sales: [{ description: "Broker A", kind: "security", reporting: "basis_reported", proceeds: 30000, basis: 30000, summary: true, term: "short", ...change }],
    });
    const required = (facts) => run(facts).federal.filing_need.required;
    expect(open(trader({}))).toEqual(["sale.0.gains_only"]);
    expect(open(trader({ gains_only: 8000 }))).toEqual([]);
    expect(required(trader({ gains_only: 8000 }))).toBe(true);
    expect(required(trader({ gains_only: 6149 }))).toBe(false);
    // It is asked only where it can decide.
    expect(open(trader({ proceeds: 6000, basis: 6000 }))).toEqual([]);
    expect(open(trader({}, [job]))).toEqual([]);
  });

  it("H09: a couple with two homes has to file from $5 of income", () => {
    const couple = (together_at_year_end, box1 = 12000) => from("single_wages", {
      filing: { status: "married_joint", together_at_year_end }, you: { date_of_birth: "1955-06-01" }, spouse: { ...spouse, date_of_birth: "1957-08-31" }, residency: { spouse_work_authorized: "yes", spouse_resident: "yes" },
      w2: [{ ...job, box1, box2: 0, box3: box1, box4: box1 * 0.062, box5: box1, box6: box1 * 0.0145 }],
    });
    const required = (facts) => run(facts).federal.filing_need.required;
    expect(open(couple(""))).toEqual(["filing.together_at_year_end"]);
    expect(required(couple("yes"))).toBe(false);
    expect(required(couple("no"))).toBe(true);
    expect(open(couple("", 40000))).toEqual([]);
  });

  it("C44: unemployment pay that was paid back stays on a nonresident's Schedule 1 too", () => {
    const back = student({ situations: { answered: true, job: true, government: true }, government_payments: [{ payer: "State", unemployment: 900, repaid: 900 }] });
    expect([open(back), attached(back, "f1040s1"), value(back, "f1040s1", "7_repaid_amount")]).toEqual([[], true, 900]);
  });

  it("C44: unemployment pay that was paid back stays on Schedule 1", () => {
    const repaid = from("single_wages", { situations: { government: true }, government_payments: [{ payer: "Texas Workforce Commission", unemployment: 2000, repaid: 2000 }] });
    expect(value(repaid, "f1040s1", "7")).toBe(0);
    expect(attached(repaid, "f1040s1")).toBe(true);
    expect(attached(worker, "f1040s1")).toBe(false);
  });

  it("M03: only a business that the owner works in counts toward the $400 deduction", () => {
    const shop = { owner: "you", cash_method: "yes", made_1099_payments: "no", has_inventory: "no", buys_equipment: "no", started_this_year: "no" };
    const design = { ...shop, activity: "Graphic design", code: "541400", materially_participated: "yes", receipts: [{ payer: "Client", form: "none", amount: 450 }] };
    const cleaning = { ...shop, activity: "Carpet cleaning", code: "561740", materially_participated: "no", receipts: [{ payer: "Shop", form: "none", amount: 2800 }], contract_labor: 1350 };
    const both = (change) => from("single_wages", { situations: { business: true }, businesses: [design, { ...cleaning, ...change }] });
    expect(value(both({}), "f8995", "16")).toBe(0);
    expect(refund(both({}))).toBe(-53);
    expect(value(both({ materially_participated: "yes" }), "f8995", "16")).toBe(400);
  });
});

describe("family, credits and savings accounts", () => {
  it("C26: a child who turned 13 on January 1 has no day under 13 in the year", () => {
    const care = (born) => parents([kid("Kai", "2016-05-02"), kid("Joe", born)], [{ dependent: 0, expenses: 6000 }]);
    // Alone with one child under 13, the limit is $3,000. A second one doubles it.
    expect(value(care("2013-01-01"), "f2441", "3")).toBe(3000);
    expect(value(care("2013-01-02"), "f2441", "3")).toBe(6000);
    expect(refund(care("2013-01-02")) - refund(care("2013-01-01"))).toBe(1050);
  });

  it("C06: a withdrawal from a year without a joint return counts for one spouse only", () => {
    const savers = (adjustments, change = {}) => from("single_wages", {
      situations: { adjustments: true }, filing: { status: "married_joint" }, you: { full_time_student: "no" }, spouse: { ...spouse, full_time_student: "no" },
      residency: { spouse_work_authorized: "yes", spouse_resident: "yes" }, w2: [{ ...job, box1: 48000, box2: 1600, box3: 48000, box4: 2976, box5: 48000, box6: 696 }],
      adjustments: { roth_you: 2000, roth_spouse: 2000, recent_distributions: 1000, ...adjustments }, ...change,
    });
    expect(open(savers({}))).toEqual(["savers.joint_years"]);
    expect(refund(savers({ withdrawn_on_joint_returns: "yes" }))).toBe(1017);
    expect(open(savers({ withdrawn_on_joint_returns: "no" }))).toEqual(["savers.apart"]);
    const apart = savers({ withdrawn_on_joint_returns: "no", withdrawn_apart_you: 0, withdrawn_apart_spouse: 1000 });
    expect(open(apart)).toEqual([]);
    expect([value(apart, "f8880", "4a"), value(apart, "f8880", "4b"), refund(apart)]).toEqual([0, 1000, 1517]);
    // The example on page 2 of the form: $5,000 taken in 2026, and $2,000 by the spouse in 2024.
    const example_on_form = savers({ recent_distributions: 7000, withdrawn_on_joint_returns: "no", withdrawn_apart_you: 0, withdrawn_apart_spouse: 2000 });
    expect([value(example_on_form, "f8880", "4a"), value(example_on_form, "f8880", "4b")]).toEqual([5000, 7000]);
    expect(open(savers({ withdrawn_on_joint_returns: "no", withdrawn_apart_you: 600, withdrawn_apart_spouse: 600 }))).toEqual(["savers.apart_high"]);
    expect(open(savers({ recent_distributions: 0 }))).toEqual([]);
  });

  it("C16: being unable to work is not being unable to care for oneself", () => {
    const parent = kid("Chris", "1965-08-14", { relationship: "parent", disabled: true, income_over_limit: "no", you_supported: "yes" });
    const home = (answers) => from("single_wages", {
      situations: { care: true }, choices: { credit_denied: "no" }, filing: { status: "head_of_household", paid_over_half_of_home: "yes", hoh_marriage: "unmarried" },
      dependents: [kid("Kai", "2016-05-02"), { ...parent, ...answers }], care: { paid_last_year_expenses: "no", providers: [day_care], people: [{ dependent: 0, expenses: 6000 }] },
    });
    expect(open(home({}))).toEqual(["dependent.1.unable_to_self_care"]);
    expect(refund(home({ unable_to_self_care: "no" }))).toBe(6199);
    expect(value(home({ unable_to_self_care: "no" }), "f1040", "dep.1.disabled")).toBe(true);
    expect(refund(home({ unable_to_self_care: "yes" }))).toBe(7249);
    // Without the tick it is asked only for someone on the list of people cared for.
    expect(open(home({ disabled: false }))).toEqual([]);
    const cared = home({ disabled: false });
    cared.care.people = [{ dependent: 1, expenses: 6000 }];
    expect(open(cared)).toEqual(["dependent.1.unable_to_self_care"]);
    cared.dependents[1].disabled = true;
    expect(open(cared)).toEqual(["dependent.1.unable_to_self_care"]);
  });

  it("C17: a marriage after the death closes the status for surviving spouses", () => {
    const widowed = (unmarried_since_death) => from("single_wages", {
      choices: { credit_denied: "no" }, dependents: [kid("Kai", "2016-05-02")], filing: { status: "surviving_spouse", spouse_death_year: 2024, paid_over_half_of_home: "yes", unmarried_since_death },
    });
    expect(open(widowed(""))).toEqual(["filing.unmarried_since_death"]);
    expect(open(widowed("no"))).toEqual(["filing.qss_closed"]);
    expect(open(widowed("yes"))).toEqual([]);
    expect(refund(widowed("yes"))).toBe(5757);
  });

  it("C19: interest on a student loan from a relative does not count", () => {
    const loan = (student_loan_unrelated, student_loan_interest = 2500) => from("single_wages", { situations: { adjustments: true }, adjustments: { student_loan_interest, student_loan_confirmed: "yes", student_loan_unrelated } });
    expect(open(loan(""))).toEqual(["adjustments.student_loan"]);
    expect([open(loan("no")), refund(loan("no"))]).toEqual([["adjustments.student_loan"], 524]);
    expect([open(loan("yes")), refund(loan("yes"))]).toEqual([[], 1074]);
  });

  it("C20: each month as a student counts by itself", () => {
    const studied = (change, earned = 1000) => from("single_wages", {
      situations: { care: true }, choices: { credit_denied: "no" }, filing: { status: "married_joint" }, spouse, residency: { spouse_work_authorized: "yes", spouse_resident: "yes" },
      w2: [{ ...job, box1: 115000, box3: 115000, box4: 7130, box5: 115000, box6: 1667.5 }, { ...job, owner: "spouse", employer: "Other", box1: earned, box2: 0, box3: earned, box4: earned * 0.062, box5: earned, box6: earned * 0.0145 }],
      dependents: [kid("Kai", "2016-05-02")], care: { paid_last_year_expenses: "no", providers: [day_care], people: [{ dependent: 0, expenses: 6000 }], spouse_student_months: 9, ...change },
    });
    expect(open(studied({}))).toEqual(["care.low.spouse"]);
    expect(open(studied({ spouse_low_months: 8 }))).toEqual(["care.during.spouse"]);
    // $1,000 in one month and $250 for each of the other eight.
    const uneven = studied({ spouse_low_months: 8, spouse_student_earnings: 0 });
    expect([open(uneven), value(uneven, "f2441", "5"), refund(uneven)]).toEqual([[], 3000, 1887]);
    // The same $1,000 spread over all nine months stays below $250 in each.
    const spread = studied({ spouse_low_months: 9, spouse_student_earnings: 1000 });
    expect([open(spread), value(spread, "f2441", "5"), refund(spread)]).toEqual([[], 2250, 1625]);
    expect(open(studied({ spouse_low_months: 8, spouse_student_earnings: 1000 }))).toEqual(["care.low_fit.spouse"]);
    expect(open(studied({ spouse_low_months: 2, spouse_student_earnings: 500 }))).toEqual(["care.low_fit.spouse"]);
    expect(run(uneven).issues.find((issue) => issue.code === "care.check").detail).toMatch(/full-time student.*counts as working/);
  });

  it("C22: only the part from before the 65th birthday owes the extra 20%", () => {
    const account = (change) => from("single_wages", {
      situations: { hsa: true }, you: { date_of_birth: "1961-07-12" },
      hsa: [{ owner: "you", coverage: "self_only", months_eligible: 6, december_coverage: "no_plan", your_contributions: 0, distributions: 2000, qualified_expenses: 0, ...change }],
    });
    expect(open(account({ penalty_free: "no" }))).toEqual(["hsa.penalty_part.you"]);
    const half = account({ penalty_free: "no", penalty_free_part: 1000 });
    expect([open(half), value(half, "f8889", "17a"), value(half, "f8889", "17b"), refund(half)]).toEqual([[], true, 200, 1633]);
    expect([value(account({ penalty_free: "no", penalty_free_part: 0 }), "f8889", "17b"), refund(account({ penalty_free: "no", penalty_free_part: 0 }))]).toEqual([400, 1433]);
    expect(refund(account({ penalty_free: "yes" }))).toBe(1833);
    expect(open(account({ penalty_free: "no", penalty_free_part: 2001 }))).toEqual(["hsa.penalty_part_high.you"]);
  });

  it("C24: ABLE and voluntary after-tax contributions count for the saver's credit", () => {
    const saver = (more) => from("single_wages", {
      situations: { adjustments: true }, you: { full_time_student: "no" }, w2: [{ ...job, box1: 26000, box2: 1000, box3: 26000, box4: 1612, box5: 26000, box6: 377 }],
      adjustments: { roth_you: 1000, recent_distributions: 0, ...more },
    });
    expect(refund(saver({}))).toBe(207);
    expect([value(saver({ able_you: 1000 }), "f8880", "1a"), refund(saver({ able_you: 1000 }))]).toEqual([2000, 407]);
    expect([value(saver({ after_tax_you: 1000 }), "f8880", "2a"), refund(saver({ after_tax_you: 1000 }))]).toEqual([1000, 407]);
    // Without any other saving too.
    expect(refund(saver({ roth_you: "", able_you: 2000 }))).toBe(407);
  });

  it("C48: only months in the United States count for the earned income credit and its box", () => {
    const moved = (answers, box1 = 48500, home = "no") => from("single_wages", {
      choices: { credit_denied: "no" }, filing: { us_home_over_half: home }, you: { date_of_birth: "1994-01-01" },
      w2: [{ ...job, box1, box2: 3200, box3: box1, box4: box1 * 0.062, box5: box1, box6: box1 * 0.0145 }], dependents: [kid("Kai", "2016-05-02", answers)],
    });
    expect(open(moved({ lived_in_us: "no" }))).toEqual(["dependent.0.months_in_us"]);
    const five = moved({ lived_in_us: "no", months_in_us: 5 });
    expect([open(five), refund(five), value(five, "f1040", "dep.0.lived"), value(five, "f1040", "dep.0.us")]).toEqual([[], 1757, true, false]);
    // A parent and a child who shared a home cannot have different answers.
    expect(open(moved({ lived_in_us: "yes" }))).toEqual(["dependent.0.us_home"]);
    const nine = moved({ lived_in_us: "no", months_in_us: 9 }, 48500, "yes");
    expect([open(nine), refund(nine), value(nine, "f1040sei", "6.0")]).toEqual([[], 2247, 9]);
    expect(value(moved({}, 48500, "yes"), "f1040sei", "6.0")).toBe(12);
  });

  it("C27: an empty amount for care is asked for", () => {
    const care = (person) => parents([kid("Kai", "2016-05-02")], [person]);
    expect(open(care({ dependent: 0 }))).toEqual(["care.expenses"]);
    expect(open(care({ dependent: 0, expenses: 0 }))).toEqual([]);
  });
});

describe("couples and nonresidents", () => {
  it("C28: each payment on a Form 1042-S needs its own entry on a resident's return", () => {
    const bank = { payer: "Bank B", income_code: "29", exemption_code: "02", income: 4000, withheld: 0 };
    const couple = (interest, papers = [bank]) => mixed_couple({ situations: { interest: true, form_1042s: true }, interest, form_1042s: papers });
    const first = { payer: "Bank A", taxable: 500 };
    expect(open(couple([first]))).toEqual(["form_1042s.interest"]);
    const finding = run(couple([first])).issues.find((issue) => issue.code === "form_1042s.interest");
    expect(`${finding.title} ${finding.detail}`).toMatch(/Bank B/);
    expect(`${finding.title} ${finding.detail}`).toMatch(/\$4,000/);
    const whole = couple([first, { payer: "Bank B", taxable: 4000 }]);
    expect(open(whole)).toEqual([]);
    expect(refund(whole)).toBe(3017);
    expect(attached(whole, "f1040sb")).toBe(true);
    // The name can be spelled differently when the amount is the same, and two papers of one bank can share an entry.
    expect(open(couple([first, { payer: "BANK B, N.A.", taxable: 4000 }]))).toEqual([]);
    expect(open(couple([first, { payer: "Bank B", taxable: 4100 }], [bank, { ...bank, income: 100 }]))).toEqual([]);
    // One entry cannot stand for two papers.
    expect(open(couple([first, { payer: "Bank C", taxable: 4000 }], [bank, { ...bank, payer: "Bank D" }]))).toEqual(["form_1042s.interest"]);
  });

  it("C28: the same goes for dividends", () => {
    const fund = { payer: "Fund B", income_code: "06", exemption_code: "00", income: 900, withheld: 270 };
    const couple = (dividends) => mixed_couple({ situations: { dividends: true, form_1042s: true }, dividends, form_1042s: [fund] });
    expect(open(couple([{ payer: "Fund A", ordinary: 50, qualified: 0 }]))).toEqual(["form_1042s.dividends"]);
    expect(open(couple([{ payer: "Fund A", ordinary: 50, qualified: 0 }, { payer: "Fund B", ordinary: 900, qualified: 0 }]))).toEqual([]);
  });

  it("C32: Schedule OI, item K, counts all pay, also on Form 1042-S and from abroad", () => {
    const well_paid = (box1, change = {}) => student({
      w2: [{ ...job, box1, box2: 55000, box3: 0, box4: 0, box5: 0, box6: 0, student_job: true }],
      residency: { ...student().residency, citizenship: "China", tax_residence: "China" }, ...change,
    });
    const treaty = {
      nonresident: { ...student().nonresident, passport_country: "China", treaty_claim: "yes", treaty: [{ country: "China", article: "20(c)", months_claimed_before: 0, amount: 5000, entered: "form1042s", taxed_by_state: "no", taxed_abroad: "no" }] },
      form_1042s: [{ payer: "Example Co", income_code: "20", exemption_code: "04", income: 5000, withheld: 0 }],
    };
    const split = well_paid(246000, { situations: { answered: true, job: true, form_1042s: true }, ...treaty });
    expect(value(split, "f1040nro", "K_yes")).toBe(true);
    expect(value(split, "f1040nro", "K2_no")).toBe(true);
    expect(codes(split)).toContain("nonresident.pay_source");
    expect(value(well_paid(246000), "f1040nro", "K_no")).toBe(true);
    expect(value(well_paid(250000), "f1040nro", "K_yes")).toBe(true);
  });

  it("C34: a year with days in the United States needs its visa on Form 8843", () => {
    const history = (visa_history, days_prior1 = 365) => student({ nonresident: { ...student().nonresident, visa_history }, residency: { ...student().residency, days_prior1 } });
    expect(open(history(["", "", "", "F-1", "F-1", ""]))).toEqual(["f8843.history"]);
    expect(open(history(["", "", "", "F-1", "", "F-1"]))).toEqual(["f8843.history"]);
    expect(open(history(["", "", "", "F-1", "F-1", "F-1"]))).toEqual([]);
    expect(open(history(["", "", "", "F-1", "F-1", ""], 0))).toEqual([]);
  });

  it("C29: a payout beyond the cost of the shares is a gain", () => {
    const paper = (over_basis) => ({ payer: "Example Co", income_code: "37", exemption_code: "02", income: 1200, withheld: 0, over_basis });
    const holder = (over_basis, more = {}) => student({ situations: { answered: true, job: true, form_1042s: true }, form_1042s: [paper(over_basis)], ...more });
    expect(codes(holder(""), "fix", "unsupported")).toEqual(["form_1042s.0.over_basis"]);
    expect(codes(holder("yes"), "unsupported")).toEqual(["form_1042s.0.over_basis"]);
    expect([open(holder("no")), refund(holder("no"))]).toEqual([[], -575]);
    // Below 183 days, a nonresident's gains on shares are not taxed.
    const { residency, nonresident } = student();
    expect(open(holder("", { residency: { ...residency, days_current: 182 }, nonresident: { ...nonresident, trips: [{ entered: "2026-07-03", left: "" }], entry_date: "2026-07-03" } }))).toEqual([]);
    // A resident pays tax on them after any stay.
    expect(open(from("single_wages", { situations: { form_1042s: true }, form_1042s: [paper("")] }))).toEqual(["form_1042s.0.over_basis"]);
  });

  it("C30: the return names each spouse who is treated as a resident", () => {
    const names = (facts) => [open(facts), refund(facts), value(facts, "f1040", "spouse_election"), value(facts, "f1040", "spouse_election_name")];
    expect(open(apart({}))).toEqual(["residency.spouse_resident"]);
    expect(names(apart({ spouse_resident: "yes" }))).toEqual([[], 524, false, undefined]);
    expect(open(apart({ spouse_resident: "no" }))).toEqual(["residency.spouse_treated"]);
    expect(names(apart({ spouse_resident: "no", spouse_election: "no" }))).toEqual([[], 524, false, undefined]);
    // A choice from an earlier joint return goes on, also on separate returns.
    expect(open(apart({ spouse_resident: "no", spouse_election: "yes" }))).toEqual(["residency.election_history"]);
    expect(names(apart({ spouse_resident: "no", spouse_election: "yes", election_history: "applies" }))).toEqual([[], 524, true, "Chris Sample"]);
    expect(open(apart({ spouse_resident: "no", spouse_election: "yes", election_history: "first" }))).toEqual(["residency.election_joint"]);
    // Two people who both came to the United States on January 6.
    const arrived = (spouse_resident) => from("single_wages", {
      filing: { status: "married_joint" }, spouse: { ...spouse, first_name: "Chris" }, nonresident: { treaty_claim: "no" },
      residency: {
        group: "visa", all_year: "", days_current: 360, days_prior1: 0, days_prior2: 0, exempt_group: "none", first_day: "2026-01-06", resident_last_year: "no", moved_away: "no",
        spouse_election: "yes", election_history: "first", spouse_resident, work_authorized: "yes", spouse_work_authorized: "yes",
      },
    });
    const you = `${worker.you.first_name} ${worker.you.last_name}`;
    expect(open(arrived(""))).toEqual(["residency.spouse_resident"]);
    expect(value(arrived("yes"), "f1040", "spouse_election_name")).toBe(you);
    expect([open(arrived("no")), value(arrived("no"), "f1040", "spouse_election_name")]).toEqual([[], `${you} and Chris Sample`]);
  });

  it("C35: a choice that was ended cannot be made again", () => {
    const again = mixed_couple({ residency: { ...mixed_couple({}).residency, election_history: "ended" } });
    expect(open(again)).toEqual(["residency.spouse_joint"]);
    expect(refund(apart({ spouse_resident: "no", spouse_election: "yes", election_history: "ended" }))).toBe(524);
    // The student who is the nonresident stays one.
    const result = run(student({ filing: { ...student().filing, status: "married_separate", lived_apart_all_year: "no" }, residency: { ...student().residency, spouse_election: "yes", election_history: "ended" } }));
    expect(result.residency.track).toBe("nonresident");
    expect(result.issues.filter((issue) => ["fix", "unsupported"].includes(issue.level)).map((issue) => issue.code)).toEqual([]);
  });

  it("C31: a treaty claim that the payer did not know about needs a statement", () => {
    const grant = (exemption_code, withheld) => student({
      situations: { answered: true, form_1042s: true }, w2: [], residency: { ...student().residency, citizenship: "China", tax_residence: "China" },
      form_1042s: [{ payer: "Example University", income_code: "16", exemption_code, income: 12000, withheld }],
      nonresident: { ...student().nonresident, passport_country: "China", treaty_claim: "yes", treaty: [{ country: "China", article: "20(b)", months_claimed_before: 0, amount: 12000, entered: "form1042s", taxed_by_state: "no", taxed_abroad: "no" }] },
    });
    expect([open(grant("02", 1680)), refund(grant("02", 1680))]).toEqual([[], 1680]);
    expect(codes(grant("02", 1680), "review")).toContain("treaty.statement");
    expect(codes(grant("04", 0), "review")).not.toContain("treaty.statement");
  });

  it("C33: an earlier choice about real estate stays on Schedule OI", () => {
    const owner = (property_election) => student({ nonresident: { ...student().nonresident, property_election } });
    expect([open(owner(true)), value(owner(true), "f1040nro", "M2")]).toEqual([[], true]);
    expect(value(owner(false), "f1040nro", "M2")).toBe(false);
  });

  it("C36: days count when the rules of the status were broken", () => {
    const kept = (followed_rules) => student({ residency: { ...student().residency, followed_rules } });
    expect(open(kept(""))).toEqual(["residency.followed_rules"]);
    expect(codes(kept("no"), "unsupported")).toEqual(["residency.followed_rules"]);
    expect(open(kept("yes"))).toEqual([]);
  });

  it("C37: a state refund counts only as far as the tax was deducted", () => {
    const refunded = (more) => student({ situations: { answered: true, job: true, government: true }, government_payments: [{ payer: "State Tax Department", state_refund: 2000, ...more }] });
    expect(refund(refunded({ deducted_last_year: "nonresident" }))).toBe(-815);
    expect(open(refunded({ deducted_last_year: "nonresident_limited" }))).toEqual(["government.0.refund"]);
    const limited = refunded({ deducted_last_year: "nonresident_limited", state_refund_taxable: 0 });
    expect([open(limited), refund(limited)]).toEqual([[], -575]);
  });

  it("C39: a student who files jointly as a resident still sends Form 8843", () => {
    const { nonresident, residency } = student();
    const joint = (more = {}) => student({
      filing: { status: "married_joint", us_home_over_half: "yes" }, spouse: { ...spouse, first_name: "Chris" }, nonresident: { ...nonresident, ...more },
      residency: { ...residency, spouse_election: "yes", election_history: "first", spouse_resident: "yes", spouse_work_authorized: "yes" },
    });
    expect([open(joint()), attached(joint(), "f8843"), attached(joint(), "f1040")]).toEqual([[], true, true]);
    expect(value(joint(), "f8843", "4b")).toBe(value(student(), "f8843", "4b"));
    expect(open(joint({ school: "", visa_history: [] })).sort()).toEqual(["f8843.history", "f8843.school"]);
    // Chris is the citizen in this couple. In the other one Chris may need the form.
    expect(codes(joint())).not.toContain("residency.spouse_8843");
    expect(codes(mixed_couple({}), "review")).toContain("residency.spouse_8843");
  });

  it("C46: a separate return under community property laws goes with Form 8958", () => {
    const texan = (community_split) => apart({ spouse_resident: "yes" }, { filing: { ...apart({}).filing, community_state: "yes", community_split } });
    expect([open(texan("yes")), refund(texan("yes"))]).toEqual([[], 524]);
    expect(codes(texan("yes"), "review")).toContain("filing.form_8958");
    expect(codes(apart({ spouse_resident: "yes" }))).not.toContain("filing.form_8958");
  });

  it("C40: gains of one spouse are not hidden by the losses of the other one", () => {
    const broker = (description, proceeds, basis) => ({ kind: "security", summary: true, reporting: "basis_reported", term: "short", description, proceeds, basis });
    const couple = (wages, ...sales) => mixed_couple({
      situations: { sales: true }, carryover: { had_losses: "no" }, sales, w2: [{ ...job, box1: wages, box2: 17000, box3: wages, box4: wages * 0.062, box5: wages, box6: wages * 0.0145 }],
    });
    for (const basis of [30000, 29999, 50000]) expect(open(couple(150000, broker("Alex", 35000, 15000), broker("Chris", 10000, basis))), basis).toContain("niit.spouse_election");
    // Without a gain, or with a small income, there is nothing to work out.
    expect(open(couple(150000, broker("Chris", 10000, 30000)))).not.toContain("niit.spouse_election");
    expect(open(couple(60000, broker("Alex", 35000, 15000), broker("Chris", 10000, 30000)))).not.toContain("niit.spouse_election");
  });

  it("H07: money out of a health savings account means Form 1040-NR", () => {
    const account = { owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 0, distributions: 650, qualified_expenses: 650 };
    const saver = (hsa) => run(student({ situations: { answered: true, hsa: true }, w2: [], hsa: [hsa] })).federal.filing_need;
    expect(saver(account).required).toBe(true);
    expect(saver(account).reasons.join(" ")).toMatch(/health savings account/);
    expect(saver({ ...account, distributions: 0, qualified_expenses: 0 }).required).toBe(false);
  });

  it("H08: a business loss does not hide the duty to file", () => {
    const web = {
      owner: "you", activity: "Web design", code: "541510", materially_participated: "yes", cash_method: "yes", made_1099_payments: "no", has_inventory: "no", buys_equipment: "no", started_this_year: "no",
      receipts: [{ payer: "Client LLC", form: "none", amount: 500 }], supplies: 1250, all_at_risk: "yes",
    };
    const freelancer = student({
      situations: { answered: true, business: true, dividends: true }, w2: [], businesses: [web],
      dividends: [{ payer: "Example Brokerage", ordinary: 100, qualified: 0, exempt_nonresident: 0 }], nonresident: { ...student().nonresident, dividend_rate: 30 },
    });
    const { filing_need: need, summary } = run(freelancer).federal;
    expect(Number(summary.owed)).toBe(30);
    expect(need.required).toBe(true);
    expect(need.reasons.join(" ")).not.toMatch(/only send Form 8843/);
  });
});

describe("the California estimate", () => {
  it("M06: interest from bonds of other states can be a California part", () => {
    const mover = (part_interest, tax_exempt_california = 0) => from("moved_to_california", {
      california: { part_interest }, interest: [{ payer: "Oregon bonds", taxable: 0, tax_exempt: 5000, tax_exempt_california }],
    });
    expect(open(mover(5000))).toEqual([]);
    expect(Number(run(mover(5000)).california.summary.owed)).toBe(778);
    expect(open(mover(""))).toEqual(["california.part_interest"]);
    expect(open(mover(5002))).toEqual(["california.part_interest_high"]);
    expect(open(mover(5000, 3000))).toEqual(["california.part_interest_high"]);
    const fund = from("moved_to_california", { situations: { dividends: true }, california: { part_dividends: 700 }, dividends: [{ payer: "Oregon bond fund", ordinary: 0, qualified: 0, tax_exempt: 700, tax_exempt_california: 0 }] });
    expect(open(fund)).toEqual([]);
  });

  it("M12: California tax taken from a pension is pointed out without a California return", () => {
    const pension = (state, state_withheld) => from("retired_couple", { retirement: [{ ...example("retired_couple").facts.retirement[0], state, state_withheld }] });
    expect(codes(pension("CA", 1250), "review")).toContain("california.none");
    expect(codes(pension("GA", 1250))).not.toContain("california.none");
    expect(codes(example("retired_couple").facts)).not.toContain("california.none");
  });

  it("M15: the tax over $100,000 is worked out in cents like the published schedule", () => {
    const resident = from("single_wages", {
      california: { status: "full_year", other_state: "", renter: "no", health_coverage_all_year: "yes", bought_without_tax: "no" },
      w2: [{ ...job, box1: 106480, box2: 15600, box3: 106480, box4: 6601.76, box5: 106480, box6: 1543.96, states: [{ state: "CA", wages: 106480, withheld: 5500 }], ca_sdi: 1384.24 }],
    });
    expect(value(resident, "ca540", "31")).toBe(5672);
    expect(Number(run(resident).california.summary.owed)).toBe(14);
  });

  /** The worker lives in California all year. */
  const resident = (california = {}, states = [{ state: "CA", wages: 75000, withheld: 3800 }], more = {}) => from("single_wages", {
    california: { status: "full_year", other_state: "", renter: "no", health_coverage_all_year: "yes", bought_without_tax: "no", ...california }, w2: [{ ...job, states, ca_sdi: 975 }], ...more,
  });
  const mover = (california, more = {}) => from("moved_to_california", { california, payments: { joint_last_year: "no" }, ...more });
  const [oregon_job, california_job] = example("moved_to_california").facts.w2;
  /** A web designer in Nevada with one client. */
  const designer = (california) => from("single_wages", {
    situations: { business: true }, payments: { joint_last_year: "no" }, w2: [{ ...job, states: [{ state: "NV", wages: 0, withheld: 0 }] }], california: { other_state: "NV", bought_without_tax: "no", ...california },
    businesses: [{
      owner: "you", activity: "Web design", code: "541510", materially_participated: "yes", cash_method: "yes", made_1099_payments: "no", has_inventory: "no", buys_equipment: "no", started_this_year: "no",
      receipts: [{ payer: "Client LLC", form: "1099-NEC", amount: 50000 }], other: [], vehicle: {},
    }],
  });
  /** What the state sends back, or minus what is owed. Nothing while the estimate is not complete. */
  const back = (facts) => {
    const { refund: coming, owed } = run(facts).california.summary;
    return coming === null && owed === null ? undefined : Number(coming) - Number(owed);
  };

  it("H10: a business is asked about customers in California, wherever the work was done", () => {
    expect(open(designer({}))).toEqual(["california.customers_there"]);
    expect(codes(designer({ customers_there: "yes" }), "review")).toContain("california.business_split");
    expect(open(designer({ customers_there: "no" }))).toEqual([]);
    expect(codes(designer({ customers_there: "no" }))).not.toContain("california.business_split");
    const files = designer({ status: "nonresident", part_wages: 0, part_business: 50000, part_adjustments: 3533 });
    expect(codes(files, "review")).toContain("california.business_split");
    expect(back(files)).toBe(-2641);
    // Nobody without a business is asked.
    expect(open(worker)).toEqual([]);
  });

  it("M04: a joint return asks whether both lived there on the same dates", () => {
    const couple = (spouse_same) => resident({ spouse_same }, undefined, {
      filing: { status: "married_joint" }, spouse, residency: { spouse_work_authorized: "yes", spouse_resident: "yes" },
      w2: [{ ...job, states: [{ state: "CA", wages: 75000, withheld: 3800 }], ca_sdi: 975 }, { ...job, owner: "spouse", employer: "Florida Co", states: [{ state: "FL", wages: 0, withheld: 0 }] }],
    });
    expect(open(couple(""))).toEqual(["california.spouse_same"]);
    expect(open(couple("no"))).toEqual(["california.spouse"]);
    expect(back(couple("no"))).toBeUndefined();
    expect(open(couple("yes"))).toEqual([]);
    expect(back(couple("yes"))).toBe(-1530);
    expect(open(resident())).toEqual([]);
  });

  it("M05: there is no refund or balance while a California question is open", () => {
    const unfinished = mover({ part_wages: "" });
    expect(open(unfinished)).toEqual(["california.part_wages"]);
    expect(back(unfinished)).toBeUndefined();
    expect([value(unfinished, "ca540nr", "121"), value(unfinished, "ca540nr", "125")]).toEqual([undefined, undefined]);
    expect(refund(unfinished)).toBe(refund(mover({})));
    expect(back(mover({}))).toBe(-428);
    expect(value(mover({}), "ca540nr", "121")).toBe(428);
    // Months without coverage are not worked out, so there is no estimate either.
    expect(back(resident())).toBe(1135);
    expect(back(resident({ health_coverage_all_year: "no" }))).toBeUndefined();
  });

  it("M05: California wages that differ from the Forms W-2 have to be explained", () => {
    for (const part_wages of [0, 100000]) {
      expect(open(mover({ part_wages }))).toEqual(["california.part_wages_differ"]);
      expect(open(mover({ part_wages, part_wages_differ: "no" }))).toEqual(["california.part_wages_differ"]);
      expect(open(mover({ part_wages, part_wages_differ: "yes" }))).toEqual([]);
    }
    expect(back(mover({ part_wages: 0 }))).toBeUndefined();
    expect(open(mover({ part_wages: 68050 }))).toEqual([]);
  });

  it("M07: a fund pays free of California tax only when half of it is in such bonds", () => {
    const fund = (california_half, more = { ordinary: 0, tax_exempt: 10000, tax_exempt_california: 2000 }) => resident({}, undefined, { situations: { dividends: true }, dividends: [{ payer: "National municipal fund", ...more, california_half }] });
    expect(open(fund(""))).toEqual(["dividend.0.california_half"]);
    expect(run(fund("")).issues.find((issue) => issue.code === "dividend.0.california_half").section).toBe("california");
    expect(back(fund("no"))).toBe(284);
    expect(back(fund("yes"))).toBe(470);
    const treasuries = { ordinary: 1000, qualified: 0, us_obligations: 400 };
    expect(open(fund("", treasuries))).toEqual(["dividend.0.california_half"]);
    expect(value(fund("yes", treasuries), "ca_schca", "3B")).toBe(400);
    expect(value(fund("no", treasuries), "ca_schca", "3B")).toBe(0);
    // Nothing is claimed, or no California return: nothing to ask.
    expect(open(fund("", { ordinary: 0, tax_exempt: 10000, tax_exempt_california: 0 }))).toEqual([]);
    expect(open(from("single_wages", { situations: { dividends: true }, dividends: [{ payer: "Fund", ...treasuries }] }))).toEqual([]);
  });

  it("M08: pay for work abroad counts once for a resident who files Form 1040-NR", () => {
    const abroad = (foreign_income) => from("student_from_india", {
      situations: { interest: false, dividends: false, sales: false }, interest: [], dividends: [], sales: [], digital_asset_answer: "no", nonresident: { worked_abroad: "yes", pay_abroad: 1500 }, california: { foreign_income },
    });
    expect(open(abroad(1500))).toEqual([]);
    expect(value(abroad(1500), "ca540", "17")).toBe(72000);
    expect([back(abroad(1500)), back(abroad(0))]).toEqual([1475, 1475]);
    expect(value(abroad(2100), "ca540", "17")).toBe(72600);
    expect(open(abroad(800))).toEqual(["california.foreign_income_low"]);
  });

  it("M09: HSA money from a job in another state is not split by wages", () => {
    // Box 16 for California includes the HSA money that belongs to California.
    const [paid] = california_job.states;
    const saver = (part_hsa) => mover({ part_hsa, hsa_earnings: 0 }, {
      w2: [{ ...oregon_job, box12: [{ code: "W", amount: 4000 }] }, { ...california_job, states: [{ ...paid, wages: paid.wages + Number(part_hsa) }] }], hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 0, distributions: 0 }],
    });
    expect(open(saver(""))).toEqual(["california.part_hsa"]);
    expect(back(saver(0))).toBe(-502);
    expect(back(saver(2125))).toBe(-629);
    expect(open(saver(4100))).toEqual(["california.part_hsa_high"]);
  });

  it("M10: only an early withdrawal in the California part adds 2.5%", () => {
    const ira = { owner: "you", payer: "IRA A", gross: 12000, taxable: 12000, is_ira: "yes", has_basis: "no", to_roth: "no", codes: "1", penalty_exception: 0, federal_withheld: 1400 };
    const heir = { ...ira, payer: "IRA B", codes: "4" };
    delete heir.penalty_exception;
    const early = (part_early, part_retirement = 12000) => mover({ part_retirement, part_early }, { situations: { retirement: true }, retirement: [ira, heir] });
    expect(open(early(""))).toEqual(["california.part_early"]);
    expect(back(early(0))).toBe(-1565);
    expect(back(early(12000))).toBe(-1865);
    expect(open(early(12100))).toEqual(["california.part_early_high"]);
    expect(open(early("", 0))).toEqual([]);
  });

  it("M13: Oregon wages of a California resident lead to Oregon's return, not to Schedule S", () => {
    const works_in = (state) => resident({}, [{ state: "CA", wages: 75000, withheld: 3800 }, { state, wages: 16000, withheld: 1100 }]);
    const credit = "a credit for tax paid to another state";
    for (const state of ["AZ", "OR", "VA"]) {
      expect(codes(works_in(state), "opportunity")).toContain("california.credit_elsewhere");
      expect(codes(works_in(state))).not.toContain("california.other_state_credit");
      expect(run(works_in(state)).california.summary.calfile_blockers).not.toContain(credit);
    }
    expect(codes(works_in("CO"), "opportunity")).toContain("california.other_state_credit");
    expect(codes(works_in("CO"))).not.toContain("california.credit_elsewhere");
    expect(run(works_in("CO")).california.summary.calfile_blockers).toContain(credit);
    // The other way round, people from these states claim the credit in California.
    const visitor = (other_state) => resident({ status: "nonresident", other_state, part_wages: 75000 });
    expect(codes(visitor("OR"), "opportunity")).toContain("california.other_state_credit");
    expect(codes(visitor("CO"))).not.toContain("california.other_state_credit");
  });

  it("M14: withholding on Form 592-B has its own line", () => {
    const files = designer({ status: "nonresident", part_wages: 0, part_business: 50000, part_adjustments: 3533, withheld_592b: 700 });
    expect([value(files, "ca540nr", "81"), value(files, "ca540nr", "83"), value(files, "ca540nr", "88")]).toEqual([0, 700, 700]);
    expect(back(files)).toBe(-1941);
    const all_year = resident({ withheld_592b: 700 });
    expect([value(all_year, "ca540", "71"), value(all_year, "ca540", "73"), value(all_year, "ca540", "78")]).toEqual([3800, 700, 4500]);
    // It is state income tax paid in 2026 for the federal return too.
    expect(value(all_year, "f1040sa", "5a") - value(resident(), "f1040sa", "5a")).toBe(700);
  });

  it("M16: an IRA deduction is limited by California pay, not split by it", () => {
    const saver = (part_adjustments, ira_you = 6400, california = {}) => mover({ part_adjustments, ...california }, { situations: { adjustments: true }, adjustments: { ira_you, recent_distributions: 0 } });
    expect(open(saver(""))).toEqual([]);
    expect(value(saver(""), "ca540nr", "32")).toBe(62000);
    expect(back(saver(""))).toBe(57);
    // The share of the IRA that people were told to type before.
    expect(open(saver(3400))).toEqual(["california.part_adjustments_high"]);
    expect(value(saver("", 6400, { part_wages: 5000 }), "ca_schca", "E_ira")).toBe(5000);
  });

  it("L07: nothing claims to know whether a California return is required", () => {
    expect(run(example("moved_to_california").facts).california.summary).not.toHaveProperty("filing_required");
  });
});
