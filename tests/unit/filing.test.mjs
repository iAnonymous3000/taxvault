import { describe, expect, it } from "vitest";
import { isRoutingNumber, mailingAddress, missing8843, missingNumbers, sharesNumber, taxpayerNumberProblem } from "../../web/modules/filing.js";
import { CASES } from "./cases.mjs";
import { example, IDENTITY, run } from "./engine.mjs";

const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");

describe("where to mail a paper return", () => {
  it("covers every state and D.C., with and without a payment", () => {
    for (const state of STATES) {
      for (const check of [true, false]) expect(mailingAddress({ form: "f1040", state, check }), state).toBeTruthy();
      expect(mailingAddress({ form: "f1040", state, check: true })).toContain("P.O. Box");
      expect(mailingAddress({ form: "f1040", state, check: false })).toContain("Department of the Treasury");
    }
  });
  it.each([
    ["f1040", "CA", false, "Ogden, UT 84201-0002"], ["f1040", "CA", true, "Louisville, KY 40293-1000"], ["f1040", "NY", false, "Kansas City, MO 64999-0002"],
    ["f1040", "TX", true, "Charlotte, NC 28201-1214"], ["f1040", "PA", false, "Kansas City, MO 64999-0002"], ["f1040nr", "NY", false, "Austin, TX 73301-0215"], ["f1040nr", "NY", true, "Charlotte, NC 28201-1303"],
  ])("%s from %s, with a check %s", (form, state, check, city) => expect(mailingAddress({ form, state, check })).toContain(city));
  it("asks for a state instead of picking an address", () => expect(mailingAddress({ form: "f1040", state: "", check: false })).toBeNull());
});

describe("numbers typed on the last page", () => {
  it("catches a wrong digit in a routing number", () => {
    expect(isRoutingNumber("021000021")).toBe(true);
    expect(isRoutingNumber("021000022")).toBe(false);
    expect(isRoutingNumber("000000000")).toBe(false);
  });
  it("knows impossible taxpayer numbers", () => {
    expect(taxpayerNumberProblem("123-45-6789", "ssn_work")).toBe("");
    for (const bad of ["000-12-3456", "666-12-3456", "912-34-5678", "123-00-4567", "123-45-0000", "123-45-678"]) expect(taxpayerNumberProblem(bad, "ssn_work"), bad).toBeTruthy();
    expect(taxpayerNumberProblem("912-70-1234", "itin")).toBe("");
    expect(taxpayerNumberProblem("123-45-6789", "itin")).toBeTruthy();
  });
  it("sends a number of another kind back to the page that decides the credits", () => {
    expect(taxpayerNumberProblem("", "none")).toBe("");
    for (const number of ["123-45-6789", "912-70-1234"]) expect(taxpayerNumberProblem(number, "none")).toMatch(/You and your household/);
    expect(taxpayerNumberProblem("912-70-1234", "ssn_work")).toMatch(/You and your household/);
    expect(taxpayerNumberProblem("123-45-6789", "itin")).toMatch(/You and your household/);
  });
  it("lists what is missing for this return only", () => {
    const { facts } = example("family_two_children");
    const words = missingNumbers({ facts, result: run(facts), identity: { dependents: [], care_providers: [] } }).map(([path]) => path);
    expect(words).toEqual(expect.arrayContaining(["ssn", "spouse_ssn", "dependents.0", "dependents.1", "street", "city", "state", "zip", "occupation", "spouse_occupation", "care_providers.0"]));
    expect(words).not.toContain("passport");
    const real = { ...IDENTITY, ssn: "123-45-6789", spouse_ssn: "123-45-6788", dependents: ["123-45-6787", "123-45-6786"], account_again: IDENTITY.account, care_providers: ["12-3456789"] };
    expect(missingNumbers({ facts, result: run(facts), identity: real })).toEqual([]);
  });
  it("asks for a spouse's number only where the form does", () => {
    const asked = (name, spouse_ssn) =>
      missingNumbers({ facts: CASES[name], result: run(CASES[name]), identity: { ...IDENTITY, ssn: "123-45-6789", spouse_ssn } }).some(([path]) => path === "spouse_ssn");
    expect(asked("nonresident_with_a_spouse", "")).toBe(false);
    expect(asked("separated_in_california", "")).toBe(true);
    expect(asked("separated_in_california", "nra")).toBe(false);
    expect(asked("separated_in_california", "123-45-6788")).toBe(false);
    expect(asked("separated_in_california", "912-70-1234")).toBe(false);
    expect(asked("citizen_with_a_nonresident_spouse", "NRA")).toBe(true);
    expect(asked("citizen_with_a_nonresident_spouse", "912-70-1234")).toBe(false);
  });
});

