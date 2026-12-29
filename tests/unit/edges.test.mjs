// The last amount before a limit and the first one past it. validation/figures.json shows that a
// figure is right. These tests show that the calculation uses it at the right place, with amounts
// worked out by hand from the forms and instructions named there.
import { describe, expect, it } from "vitest";
import { from } from "./cases.mjs";
import { example, run } from "./engine.mjs";

const [job] = example("single_wages").facts.w2;
/** The worker of the plain example with these wages. */
const worker = (wages, change = {}) => from("single_wages", { w2: [{ ...job, box1: wages }], ...change });
const codes = (facts) => run(facts).issues.map((issue) => issue.code);
const formOf = (facts, id) => { const { federal, california } = run(facts); return [...federal.forms, ...(california?.forms ?? [])].find((form) => form.id === id); };
const line = (facts, form, id) => Number(formOf(facts, form).lines.find((entry) => entry.id === id).value);

const spouse = { first_name: "Sam", last_name: "Sample", date_of_birth: "1994-04-12", number_kind: "ssn_work", claimed_as_dependent: "no" };
const couple = { filing: { status: "married_joint" }, spouse, residency: { spouse_work_authorized: "yes", spouse_resident: "yes" } };
const apart = { filing: { status: "married_separate", lived_apart_all_year: "no", lived_apart_last_six_months: "no", spouse_itemizes: "no", community_state: "no" }, spouse: { first_name: "Sam", last_name: "Sample" }, residency: { spouse_resident: "yes" } };
const kid = (first_name) => ({
  first_name, last_name: "Sample", date_of_birth: "2020-05-02", relationship: "child", months_lived_with_you: 12, lived_in_us: "yes", citizen_or_resident: "yes", number_kind: "ssn_work",
  self_supporting: "no", files_joint_return: "no", other_claim: "nobody",
});
const care = (people) => ({
  paid_last_year_expenses: "no", people,
  providers: [{ name: "Example Day Care", amount: people.length * 6000, address: "21 Test Road", city: "Example", state: "TX", zip: "77001", household_employee: "no", related: "no" }],
});

