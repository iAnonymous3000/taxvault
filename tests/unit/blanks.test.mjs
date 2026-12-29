// TaxVault promises that a blank answer is never read as a "no" or a zero in silence. This
// takes every answer out of every test return, one at a time. If the question is still on screen
// then, there has to be a finding.
import { describe, expect, it } from "vitest";
import { LISTS, SECTIONS } from "../../web/modules/sections.js";
import { CASES } from "./cases.mjs";
import { run } from "./engine.mjs";
import { general, get, onScreen } from "./screen.mjs";

const ANSWERS = ["yesno", "pick", "select", "date", "count", "owner", "dependent", "business_code"];

/** Answers that may stay blank, and why that is safe. */
const MAY_STAY_BLANK = {
  "choices.deduction": "The screen shows the choice already made, whichever leaves the person better off.",
  "businesses[].receipts[].form": "It only says which paper to look for.",
  "w2[].states[].state": "An empty row. With an amount beside it, the state is required.",
  "nonresident.trips[].entered": "Blank means already here on January 1. The day count has to match.",
  "nonresident.trips[].left": "Blank means still here on December 31. The day count has to match.",
  "care.your_student_months": "Asked for only when low earnings would limit the credit.",
  "care.spouse_student_months": "Asked for only when low earnings would limit the credit.",
};
/** Amounts where an empty box is not taken as a zero. */
const AMOUNTS = [
  "w2[].box1", "w2[].box2", "w2[].box12[].amount", "w2[].states[].wages", "w2[].states[].withheld", "interest[].taxable", "dividends[].ordinary", "dividends[].qualified", "dividends[].exempt_nonresident", "sales[].proceeds", "sales[].basis",
  "digital_income[].amount", "businesses[].receipts[].amount", "businesses[].other[].amount", "social_security[].net_benefits", "social_security[].federal_withheld", "retirement[].gross", "retirement[].taxable",
  "retirement[].federal_withheld", "other_income[].amount", "hsa[].your_contributions", "hsa[].distributions", "hsa[].qualified_expenses", "car_loans[].interest", "car_loans[].deducted_in_business", "care.providers[].amount", "care.people[].expenses",
  "businesses[].vehicle.commuting_miles", "businesses[].vehicle.other_miles", "businesses[].home_office.home_sqft", "california.use_tax", "california.part_wages", "california.part_interest", "california.part_business",
  "hsa[].penalty_free_part", "adjustments.withdrawn_apart_you", "adjustments.withdrawn_apart_spouse", "california.part_early", "california.part_hsa",
  "ira_gifts.deducted_you", "ira_gifts.deducted_spouse", "itemized.gifts_to_dafs", "sales[].gains_only",
  "payments.household_dependents_income", "nonresident.pay_abroad", "retirement[].to_charity", "care.spouse_earned", "care.your_student_earnings", "care.spouse_student_earnings",
];

/** Papers from these states leave boxes 16 and 17 empty. */
const NO_WAGE_TAX = ["AK", "FL", "NV", "NH", "SD", "TN", "TX", "WA", "WY"];

const without = (facts, path) => {
  const copy = structuredClone(facts);
  const keys = path.split(".");
  const last = keys.pop();
  const at = keys.reduce((part, key) => part?.[key], copy);
  if (at) delete at[last];
  return copy;
};
const stops = (result) => result.issues.filter((issue) => ["fix", "unsupported"].includes(issue.level)).map((issue) => issue.code);
const seen = new Set();

describe("a blank is never read as an answer", () => {
  it.each(Object.entries(CASES))("%s", (_, facts) => {
    const result = run(facts);
    expect(result.error).toBeUndefined();
    const before = new Set(stops(result));
    expect([...before]).toEqual([]);
    const silent = [];
    for (const [path, def] of onScreen(facts, result)) {
      const name = general(path);
      seen.add(name);
      if (/^w2\[\]\.states\[\]\.(wages|withheld)$/.test(name) && NO_WAGE_TAX.includes(get(facts, path.replace(/\w+$/, "state")))) continue;
      const required = (ANSWERS.includes(def.type) && !MAY_STAY_BLANK[name]) || (AMOUNTS.includes(name) && get(facts, path) !== undefined);
      if (!required) continue;
      const blank = without(facts, path);
      const after = run(blank);
      expect(after.error, path).toBeUndefined();
      if (stops(after).some((code) => !before.has(code))) continue;
      if (onScreen(blank, after).some(([shown]) => shown === path)) silent.push(path);
    }
    expect(silent).toEqual([]);
  });

  it("reaches every question on every screen", () => {
    const all = new Set();
    const walk = (blocks, base) => {
      for (const block of blocks ?? []) {
        for (const def of [...(block.fields ?? []), ...(block.after ?? [])]) {
          if (!def.key || def.virtual) continue;
          const path = base ? `${base}.${def.key}` : def.key;
          if (def.type === "rows") walk([{ fields: def.columns }], `${path}[]`);
          else all.add(path);
        }
      }
    };
    for (const entry of SECTIONS) walk(entry.blocks, "");
    for (const entry of Object.values(LISTS)) walk(entry.blocks, `${entry.path}[]`);
    expect([...all].filter((name) => !seen.has(name))).toEqual([]);
    expect(AMOUNTS.filter((name) => !all.has(name))).toEqual([]);
  });
});
