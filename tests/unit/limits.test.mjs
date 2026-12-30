// The About page has to name everything that stops a return. This reads the stops from the engine's
// source, so a new one fails here until it is on the list.
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STATES_COVERED, STOPS } from "../../web/modules/limits.js";
import { SCREENING } from "../../web/modules/sections.js";
import { read, run } from "./engine.mjs";

const FOLDER = "crates/taxvault-engine/src";
const source = readdirSync(new URL(`../../${FOLDER}`, import.meta.url)).map((name) => read(`${FOLDER}/${name}`).toString().split("#[cfg(test)]")[0]).join("\n");
/** The code of every finding that stops a return, as the source writes it. */
const codes = [...source.matchAll(/(?:issues\s*\.unsupported|return stopped)\(\s*(?:issues,\s*)?(?:&?(?:key\(|format!\()\s*)*(code|"[^"]+")/g)].map((match) => match[1].replace(/"/g, "")).sort();

/** Words from the list, for each stop. */
const LISTED = {
  "hsa.changed": "Two HSAs of a married couple",
  "hsa.claimed.{suffix}": "Too much money put into an HSA",
  "hsa.excess.{suffix}": "Too much money put into an HSA",
  "adjustments.health_7206": "Several businesses with one health plan",
  "adjustments.health_circular": "deducts the premiums of a Marketplace plan",
  "adjustments.ira_8606.{who}": "After-tax money in a traditional IRA",
  "business.excess_loss": "very large losses",
  "business.electing_spouse": "that spouse's self-employment",
  accrual: "income counted before it is paid",
  goods: "Goods for sale",
  depreciation: "equipment over $2,500",
  startup_costs: "spent on a business before it opened",
  at_risk_no: "money you did not have at risk",
  passive: "a business you did not take part in",
  "qbi.threshold": "The business income deduction above",
  "california.coverage_penalty": "months without qualifying health coverage",
  "california.spouse": "a couple who did not both live in California on the same dates",
  "california.mortgage_limit": "a mortgage over the state's limit",
  "california.amt": "when that minimum tax may apply",
  "sales.collectibles": "sales of collectibles",
  "dividend.{index}.1202": "qualified small business stock",
  "care.household": "a nanny or sitter who was your employee",
  schools: "more than two schools",
  "credits.form_8862": "Form 8862",
  "marketplace.claimed": "claimed as a dependent",
  "marketplace.shared": "shared with another household",
  "marketplace.region": "Alaska or Hawaii",
  "marketplace.benchmarks": "different benchmark premiums",
  "w2.health_arrangement": "code FF",
  "itemized.mortgage_limit": "mortgages over the limit",
  "itemized.gift_limits": "gifts over 20% of income",
  "itemized.form_8283": "Form 8283",
  "foreign.form_1116": "Form 1116",
  "payments.form_2210": "Form 2210",
  "retirement.gift_and_contribution": "gift to a charity straight from an IRA",
  "niit.spouse_election": "the net investment income tax",
  pay: "Forms 1042-S with income codes",
  over_basis: "payouts beyond the cost of the shares",
  "residency.followed_rules": "broke the rules of a status",
  "screening.form_8621_due": "Form 8621",
  "screening.form_8938_due": "Form 8938",
  repaid: "Unemployment or Social Security that you paid back",
  "benefits.negative": "Unemployment or Social Security that you paid back",
  early_annuity: "early from an annuity",
  form_8606: "Form 8606",
  plan_to_roth: "put into a Roth IRA yourself",
  "documents.form_4852": "Form 4852",
  "nonresident.survivor": "a qualifying surviving spouse",
  "nonresident.gifts": "gifts over 20% of income",
  "nonresident.interest_exempt": "investment gains or interest",
  "nonresident.gains_treaty": "investment gains or interest",
  "nonresident.two_rates": "two different treaty rates",
  article: "under an article that TaxVault does not know",
  "oi.expatriate": "gave up citizenship",
  "filing.community": "Community income",
  custody: "someone else may claim too",
  citizenship: "not citizens or residents",
  nonresident: "On Form 1040-NR: dependents",
  "people.kiddie_tax": "Form 8615",
  "residency.dual": "Dual-status years",
  "residency.family": "F-2 and J-2",
  "residency.official": "A or G status",
  "w2.trump_account": "Trump account",
  "w2.simple.{who}": "too much in some plans at work",
  "w2.deferrals.{who}": "too much in some plans at work",
  statutory: "statutory employee",
  allocated: "Allocated tips",
  // One code for a rare code on three papers.
  code: "Sales with adjustment codes other than",
  "code_{code}": "A rare code in box 12 of a Form W-2",
  // Both come from lists in the source. The tests below go through them.
  "screening.{code}": "",
  "nonresident.{code}": "On Form 1040-NR",
};

const listed = [...STOPS.flatMap(([, items]) => items), ...STATES_COVERED].join("\n");

describe("the list of limits", () => {
  it("names every stop in the engine", () => {
    expect(codes.length).toBe([...source.matchAll(/(?:\.unsupported|return stopped)\(/g)].length);
    expect([...new Set(codes)].filter((code) => !(code in LISTED))).toEqual([]);
    expect(Object.keys(LISTED).filter((code) => !codes.includes(code))).toEqual([]);
    expect(Object.entries(LISTED).filter(([, words]) => !listed.includes(words)).map(([code]) => code)).toEqual([]);
  });
  it("stops for every situation that people mark", () => {
    for (const [key, label] of SCREENING) {
      const { issues } = run({ tax_year: 2026, residency: { group: "citizen", all_year: "yes" }, filing: { status: "single" }, screening: { answered: true, [key]: true } });
      expect(issues.filter((issue) => issue.level === "unsupported"), label).toHaveLength(1);
    }
  });
  it("has the codes that the engine takes", () => {
    const [, distribution] = source.match(/!"([A-Z0-9]+)"\.contains\(\*code\)/);
    expect(listed).toContain(`other than ${[...distribution].join(", ").replace(/, (\w)$/, " and $1")}.`);
    const letters = [...Array(26)].map((_, index) => String.fromCharCode(65 + index));
    const rare = [...letters, ...letters.flatMap((first) => letters.map((second) => first + second))].filter((code) => {
      const { issues } = run({ tax_year: 2026, w2: [{ employer: "Example Co", box1: 9000, box12: [{ code, amount: 10 }] }] });
      return issues.some((issue) => issue.level === "unsupported" && issue.code === `w2.0.code_${code}`);
    });
    expect(listed).toContain(`${rare.join(", ").replace(/, (\w+)$/, " or $1")}.`);
    const [, adjustment] = source.match(/SUPPORTED_CODES: [^=]+= &\[([^\]]+)\]/);
    expect(listed).toContain(`other than ${adjustment.replace(/[^A-Z]/g, "").split("").join(", ").replace(/, (\w)$/, " and $1")}`);
  });
});