describe("a limit from rules/", () => {
  it("of $2,500 for Trump accounts counts all jobs of one person", () => {
    const paid = (...amounts) => codes(from("single_wages", { w2: amounts.map((amount) => ({ ...job, box12: [{ code: "TA", amount }] })) })).includes("w2.trump_account");
    expect([paid(2500), paid(2501), paid(1250, 1250), paid(1250, 1251)]).toEqual([false, true, false, true]);
  });

  it("of $200,000 starts the extra Medicare tax that an employer takes off", () => {
    // 1.45% of 200,000 is 2,900. On 210,000 it is 3,045 and 0.9% of 10,000 on top, 3,135.
    const odd = (box5, box6) => codes(from("single_wages", { w2: [{ ...job, box1: box5, box5, box6 }] })).includes("w2.0.box6");
    expect([odd(200000, 2900), odd(210000, 3135), odd(210000, 3045)]).toEqual([false, false, true]);
  });

  it("of $1,500 of interest or dividends asks for Schedule B", () => {
    const needed = (change) => Boolean(formOf(from("single_wages", change), "f1040sb").attach);
    const interest = (taxable) => needed({ situations: { interest: true }, interest: [{ payer: "Bank", taxable }] });
    const dividends = (ordinary) => needed({ situations: { dividends: true }, dividends: [{ payer: "Fund", ordinary, qualified: 0 }] });
    expect([interest(1500), interest(1501), dividends(1500), dividends(1501)]).toEqual([false, true, false, true]);
  });

  it("of $5 makes a couple with separate returns or two homes file", () => {
    const needed = (wages, change) => run(worker(wages, change)).federal.filing_need.required;
    const homes = { ...couple, filing: { status: "married_joint", together_at_year_end: "no" } };
    expect([needed(4, apart), needed(5, apart), needed(4, homes), needed(5, homes)]).toEqual([false, true, false, true]);
  });

  it("of $250,000 answers item K of Schedule OI", () => {
    const well_paid = (box1) => formOf(from("student_from_india", { w2: [{ ...example("student_from_india").facts.w2[0], box1 }] }), "f1040nro").lines.find((entry) => entry.id === "K_yes").value;
    expect([well_paid(249999), well_paid(250000)]).toEqual([false, true]);
  });

  it("of 183 days opens the closer connection to another country", () => {
    const visitor = (days_current) => codes(from("single_wages", {
      residency: { group: "visa", all_year: "", days_current, days_prior1: 350, days_prior2: 340, exempt_group: "none", prior1_exempt: "none", prior2_exempt: "none", resident_last_year: "yes", moved_away: "no", work_authorized: "yes" },
    })).includes("residency.closer_connection");
    expect([visitor(182), visitor(183)]).toEqual([true, false]);
  });

  it("of 20% of income stops a return with larger gifts", () => {
    // 20% of 75,000 is 15,000.
    const stopped = (cash_gifts) => codes(from("single_wages", { situations: { itemized: true }, itemized: { cash_gifts }, choices: { deduction: "itemize" } })).includes("itemized.gift_limits");
    expect([stopped(15000), stopped(15001)]).toEqual([false, true]);
  });

  it("takes 10% off mortgage insurance for every $1,000 of income above it", () => {
    const itemized = { situations: { itemized: true }, itemized: { mortgage_interest: 20000, mortgage_within_limit: "yes", mortgage_insurance: 1000 } };
    const left = (wages) => line(worker(wages, itemized), "f1040sa", "8d");
    expect([100000, 100001, 101000, 101001, 109000, 109001].map(left)).toEqual([1000, 900, 900, 800, 100, 0]);
    // Half of each amount on a separate return.
    const half = (wages) => line(worker(wages, { ...apart, ...itemized }), "f1040sa", "8d");
    expect([50000, 50001, 50500, 50501, 54500, 54501].map(half)).toEqual([1000, 900, 900, 800, 100, 0]);
  });

  it("shrinks the Roth contribution within its range of income", () => {
    const over = (wages, roth_you, change) => codes(worker(wages, { ...change, situations: { adjustments: true }, adjustments: { roth_you, recent_distributions: 0 } })).includes("adjustments.roth_income.you");
    // $14,980 of $15,000 are left at 153,020: 7,500 x 14,980 / 15,000 = 7,490. One dollar less rounds up to 7,500.
    expect([over(153019, 7500), over(153020, 7500), over(153020, 7490)]).toEqual([false, true, false]);
    expect([over(167999, 200), over(168000, 200)]).toEqual([false, true]);
    // On a joint return $9,986 of $10,000 are left at 242,014: 7,489.50, so 7,490.
    expect([over(242013, 7500, couple), over(242014, 7500, couple), over(242014, 7490, couple)]).toEqual([false, true, false]);
    expect([over(251999, 200, couple), over(252000, 200, couple)]).toEqual([false, true]);
    // On a separate return with a shared home the whole range is 0 to 10,000: half is left at 5,000, capped by the earnings.
    expect([over(9999, 200, apart), over(10000, 200, apart)]).toEqual([false, true]);
  });

  it("gives the American Opportunity Credit for $4,000 and the Lifetime Learning Credit for $10,000", () => {
    const school = (qualified_expenses, more) => from("single_wages", {
      situations: { education: true }, choices: { credit_denied: "no" }, education: [{
        who: "you", school: "State College", school_address: "1 College Way, Fresno CA", school_ein: "11-1111111", got_1098t: "yes", got_1098t_last_year_box7: "no", qualified_expenses, books: 0,
        aotc_claimed_four_years: "no", at_least_half_time: "yes", finished_four_years: "no", felony: "no", ...more,
      }],
    });
    // All of the first 2,000 and 25% of the next 2,000. 40% of the result comes back as a refund.
    expect([2000, 2400, 4000, 4001].map((costs) => line(school(costs), "f8863", "30.0"))).toEqual([2000, 2100, 2500, 2500]);
    expect(line(school(4000), "f8863", "8")).toBe(1000);
    // 20% of up to 10,000.
    expect([9000, 10000, 10001].map((costs) => line(school(costs, { aotc_claimed_four_years: "yes" }), "f8863", "12"))).toEqual([1800, 2000, 2000]);
  });

  it("counts $250 or $500 for each month of a spouse who studies", () => {
    const study = (people) => line(from("single_wages", {
      ...couple, situations: { care: true }, choices: { credit_denied: "no" }, dependents: people.map((_, index) => kid(`Kid ${index}`)), care: { ...care(people), spouse_student_months: 9 },
    }), "f2441", "5");
    expect(study([{ dependent: 0, expenses: 6000 }])).toBe(2250);
    expect(study([{ dependent: 0, expenses: 6000 }, { dependent: 1, expenses: 6000 }])).toBe(4500);
  });

  it("sets the share of the saver's credit", () => {
    const share = (wages) => line(worker(wages, { situations: { adjustments: true }, you: { full_time_student: "no" }, adjustments: { roth_you: 1000, recent_distributions: 0 } }), "f8880", "9");
    expect([24250, 24251, 26250, 26251, 40250].map(share)).toEqual([0.5, 0.2, 0.2, 0.1, 0.1]);
  });

  it("of 100% and 400% of the poverty line bounds the premium tax credit", () => {
    // The 2025 poverty line for one person is 15,650, and four times that is 62,600.
    // Without a credit there is no Form 8962.
    const credit = (wages) => Boolean(formOf(worker(wages, {
      situations: { marketplace: true }, payments: { household_dependents_income: 0 },
      marketplace: [{ policy: "0001", premiums: Array(12).fill(900), benchmark: Array(12).fill(900), advance: Array(12).fill(0), shared: "no", alaska_or_hawaii: "no" }],
    }), "f8962"));
    expect([15649, 15650, 62600, 62601].map(credit)).toEqual([false, true, true, false]);
  });

  it("of more than half a year in California opens its earned income credit", () => {
    // From January 1, July 1 is day 182 of 365 and July 2 is day 183.
    const california = (resident_to) => codes(worker(20000, { california: { status: "part_year", resident_from: "2026-01-01", resident_to, renter: "no", health_coverage_all_year: "yes", bought_without_tax: "no", part_wages: 9000 } })).includes("california.eitc");
    expect([california("2026-07-01"), california("2026-07-02")]).toEqual([false, true]);
  });

  it("lets California's minimum tax exemption shrink by 25 cents for each dollar", () => {
    // Income of 400,000. Of the property tax, 8,353.32 is lost (6% of the income over 260,778). The base is 408,353.32,
    // so the exemption is 95,902 - 25% of 48,720.32 = 83,721.92 and 7% of the rest is 22,724.20. The usual tax is
    // 23,134.42 with 120,000 of property tax and 22,669.42 with 125,000. At 50 cents both would be over it.
    const stopped = (real_estate_tax) => codes(worker(400000, {
      situations: { itemized: true }, itemized: { real_estate_tax }, california: { status: "full_year", renter: "no", health_coverage_all_year: "yes", bought_without_tax: "no" },
    })).includes("california.amt");
    expect([stopped(120000), stopped(125000)]).toEqual([false, true]);
  });

  it("of $100,000 ends the hint about California's care credit", () => {
    const hint = (wages) => codes(worker(wages, {
      situations: { care: true }, filing: { status: "head_of_household", hoh_marriage: "unmarried", paid_over_half_of_home: "yes" }, choices: { credit_denied: "no" },
      california: { status: "full_year", renter: "no", health_coverage_all_year: "yes", bought_without_tax: "no" }, dependents: [kid("Kai")], care: care([{ dependent: 0, expenses: 6000 }]),
    })).includes("california.care");
    expect([hint(100000), hint(100001)]).toEqual([true, false]);
  });
});
