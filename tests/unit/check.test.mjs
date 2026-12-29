// The marks a person sets on Review, and whether a return has to be filed at all.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { filingNeed, gate, isReviewed, papers, review } from "../../web/modules/check.js";
import { identity, load, set, store } from "../../web/modules/store.js";
import { example, json } from "./engine.mjs";

beforeAll(() => { store.maps = json("web/forms/2026/maps.json"); });
const step = (id) => gate(identity).find((entry) => entry.id === id);
const point = (code) => store.result.issues.find((issue) => issue.code === code);

describe("a point the person checked", () => {
  const { facts } = example("single_wages");
  const shares = { description: "Company shares", kind: "security", reporting: "basis_reported", term: "short", proceeds: "12000", basis: "8500", summary: true };
  const other = { ...shares, description: "Other shares", proceeds: "300", basis: "200" };
  beforeEach(() => load({ facts: { ...structuredClone(facts), situations: { ...facts.situations, sales: true }, sales: [shares, other] } }));
  const code = () => store.result.issues.find((issue) => issue.level === "review" && issue.section === "sales").code;

  it("opens again when an answer behind it changes", () => {
    const about = code();
    expect(isReviewed(point(about))).toBe(false);
    review(point(about), true);
    expect(isReviewed(point(about))).toBe(true);
    set("sales.0.basis", "500");
    expect(isReviewed(point(about))).toBe(false);
    // Typing the old amount again is the same return again.
    set("sales.0.basis", "8500");
    expect(isReviewed(point(about))).toBe(true);
  });

  it("stays when something else changes", () => {
    const about = code();
    review(point(about), true);
    set("you.first_name", "Sam");
    expect(isReviewed(point(about))).toBe(true);
  });
});

describe("the steps before a packet", () => {
  it("count a paper that was never entered as a question left", () => {
    const { facts } = example("single_wages");
    load({ facts });
    expect(step("answers").done).toBe(true);
    load({ facts: { ...facts, documents: [...facts.documents, { form: "Form W-2", from: "Second job", state: "received" }] } });
    expect(step("answers")).toMatchObject({ done: false, detail: "1 question left." });
  });

  it("list every page and paper with entries once", () => {
    load({ facts: example("freelancer_crypto_california").facts });
    const keys = papers().map((paper) => paper.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(step("papers").detail).toBe(`${keys.length} entries left to compare.`);
  });
});

describe("whether Form 8843 can go by itself", () => {
  const { facts } = example("student_from_india");
  const quiet = { ...facts, situations: { answered: true }, w2: [], interest: [], dividends: [], sales: [], form_1042s: [], documents: [], payments: { ...facts.payments, estimated: [] } };

  it("does when there is nothing else to report", () => {
    load({ facts: quiet });
    expect(filingNeed()).toMatchObject({ required: false, alone: true });
  });

  it("does not when tax or another form has to be sent", () => {
    load({ facts });
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
    const saver = (change) => ({ ...quiet, situations: { answered: true, hsa: true }, hsa: [{ owner: "you", coverage: "self_only", months_eligible: 12, your_contributions: 0, distributions: 0, qualified_expenses: 0, ...change }] });
    load({ facts: saver({ distributions: 900, qualified_expenses: 900 }) });
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
    expect(filingNeed().reasons.join(" ")).toMatch(/took money out of a health savings account/);
    load({ facts: saver({ your_contributions: 900 }) });
    expect(filingNeed()).toMatchObject({ required: true, alone: false });
    expect(filingNeed().reasons.join(" ")).toMatch(/has to go with a return/);
  });
});
