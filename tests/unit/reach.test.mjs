// A person has to be able to finish. This changes every choice in every test return, answers
// whatever then appears, and expects nothing to be asked for without a question on screen.
import { expect, it } from "vitest";
import { isOpen, screenFor, SECTIONS } from "../../web/modules/sections.js";
import { CASES } from "./cases.mjs";
import { run } from "./engine.mjs";
import { get, onScreen, put } from "./screen.mjs";

/** Findings that are settled by changing, adding or removing an entry that is on screen. */
const SETTLED_ON_SCREEN = {
  "adjustments.health_1095a": "Add the Form 1095-A.",
  "adjustments.ira_over.you": "Lower the contribution.",
  "adjustments.roth_income.you": "Lower the contribution.",
  "adjustments.sep_limit": "Lower the contribution.",
  "adjustments.student_loan": "Change the answer or take the interest out.",
  "business.#.home_exclusive": "Change the answer or take the home office out.",
  "business.#.owner": "Change whose it is, remove it or file together.",
  "business.#.started_this_year": "Take the business out or change the answer.",
  "california.foreign_income_low": "Correct the amount.",
  "california.part_adjustments_high": "Lower the amount.",
  "california.part_business_high": "Lower the amount.",
  "california.part_dividends_high": "Lower the amount.",
  "california.part_early_high": "Lower the amount.",
  "california.part_gains_high": "Lower the amount.",
  "california.part_hsa_high": "Lower the amount.",
  "california.part_interest_high": "Lower the amount.",
  "california.part_other_high": "Lower the amount.",
  "california.part_retirement_high": "Lower the amount.",
  "california.part_wages_differ": "Correct the wages.",
  "california.part_wages_high": "Lower the amount.",
  "care.#.person": "Remove the person.",
  "care.#.related": "Remove the provider.",
  "care.low_fit.spouse": "Correct the numbers.",
  "care.low_fit.you": "Correct the numbers.",
  "care.providers": "Add a provider.",
  "dependent.#.release": "Change the relationship or the answer.",
  "dependent.#.us_home": "Correct one of the two answers.",
  "digital.question": "Change the answer.",
  "education.#.student": "Choose another student.",
  "f8843.entry_trips": "Correct the dates.",
  "f8843.history": "Fill in the years.",
  "filing.hoh_home": "Change the filing status.",
  "filing.hoh_married": "Change the filing status.",
  "filing.hoh_person": "Add the person or change the filing status.",
  "filing.nr_head": "Change the filing status.",
  "filing.nr_joint": "Change the filing status.",
  "filing.qss_child": "Add the child or change the filing status.",
  "filing.qss_closed": "Change the filing status.",
  "filing.qss_home": "Change the filing status.",
  "filing.qss_year": "Correct the year.",
  "filing.widowed": "Change the filing status.",
  "hsa.#.owner": "Change whose it is, remove it or file together.",
  "hsa.other_spouse.you": "Add the other account.",
  "marketplace.claimed": "Take the policy out.",
  "oi.trip_days": "Correct the dates.",
  "oi.trips": "Add a trip.",
  "people.claimed_joint": "Change the answer about being claimed.",
  "people.dependent_with_dependents": "Remove the dependents or change the answer.",
  "residency.election_joint": "Change the filing status.",
  "residency.spouse_joint": "Change the filing status.",
  "other.#.owner": "Change whose it is, remove it or file together.",
  "retirement.#.annuity_rollover": "Take the amount out.",
  "retirement.#.charity": "Take the amount out.",
  "retirement.#.owner": "Change whose it is, remove it or file together.",
  "sale.#.summary": "Enter the sales one by one.",
  "sale.#.term": "Correct the dates.",
  "sales.wash_missing": "Enter the sale by itself.",
  "form_1042s.contract": "Add a business.",
  "form_1042s.dividends": "Add dividends.",
  "form_1042s.interest": "Add interest.",
  "treaty.#.business": "Take the claim out or enter the income there.",
  "treaty.#.citizen": "Take the claim out, or say that it is your spouse's.",
  "treaty.#.owner": "Change whose it is, remove it or file together.",
  "treaty.paper": "Correct the claims or the forms.",
  "treaty.rows": "Add the income, or change the answer to no.",
  "treaty.scholarship_high": "Lower the amount.",
  "w2.#.owner": "Change whose it is, remove it or file together.",
};

const empty = (value) => value === undefined || value === null || value === "";
const values = (def) => (def.options ?? []).map(([value]) => value).filter((value) => value !== "");
/** A plain answer for a question that just appeared. Ticks and rows are left alone. */
const reply = (def, yes) => ({
  yesno: yes ? "yes" : "no", pick: values(def).at(yes ? 0 : -1), select: values(def).at(yes ? 0 : -1), date: "2026-03-02", count: 1, money: 10, text: "x", owner: "you", dependent: 0, business_code: "541400",
}[def.type]);

function answerAll(facts, yes) {
  for (let round = 0; ; round += 1) {
    const result = run(facts);
    const open = onScreen(facts, result).filter(([path, def]) => empty(get(facts, path)) && !empty(reply(def, yes)));
    if (!open.length || round === 8) return [facts, result];
    for (const [path, def] of open) facts = put(facts, path, reply(def, yes));
  }
}
const open = (result) => result.issues.filter((issue) => ["fix", "unsupported"].includes(issue.level));

it.each(Object.entries(CASES))("nothing is asked for in secret: %s", (_, start) => {
  const first = run(start);
  const lost = new Set();
  for (const [path, def] of onScreen(start, first)) {
    // Only states and countries are too many to try them all.
    const choices = { yesno: ["yes", "no"], check: [true, false], pick: values(def), select: values(def).length > 25 ? [] : values(def) }[def.type] ?? [];
    for (const choice of choices.filter((value) => value !== (get(start, path) ?? false))) {
      for (const yes of [false, true]) {
        const [facts, result] = answerAll(put(start, path, choice), yes);
        for (const issue of open(result)) {
          const code = issue.code.replace(/\.\d+(?=\.|$)/g, ".#");
          if (issue.level === "fix" && !SETTLED_ON_SCREEN[code]) lost.add(`${path} = ${choice}: ${code}`);
          if (!isOpen(SECTIONS.find((entry) => entry.id === screenFor(issue.section, issue.code)), facts, result)) lost.add(`${path} = ${choice}: ${code} is on a page that is not listed`);
        }
      }
    }
  }
  expect([...lost]).toEqual([]);
});
