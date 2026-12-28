// Someone who answers only what is on screen, starting from an empty page, has to end up with the
// same return. tests/browser/screens.spec.js does this again by typing into the app itself.
import { describe, expect, it } from "vitest";
import { afterRemoval } from "../../web/modules/values.js";
import { CASES } from "./cases.mjs";
import { EXAMPLES, example, run } from "./engine.mjs";
import { typed } from "./screen.mjs";

const outcome = ({ federal, california, issues }) => ({ federal, california, findings: issues.map((issue) => issue.code) });
/** The Documents page keeps its own list, which no question leads to. */
const withPapers = (facts) => ({ ...typed(facts), documents: facts.documents });

describe("typing a return in from an empty page", () => {
  it.each(Object.entries(CASES))("%s", (_, facts) => {
    expect(outcome(run(withPapers(facts)))).toEqual(outcome(run(facts)));
  });

  it.each(EXAMPLES)("the example %s holds no answer that nobody asked for", (name) => {
    const { facts } = example(name);
    expect(facts).toEqual(withPapers(facts));
  });
});

describe("removing an entry", () => {
  const identity = { ssn: "1", dependents: ["ann", "bob", "cid"], care_providers: ["one", "two"] };
  it("moves the numbers and the links to a dependent along", () => {
    const facts = { dependents: [{}, {}], education: [{ who: "dependent", dependent: 0 }, { who: "dependent", dependent: 1 }, { who: "dependent", dependent: 2 }, { who: "you" }], care: { people: [{ dependent: 2, expenses: 5 }] } };
    const after = afterRemoval(facts, identity, "dependents", 1);
    expect(after.identity).toEqual({ ...identity, dependents: ["ann", "cid"] });
    expect(after.facts.education).toEqual([{ who: "dependent", dependent: 0 }, { who: "dependent" }, { who: "dependent", dependent: 1 }, { who: "you" }]);
    expect(after.facts.care.people).toEqual([{ dependent: 1, expenses: 5 }]);
  });
  it("moves the numbers of care providers", () => {
    expect(afterRemoval({}, identity, "care.providers", 0).identity.care_providers).toEqual(["two"]);
    expect(afterRemoval({}, identity, "w2", 0).identity).toBe(identity);
  });
});