describe("one number for two people", () => {
  const { facts } = example("family_two_children");
  const result = run(facts);
  const typed = { ...IDENTITY, ssn: "123-45-6789", spouse_ssn: "123-45-6788", account_again: IDENTITY.account, care_providers: ["12-3456789"] };
  const same = (path, change) => sharesNumber(path, { facts, result, identity: { ...typed, ...change } });
  const missing = (change) => missingNumbers({ facts, result, identity: { ...typed, ...change } }).map(([path]) => path);

  it("is found, whoever has it", () => {
    const twice = { dependents: ["123-45-6787", "123456787"] };
    expect(same("dependents.0", twice)).toBe("");
    expect(same("dependents.1", twice)).toBe("Kai Sample");
    expect(missing(twice)).toEqual(["dependents.1"]);
    expect(same("spouse_ssn", { spouse_ssn: "123-45-6789" })).toBe(facts.you.first_name);
    expect(missing({ spouse_ssn: "123-45-6789", dependents: ["123-45-6787", "123-45-6786"] })).toEqual(["spouse_ssn"]);
  });
  it("is not a number that is still being typed, or none at all", () => {
    expect(same("dependents.1", { dependents: ["123-45", "123-45"] })).toBe("");
    expect(same("dependents.1", { dependents: ["", ""] })).toBe("");
    expect(missing({ dependents: ["123-45-6787", "123-45-6786"] })).toEqual([]);
  });
});

describe("Form 8843 by itself", () => {
  const { facts } = example("student_from_india");
  const student = (you) => ({ ...facts, you: { ...facts.you, ...you } });
  const typed = { ...IDENTITY, ssn: "123-45-6789", home_address: "1 Example Road, Bengaluru" };

  it("needs what it prints", () => {
    expect(missing8843({ facts, identity: typed })).toEqual([]);
    expect(missing8843({ facts: student({ last_name: " " }), identity: typed })).toEqual(["your last name"]);
    expect(missing8843({ facts, identity: { dependents: [], care_providers: [] } })).toEqual([
      "your taxpayer number", "your street address in the United States", "your city", "your state", "your ZIP code", "your address in your home country", "your passport number",
    ]);
  });
  it("goes without a number for someone who has none, and without a U.S. address from abroad", () => {
    expect(missing8843({ facts: student({ number_kind: "none" }), identity: { ...typed, ssn: "" } })).toEqual([]);
    expect(missing8843({ facts, identity: { ...typed, abroad: true, street: "", city: "", state: "", zip: "" } })).toEqual([]);
  });
});

/** Charts A and B in the instructions for Form 1040 (2026). Each row has the most a person can get without a return. */
describe("who has to file", () => {
  const { facts } = example("single_wages");
  const required = ({ wages = 0, interest = 0, status = "single", you = {}, spouse = {}, filing = {} }) =>
    run({
      ...facts, filing: { ...facts.filing, status, ...filing }, you: { ...facts.you, ...you }, spouse: { first_name: "Jordan", last_name: "Sample", date_of_birth: "1990-01-05", ...spouse },
      w2: wages ? [{ owner: "you", employer: "Shop", box1: wages, box2: 0, box3: wages, box4: 0, box5: wages, box6: 0, states: [{ state: "TX", wages: 0, withheld: 0 }] }] : [],
      interest: interest ? [{ payer: "Bank", taxable: interest }] : [],
    }).federal.filing_need.required;
  const old = { date_of_birth: "1961-06-01" };
  const child = { claimed_as_dependent: "yes", date_of_birth: "2006-05-05", full_time_student: "yes" };
  const blind = { ...child, blind: true };
  it.each([
    ["single", { wages: 16_099 }], ["single, 65", { wages: 18_149, you: old }],
    ["joint", { wages: 32_199, status: "married_joint" }], ["joint, one 65", { wages: 33_849, status: "married_joint", you: old }], ["joint, both 65", { wages: 35_499, status: "married_joint", you: old, spouse: old }],
    ["separate", { wages: 4, status: "married_separate" }], ["head of household", { wages: 24_149, status: "head_of_household" }], ["head of household, 65", { wages: 26_199, status: "head_of_household", you: old }],
    ["surviving spouse", { wages: 32_199, status: "surviving_spouse" }], ["surviving spouse, 65", { wages: 33_849, status: "surviving_spouse", you: old }],
    // Chart B says "more than", so the limit itself is still free.
    ["dependent with pay", { wages: 16_100, you: child }], ["dependent with interest", { interest: 1_350, you: child }], ["dependent with both", { wages: 5_000, interest: 450, you: child }], ["dependent with more pay", { wages: 15_650, interest: 450, you: child }],
    ["blind dependent with pay", { wages: 18_150, you: blind }], ["blind dependent with interest", { interest: 3_400, you: blind }], ["blind dependent with both", { wages: 5_000, interest: 2_500, you: blind }],
    ["old and blind dependent", { wages: 20_200, you: { ...old, claimed_as_dependent: "yes", blind: true } }],
    ["married dependent", { wages: 16_100, status: "married_separate", you: child, filing: { spouse_itemizes: "no" } }], ["married blind dependent", { wages: 17_750, status: "married_separate", you: blind, filing: { spouse_itemizes: "no" } }],
    ["married dependent whose spouse itemizes", { wages: 4, status: "married_separate", you: child, filing: { spouse_itemizes: "yes" } }],
  ])("%s", (_, person) => {
    expect(required(person)).toBe(false);
    const more = person.interest ? { interest: person.interest + 1 } : { wages: person.wages + 1 };
    expect(required({ ...person, ...more })).toBe(true);
  });
});
