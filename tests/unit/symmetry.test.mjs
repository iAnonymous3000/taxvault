// Three changes that must not change a tax bill: which spouse is named first on a joint return, the
// order in which someone enters their papers, and which of two words fits a relative.
import { expect, it } from "vitest";
import { LISTS } from "../../web/modules/sections.js";
import { CASES, FULL } from "./cases.mjs";
import { json, run } from "./engine.mjs";

const RETURNS = [
  ...Object.entries({ ...CASES, ...FULL }),
  ...json("validation/situations.json").map(({ story, facts }) => [story, facts]),
];
const other = (who) => ({ you: "spouse", spouse: "you" })[who] ?? who;
const outcome = ({ federal, california, issues }) => ({
  federal: federal?.summary,
  california: california?.summary,
  findings: issues.map(({ code }) => code.replace(/\.\d+(?=\.|$)/g, ".#").replace(/\b(you|spouse|You|Your spouse)\b/, "someone")).sort(),
});

function trade(from, one, two) {
  if (!from) return;
  [from[one], from[two]] = [from[two], from[one]];
  for (const key of [one, two]) if (from[key] === undefined) delete from[key];
}

/** The same couple with the other one named first. */
function swapped(facts) {
  const copy = structuredClone(facts);
  trade(copy, "you", "spouse");
  for (const list of ["w2", "businesses", "retirement", "hsa", "other_income"]) for (const item of copy[list] ?? []) if (item.owner) item.owner = other(item.owner);
  for (const school of copy.education ?? []) school.who = other(school.who);
  for (const key of ["educator", "ira", "roth", "able", "after_tax", "withdrawn_apart"]) trade(copy.adjustments, `${key}_you`, `${key}_spouse`);
  trade(copy.ira_gifts, "deducted_you", "deducted_spouse");
  for (const key of ["student_months", "low_months", "student_earnings", "disability"]) trade(copy.care, `your_${key}`, `spouse_${key}`);
  return copy;
}

// Only the spouse can have died.
const couples = RETURNS.filter(([, facts]) => facts.filing?.status === "married_joint" && !facts.filing.spouse_died && facts.residency?.group === "citizen");
it.each(couples)("the spouses can change places: %s", (_, facts) => {
  expect(outcome(run(swapped(facts)))).toEqual(outcome(run(facts)));
});

/** The words for the forms, and the answer of someone who does not say which of the two it is. */
const WORDS = [
  ["Son", "child"], ["Daughter", "child"], ["Brother", "sibling"], ["Sister", "sibling"],
  ["Stepbrother", "step_sibling"], ["Stepsister", "step_sibling"], ["Niece", "niece_nephew"], ["Nephew", "niece_nephew"],
];
const own = ({ relationship }) => ["son", "daughter", "child"].includes(relationship);
/** The same family, with someone else who could claim the children and leaves it to this return. */
const shared = (facts) => ({ ...facts, dependents: facts.dependents.map((person) => ({ ...person, other_claim: "agreed" })) });

/** The whole result when every own child of the family is this relative instead. */
function related(facts, answer) {
  const copy = structuredClone(facts);
  for (const person of copy.dependents.filter(own)) person.relationship = answer;
  return run(copy);
}
/** A result with the same word for all of these relatives. */
const wordless = (result) => JSON.parse(JSON.stringify(result).replace(/"(Child|Sibling|Stepsibling|Niece\/nephew|Son|Daughter|Brother|Sister|Stepbrother|Stepsister|Niece|Nephew)"/g, '"Word"'));

it.each(WORDS)("%s is offered, printed, and counts like the answer %s", (word, either) => {
  const answer = word.toLowerCase();
  const { options } = LISTS.dependents.blocks[0].fields.find(({ key }) => key === "relationship");
  expect(options.map(([key]) => key)).toEqual(expect.arrayContaining([answer, either]));

  const { forms } = related(CASES.single_parent_credits, answer).federal;
  const printed = (form, line) => forms.find(({ id }) => id === form).lines.find(({ id }) => id === line).value;
  expect([printed("f1040", "dep.0.relationship"), printed("f1040sei", "5.0")]).toEqual([word, word]);

  const parents = RETURNS.filter(([, facts]) => facts.dependents?.some(own));
  expect(parents.length).toBeGreaterThan(60);
  for (const [name, facts] of parents.flatMap(([title, family]) => [[title, family], [`${title}, shared`, shared(family)]])) {
    expect(wordless(related(facts, answer)), name).toEqual(wordless(related(facts, either)));
  }
});

it("the order of the papers does not matter", () => {
  const lists = ["w2", "interest", "dividends", "sales", "digital_income", "businesses", "government_payments", "social_security", "retirement", "other_income", "form_1042s", "hsa", "car_loans", "marketplace", "dependents"];
  let tried = 0;
  for (const [name, facts] of RETURNS) {
    for (const list of lists.filter((key) => facts[key]?.length > 1)) {
      const copy = structuredClone(facts);
      copy[list].reverse();
      const link = (entry) => list === "dependents" && Number.isInteger(entry.dependent) && (entry.dependent = copy.dependents.length - 1 - entry.dependent);
      [...(copy.education ?? []), ...(copy.care?.people ?? [])].forEach(link);
      expect(outcome(run(copy)), `${name}: ${list}`).toEqual(outcome(run(facts)));
      tried += 1;
    }
  }
  expect(tried).toBeGreaterThan(70);
});
